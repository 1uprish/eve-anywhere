// Eve Anywhere — host app registry.
//
// One table, one job: for each MCP host app, say WHERE its server list lives
// and HOW to merge the `eve` entry into it. Nothing here talks to Eve; this is
// pure config plumbing so an agent can install the door without reading docs.
//
// Contract for every entry:
//   id       the --install value and the peer label Eve sees
//   title    human name
//   kind     "json" | "toml" | "remote"
//   file()   absolute path to the host's config (json/toml only)
//   merge()  pure: (parsed config, ctx) -> parsed config, untouched keys kept
//   mergeText()  pure: (toml text, ctx) -> text (toml only)
//   restart  what the user/agent must do for the app to notice
//
// Remote hosts have no local file: their connector list lives in a web UI, so
// install prints the URL path instead of writing anything.

import { homedir } from "node:os";
import { join } from "node:path";
import process from "node:process";

export const PKG = "github:1uprish/eve-anywhere"; // → "eve-anywhere" once on npm

const home = homedir();
const xdg = process.env.XDG_CONFIG_HOME || join(home, ".config");
const mac = process.platform === "darwin";
const win = process.platform === "win32";
const appData = process.env.APPDATA || join(home, "AppData", "Roaming");

const isPlainObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);

/** Get-or-create a plain object at `key`, replacing non-objects. */
function map(obj, key) {
  if (!isPlainObject(obj[key])) obj[key] = {};
  return obj[key];
}

function envFor(host, token) {
  const env = { EVE_A2A_HOST: host };
  if (token) env.EVE_A2A_TOKEN = token;
  return env;
}

/** The shape every JSON host understands: spawn npx, talk stdio. */
function stdioEntry(host, token, pkg = PKG) {
  return { command: "npx", args: ["-y", pkg], env: envFor(host, token) };
}

const stdioRestart = (app) =>
  `Quit and reopen ${app} so it re-reads its MCP config (a running app keeps the old server list).`;

export const HOSTS = {
  opencode: {
    title: "opencode",
    kind: "json",
    file: () => join(xdg, "opencode", "opencode.json"),
    // opencode accepts both `mcp.<name>` and `mcp.servers.<name>`; follow
    // whichever the file already uses so we never split one door in two.
    merge(cfg, { host, token, pkg = PKG }) {
      const mcp = map(cfg, "mcp");
      const servers = isPlainObject(mcp.servers) ? mcp.servers : null;
      const entry = {
        type: "local",
        command: ["npx", "-y", pkg],
        environment: envFor(host, token),
        enabled: true,
      };
      if (servers) servers.eve = entry;
      else mcp.eve = entry;
      return cfg;
    },
    restart: "opencode reads config at startup — restart the app (no reinstall needed).",
  },

  "claude-desktop": {
    title: "Claude Desktop",
    kind: "json",
    file: () =>
      mac
        ? join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json")
        : win
          ? join(appData, "Claude", "claude_desktop_config.json")
          : join(xdg, "Claude", "claude_desktop_config.json"),
    merge(cfg, ctx) {
      map(cfg, "mcpServers").eve = stdioEntry(ctx.host, ctx.token, ctx.pkg);
      return cfg;
    },
    restart: stdioRestart("Claude Desktop") + " Check Settings → Developer for the eve server.",
  },

  "claude-code": {
    title: "Claude Code",
    kind: "json",
    file: () => join(home, ".claude.json"),
    merge(cfg, ctx) {
      map(cfg, "mcpServers").eve = stdioEntry(ctx.host, ctx.token, ctx.pkg);
      return cfg;
    },
    restart: "Start a new `claude` session; MCP servers are read at session start.",
  },

  codex: {
    title: "Codex CLI",
    kind: "toml",
    file: () => join(process.env.CODEX_HOME || join(home, ".codex"), "config.toml"),
    mergeText(text, { host, token, pkg = PKG }) {
      const env = [`EVE_A2A_HOST = ${tomlString(host)}`];
      if (token) env.push(`EVE_A2A_TOKEN = ${tomlString(token)}`);
      const block = [
        "[mcp_servers.eve]",
        `command = "npx"`,
        `args = ["-y", ${tomlString(pkg)}]`,
        `env = { ${env.join(", ")} }`,
        "",
      ].join("\n");
      return replaceTomlSection(text, "mcp_servers.eve", block);
    },
    restart: "Start a new `codex` session; MCP servers are read at session start.",
  },

  cursor: {
    title: "Cursor",
    kind: "json",
    file: () => join(home, ".cursor", "mcp.json"),
    merge(cfg, ctx) {
      map(cfg, "mcpServers").eve = stdioEntry(ctx.host, ctx.token, ctx.pkg);
      return cfg;
    },
    restart: stdioRestart("Cursor") + " Servers also appear under Settings → MCP.",
  },

  windsurf: {
    title: "Windsurf",
    kind: "json",
    file: () => join(home, ".codeium", "windsurf", "mcp_config.json"),
    merge(cfg, ctx) {
      map(cfg, "mcpServers").eve = stdioEntry(ctx.host, ctx.token, ctx.pkg);
      return cfg;
    },
    restart: stdioRestart("Windsurf") + " Check Cascade → MCP.",
  },

  zed: {
    title: "Zed",
    kind: "json",
    file: () => join(xdg, "zed", "settings.json"),
    merge(cfg, ctx) {
      // Zed calls them context servers and nests the spawn under `command`.
      map(cfg, "context_servers").eve = {
        source: "custom",
        command: {
          path: "npx",
          args: ["-y", ctx.pkg || PKG],
          env: envFor(ctx.host, ctx.token),
        },
      };
      return cfg;
    },
    restart: "Zed re-reads settings live — the server appears under Agent Panel → Settings → Context Servers.",
  },

  vscode: {
    title: "VS Code",
    kind: "json",
    file: () =>
      mac
        ? join(home, "Library", "Application Support", "Code", "User", "mcp.json")
        : win
          ? join(appData, "Code", "User", "mcp.json")
          : join(xdg, "Code", "User", "mcp.json"),
    merge(cfg, ctx) {
      // VS Code user-scope file uses `servers`, not `mcpServers`.
      map(cfg, "servers").eve = {
        type: "stdio",
        command: "npx",
        args: ["-y", ctx.pkg || PKG],
        env: envFor(ctx.host, ctx.token),
      };
      return cfg;
    },
    restart: "Restart VS Code (or run “MCP: Restart Server”) — check the MCP view for eve.",
  },
};

// Hosts whose connector list lives in a vendor web UI. No file to write: the
// user (or agent) registers the bridge's HTTP face URL + token there.
export const REMOTE_HOSTS = {
  chatgpt: "ChatGPT → Settings → Connectors/Apps → add custom MCP server by URL.",
  "claude-web": "claude.ai → Customize → Connectors → add custom connector by URL.",
  muse: "Muse → Connectors → add a custom connector by URL (OAuth sign-in).",
  gemini: "Gemini → custom app / MCP server by URL.",
  grok: "Grok → custom connector by URL.",
};

export function hostIds() {
  return [...Object.keys(HOSTS), ...Object.keys(REMOTE_HOSTS)];
}

export function lookup(id) {
  if (HOSTS[id]) return { id, ...HOSTS[id] };
  if (REMOTE_HOSTS[id]) return { id, title: id, kind: "remote", note: REMOTE_HOSTS[id] };
  return null;
}

/**
 * Merge the eve entry into a parsed JSON config. Pure: the input is cloned, so
 * callers can diff before/after to know whether a write is needed.
 */
export function mergeJson(hostId, config, ctx) {
  const host = HOSTS[hostId];
  if (!host || host.kind !== "json") throw new Error(`not a JSON host: ${hostId}`);
  const copy = config === undefined ? {} : JSON.parse(JSON.stringify(config));
  return host.merge(copy, { pkg: PKG, ...ctx });
}

/** Merge the eve entry into TOML text. Pure. */
export function mergeToml(hostId, text, ctx) {
  const host = HOSTS[hostId];
  if (!host || host.kind !== "toml") throw new Error(`not a TOML host: ${hostId}`);
  return host.mergeText(text || "", { pkg: PKG, ...ctx });
}

// ── TOML helpers (only what a single table needs) ──────────────────────────

function tomlString(value) {
  return `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** Replace `[table]` … up to the next top-level header, or append it. */
function replaceTomlSection(text, table, block) {
  const lines = text.split("\n");
  const header = `[${table}]`;
  const start = lines.findIndex((line) => line.trim() === header);
  if (start === -1) {
    const trimmed = text.replace(/\s+$/, "");
    return `${trimmed ? `${trimmed}\n\n` : ""}${block}`;
  }
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^\s*\[/.test(lines[i])) {
      end = i;
      break;
    }
  }
  const before = lines.slice(0, start).join("\n").replace(/\s+$/, "");
  const after = lines.slice(end).join("\n");
  return `${before ? `${before}\n\n` : ""}${block}${after ? `\n${after}` : ""}`;
}
