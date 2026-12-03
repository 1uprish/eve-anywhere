// Read-only view of the account's connections store.
//
// The bridge never mints and never writes: Eve mints (identity/store.py), the
// face only resolves. Same sha256 indexing, same revoked tombstone, same
// fail-closed rule. Read per request so a new door works without a restart.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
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
  if (!key) return null;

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

/**
 * Stamp a door's last use. Telemetry only — auth is read-only, and a failed
 * write must never fail the request. Throttled so a chatty host does not
 * rewrite the store on every frame.
 */
export function touchConnection(pc, { home, now = Date.now(), throttleMs = 30_000 } = {}) {
  const key = String(pc || "").trim().toLowerCase();
  if (!key) return false;

  const file = storePath(home);
  if (!existsSync(file)) return false;

  let doc;
  try {
    doc = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return false;
  }

  const target = digest(key);
  const row = (doc?.connections || []).find(
    (candidate) => candidate?.pc_hash === target && !candidate?.revoked,
  );
  if (!row) return false;

  const seconds = Math.floor(now / 1000);
  if (row.last_used && seconds - row.last_used < throttleMs / 1000) return false;
  row.last_used = seconds;

  try {
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(doc, null, 2) + "\n", { mode: 0o600 });
    renameSync(tmp, file);
  } catch {
    return false;
  }
  return true;
}
