// Contract tests for .env editing: the file is a secrets store we share with
// the user, so an edit may only touch the variable it names.

import assert from "node:assert/strict";
import test from "node:test";

import { ensureVariable, readList, upsertList } from "../bin/env.mjs";

test("adding a peer keeps the variable name and every other line", () => {
  const lines = ["SOME_KEY=keepme", "A2A_PEER_TOKENS=opencode:abc"];
  assert.equal(upsertList(lines, "A2A_PEER_TOKENS", "claude:def", "peers"), true);
  assert.deepEqual(lines, ["SOME_KEY=keepme", "A2A_PEER_TOKENS=opencode:abc,claude:def"]);
});

test("an existing entry is a no-op", () => {
  const lines = ["A2A_PEER_TOKENS=opencode:abc,claude:def"];
  assert.equal(upsertList(lines, "A2A_PEER_TOKENS", "claude:def", "peers"), false);
  assert.deepEqual(lines, ["A2A_PEER_TOKENS=opencode:abc,claude:def"]);
});

test("an empty value grows cleanly with no leading comma", () => {
  const lines = ["A2A_HUMAN_PEERS="];
  upsertList(lines, "A2A_HUMAN_PEERS", "opencode", "hosts");
  assert.deepEqual(lines, ["A2A_HUMAN_PEERS=opencode"]);
});

test("a missing variable is created with its comment, never overwriting", () => {
  const lines = ["KEEP=1"];
  assert.equal(upsertList(lines, "A2A_HUMAN_PEERS", "opencode", "hosts"), true);
  assert.deepEqual(lines, ["KEEP=1", "", "# hosts", "A2A_HUMAN_PEERS=opencode"]);
});

test("ensureVariable sets a scalar once", () => {
  const lines = [];
  assert.equal(ensureVariable(lines, "A2A_PORT", "A2A_PORT=9900"), true);
  assert.equal(ensureVariable(lines, "A2A_PORT", "A2A_PORT=9999"), false);
  assert.deepEqual(lines, ["A2A_PORT=9900"]);
});

test("readList round-trips what upsertList writes", () => {
  const lines = [];
  upsertList(lines, "A2A_PEER_TOKENS", "opencode:abc", "peers");
  upsertList(lines, "A2A_PEER_TOKENS", "claude:def", "peers");
  assert.deepEqual(readList(lines, "A2A_PEER_TOKENS"), ["opencode:abc", "claude:def"]);
  assert.deepEqual(readList(lines, "A2A_HUMAN_PEERS"), []);
});
