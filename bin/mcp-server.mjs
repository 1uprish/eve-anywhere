#!/usr/bin/env node
// Eve Anywhere — MCP bridge, stdio face (local MCP hosts).
// All shared logic lives in ./lib.mjs; this file only moves frames.

import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

// `npx -y eve-anywhere setup` → run the Eve-side setup instead of serving.
if (process.argv[2] === "setup") {
  await import("./setup.mjs");
  process.exit(0);
}

const { dispatch, isMethodNotFound } = await import("./lib.mjs");

function send(payload) {
  output.write(JSON.stringify(payload) + "\n");
}

const rl = createInterface({ input, crlfDelay: Infinity });
for await (const line of rl) {
  const frame = line.trim();
  if (!frame) continue;
  let msg;
  try {
    msg = JSON.parse(frame);
  } catch {
    continue;
  }
  if (!msg || msg.id === undefined || msg.id === null) continue; // notifications
  try {
    const result = await dispatch(msg);
    send({ jsonrpc: "2.0", id: msg.id, result });
  } catch (err) {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      error: {
        code: isMethodNotFound(err) ? -32601 : -32603,
        message: err.message,
      },
    });
  }
}
