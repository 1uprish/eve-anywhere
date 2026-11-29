#!/usr/bin/env node
// Eve Anywhere — one-shot setup. Installs BOTH sides of the door:
//
//   npx -y github:1uprish/eve-anywhere setup --install opencode --verify
//
//   1. Eve's side  — generate this host's peer token, append it to
//      $HERMES_HOME/.env (A2A_PEER_TOKENS), enable the a2a platform, and mark
//      the host as the operator's relay (A2A_HUMAN_PEERS).
//   2. Host's side — merge the `eve` entry into the host app's MCP config.
//      Idempotent, unrelated keys untouched, pristine copy kept as .bak.
//   3. --verify    — curl Eve's agent card and re-read the config, so an agent
//      gets a machine-checkable done (exit 0) instead of prose.
//
// Exit codes: 0 done · 1 setup error · 2 manual step needed (remote host)
//             3 host config unreadable (nothing written)

import { randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import process from "node:process";

import { ensureVariable, readList, upsertList } from "./env.mjs";
import { PKG, hostIds, lookup, mergeJson, mergeToml } from "./hosts.mjs";

const argv = process.argv.slice(2).filter((a) => a !== "setup");
const has = (name) => argv.includes(`--${name}`);
function value(name) {
  const i = argv.indexOf(`--${name}`);
  if (i === -1) return undefined;
  const next = argv[i + 1];
  return next && !next.startsWith("--") ? next : undefined;
}

if (has("help") || has("h")) {
  console.log(`Eve Anywhere setup

  npx -y ${PKG} setup [--host <label>] [--install [app]] [--verify]

  --host <label>   peer identity Eve sees (default: the --install app, else opencode)
  --install [app]  also write the host app's MCP config (default: --host value)
  --verify         check Eve answers and the config is current; exit 1 if not
  --dry-run        show what would change, write nothing
  --restart        run \`hermes gateway restart\` at the end
  --json           machine-readable summary on stdout

Host apps: ${hostIds().join(", ")}`);
  process.exit(0);
}

const JSON_OUT = has("json");
const DRY_RUN = has("dry-run");
const RESTART = has("restart");
const INSTALL_ARG = has("install") ? value("install") || value("host") || "opencode" : null;
const HOST = (value("host") || INSTALL_ARG || "opencode").trim();

const say = (line) => {
  if (!JSON_OUT) console.log(line);
};
const fail = (message, code = 1, extra = {}) => {
  if (JSON_OUT) {
    console.log(JSON.stringify({ ok: false, error: message, ...extra }, null, 2));
  } else {
    console.error(`✗ ${message}`);
  }
  process.exit(code);
};

// ── Eve's side ─────────────────────────────────────────────────────────────

// Validate the target before touching .env: a typo must not mint a token.
if (INSTALL_ARG && !lookup(INSTALL_ARG)) {
  fail(`unknown host "${INSTALL_ARG}" — supported: ${hostIds().join(", ")}`);
}

const home = process.env.HERMES_HOME || join(homedir(), ".hermes");
const envPath = join(home, ".env");
if (!existsSync(envPath)) {
  fail(`no .env at ${envPath} — is Eve installed on this machine? (set HERMES_HOME if it lives elsewhere)`);
}

const envText = readFileSync(envPath, "utf8");
const lines = envText.split("\n");

let token;
const entries = readList(lines, "A2A_PEER_TOKENS");
const existing = entries.find((e) => e.split(":")[0] === HOST);
let envChanged = false;

if (existing) {
  token = existing.split(":").pop();
  say(`✓ ${HOST} already has a token — keeping it`);
} else {
  token = randomBytes(24).toString("hex");
  envChanged = upsertList(lines, "A2A_PEER_TOKENS", `${HOST}:${token}`, "Eve Anywhere (a2a inbound for MCP hosts)") || envChanged;
  say(`✓ added ${HOST} to A2A_PEER_TOKENS`);
}

envChanged = ensureVariable(lines, "A2A_ALLOW_ALL_USERS", "A2A_ALLOW_ALL_USERS=true") || envChanged;
envChanged = ensureVariable(lines, "A2A_PORT", "A2A_PORT=9900") || envChanged;
envChanged = upsertList(lines, "A2A_HUMAN_PEERS", HOST, "Hosts that relay the operator's own words") || envChanged;

if (envChanged && !DRY_RUN) {
  const out = lines.join("\n");
  writeFileSync(envPath, out.endsWith("\n") ? out : `${out}\n`);
  say(`✓ wrote ${envPath}`);
} else if (envChanged) {
  say(`· would write ${envPath} (dry run)`);
} else {
  say(`✓ ${envPath} already current`);
}

const EVE_URL = process.env.EVE_A2A_URL || "http://127.0.0.1:9900/";

// ── Host's side ────────────────────────────────────────────────────────────

function installHost(id, ctx) {
  const spec = lookup(id);
  if (spec.kind === "remote") {
    return {
      ok: false,
      code: 2,
      manual: true,
      host: id,
      note: spec.note,
      error: `${id} has no local config file — register the HTTP face URL + token in its connector settings.`,
    };
  }

  const file = spec.file();
  const original = existsSync(file) ? readFileSync(file, "utf8") : null;

  if (spec.kind === "json") {
    let parsed;
    try {
      parsed = original && original.trim() ? JSON.parse(original) : {};
    } catch {
      return {
        ok: false,
        code: 3,
        host: id,
        path: file,
        error: `${file} is not valid JSON — fix or move it aside; nothing was written.`,
      };
    }
    const next = mergeJson(id, parsed, { host: ctx.host, token: ctx.token });
    const changed = JSON.stringify(parsed) !== JSON.stringify(next);
    const text = `${JSON.stringify(next, null, 2)}\n`;
    if (changed && !DRY_RUN) {
      mkdirSync(dirname(file), { recursive: true });
      if (original !== null && !existsSync(`${file}.eve-anywhere.bak`)) {
        copyFileSync(file, `${file}.eve-anywhere.bak`);
      }
      writeFileSync(file, text);
    }
    return { ok: true, host: id, path: file, changed, restart: spec.restart, dryRun: DRY_RUN };
  }

  // TOML
  const next = mergeToml(id, original || "", { host: ctx.host, token: ctx.token });
  const changed = next !== (original || "");
  if (changed && !DRY_RUN) {
    mkdirSync(dirname(file), { recursive: true });
    if (original !== null && !existsSync(`${file}.eve-anywhere.bak`)) {
      copyFileSync(file, `${file}.eve-anywhere.bak`);
    }
    writeFileSync(file, next);
  }
  return { ok: true, host: id, path: file, changed, restart: spec.restart, dryRun: DRY_RUN };
}

let installed = null;
if (INSTALL_ARG) {
  installed = installHost(INSTALL_ARG, { host: HOST, token });
  if (!installed.ok) {
    if (installed.manual) {
      say("");
      say(`· ${installed.host}: ${installed.note}`);
      say(`  Start the HTTP face, put a tunnel in front of it, then register the URL:`);
      say(`    EVE_A2A_HOST=${HOST} EVE_A2A_TOKEN=${token} npx -y ${PKG}-http`);
      say(`  (see INSTALL.md → remote hosts)`);
      if (JSON_OUT) {
        console.log(JSON.stringify({ ok: false, manual: true, host: installed.host, token, error: installed.error }, null, 2));
      }
      process.exit(2);
    }
    fail(installed.error, installed.code, installed);
  }
  say(
    installed.changed
      ? `✓ ${installed.host}: ${DRY_RUN ? "would merge" : "merged"} eve → ${installed.path}`
      : `✓ ${installed.host}: eve already configured → ${installed.path}`,
  );
}

// ── Verify ─────────────────────────────────────────────────────────────────

async function checkEve() {
  const cardUrl = new URL(".well-known/agent-card.json", EVE_URL).toString();
  try {
    const res = await fetch(cardUrl, { signal: AbortSignal.timeout(5000) });
    const body = res.ok ? await res.json().catch(() => null) : null;
    return { url: EVE_URL, card: cardUrl, reachable: res.ok, status: res.status, agent: body?.name || null };
  } catch (err) {
    return { url: EVE_URL, card: cardUrl, reachable: false, error: err.message };
  }
}

function checkConfig(id, ctx) {
  const spec = lookup(id);
  if (!spec || spec.kind === "remote") return null;
  const file = spec.file();
  if (!existsSync(file)) return { path: file, current: false, error: "file missing" };
  const text = readFileSync(file, "utf8");
  try {
    if (spec.kind === "json") {
      const parsed = JSON.parse(text);
      const next = mergeJson(id, parsed, { host: ctx.host, token: ctx.token });
      return { path: file, current: JSON.stringify(parsed) === JSON.stringify(next) };
    }
    return { path: file, current: mergeToml(id, text, { host: ctx.host, token: ctx.token }) === text };
  } catch {
    return { path: file, current: false, error: "unreadable" };
  }
}

let eve = null;
let config = null;
if (has("verify")) {
  eve = await checkEve();
  config = INSTALL_ARG ? checkConfig(INSTALL_ARG, { host: HOST, token }) : null;

  if (!JSON_OUT) {
    say("");
    if (eve.reachable) {
      say(`✓ eve answers at ${eve.url} (${eve.agent || "agent card"})`);
    } else {
      say(`✗ eve is not answering at ${eve.url} — ${eve.error || `HTTP ${eve.status}`}`);
      say(`  start her: hermes gateway restart   (or set EVE_A2A_URL for a remote Eve)`);
    }
    if (config) {
      say(config.current ? `✓ config current → ${config.path}` : `✗ config stale → ${config.path} (re-run without --dry-run)`);
    }
  }
}

// ── Summary ────────────────────────────────────────────────────────────────

const ok = (!eve || eve.reachable) && (!config || config.current);

if (JSON_OUT) {
  console.log(JSON.stringify({
    ok,
    host: HOST,
    eve,
    config,
    install: installed ? { host: installed.host, path: installed.path, changed: installed.changed, dryRun: installed.dryRun, restart: installed.restart } : null,
    restart: installed?.restart || "hermes gateway restart",
    next: [
      "hermes gateway restart",
      installed?.restart,
      "call the eve tool from the host",
    ].filter(Boolean),
  }, null, 2));
} else if (!has("verify")) {
  say("");
  say(`Eve side is configured${envChanged ? "" : " (no changes)"}. Restart her to pick it up:`);
  say("");
  say(`    hermes gateway restart${RESTART ? "  (running it now)" : ""}`);
  if (!INSTALL_ARG) {
    say("");
    say(`Then install a host in one command (or paste the block it prints):`);
    say(`    npx -y ${PKG} setup --host ${HOST} --install <app>`);
    say(`    apps: ${hostIds().join(", ")}`);
    say("");
    say(`Eve's A2A endpoint: ${EVE_URL}`);
  } else {
    say("");
    say(`Restart the app so it re-reads its config: ${installed.restart}`);
  }
}

if (RESTART && !DRY_RUN) {
  const result = spawnSync("hermes", ["gateway", "restart"], { stdio: JSON_OUT ? "ignore" : "inherit" });
  if (result.error || result.status !== 0) {
    if (!JSON_OUT) console.error("✗ `hermes gateway restart` failed — run it manually");
    process.exit(1);
  }
}

process.exit(ok ? 0 : 1);
