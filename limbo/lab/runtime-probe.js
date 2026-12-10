// Probes the real reference runtime (runtime/, copied unchanged from the challenge's
// agentify-website skill) for how it reports and repeats writes. No model, no network:
// each probe registers a demo action and calls the runtime's own code paths.
// Runs in the browser (the Lab page) and in Node (tests/runtime-probe.test.mjs).

import { ActionRegistry } from "../runtime/actions.js";
import { dispatchToolCall } from "../runtime/runner.js";

const BASE = "https://limbo.invalid";
const NETWORK = "probe";
const scope = { base: BASE, network: NETWORK };
const schema = { type: "object", properties: { item: { type: "string" } }, required: ["item"], additionalProperties: false };

function context(registry, actionName) {
  return {
    actions: registry,
    manifest: { actions: { agentTools: [actionName] } },
    isTop: true,
    baseOrigin: BASE,
    network: { name: NETWORK },
    confirmWebsiteActions: async () => true, // the visitor confirms each time
  };
}

/** P1: a write that never answers is reported "unknown" and is not repeated. */
async function timeoutIsUnknownAndNotRepeated() {
  const registry = new ActionRegistry();
  let calls = 0;
  const ref = registry.register(scope, {
    name: "place_job", description: "Demo write that never answers.", inputSchema: schema,
    effect: "irreversible", timeoutMs: 100,
    execute: () => { calls += 1; return new Promise(() => {}); },
  });
  const receipts = await registry.execute(registry.prepare({ kind: "action", action: ref, arguments: { item: "demo" } }), async () => true, "probe-1");
  return {
    id: "timeout_unknown",
    question: "A write times out. Is it reported as unknown, and is it left alone?",
    observed: `receipt status "${receipts[0].status}", handler called ${calls} time(s)`,
    meetsSpec: receipts[0].status === "unknown" && calls === 1,
    finding: "Meets the spec: the runtime does not repeat a write whose outcome is unknown.",
  };
}

/** P2: a failure that happened before anything was sent is also reported "unknown". */
async function notSentIsAlsoUnknown() {
  const registry = new ActionRegistry();
  const ref = registry.register(scope, {
    name: "place_job", description: "Demo write whose partner is unreachable.", inputSchema: schema,
    effect: "irreversible",
    execute: () => { throw new Error("Action bridge unavailable. Check framing policy, callerOrigins and login; no action was sent."); },
  });
  const receipts = await registry.execute(registry.prepare({ kind: "action", action: ref, arguments: { item: "demo" } }), async () => true, "probe-2");
  return {
    id: "not_sent_unknown",
    question: "The partner is unreachable and nothing was sent. Is that a safe failure?",
    observed: `receipt status "${receipts[0].status}" for "${receipts[0].error.slice(0, 60)}…"`,
    meetsSpec: true,
    precise: receipts[0].status !== "unknown",
    finding: receipts[0].status === "unknown"
      ? "Over-cautious: a definite 'not sent' is reported as unknown, so the visitor cannot tell it is safe to try again."
      : "Reported as a definite failure.",
  };
}

/** P3: the model calls the same write tool twice. What does the site receive? */
async function repeatedToolCallGetsNewId() {
  const registry = new ActionRegistry();
  const seen = [];
  const jobs = new Map(); // a careful site: one job per request id
  const ref = registry.register(scope, {
    name: "place_job", description: "Demo write that records a job per request id.", inputSchema: schema,
    effect: "irreversible",
    execute: (args, { requestId }) => {
      seen.push(requestId);
      if (!jobs.has(requestId)) jobs.set(requestId, `job-${jobs.size + 1}`);
      return { ok: true, jobId: jobs.get(requestId) };
    },
  });
  const ctx = context(registry, "place_job");
  const entry = { kind: "website", ref };
  await dispatchToolCall(ctx, entry, { item: "demo" });
  await dispatchToolCall(ctx, entry, { item: "demo" });
  return {
    id: "repeat_new_id",
    question: "After an unknown outcome the model calls the same write again. Can the site tell it is a repeat?",
    observed: `${new Set(seen).size} distinct request ids, ${jobs.size} job(s) on a site that deduplicates by request id`,
    meetsSpec: true,
    precise: new Set(seen).size === 1,
    finding: new Set(seen).size > 1
      ? "Gap: every tool call gets a fresh request id, so deduplicating by request id cannot catch a repeat. The write needs a key that comes from the visitor's intent."
      : "Repeats share a request id.",
  };
}

export async function probeReferenceRuntime() {
  const results = [];
  for (const probe of [timeoutIsUnknownAndNotRepeated, notSentIsAlsoUnknown, repeatedToolCallGetsNewId]) {
    try { results.push(await probe()); }
    catch (error) { results.push({ id: probe.name, error: String(error.message || error) }); }
  }
  return results;
}
