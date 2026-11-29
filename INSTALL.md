# Install Eve Anywhere — instructions for agents

You are wiring **this** AI host app to the user's Eve agent. Read this whole
file before acting; it is short and every step is exact.

## What installation actually is

Two state changes, nothing more:

1. **Eve's machine** — a peer token + trust record in `$HERMES_HOME/.env`
   (default `~/.hermes/.env`).
2. **The host's machine** — one entry in the host app's MCP config file.

`setup` does both. It is idempotent: re-running it changes nothing that is
already correct, and it never touches keys it does not own.

## Preconditions

- Node.js **18 or newer** on the machine where Eve runs (`node --version`).
- Eve is installed there: `$HERMES_HOME/.env` exists. If the user runs Eve
  under a custom profile, pass `HERMES_HOME` explicitly.
- For a host app on a **different** machine than Eve: stop and read
  [Remote hosts](#remote-hosts-pattern-b) first. The local install only works
  when the host can reach Eve's port on `127.0.0.1`.

## The one command

Run this on the machine where **Eve** runs:

```sh
npx -y github:1uprish/eve-anywhere setup --install <host-id> --verify
```

- `<host-id>` comes from the table below. It is also the peer name Eve sees.
- `--verify` makes the command exit non-zero unless Eve answers **and** the
  config is current. Trust the exit code, not the prose.
- Add `--json` if you want to parse the result.
- Add `--dry-run` first if you want to see what would change.

Then restart **Eve** (the setup prints the command, or pass `--restart`), and
restart the **host app** — a running app keeps its old server list.

> If you are the agent running *inside* the host app being installed, you cannot
> restart yourself. Write the config, then tell the user: "restart me once".

## Host ids

| `--install` | app | config file written | shape |
|---|---|---|---|
| `opencode` | opencode | `~/.config/opencode/opencode.json` (`$XDG_CONFIG_HOME`) | `mcp.<name>` or `mcp.servers.<name>` |
| `claude-desktop` | Claude Desktop | macOS `~/Library/Application Support/Claude/claude_desktop_config.json` · Windows `%APPDATA%\Claude\…` · Linux `~/.config/Claude/…` | `mcpServers` |
| `claude-code` | Claude Code | `~/.claude.json` | `mcpServers` |
| `codex` | Codex CLI | `~/.codex/config.toml` (`$CODEX_HOME`) | `[mcp_servers.eve]` |
| `cursor` | Cursor | `~/.cursor/mcp.json` | `mcpServers` |
| `windsurf` | Windsurf | `~/.codeium/windsurf/mcp_config.json` | `mcpServers` |
| `zed` | Zed | `~/.config/zed/settings.json` (`$XDG_CONFIG_HOME`) | `context_servers` |
| `vscode` | VS Code | macOS `~/Library/Application Support/Code/User/mcp.json` · Windows `%APPDATA%\Code\User\…` · Linux `~/.config/Code/User/…` | `servers` |

Anything else that speaks MCP: use the file it documents and copy the shape from
`claude-desktop` (`command`/`args`/`env` spawning `npx -y github:1uprish/eve-anywhere`).

## Verification contract

`setup --verify` exits:

| code | meaning | what to do |
|---|---|---|
| `0` | Eve answered, config is current | done |
| `1` | Eve unreachable **or** config stale | see failures below |
| `2` | remote host — nothing written | register the URL in the vendor UI |
| `3` | host config is not valid JSON/TOML | fix or move the file; nothing was written |

With `--json`, stdout is one object:

```json
{
  "ok": true,
  "host": "opencode",
  "eve": { "url": "http://127.0.0.1:9900/", "reachable": true, "status": 200, "agent": "…" },
  "config": { "path": "…/opencode.json", "current": true },
  "install": { "path": "…/opencode.json", "changed": true, "restart": "…" },
  "restart": "…",
  "next": ["hermes gateway restart", "…", "call the eve tool from the host"]
}
```

Independent check that Eve is up:

```sh
curl -s http://127.0.0.1:9900/.well-known/agent-card.json
```

## Failures, in order of likelihood

**`no .env at …/.env — is Eve installed on this machine?`**
Wrong machine or wrong profile. Run it where Eve runs, or pass
`HERMES_HOME=/path/to/.hermes`.

**Eve is not answering at `http://127.0.0.1:9900/`**
She is not running or the a2a platform is off. Run `hermes gateway restart`,
then `hermes logs --follow` and look for `✓ a2a connected`. If the port differs,
set `A2A_PORT` in `.env` and `EVE_A2A_URL` when calling setup.

**Eve answers but rejects the token (`401`)**
The host's config carries a token that is no longer in `A2A_PEER_TOKENS`.
Re-run setup (it reuses the existing token) or remove the stale
`<host>:<token>` entry from `.env` and re-run.

**The tool does not appear in the host app**
1. Confirm the file in the table above exists and contains `eve`.
2. Fully quit the app (macOS: ⌘Q — closing the window is not quitting).
3. Host logs: Claude `~/Library/Logs/Claude/mcp*.log`; VS Code → Output → MCP;
   opencode → its MCP panel. A failed spawn usually means `npx` is not on the
   app's `PATH` — replace `"npx"` with the absolute path from `which npx`.

**Two `eve` entries / duplicated tools**
You edited a different shape than the app reads (`mcp.eve` vs
`mcp.servers.eve`). Keep the one already in the file; delete the other.

## Remote hosts (pattern B)

Cloud hosts have no local config file: their connector list lives behind a web
UI and their servers dial out from a datacenter. Nothing can be written for
them; what you do instead is expose the bridge's HTTP face once.

```sh
# 1. the HTTP face, speaking as the cloud host's peer
EVE_A2A_HOST=chatgpt EVE_A2A_TOKEN=<token> npx -y github:1uprish/eve-anywhere-http
# listens on 127.0.0.1:9910 by default (EVE_HTTP_PORT / EVE_HTTP_BIND)

# 2. a public HTTPS address in front of it — either:
tailscale funnel 9910
# …or OpenAI's Secure MCP Tunnel (github.com/openai/tunnel-client), which keeps
# the port private and gives you a tunnel id instead of a URL.
```

Then, in the vendor UI, add a **custom MCP server / connector**:

| host | where | auth |
|---|---|---|
| `chatgpt` | Settings → Connectors / Apps → add custom server | URL + bearer token (web may require OAuth) |
| `claude-web` | Customize → Connectors → add custom connector | URL |
| `muse` | Connectors → custom connector | URL + OAuth sign-in |
| `gemini` | custom app / MCP server | URL |
| `grok` | custom connector | URL |

`setup --install chatgpt` prints this block with the token filled in and exits
`2` — that exit code means "a human step remains", not "it failed".

## Manual fallback

If you cannot run commands, ask the user to paste this into the host app's MCP
config and replace `<token>` with the value after `<host>:` in
`$HERMES_HOME/.env` → `A2A_PEER_TOKENS`:

```json
{
  "mcpServers": {
    "eve": {
      "command": "npx",
      "args": ["-y", "github:1uprish/eve-anywhere"],
      "env": { "EVE_A2A_HOST": "<host>", "EVE_A2A_TOKEN": "<token>" }
    }
  }
}
```

opencode equivalent:

```sh
opencode mcp add eve --global --env EVE_A2A_HOST=<host> -- npx -y github:1uprish/eve-anywhere
```

## Safety rules (do not skip)

- **Never invent a token.** Only `setup` creates one; a hand-made token is a
  door that does not open.
- **Never widen Eve's bind.** `A2A_PORT` stays on localhost unless a tunnel is
  in front of it; the token is the only gate.
- **Do not delete `.env` lines you did not add.** It is the user's secrets file.
- **Report trust grants.** Adding a host to `A2A_HUMAN_PEERS` means Eve treats
  that host as the operator. Say so when you finish; the user should know.
- Re-running is always safe. The pristine pre-Eve copy of any config is kept
  next to it as `<file>.eve-anywhere.bak`.
