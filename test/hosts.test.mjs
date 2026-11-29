// Contract tests for the host registry: merging the eve entry must be
// idempotent, additive, and never disturb a key we don't own.
//
//   node --test eve-anywhere/test/

import assert from "node:assert/strict";
import test from "node:test";

import { PKG, hostIds, lookup, mergeJson, mergeToml } from "../bin/hosts.mjs";

const ctx = { host: "opencode", token: "tok_123" };

test("opencode writes the classic mcp.<name> shape into an empty config", () => {
  const next = mergeJson("opencode", {}, ctx);
  assert.deepEqual(next.mcp.eve.command, ["npx", "-y", PKG]);
  assert.deepEqual(next.mcp.eve.environment, { EVE_A2A_HOST: "opencode", EVE_A2A_TOKEN: "tok_123" });
  assert.equal(next.mcp.eve.type, "local");
});

test("opencode follows an existing mcp.servers map instead of adding a second shape", () => {
  const before = { mcp: { treg: { type: "remote", url: "https://example.test" }, servers: {} } };
  const next = mergeJson("opencode", before, ctx);
  assert.ok(next.mcp.servers.eve, "eve lands in servers");
  assert.equal(next.mcp.eve, undefined, "no duplicate at the classic key");
  assert.equal(next.mcp.treg.url, "https://example.test");
});

test("merging twice changes nothing the second time", () => {
  for (const id of hostIds().filter((h) => lookup(h).kind === "json")) {
    const once = mergeJson(id, {}, ctx);
    const twice = mergeJson(id, once, ctx);
    assert.deepEqual(twice, once, `${id} is not idempotent`);
  }
});

test("unrelated keys and servers survive the merge", () => {
  const before = {
    theme: "dark",
    mcpServers: { other: { command: "other-bin", args: ["--x"] } },
  };
  const next = mergeJson("claude-desktop", before, ctx);
  assert.equal(next.theme, "dark");
  assert.deepEqual(next.mcpServers.other, { command: "other-bin", args: ["--x"] });
  assert.deepEqual(next.mcpServers.eve, {
    command: "npx",
    args: ["-y", PKG],
    env: { EVE_A2A_HOST: "opencode", EVE_A2A_TOKEN: "tok_123" },
  });
});

test("the input config is not mutated", () => {
  const before = { mcp: {} };
  const snapshot = JSON.stringify(before);
  mergeJson("opencode", before, ctx);
  assert.equal(JSON.stringify(before), snapshot);
});

test("a token is optional and omitted when absent", () => {
  const next = mergeJson("cursor", {}, { host: "cursor" });
  assert.deepEqual(next.mcpServers.eve.env, { EVE_A2A_HOST: "cursor" });
});

test("zed uses context_servers with a nested command", () => {
  const next = mergeJson("zed", {}, { host: "zed", token: "t" });
  assert.deepEqual(next.context_servers.eve, {
    source: "custom",
    command: { path: "npx", args: ["-y", PKG], env: { EVE_A2A_HOST: "zed", EVE_A2A_TOKEN: "t" } },
  });
});

test("vscode uses the servers map and a stdio type", () => {
  const next = mergeJson("vscode", {}, { host: "vscode" });
  assert.equal(next.servers.eve.type, "stdio");
  assert.deepEqual(next.servers.eve.args, ["-y", PKG]);
});

test("codex appends a table to an existing config", () => {
  const before = 'model = "gpt-5"\n\n[profiles.fast]\nmodel = "gpt-5-mini"\n';
  const next = mergeToml("codex", before, ctx);
  assert.match(next, /^model = "gpt-5"/);
  assert.match(next, /\[profiles\.fast\]/);
  assert.match(next, /\[mcp_servers\.eve\]\ncommand = "npx"\nargs = \["-y", ".*"\]/);
  assert.match(next, /env = \{ EVE_A2A_HOST = "opencode", EVE_A2A_TOKEN = "tok_123" \}/);
});

test("codex replaces its own table and leaves later sections alone", () => {
  const before = [
    '[mcp_servers.eve]\ncommand = "python3"\nargs = ["old.py"]',
    '[mcp_servers.other]\ncommand = "other"',
    "",
  ].join("\n");
  const next = mergeToml("codex", before, ctx);
  assert.equal(next.match(/\[mcp_servers\.eve\]/g).length, 1);
  assert.doesNotMatch(next, /old\.py/);
  assert.match(next, /\[mcp_servers\.other\]\ncommand = "other"/);
});

test("codex merge is idempotent", () => {
  const once = mergeToml("codex", "", ctx);
  assert.equal(mergeToml("codex", once, ctx), once);
});

test("unknown hosts resolve to nothing; remote hosts carry a manual note", () => {
  assert.equal(lookup("netscape"), null);
  const remote = lookup("chatgpt");
  assert.equal(remote.kind, "remote");
  assert.match(remote.note, /Connectors|connector/);
});
