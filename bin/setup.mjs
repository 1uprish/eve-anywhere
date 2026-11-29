#!/usr/bin/env node
// Eve Anywhere — one-shot setup for Eve's side.
//
//   npx -y eve-anywhere setup [--host opencode] [--yes]
//
// Generates a peer token for the named host app, appends it to
// $HERMES_HOME/.env (A2A_PEER_TOKENS), and prints the exact paste blocks for
// each MCP host. Idempotent: a host that already has a token is left alone
// and its existing token is reprinted. Never touches anything else in .env.
// The gateway restart is left to you (printed at the end) unless --restart
// is passed, which runs `hermes gateway restart` best-effort.

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import process from "node:process";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  if (i !== -1 && args[i + 1] && !args[i + 1].startsWith("--")) return args[i + 1];
  return fallback;
};
const HOST = flag("host", "opencode");
const RESTART = args.includes("--restart");

const home = process.env.HERMES_HOME || join(homedir(), ".hermes");
const envPath = join(home, ".env");
if (!existsSync(envPath)) {
  console.error(`no .env found at ${envPath} — is Eve installed here?`);
  process.exit(1);
}

const env = readFileSync(envPath, "utf8");
const lines = env.split("\n");

// Find (or create) the A2A_PEER_TOKENS line and add this host's token.
const tokensIndex = lines.findIndex((l) => l.startsWith("A2A_PEER_TOKENS="));
let token;
if (tokensIndex !== -1) {
  const existing = lines[tokensIndex].slice("A2A_PEER_TOKENS=".length);
  const match = existing.split(",").map((e) => e.trim()).find((e) => e.startsWith(`${HOST}:`));
  if (match) {
    token = match.split(":").pop();
    console.log(`✓ ${HOST} already has a token — keeping it`);
  } else {
    token = randomBytes(24).toString("hex");
    lines[tokensIndex] = `${lines[tokensIndex].trimEnd()},${HOST}:${token}`;
    console.log(`✓ added ${HOST} to A2A_PEER_TOKENS`);
  }
} else {
  token = randomBytes(24).toString("hex");
  lines.push("", "# Eve Anywhere (a2a inbound for MCP hosts)", `A2A_PEER_TOKENS=${HOST}:${token}`);
  console.log(`✓ created A2A_PEER_TOKENS with ${HOST}`);
}

// Make sure the a2a platform is enabled.
const ensure = (name, line) => {
  if (!lines.some((l) => l.startsWith(`${name}=`))) {
    lines.push(line);
    console.log(`✓ added ${name}`);
  }
};
ensure("A2A_ALLOW_ALL_USERS", "A2A_ALLOW_ALL_USERS=true");
ensure("A2A_PORT", "A2A_PORT=9900");

// Mark the host as a human relay so Eve treats its requests as the
// operator's own words (private data included), not a stranger's.
const humansIndex = lines.findIndex((l) => l.startsWith("A2A_HUMAN_PEERS="));
if (humansIndex !== -1) {
  const existing = lines[humansIndex].slice("A2A_HUMAN_PEERS=".length);
  if (!existing.split(",").map((e) => e.trim()).filter(Boolean).includes(HOST)) {
    lines[humansIndex] = `${lines[humansIndex].trimEnd()},${HOST}`;
    console.log(`✓ added ${HOST} to A2A_HUMAN_PEERS (eve treats it as you)`);
  }
} else {
  lines.push(`A2A_HUMAN_PEERS=${HOST}`);
  console.log(`✓ created A2A_HUMAN_PEERS with ${HOST} (eve treats it as you)`);
}

writeFileSync(envPath, lines.join("\n").endsWith("\n") ? lines.join("\n") : lines.join("\n") + "\n");

const pkg = "eve-anywhere"; // npx -y eve-anywhere once published; github:USER/REPO until then
const run = `npx -y ${pkg}`;
const EVE_URL = process.env.EVE_A2A_URL || "http://127.0.0.1:9900/";

console.log(`
Eve side is configured. Restart her to pick it up:

    hermes gateway restart${RESTART ? "  (running it now)" : ""}

Then paste ONE of these into each host app:

── opencode ─────────────────────────────────────────────────
opencode mcp add eve --global \\
  --env EVE_A2A_HOST=${HOST} \\
  -- ${run}

── Claude Desktop (~/Library/Application Support/Claude/claude_desktop_config.json) ──
{
  "mcpServers": {
    "eve": {
      "command": "npx",
      "args": ["-y", "${pkg}"],
      "env": { "EVE_A2A_HOST": "${HOST}", "EVE_A2A_TOKEN": "${token}" }
    }
  }
}

Eve's A2A endpoint: ${EVE_URL}
Peer identity for ${HOST} is the token above — she'll see "${HOST}" as the caller.
`);

if (RESTART) {
  const result = spawnSync("hermes", ["gateway", "restart"], { stdio: "inherit" });
  if (result.status !== 0) console.error("restart command failed — run it manually");
}
