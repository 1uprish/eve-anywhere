// Read-only view of the account's connections store.
//
// The bridge never mints and never writes: Eve mints (identity/store.py), the
// face only resolves. Same sha256 indexing, same revoked tombstone, same
// fail-closed rule. Read per request so a new door works without a restart.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const digest = (pc) => "sha256:" + createHash("sha256").update(pc).digest("hex");

function storePath(home) {
  const root = home || process.env.HERMES_HOME || join(homedir(), ".hermes");
  return join(root, "connections.json");
}

/** pc → { connection } | null. Exact hash match; revoked is a tombstone. */
export function resolvePc(pc, { home } = {}) {
  const key = String(pc || "").trim().toLowerCase();
  if (!key.startsWith("pc_")) return null;

  const file = storePath(home);
  if (!existsSync(file)) return null;

  let doc;
  try {
    doc = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }

  const target = digest(key);
  const row = (doc?.connections || []).find(
    (candidate) => candidate?.pc_hash === target && !candidate?.revoked,
  );
  return row ? { connection: row } : null;
}
