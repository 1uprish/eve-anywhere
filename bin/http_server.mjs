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
import process from "node:process";

const { dispatch, isMethodNotFound } = await import("./lib.mjs");

const PORT = Number(process.env.EVE_HTTP_PORT || 9910);
const BIND = process.env.EVE_HTTP_BIND || "127.0.0.1";

function reply(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(payload));
}

const server = http.createServer(async (req, res) => {
  if (req.method === "POST") {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let msg;
    try {
      msg = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return reply(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    }
    if (!msg || typeof msg !== "object" || !msg.method) {
      return reply(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } });
    }
    if (msg.id === undefined || msg.id === null) {
      // Notification — accepted, nothing owed.
      res.statusCode = 202;
      return res.end();
    }
    try {
      const result = await dispatch(msg);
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
