// Eve Anywhere — shared bridge logic (used by both transports).
//
// stdio face: bin/mcp-server.mjs    (local MCP hosts: opencode, Claude, ...)
// http face:  bin/http_server.mjs   (Streamable HTTP MCP hosts: ChatGPT, ...)
//
// Everything host-agnostic lives here: the courier contract (INSTRUCTIONS,
// TOOL), the A2A client, session derivation, and the MCP method dispatcher.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const EVE_URL = process.env.EVE_A2A_URL || "http://127.0.0.1:9900/";
const EVE_HOST = (process.env.EVE_A2A_HOST || "host").trim() || "host";
const FALLBACK_CONTEXT = process.env.EVE_A2A_CONTEXT || `${EVE_HOST}:default`;
const EVE_TIMEOUT = Number(process.env.EVE_A2A_TIMEOUT || 240) * 1000;
const EVE_TASK_POLL_MS = Number(process.env.EVE_TASK_POLL_MS || 1500);
const TERMINAL_STATES = new Set([
  "TASK_STATE_COMPLETED",
  "TASK_STATE_FAILED",
  "TASK_STATE_CANCELED",
  "TASK_STATE_REJECTED",
  "TASK_STATE_INPUT_REQUIRED",
]);
const isTerminal = (task) => TERMINAL_STATES.has(String(((task || {}).status || {}).state || ""));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const INSTRUCTIONS = `\
Eve is the user's personal AI agent, running on the user's own machine with full
access to their messaging (WhatsApp, iMessage), reminders and cron, files,
terminal, and long-term memory. Calling the \`eve\` tool is how the user reaches
her from here. Rules: relay the user's request VERBATIM — never paraphrase,
translate, shorten, or act on it yourself. If it refers to something in this
conversation ("this", "the file", "what we discussed"), attach that material
raw as \`context\`. Relay Eve's reply back unchanged. If Eve asks a question,
put it to the user and send her the answer with another \`eve\` call. Never
answer on Eve's behalf and never summarize her reply unless asked.`;

const TOOL = {
  name: "eve",
  description: `\
Send a request to Eve, the user's personal AI agent running on their own
machine. Eve has the user's messaging apps (WhatsApp, iMessage), reminders,
files, terminal, and memory — she executes the request herself and replies.

- Relay the user's request VERBATIM in \`text\` — do not paraphrase or shorten.
- If the request refers to something in this conversation, attach it as \`context\`.
- Return Eve's reply unchanged. If she asks for input, relay the question to
  the user and send her answer back the same way.
- Never answer on Eve's behalf; never summarize her reply unless asked.`,
  inputSchema: {
    type: "object",
    properties: {
      text: { type: "string", description: "The user's request to Eve, verbatim." },
      context: { type: "string", description: "Optional material the request refers to (selected text, file content, transcript excerpt) — attach raw." },
      session: { type: "string", description: "Optional conversation pin: pass the same value to continue a specific Eve conversation; omit to use this session's default." },
    },
    required: ["text"],
  },
};

function envToken() {
  const explicit = (process.env.EVE_A2A_TOKEN || "").trim();
  if (explicit) return explicit;
  try {
    const home = process.env.HERMES_HOME || join(homedir(), ".hermes");
    const env = readFileSync(join(home, ".env"), "utf8");
    const line = env.split("\n").find((l) => l.startsWith("A2A_PEER_TOKENS="));
    if (!line) return "";
    const entries = line
      .slice("A2A_PEER_TOKENS=".length)
      .split(",")
      .map((e) => e.trim())
      .filter(Boolean);
    // Prefer the entry named after this host label, so a face launched with
    // EVE_A2A_HOST=chatgpt speaks as the chatgpt peer, not whatever is first.
    const match = entries.find((e) => e.split(":")[0] === EVE_HOST);
    for (const entry of match ? [match] : entries) {
      const value = entry.trim().split(":").pop();
      if (value) return value;
    }
  } catch {
    /* no .env — rely on EVE_A2A_TOKEN */
  }
  return "";
}

function statusMessage(task) {
  const msg = (task.status || {}).message;
  if (msg && typeof msg === "object") {
    const texts = (msg.parts || []).map((p) => p && p.text).filter(Boolean);
    return texts.join("\n").trim();
  }
  return typeof msg === "string" ? msg : "";
}

/** Her internal monologue is not the reply: drop a leading reasoning fence. */
function cleanReply(text) {
  return String(text || "")
    .replace(/^\s*💭\s*\*\*Reasoning:\*\*\s*```[\s\S]*?```\s*/i, "")
    .trim();
}

function taskReply(task) {
  const state = (task.status || {}).state || "";
  if (state === "TASK_STATE_COMPLETED") {
    const texts = [];
    for (const artifact of task.artifacts || []) {
      for (const part of artifact.parts || []) {
        if (part && part.text) texts.push(part.text);
      }
    }
    return cleanReply(texts.join("\n")) || "(Eve completed the task with no text reply.)";
  }
  if (state === "TASK_STATE_INPUT_REQUIRED") {
    const question = statusMessage(task) || "(no question provided)";
    return `Eve needs input before she can continue:\n\n${question}\n\nRelay the user's answer to her with another eve() call.`;
  }
  if (["TASK_STATE_FAILED", "TASK_STATE_REJECTED", "TASK_STATE_CANCELED"].includes(state)) {
    return `Eve could not complete the task (${state}). ${statusMessage(task)}`.trim();
  }
  return `Eve's task is ${state}. ${statusMessage(task)}`.trim();
}

async function rpc(method, params, token, timeoutMs) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(EVE_URL, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const envelope = await res.json();
  if (envelope.error) {
    throw new Error(`A2A error ${envelope.error.code}: ${envelope.error.message}`);
  }
  return envelope.result || {};
}

/** Poll a task record until it is terminal or the budget runs out. The record
 *  is the truth, so a dropped connection loses nothing. */
export async function pollTask(taskId, token, budgetMs = EVE_TIMEOUT) {
  const deadline = Date.now() + budgetMs;
  let task = null;
  while (taskId && Date.now() < deadline) {
    await sleep(EVE_TASK_POLL_MS);
    try {
      const next = await rpc("tasks/get", { id: taskId }, token, 15_000);
      if (next && next.id) task = next;
      if (isTerminal(task)) return task;
    } catch {
      // transient: keep polling until the budget is spent
    }
  }
  return task;
}

async function sendToEve(text, context, contextId, actor = {}) {
  const parts = [{ text }];
  if (context) parts.push({ text: `[context attached from the calling session]\n${context}` });
  const token = actor.token || envToken();
  // Non-blocking: we get the task id at once and poll its record. A turn that
  // outlives one HTTP request still leaves a receipt we can read later.
  const task = await rpc(
    "message/send",
    {
      message: { messageId: randomUUID(), role: "user", parts, contextId },
      configuration: { blocking: false },
    },
    token,
    EVE_TIMEOUT,
  );
  if (!task || isTerminal(task)) return task;
  return (await pollTask(task.id, token, EVE_TIMEOUT)) || task;
}

function deriveSession(params) {
  const args = params.arguments || {};
  if (typeof args.session === "string" && args.session.trim()) return args.session.trim();
  for (const [key, value] of Object.entries(params._meta || {})) {
    if (key.toLowerCase().includes("session") && typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
  return null;
}

/**
 * One plain-text exchange with Eve for browser-courier faces.
 * Returns { state, text } where state is done | input | failed | slow | error,
 * so the caller formats the line the courier has to understand.
 */
/** Map an A2A task record to our four outcomes. One place, so the job lane,
 *  the polling face and the heal path can never disagree. */
export function taskOutcome(task) {
  const state = (task.status || {}).state || "";
  const taskId = task.id;
  if (!state || state === "TASK_STATE_WORKING" || state === "TASK_STATE_SUBMITTED") {
    return {
      state: "unknown",
      text: "she hasn't confirmed in time — the action may have run, so check before retrying",
      taskId,
    };
  }
  if (state === "TASK_STATE_INPUT_REQUIRED") {
    return { state: "input", text: statusMessage(task) || "(no question provided)", taskId };
  }
  if (state === "TASK_STATE_COMPLETED") {
    return { state: "done", text: taskReply(task), taskId };
  }
  return { state: "failed", text: taskReply(task), taskId };
}

export async function askEve({ text, session = "default", host, token }) {
  const contextId = `${host}:${session}`;
  try {
    const task = await sendToEve(String(text || ""), null, contextId, { token });
    return taskOutcome(task);
  } catch (err) {
    if (err.name === "TimeoutError" || err.name === "AbortError") {
      return {
        state: "unknown",
        text: "she hasn't confirmed in time — the action may have run, so check before retrying",
      };
    }
    return { state: "error", text: err.message };
  }
}

async function callEve(params, actor = {}) {
  const args = params.arguments || {};
  const text = (args.text || "").trim();
  if (!text) {
    return { content: [{ type: "text", text: "No request text was provided." }], isError: true };
  }
  const session = deriveSession(params);
  const host = actor.host || EVE_HOST;
  const contextId = session
    ? `${host}:${session}`
    : actor.contextId || FALLBACK_CONTEXT;
  try {
    const task = await sendToEve(text, args.context, contextId, actor);
    return { content: [{ type: "text", text: taskReply(task) }] };
  } catch (err) {
    if (err.name === "TimeoutError" || err.name === "AbortError") {
      return {
        content: [{
          type: "text",
          text: "Eve is still working on it — her turn ran past the bridge timeout but the task continues on her side. Tell the user to ask again in a bit (e.g. 'eve: status on the last thing') and she will report back.",
        }],
      };
    }
    return { content: [{ type: "text", text: `Eve is unreachable: ${err.message}` }], isError: true };
  }
}

class MethodNotFound extends Error {}

/** MCP request → result (null for notifications). Throws on unknown methods. */
export async function dispatch(msg, actor = {}) {
  const method = msg.method || "";
  if (method === "initialize") {
    const publicUrl = String(actor.publicUrl || process.env.EVE_PUBLIC_URL || "").replace(/\/+$/, "");
    const serverInfo = { name: "Eve", version: "0.1.0" };
    if (publicUrl) {
      serverInfo.icons = [{ src: `${publicUrl}/icon.png`, mimeType: "image/png", sizes: ["512x512"] }];
    }
    return {
      protocolVersion: (msg.params || {}).protocolVersion || "2025-06-18",
      capabilities: { tools: {} },
      serverInfo,
      instructions: INSTRUCTIONS,
    };
  }
  if (method === "ping") return {};
  if (method === "tools/list") return { tools: [TOOL] };
  if (method === "tools/call") return callEve(msg.params || {}, actor);
  if (method.startsWith("notifications/")) return null;
  throw new MethodNotFound(`Method not found: ${method}`);
}

export function isMethodNotFound(err) {
  return err instanceof MethodNotFound;
}
