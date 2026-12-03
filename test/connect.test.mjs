// The connect prompt is the product's front door: one text, three buckets,
// no protocol taxonomy. These tests pin what a rename could quietly break —
// the key in every block, the path form for browser connectors, the identity
// statement, and the relay-only contract.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { connectPrompt } from "../bin/connect.mjs";

const prompt = connectPrompt({ endpoint: "https://eve.example/", pc: "pc_8f3a9c1e" });

test("the key rides in every block that needs it", () => {
  assert.match(prompt, /https:\/\/eve\.example\/x\/pc_8f3a9c1e\/mcp/);
  assert.match(prompt, /Authorization: Bearer pc_8f3a9c1e/);
  assert.match(prompt, /https:\/\/eve\.example\/x\/pc_8f3a9c1e\/ask\?q=/);
});

test("browser-tab agents use the path form, because their forms have no header field", () => {
  const web = prompt.slice(prompt.indexOf("1. Any AI"), prompt.indexOf("2. Desktop"));
  assert.ok(web.includes("/x/pc_8f3a9c1e/mcp"));
  assert.ok(!web.includes("Authorization: Bearer"));
});

test("desktop apps and coding agents use the header form", () => {
  const desktop = prompt.slice(prompt.indexOf("2. Desktop"), prompt.indexOf("3. Browser"));
  assert.ok(desktop.includes("Authorization: Bearer pc_8f3a9c1e"));
  assert.ok(!desktop.includes("/x/pc_8f3a9c1e/mcp"));
});

test("exactly three buckets, each named by where the AI lives", () => {
  const buckets = prompt.match(/^\d\. /gm) ?? [];
  assert.equal(buckets.length, 3);
});

test("the browser bucket lists the products people actually use", () => {
  const web = prompt.slice(prompt.indexOf("1. Any AI"), prompt.indexOf("2. Desktop"));
  for (const product of ["ChatGPT", "Claude", "DeepSeek", "Kimi"]) {
    assert.ok(web.includes(product), `browser bucket should name ${product}`);
  }
});

test("the desktop bucket covers apps and coding agents", () => {
  const desktop = prompt.slice(prompt.indexOf("2. Desktop"), prompt.indexOf("3. Browser"));
  for (const product of ["ChatGPT desktop", "Claude Desktop", "Claude Code", "Cursor", "opencode"]) {
    assert.ok(desktop.includes(product), `desktop bucket should name ${product}`);
  }
});

test("it says who Eve is and what she can reach", () => {
  assert.match(prompt, /Eve is me/);
  for (const channel of ["iMessage", "WhatsApp", "email", "calendar", "files"]) {
    assert.ok(prompt.includes(channel), `identity should mention ${channel}`);
  }
});

test("the host is told to relay, not to act", () => {
  assert.match(prompt, /Your only job is to relay/);
  assert.match(prompt, /Relay my words exactly/);
  assert.match(prompt, /never do the task yourself/);
});

test("the taxonomy stays out of the agent's face", () => {
  for (const word of ["A2A", "streamable HTTP", "SSE", "MCP HTTP"]) {
    assert.ok(!prompt.includes(word), `prompt should not say ${word}`);
  }
});

test("a trailing slash on the endpoint does not double up", () => {
  assert.ok(prompt.includes("https://eve.example/x/pc_8f3a9c1e/mcp"));
  assert.ok(!prompt.includes("eve.example//"));
});

test("the desktop bucket offers the local one-command install", () => {
  const desktop = prompt.slice(prompt.indexOf("2. Desktop"), prompt.indexOf("3. Browser"));
  assert.ok(desktop.includes("setup --install"));
  assert.ok(desktop.includes("1uprish/eve-anywhere"));
});

test("the page and the bridge print the same prompt", () => {
  const fixture = JSON.parse(
    readFileSync(new URL("../fixtures/connect-prompt.json", import.meta.url), "utf8"),
  );

  assert.equal(connectPrompt(fixture.input), fixture.output);
});
