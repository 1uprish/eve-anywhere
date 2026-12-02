// The connect prompt is the product's front door: one text, five surfaces,
// no protocol taxonomy. These tests pin the things a rename could quietly
// break — the pc travels in every block, web connectors get the path form,
// and no block tells the agent to answer for Eve.

import assert from "node:assert/strict";
import test from "node:test";

import { connectPrompt } from "../bin/connect.mjs";

const prompt = connectPrompt({ endpoint: "https://eve.example/", pc: "pc_8f3a9c1e" });

test("the key rides in every block that needs it", () => {
  assert.match(prompt, /https:\/\/eve\.example\/x\/pc_8f3a9c1e\/mcp/);
  assert.match(prompt, /Authorization: Bearer pc_8f3a9c1e/);
  assert.match(prompt, /https:\/\/eve\.example\/x\/pc_8f3a9c1e\/ask\?q=/);
});

test("web connectors use the path form because their forms have no header field", () => {
  const web = prompt.slice(prompt.indexOf("1. ChatGPT"), prompt.indexOf("3. Desktop"));
  assert.ok(web.includes("/x/pc_8f3a9c1e/mcp"));
  assert.ok(!web.includes("Authorization: Bearer"));
});

test("desktop and coding agents use the header form", () => {
  const desktop = prompt.slice(prompt.indexOf("3. Desktop"), prompt.indexOf("5. Browser"));
  assert.ok(desktop.includes("Authorization: Bearer pc_8f3a9c1e"));
  assert.ok(!desktop.includes("/x/pc_8f3a9c1e/mcp"));
});

test("the taxonomy stays out of the agent's face", () => {
  for (const word of ["A2A", "streamable HTTP", "SSE", "MCP HTTP"]) {
    assert.ok(!prompt.includes(word), `prompt should not say ${word}`);
  }
});

test("the courier contract survives", () => {
  assert.match(prompt, /Relay my words exactly/);
  assert.match(prompt, /Never answer for her/);
});

test("a trailing slash on the endpoint does not double up", () => {
  const trimmed = connectPrompt({ endpoint: "https://eve.example/", pc: "pc_x" });
  assert.ok(trimmed.includes("https://eve.example/x/pc_x/mcp"));
  assert.ok(!trimmed.includes("eve.example//"));
});
