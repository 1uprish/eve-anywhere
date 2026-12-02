import assert from "node:assert/strict";
import test from "node:test";

import { extractKey } from "../bin/auth.mjs";

test("the path form wins: browser connectors have no header field", () => {
  assert.equal(extractKey({ url: "/x/pc_abc/mcp" }), "pc_abc");
  assert.equal(extractKey({ url: "/x/pc_abc/ask?q=hi" }), "pc_abc");
});

test("the header form is read for desktop apps and coding agents", () => {
  assert.equal(extractKey({ url: "/mcp", authorization: "Bearer pc_hdr" }), "pc_hdr");
  assert.equal(extractKey({ url: "/mcp", authorization: "bearer pc_lower" }), "pc_lower");
});

test("the query form is the last resort", () => {
  assert.equal(extractKey({ url: "/mcp?k=pc_q" }), "pc_q");
  assert.equal(extractKey({ url: "/mcp", query: { k: "pc_q2" } }), "pc_q2");
});

test("nothing presented means no key, not a default", () => {
  assert.equal(extractKey({ url: "/mcp" }), null);
  assert.equal(extractKey({ url: "/mcp", authorization: "Basic abc" }), null);
  assert.equal(extractKey({ url: "/mcp", query: { k: "   " } }), null);
});
