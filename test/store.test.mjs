import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { resolvePc } from "../bin/store.mjs";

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
