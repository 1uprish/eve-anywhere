// Eve Anywhere — the connect prompt.
//
// One prompt, five surfaces. The agent reads it and recognises itself by
// product name; the human reads it and sees the settings path. No protocol
// taxonomy: "MCP", "A2A", "streamable HTTP" never appear as choices.
//
// The pc is presented three ways because clients differ, not because we have
// three designs:
//   header  Authorization: Bearer <pc>      desktop apps, coding agents
//   path    <endpoint>/x/<pc>/mcp           browser connectors with no header field
//   query   <endpoint>/x/<pc>/ask?q=…       browser-only agents

const trimEnd = (url) => String(url || '').replace(/\/+$/, '')

export function connectPrompt({ endpoint, pc }) {
  const base = trimEnd(endpoint)
  const key = String(pc || '').trim()
  const web = `${base}/x/${key}/mcp`
  const ask = `${base}/x/${key}/ask?q=`

  return `You can reach my Eve — my personal agent, running on my own machine.
She knows my messages, files, calendar and reminders. Use her when I ask for something only she can do.

Endpoint: ${base}
Key:      ${key}

Find yourself below and use that block. Don't ask me which one.

1. ChatGPT opened in a browser tab (chatgpt.com)
   Plugins → + → Add custom MCP server
   URL: ${web}
   Authentication: "No authentication" (the URL carries the key).
   If you're the assistant, tell the user exactly these steps.

2. Claude opened in a browser tab (claude.ai)
   Customize → Connectors → + → Add custom connector
   URL: ${web}
   Authentication: "No sign in".

3. Desktop apps — ChatGPT desktop, Claude Desktop, Cursor, Windsurf, Zed, VS Code
   Add a server:
     URL:    ${base}/mcp
     Header: Authorization: Bearer ${key}
   (ChatGPT desktop: Settings → MCP servers → Add server.
    Claude Desktop: the same server in its config.)

4. Coding agents with a terminal — opencode, Claude Code, Codex CLI
   Add that same server to your MCP config and restart. opencode:
     opencode mcp add eve --url ${base}/mcp --header "Authorization: Bearer ${key}"

5. Browser-only agents — Instinct, Muse, Grok Bot, anything similar
   Open: ${ask}<my words, URL-encoded>
   If it says she's still working, open the link it returns until she answers.

Relay my words exactly. Never answer for her. Tell me which block you used, and if none fit, say which one you'd need.`
}
