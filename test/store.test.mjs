import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { resolvePc, touchConnection } from "../bin/store.mjs";

function homeWith(connections) {
  const home = mkdtempSync(join(tmpdir(), "eve-store-"));
  writeFileSync(join(home, "connections.json"), JSON.stringify({ version: 1, connections }));
  return home;
}

const hash = (pc) => "sha256:" + createHash("sha256").update(pc).digest("hex");

test("a live key resolves to its connection", () => {
  const home = homeWith([
    { id: "con_1", pc_hash: hash("pc_live"), pc_hint: "pc_live…", revoked: false },
  ]);

  assert.equal(resolvePc("pc_live", { home })?.connection.id, "con_1");
});

test("revoked keys are tombstones, not matches", () => {
  const home = homeWith([
    { id: "con_1", pc_hash: hash("pc_dead"), revoked: true },
  ]);

  assert.equal(resolvePc("pc_dead", { home }), null);
});

test("a near miss never resolves", () => {
  const home = homeWith([{ id: "con_1", pc_hash: hash("pc_live"), revoked: false }]);

  for (const candidate of ["pc_liv", "pc_livex", "", "nope"]) {
    assert.equal(resolvePc(candidate, { home }), null, candidate);
  }
});

test("case is normalised on both sides", () => {
  const home = homeWith([{ id: "con_1", pc_hash: hash("pc_live"), revoked: false }]);

  assert.equal(resolvePc("PC_LIVE", { home })?.connection.id, "con_1");
});

test("a missing or corrupt store fails closed", () => {
  assert.equal(resolvePc("pc_live", { home: mkdtempSync(join(tmpdir(), "eve-none-")) }), null);

  const home = mkdtempSync(join(tmpdir(), "eve-bad-"));
  writeFileSync(join(home, "connections.json"), "{not json");
  assert.equal(resolvePc("pc_live", { home }), null);
});

test("a request stamps last_used once per window", () => {
  const home = homeWith([{ id: "con_1", pc_hash: hash("pc_live"), revoked: false }]);

  assert.equal(touchConnection("pc_live", { home, now: 1_000_000 }), true);

  const once = JSON.parse(readFileSync(join(home, "connections.json"), "utf8")).connections[0];
  assert.equal(once.last_used, 1000);

  // Inside the throttle: no rewrite.
  assert.equal(touchConnection("pc_live", { home, now: 1_010_000 }), false);

  // Past it: stamped again.
  assert.equal(touchConnection("pc_live", { home, now: 1_100_000 }), true);
  const twice = JSON.parse(readFileSync(join(home, "connections.json"), "utf8")).connections[0];
  assert.equal(twice.last_used, 1100);
});

test("a revoked or unknown key is never stamped", () => {
  const home = homeWith([{ id: "con_1", pc_hash: hash("pc_dead"), revoked: true }]);

  assert.equal(touchConnection("pc_dead", { home, now: 1_000_000 }), false);
  assert.equal(touchConnection("pc_unknown", { home, now: 1_000_000 }), false);
});
