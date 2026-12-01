// Contract tests for the per-chat lane: one turn at a time, order preserved,
// actions jump ahead, duplicates collapse, and nothing stays "working" forever.

import assert from "node:assert/strict";
import test from "node:test";

import { createLane, isAction } from "../bin/jobs.mjs";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function controlledAsk() {
  const calls = [];
  const ask = (question) =>
    new Promise((resolve, reject) => {
      calls.push({ question, resolve, reject });
    });
  return { calls, ask };
}

test("one turn in flight; the rest wait in order", async () => {
  const { calls, ask } = controlledAsk();
  let clock = 0;
  const lane = createLane({ ask, now: () => clock });

  lane.submit({ question: "question one" }); // research → tail
  lane.submit({ question: "question two" }); // research → tail
  await tick();

  assert.equal(calls.length, 1, "only one turn starts");
  assert.equal(calls[0].question, "question one");
  assert.equal(lane.queueDepth(), 1);

  calls[0].resolve({ state: "done", text: "one" });
  await tick();
  assert.equal(calls.length, 2, "the next turn starts after the first settles");
  assert.equal(calls[1].question, "question two");
});

test("a direct action jumps queued research", async () => {
  const { calls, ask } = controlledAsk();
  const lane = createLane({ ask, now: () => 0 });

  lane.submit({ question: "what's on my plate" });
  await tick();
  lane.submit({ question: "research something else" });
  const { job: action } = lane.submit({ question: "send Annie hi on WhatsApp" });

  calls[0].resolve({ state: "done", text: "plate" });
  await tick();

  assert.equal(calls[1].question, "send Annie hi on WhatsApp");
  assert.equal(action.state, "working");
});

test("identical questions inside the window share one job", async () => {
  const { ask } = controlledAsk();
  const lane = createLane({ ask, now: () => 1_000 });

  const first = lane.submit({ question: "send Annie hi" });
  const second = lane.submit({ question: "send Annie hi" });

  assert.equal(second.duplicate, true);
  assert.equal(second.job.rid, first.job.rid);
});

test("the same question after the window is a new job", async () => {
  const { ask } = controlledAsk();
  let clock = 0;
  const lane = createLane({ ask, now: () => clock });
  const first = lane.submit({ question: "what's on my plate" });
  clock = 120_000;
  const second = lane.submit({ question: "what's on my plate" });
  assert.notEqual(second.job.rid, first.job.rid);
});

test("a turn that never settles becomes unknown, not working forever", async () => {
  const { ask } = controlledAsk();
  const lane = createLane({ ask, now: () => 0, unknownMs: 5 });
  const { job } = lane.submit({ question: "send Annie hi" });
  await tick();
  assert.equal(job.state, "working");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(job.state, "unknown");
  assert.match(job.text, /check before retrying/i);
});

test("a late answer heals an unknown", async () => {
  const { calls, ask } = controlledAsk();
  const lane = createLane({ ask, now: () => 0, unknownMs: 5 });
  const { job } = lane.submit({ question: "send Annie hi" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(job.state, "unknown");
  calls[0].resolve({ state: "done", text: "sent" });
  await tick();
  assert.equal(job.state, "done");
  assert.equal(job.text, "sent");
});

test("a failure frees the lane for the next job", async () => {
  const { calls, ask } = controlledAsk();
  const lane = createLane({ ask, now: () => 0 });
  const first = lane.submit({ question: "first" });
  lane.submit({ question: "second" });
  await tick();
  calls[0].reject(new Error("boom"));
  await tick();
  assert.equal(first.job.state, "failed");
  assert.equal(calls.length, 2);
});

test("actions are recognised by their verb, not a magic word", () => {
  for (const q of ["send Annie hi", "text mom", "remind me at 9", "whatsapp Aarav", "book a table"]) {
    assert.equal(isAction(q), true, q);
  }
  for (const q of ["what's on my plate", "summarize my inbox", "who is Annie"]) {
    assert.equal(isAction(q), false, q);
  }
});
