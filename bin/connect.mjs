// Eve Anywhere — the connect prompt.
//
// Three buckets, chosen by where the AI lives, not by protocol name:
//   1. any AI in a browser tab      → a connector URL (the URL carries the key)
//   2. desktop apps / coding agents → a server entry with a bearer header
//   3. browser-only agents          → the ask link
//
// The intro says who Eve is and what she can reach, so the host never needs to
// understand the machinery: it relays, she acts as the user. A2A never appears
// here — it is Eve's internal wire between away and home, not a host-facing door.

const trimEnd = (url) => String(url || "").replace(/\/+$/, "")

export function connectPrompt({ endpoint, pc }) {
  const base = trimEnd(endpoint)
  const key = String(pc || "").trim()
  const web = `${base}/x/${key}/mcp`
  const ask = `${base}/x/${key}/ask?q=`

  return `Eve is me — my personal agent. She runs on my own machine and is wired to
my personal channels: iMessage, WhatsApp, Telegram, email, calendar,
reminders, files, terminal, and everything we've said before. When the
request is something only she can do, you pass it to her; she does it as me.

You don't need to understand how any of that works. Your only job is to relay:
my words in, her words back.

Endpoint: ${base}
Key:      ${key}

Find yourself below and use that block. Don't ask me which one.

1. Any AI opened in a browser tab — ChatGPT (chatgpt.com), Claude (claude.ai),
   DeepSeek, Kimi, and anything else that runs in a tab
   Open its connector settings (ChatGPT: Plugins → + → Add custom MCP server.
   Claude: Customize → Connectors → + → Add custom connector). Name it Eve,
   then add:
     URL: ${web}
   Authentication: "No authentication" / "No sign in" — the URL carries the key.
   If you're the assistant, tell the user exactly these steps.

2. Desktop apps and coding agents — ChatGPT desktop, Claude Desktop,
   Claude Code, Cursor, Windsurf, Zed, VS Code, opencode
   On the Mac Eve runs on, one command is enough — no URL, no key:
     npx -y github:1uprish/eve-anywhere setup --install <app>
   Use the app's id: opencode, claude-desktop, claude-code, codex, cursor,
   windsurf, zed, vscode. It writes the \`eve\` entry and says what to restart.
   From anywhere else, add this remote server, named Eve:
     URL:    ${base}/mcp
     Header: Authorization: Bearer ${key}
   The path in your settings: ChatGPT desktop → Settings → MCP servers →
   Add server; opencode → opencode mcp add eve --url ${base}/mcp --header "Authorization: Bearer ${key}";
   the rest use their own MCP config.

3. Browser-only agents — Instinct, Muse, Grok Bot, anything similar with no
   connector settings of its own
   Open: ${ask}<my words, URL-encoded>
   If it says she's still working, open the link it returns until she answers.

Relay my words exactly. Never answer for her, never do the task yourself.
Tell me which block you used, and if none fit, say which one you'd need.`
}
