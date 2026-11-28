# Eve Anywhere

Talk to **Eve** — your personal agent — from *any* AI host: opencode, Claude,
ChatGPT, anything that speaks MCP. One tool: `eve(text, context?)`.

```
you ──"/eve send this to Sarah"──► host LLM (opencode / Claude / ChatGPT)
                                     │ its one extra tool: eve(text, context?)
                                     │ the tool call IS the message
                                     ▼
                     Eve's A2A endpoint (already in the gateway, config-only)
                                     │  contextId = <host>:<host-session>
                                     ▼
                     Eve's live agent loop — full power: WhatsApp, iMessage,
                     cron/reminders, files, terminal, long-term memory
                                     │
                                     ▼
                     Eve's reply ──► back to the host ──► spoken to you
```

## Install (the easy way)

Two copy-pastes total, if you can run `node` (18+). From the repo's GitHub
slug (`github:1uprish/eve-anywhere`) — or plain `eve-anywhere` once published
to npm:

**1. once, on the machine where Eve runs:**

```sh
npx -y github:1uprish/eve-anywhere setup --host opencode
hermes gateway restart
```

That generates the peer token, writes Eve's `.env`, and prints the exact
paste block for each host app. Idempotent — safe to re-run.

**2. into each host app, paste the block it printed.** opencode:

```sh
opencode mcp add eve --global \
  --env EVE_A2A_HOST=opencode \
  -- npx -y github:1uprish/eve-anywhere
```

Claude Desktop gets the same thing as a JSON block (below). Done — the tool
appears as `eve`. No cloning, no paths, no Python.

`bin/mcp-server.mjs` is the npx entry (zero deps); `mcp_server.py` is the
same bridge in stdlib Python for host setups that prefer it.

## The design (why it's this shape)

- **Relay, not dispatcher.** The bridge carries text, nothing else. No
  capability mapping, no per-action tools that age. If Eve can't understand a
  request she just replies that — the host LLM reads it, clarifies with you,
  relays again. Two LLMs, self-healing across a wire.
- **State asymmetry.** The host model is stateless; Eve is the state. Nothing
  is synced or mirrored — the host is a courier, Eve is the database.
- **One conversation per host session.** The bridge derives a contextId
  host-agnostically: the optional `session` tool argument, else any
  `tools/call` `_meta` value whose key contains "session" (opencode sends
  `ai.opencode/sessionID`), else `<EVE_A2A_HOST>:default`. Each host app sets
  its own `EVE_A2A_HOST`, so conversations never collide across apps.
- **Full power, one gate.** The bearer token *is* you talking to Eve.
  Eve's a2a adapter adds injection filters, rate limits, an audit log
  (`~/.hermes/a2a_audit.jsonl`) and an anti-ping-pong cap on top.

## Activation — how you "call" Eve

**Every host, zero config (natural language):** the `eve` tool and its
courier contract sit in the model's context from session start, so any of
these fire it: `/eve send this to Sarah`, `eve, remind me at 9`, `ask eve
what's on my plate today`. No magic word — the model recognizes the intent
and relays.

**opencode (a real `/eve` command):** copy `hosts/opencode-command.md` to
`~/.config/opencode/commands/eve.md`. `/eve <request>` then deterministically
injects the relay prompt — the model's only job is to pass it through. Files
in that directory auto-reload, no restart.

## Eve side (once, per machine)

The A2A platform ships with the agent — enabling it is config only:

```sh
cat >> ~/.hermes/.env <<'EOF'
A2A_PEER_TOKENS=opencode:<random-token>,claude:<another-token>
A2A_ALLOW_ALL_USERS=true
A2A_PORT=9900
EOF
hermes gateway restart
curl -s http://127.0.0.1:9900/.well-known/agent-card.json   # should answer
```

No token ⇒ localhost-only bind. One token per host app so Eve knows who's
calling; add more as you wire more hosts. To expose Eve beyond this machine
(e.g. for ChatGPT's cloud), put a Tailscale Funnel in front of the port and
give the funnel URL + token to the remote host — never widen the bind
otherwise.

## Host side

The bridge (`mcp_server.py`) is stdlib-only Python — no dependencies. Give
each host app its own `EVE_A2A_HOST` label and, optionally, its own token
environment.

### opencode

```sh
opencode mcp add eve --global \
  --env EVE_A2A_HOST=opencode \
  -- python3 /path/to/eve-anywhere/mcp_server.py
```

The token is read from `~/.hermes/.env` automatically, so it lives in exactly
one place. With `--global`, every project gets the tool; opencode passes the
session id per call, so each session maps to its own Eve conversation.

### Claude Desktop (2 minutes, same machine)

Claude Desktop runs MCP servers as local processes, so it reaches
`http://127.0.0.1:9900/` directly — no tunnel, no extra token handling.

1. Add a token for the new peer in `~/.hermes/.env`:
   `A2A_PEER_TOKENS=opencode:tok_a,claude:tok_b` → `hermes gateway restart`
2. Claude menu bar → Settings → Developer → **Edit Config**, which opens
   `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "eve": {
      "command": "python3",
      "args": ["/path/to/eve-anywhere/mcp_server.py"],
      "env": { "EVE_A2A_HOST": "claude", "EVE_A2A_TOKEN": "tok_b" }
    }
  }
}
```

3. Fully quit and restart Claude, then check the tools icon (bottom-left →
   Connectors) for `eve`. Not showing? Logs: `tail -f ~/Library/Logs/Claude/mcp*.log`.

Claude Code (CLI) equivalent: `claude mcp add eve --env EVE_A2A_HOST=claude
--env EVE_A2A_TOKEN=tok_b -- python3 /path/to/eve-anywhere/mcp_server.py`.

### ChatGPT (remote — needs the HTTP face + a reachability path)

OpenAI connects to MCP servers **over Streamable HTTP from OpenAI's servers**,
so a local stdio bridge is not enough. Two documented paths:

1. **Remote MCP + public URL** — run the HTTP face of the bridge
   (`npx -y eve-anywhere-http`, Streamable HTTP, same dispatcher) behind a
   Tailscale Funnel, then register it in ChatGPT (Settings → Connectors /
   Apps) or via the Responses API `mcp` tool with `server_url` +
   `authorization` (the `chatgpt` peer token). Launch it with
   `EVE_A2A_HOST=chatgpt` so it speaks as the `chatgpt` peer and keys
   conversations as `chatgpt:<session>`.
2. **Secure MCP Tunnel (no public exposure)** — OpenAI's `tunnel-client`
   (github.com/openai/tunnel-client) connects a private MCP server to
   supported OpenAI products without putting it on the internet. Point the
   tunnel at the bridge's HTTP face and pass its `tunnel_id` instead of a
   `server_url`.

Both paths use `bin/http_server.mjs`: the same JSON-RPC dispatcher served
over Streamable HTTP instead of stdio, localhost-bound by default
(`EVE_HTTP_BIND`/`EVE_HTTP_PORT`). Tool, contract, and identity model are
unchanged.

### Anywhere else

Any MCP client works — the wire is the same. stdio hosts (Cursor, Zed,
Windsurf, VS Code, ...): point them at `python3 mcp_server.py` with the env
block from above, giving each one its own `EVE_A2A_HOST` label (+ token).
HTTP-only hosts: same as the ChatGPT path. Hosts with no tool system at all:
the fallback sketch is an OS-level watcher (select text, hotkey, relay).

## Behavior notes

- **Long tasks.** The HTTP call waits (default 240s, `EVE_A2A_TIMEOUT`). Past
  the timeout Eve's task keeps running server-side; the bridge tells the host
  she's still working, and you ask her for the result ("eve: status on the
  last thing") — the conversation is the job handle.
- **Clarifications.** Eve replies `[INPUT_REQUIRED]` → the bridge returns
  "Eve needs input: <question>" → the host relays your answer with another
  `eve()` call in the same context.
- **Context.** The courier contract lives in the tool description: relay the
  request **verbatim**, attach whatever "this" refers to, return Eve's reply
  unchanged. The host model is a courier, not an interpreter.
