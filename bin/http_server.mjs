#!/usr/bin/env node
// Eve Anywhere — MCP bridge, Streamable HTTP face (remote/cloud MCP hosts:
// ChatGPT-class connectors, anything that can't spawn a local process).
//
//   node bin/http_server.mjs        # or: npx -y eve-anywhere-http
//
// Env:
//   EVE_HTTP_PORT   listen port (default 9910)
//   EVE_HTTP_BIND   bind host (default 127.0.0.1 — put a tunnel in front to
//                   expose it; the peer token is the real gate)
//   ...plus the shared EVE_A2A_* / HERMES_HOME env from lib.mjs
//
// Stateless Streamable HTTP: every POST carries one JSON-RPC message and gets
// one `application/json` response (spec-permitted for non-streaming servers).
// GET (server-initiated SSE) is 405; DELETE (session close) is accepted and
// ignored. Put this behind a Tailscale Funnel / OpenAI Secure MCP Tunnel to
// reach it from a cloud host.

import http from "node:http";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import process from "node:process";

import { resolvePc, touchConnection } from "./store.mjs";

const { dispatch, isMethodNotFound, askEve, pollTask, taskOutcome } = await import("./lib.mjs");
const { createLane } = await import("./jobs.mjs");
const { extractKey } = await import("./auth.mjs");

// The mark hosts show for the connector. Served before auth: an icon is not
// a secret, and a host that cannot fetch it falls back to its domain's brand.
const ICON_PNG = readFileSync(new URL("../assets/icon.png", import.meta.url));
const ICON_ICO = readFileSync(new URL("../assets/icon.ico", import.meta.url));
const ICON_ROUTES = {
  "/icon.png": { body: ICON_PNG, type: "image/png" },
  "/icon.ico": { body: ICON_ICO, type: "image/x-icon" },
  "/favicon.ico": { body: ICON_ICO, type: "image/x-icon" },
  "/favicon.png": { body: ICON_PNG, type: "image/png" },
  "/apple-touch-icon.png": { body: ICON_PNG, type: "image/png" },
};

function keyMatches(presented, expected) {
  if (!expected) return false;
  const a = createHash("sha256").update(String(presented || "")).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** Minted doors come from the account store; the env token stays as the
 *  migration path until every existing connection has been rotated. */
function authorizedKey(key) {
  if (resolvePc(key)) {
    try {
      touchConnection(key);
    } catch {
      // telemetry never fails a request
    }
    return true;
  }
  return keyMatches(key, process.env.EVE_WEB_TOKEN || "");
}

// One lane per chat (per link). A conversation is a single history, so exactly
// one turn runs at a time; the rest wait in our queue, in order, and direct
// actions jump ahead of research turns.
const lanes = new Map();
function laneFor(key) {
  if (!lanes.has(key)) {
    lanes.set(
      key,
      createLane({
        ask: (question) =>
          askEve({
            text: question,
            host: process.env.EVE_WEB_HOST || "instinct",
            token: process.env.EVE_WEB_A2A_TOKEN || "",
            session: process.env.EVE_WEB_SESSION || "probe",
          }),
        unknownMs: Number(process.env.EVE_WEB_UNKNOWN_MS || 300_000),
      }),
    );
  }
  return lanes.get(key);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function formatAsk(out) {
  if (out.state === "done") return `Eve says: ${out.text}`;
  if (out.state === "input") return `Eve asks: ${out.text}`;
  if (out.state === "unknown") return `Eve: unconfirmed — ${out.text}`;
  return `Eve could not answer: ${out.text}`;
}

function formatEve(job, lane) {
  if (job.state === "queued") {
    const ahead = lane.position(job);
    return `Eve: queued${ahead > 1 ? ` — ${ahead - 1} ahead of you` : ""}. The answer will appear here:`;
  }
  if (job.state === "working" || job.state === "slow") return "Eve: still working. The answer will appear here:";
  if (job.state === "done") return `Eve says: ${job.text}`;
  if (job.state === "input") return `Eve asks: ${job.text}`;
  if (job.state === "unknown") return `Eve: unconfirmed — ${job.text}`;
  return `Eve could not do that: ${job.text}`;
}

const PORT = Number(process.env.EVE_HTTP_PORT || 9910);
const BIND = process.env.EVE_HTTP_BIND || "127.0.0.1";

function reply(res, statusCode, payload) {
  res.statusCode = statusCode;
  // Plain JSON, always. The spec allows JSON or an SSE stream, and every
  // reported-working claude.ai connector is POST-only JSON; SSE through a
  // proxy adds a buffering failure mode for no benefit at one-shot replies.
  // (Set EVE_HTTP_SSE=1 to opt back in.)
  if (statusCode === 200 && res._wantsSse && process.env.EVE_HTTP_SSE === "1") {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("X-Accel-Buffering", "no");
    res.end(`event: message\ndata: ${JSON.stringify(payload)}\n\n`);
    return;
  }
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(payload));
}

const server = http.createServer(async (req, res) => {
  // One line per request: the only way to tell "their client never reached us"
  // from "it reached us and we answered wrong". Methods only, never bodies.
  const started = Date.now();
  const wantsSse = (req.headers.accept || "").includes("text/event-stream");
  res._wantsSse = wantsSse;
  let rpcMethod = "";
  res.on("finish", () => {
    // The pairing key rides in the path; it must never reach a log line.
    const path = String(req.url || "").replace(/^\/x\/[^/]+\//, "/x/<redacted>/");
    console.error(
      `[http] ${req.method} ${path} ${rpcMethod} -> ${res.statusCode} ${Date.now() - started}ms` +
        ` ua="${(req.headers["user-agent"] || "").slice(0, 60)}"` +
        ` accept="${(req.headers.accept || "").slice(0, 40)}"` +
        ` origin="${req.headers.origin || ""}"`,
    );
  });

  const pathname = new URL(String(req.url || "/"), "http://local").pathname;
  const icon = ICON_ROUTES[pathname];
  if (icon && (req.method === "GET" || req.method === "HEAD")) {
    res.statusCode = 200;
    res.setHeader("Content-Type", icon.type);
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.setHeader("Content-Length", icon.body.length);
    return req.method === "HEAD" ? res.end() : res.end(icon.body);
  }

  if (req.method === "POST") {    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const presented = extractKey({
      url: String(req.url || ""),
      authorization: String(req.headers.authorization || ""),
      query: Object.fromEntries(new URL(String(req.url || "/"), "http://local").searchParams),
    });
    if (!authorizedKey(presented)) {
      return reply(res, 401, { error: "unauthorized" });
    }
    let msg;
    try {
      msg = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return reply(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    }
    if (!msg || typeof msg !== "object" || !msg.method) {
      return reply(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } });
    }
    rpcMethod = String(msg.method);
    if (rpcMethod === "initialize") {
      // Stateless, but a client that insists on a session id must get one back.
      res.setHeader("Mcp-Session-Id", randomUUID());
    }
    if (msg.id === undefined || msg.id === null) {
      // Notification — accepted, nothing owed.
      res.statusCode = 202;
      return res.end();
    }
    try {
      const host = String(req.headers.host || "");
      const forwarded = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim();
      const local = host.startsWith("127.0.0.1") || host.startsWith("localhost") || host.startsWith("[::1]");
      const publicUrl = host ? `${forwarded || (local ? "http" : "https")}://${host}` : "";
      const result = await dispatch(msg, { publicUrl });
      return reply(res, 200, { jsonrpc: "2.0", id: msg.id, result });
    } catch (err) {
      return reply(res, 200, {
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: isMethodNotFound(err) ? -32601 : -32603, message: err.message },
      });
    }
  }
  if (req.method === "GET" || req.method === "DELETE") {
    // Browser-courier door: plain text in the path, plain text back. This is
    // the deliberately dumb face — an agent with a browser only has to open
    // one URL and read the page.
    const ask = String(req.url || "").match(/^\/x\/([^/]+)\/ask(?:\?(.*))?$/);
    if (req.method === "GET" && ask) {
      const [, key, qs] = ask;
      if (!authorizedKey(key)) {
        return reply(res, 401, { error: "unauthorized" });
      }
      const question = (new URLSearchParams(qs || "").get("q") || "").trim();
      if (!question) return reply(res, 400, { error: "q is required" });
      rpcMethod = "web/ask";
      const lane = laneFor(key);
      const { job } = lane.submit({ question });
      // Answer inline when she's quick; otherwise hand back a stable job link
      // so a browser courier can check again without waiting on one request.
      const inlineMs = Number(process.env.EVE_WEB_INLINE_MS || 20000);
      const deadline = Date.now() + inlineMs;
      while (Date.now() < deadline && (job.state === "queued" || job.state === "working")) {
        await sleep(400);
      }
      const host = String(req.headers.host || "");
      const proto =
        req.headers["x-forwarded-proto"] ||
        (host.startsWith("127.0.0.1") || host.startsWith("localhost") ? "http" : "https");
      const base = `${proto}://${host}`;
      const head = formatEve(job, lane);
      const pending = job.state === "queued" || job.state === "working" || job.state === "slow";
      const body = pending ? `${head} ${base}/x/${key}/result?rid=${job.rid}` : head;
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      return res.end(`${body}\n`);
    }
    const result = String(req.url || "").match(/^\/x\/([^/]+)\/result\?rid=([a-z0-9]+)$/);
    if (req.method === "GET" && result) {
      const [, key, rid] = result;
      if (!authorizedKey(key)) {
        return reply(res, 401, { error: "unauthorized" });
      }
      rpcMethod = "web/result";
      const lane = laneFor(key);
      const job = lane.job(rid);
      if (!job) return reply(res, 404, { error: "unknown job" });
      // An "unknown" has a task id behind it. The record outlives the turn, so
      // the next check can still turn it into the real answer.
      if (job.state === "unknown" && job.taskId) {
        try {
          const late = await pollTask(job.taskId, process.env.EVE_WEB_A2A_TOKEN || "", 15_000);
          if (late && late.id) {
            const healed = taskOutcome(late);
            if (healed.state !== "unknown") {
              job.state = healed.state;
              job.text = healed.text;
            }
          }
        } catch {
          // still unknown; the next poll may heal it
        }
      }
      const body = formatEve(job, lane);
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      return res.end(`${body}\n`);
    }
    // Handshake: connect/bye, spoken by Eve herself so the user knows the
    // real her answered, not the bridge. State is in-memory only — the link
    // (token) is the connection; nothing is persisted.
    const hello = String(req.url || "").match(/^\/x\/([^/]+)\/(hello|bye)$/);
    if (req.method === "GET" && hello) {
      const [, key, verb] = hello;
      if (!authorizedKey(key)) {
        return reply(res, 401, { error: "unauthorized" });
      }
      rpcMethod = `web/${verb}`;
      const out = await askEve({
        text:
          verb === "hello"
            ? "A new door just connected: Instinct, over a browser. Say a one-line hello as yourself, under 12 words. No preamble."
            : "That door is disconnecting. Say a short goodbye as yourself, under 10 words. No preamble.",
        host: process.env.EVE_WEB_HOST || "instinct",
        token: process.env.EVE_WEB_A2A_TOKEN || "",
        session: process.env.EVE_WEB_SESSION || "probe",
      });
      const line = formatAsk(out);
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      return res.end(`${line}\n`);
    }
    // No server-initiated streams, no stateful sessions.
    res.statusCode = req.method === "GET" ? 405 : 200;
    return res.end();
  }
  res.statusCode = 405;
  res.end();
});

server.listen(PORT, BIND, () => {
  console.error(`eve-anywhere http: MCP endpoint at http://${BIND}:${PORT}/ (behind a tunnel for remote hosts)`);
});
