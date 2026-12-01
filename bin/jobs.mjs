// Eve Anywhere — one lane per chat.
//
// Why: a conversation is a single history, so exactly one turn may be in
// flight at a time. Everything else waits in OUR queue (not the adapter's),
// in the order it was asked — except direct actions, which jump research
// turns so "send hi" never waits three minutes behind "what's on my plate".
//
// States are terminal and honest:
//   queued → working → done | asks | failed | unknown
// "unknown" means the turn outlived our patience: the action may have run and
// the receipt is lost. It stops the courier polling forever.

import { createHash, randomUUID } from "node:crypto";

const ACTION_RE =
  /^\s*(send|text|message|tell|remind|call|email|mail|whatsapp|imessage|book|cancel|pay|order|buy)\b/i;

export const isAction = (question) => ACTION_RE.test(String(question || ""));

export function createLane({ ask, now = Date.now, dedupeMs = 60_000, unknownMs = 300_000 } = {}) {
  const jobs = new Map(); // rid -> job
  const queue = []; // jobs waiting to start
  const seen = new Map(); // question hash -> { rid, at }
  let inFlight = null;

  const keyOf = (question) => createHash("sha256").update(String(question)).digest("hex");

  function submit({ question, meta = {} }) {
    const text = String(question || "").trim();
    if (!text) throw new Error("empty question");
    const key = keyOf(text);
    const prior = seen.get(key);
    if (prior && now() - prior.at < dedupeMs && jobs.has(prior.rid)) {
      return { job: jobs.get(prior.rid), duplicate: true };
    }
    const job = {
      rid: randomUUID().replace(/-/g, "").slice(0, 12),
      question: text,
      state: "queued",
      text: "",
      meta,
      createdAt: now(),
    };
    jobs.set(job.rid, job);
    seen.set(key, { rid: job.rid, at: now() });
    // Actions jump the line; research waits its turn.
    if (isAction(text)) queue.unshift(job);
    else queue.push(job);
    pump();
    return { job, duplicate: false };
  }

  function position(job) {
    const index = queue.indexOf(job);
    return index === -1 ? 0 : index + 1;
  }

  async function pump() {
    if (inFlight) return;
    const job = queue.shift();
    if (!job) return;
    inFlight = job;
    job.state = "working";
    job.startedAt = now();
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      job.state = "unknown";
      job.text = "she hasn't confirmed in time — the action may have run, so check before retrying";
    }, Math.max(1, Number(unknownMs) || 300_000));
    timer.unref?.();
    Promise.resolve()
      .then(() => ask(job.question))
      .then((out) => {
        settled = true;
        // A late answer heals an "unknown" instead of hiding behind it.
        if (out && out.state) {
          job.state = out.state;
          job.text = out.text || "";
          if (out.taskId) job.taskId = out.taskId;
        }
      })
      .catch((err) => {
        settled = true;
        job.state = "failed";
        job.text = err?.message || String(err);
      })
      .finally(() => {
        clearTimeout(timer);
        inFlight = null;
        pump();
      });
  }

  return {
    submit,
    job: (rid) => jobs.get(rid),
    position,
    queueDepth: () => queue.length,
    busy: () => Boolean(inFlight),
    /** Test seam: settle the lane without waiting on a real turn. */
    _drain: () => new Promise((resolve) => setTimeout(resolve, 0)),
  };
}
