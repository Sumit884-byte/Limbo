// Caller policies: how the calling site behaves when a write to a partner goes wrong.
//
// Each caller has start(env) and resume(env). start runs from the visitor's request;
// resume runs after a page reload, with only what the caller saved in env.storage.
// Both return the caller's final belief about the write:
//   {belief: "committed" | "failed" | "unknown", note}
// or {reload: true} when the page went away mid-write.

import { capabilities } from "./contract.js";
import { fnv } from "./world.js";

let uuidCounter = 0;
/** A fresh request id per tool call, like the reference runtime's crypto.randomUUID(). */
function freshRequestId(env) {
  uuidCounter += 1;
  return `req-${fnv(`${env.seed}:${uuidCounter}`)}`;
}
export function resetRequestIds() { uuidCounter = 0; }

/**
 * Naive caller: treats any failure as "try again" and resends at once with a new
 * request id, without asking. After a reload it has no record, so the visitor asks again.
 */
export const naive = {
  id: "naive",
  label: "Naive retry",
  summary: "Retries any failed write once, at once, without asking.",
  start(env) {
    env.consent("place delivery job");
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = env.channel.send({ requestId: freshRequestId(env), item: env.intent.item });
      if (result.kind === "reload") return { reload: true };
      if (result.kind === "reply") return { belief: "committed", note: `Receipt ${result.receipt.jobId}.` };
      env.trace.add(env.clock, "caller", "retry", { reason: result.kind });
    }
    return { belief: "failed", note: "Gave up after a retry." };
  },
  resume(env) {
    env.trace.add(env.clock, "visitor", "asks_again", { reason: "no confirmation on screen" });
    return naive.start(env);
  },
};

/**
 * Reference runtime caller: models the agentify-website runtime (actions.js, runner.js).
 * Any thrown error or timeout becomes an "unknown" receipt and the runtime never repeats
 * the write itself. Each tool call gets a new random request id. Whether the write is
 * repeated depends on the model: `eager` calls the tool again after "unknown" (the
 * visitor confirms again), `cautious` stops and reports.
 */
export function reference(model = "eager") {
  return {
    id: `reference_${model}`,
    label: model === "eager" ? "Reference runtime + eager model" : "Reference runtime + cautious model",
    summary: model === "eager"
      ? "Spec-compliant runtime; the model calls the tool again after an unknown receipt."
      : "Spec-compliant runtime; the model stops after an unknown receipt.",
    start(env) {
      const calls = model === "eager" ? 2 : 1;
      for (let call = 0; call < calls; call++) {
        env.consent("place delivery job"); // irreversible: the runtime asks every call
        const result = env.channel.send({ requestId: freshRequestId(env), item: env.intent.item });
        if (result.kind === "reload") return { reload: true };
        if (result.kind === "reply") return { belief: "committed", note: `Receipt ${result.receipt.jobId}.` };
        // actions.js: every error, including one raised before sending, is "unknown".
        env.trace.add(env.clock, "runtime", "receipt_unknown", { cause: result.kind });
        if (call + 1 < calls) env.trace.add(env.clock, "model", "calls_tool_again");
      }
      return { belief: "unknown", note: "Runtime reported an unknown outcome." };
    },
    resume(env) {
      // The runtime is tab-scoped: the receipt and trace are gone after a reload.
      env.trace.add(env.clock, "visitor", "asks_again", { reason: "no confirmation on screen" });
      return this.start(env);
    },
  };
}

/**
 * Limbo protocol caller:
 *  0. Read the partner's recovery contract and rely only on what it declares.
 *  1. At consent, derive a stable operation key from the intent and the consent, and
 *     save a checkpoint before sending (survives a reload).
 *  2. Before sending, check the partner's digest still matches the consented one;
 *     if not, fail closed and ask again.
 *  3. Send with the operation key as the idempotency key.
 *  4. A failure before sending is "failed" (safe), not "unknown".
 *  5. On a timeout, never resend blind: look the key up. Found means committed. Not
 *     found means resend with the SAME key only if the partner deduplicates; otherwise
 *     stay "unknown" and tell the visitor.
 */
export const limbo = {
  id: "limbo",
  label: "Limbo protocol",
  summary: "Stable operation key, saved checkpoint, status check before any resend.",
  start(env) {
    // Learn what the partner promises before asking the visitor, so the plan is honest.
    const contract = env.channel.contract();
    const caps = capabilities(contract, "place_job");
    const consent = env.consent("place delivery job");
    const opKey = `op-${fnv(`${env.intent.id}:${consent.id}`)}`;
    // Keep the digest the visitor approved, not whatever the partner publishes later.
    env.storage.checkpoint = { opKey, state: "planned", digest: consent.digest, item: env.intent.item, caps };
    env.trace.add(env.clock, "caller", "checkpoint", { opKey, state: "planned" });
    return this.send(env);
  },
  send(env) {
    const cp = env.storage.checkpoint;
    if (env.digest() !== cp.digest) {
      env.trace.add(env.clock, "caller", "digest_changed", { consented: cp.digest, now: env.digest() });
      env.consent("place delivery job (partner changed)");
      cp.digest = env.digest();
    }
    cp.state = "sent";
    const result = env.channel.send({ requestId: freshRequestId(env), idempotencyKey: cp.opKey, item: cp.item });
    if (result.kind === "reload") return { reload: true };
    if (result.kind === "reply") {
      cp.state = "committed";
      return { belief: "committed", note: `Receipt ${result.receipt.jobId}.` };
    }
    if (result.kind === "not_sent") {
      cp.state = "failed_safe";
      env.trace.add(env.clock, "caller", "failed_safe", { reason: result.reason });
      return { belief: "failed", note: "Nothing was sent; safe to try again." };
    }
    cp.state = "unknown";
    env.trace.add(env.clock, "caller", "unknown", { opKey: cp.opKey });
    return this.reconcile(env);
  },
  reconcile(env) {
    const cp = env.storage.checkpoint;
    // Rely only on what the partner's recovery contract declares.
    if (!cp.caps.statusAction) {
      return { belief: "unknown", note: "Partner declares no status lookup; the visitor is told to check before trying again." };
    }
    const status = env.channel.status(cp.opKey);
    if (status.found) {
      cp.state = "reconciled";
      return { belief: "committed", note: `Reconciled: ${status.jobId} exists.` };
    }
    if (cp.caps.idempotent && !cp.resent) {
      cp.resent = true;
      env.trace.add(env.clock, "caller", "resend_same_key", { opKey: cp.opKey });
      return this.send(env);
    }
    return { belief: "unknown", note: "Still not found; not resending." };
  },
  resume(env) {
    const cp = env.storage.checkpoint;
    env.trace.add(env.clock, "caller", "resume", { state: cp?.state ?? "none" });
    if (!cp) return this.start(env);
    if (cp.state === "planned") return this.send(env);
    if (cp.state === "sent" || cp.state === "unknown") return this.reconcile(env);
    return { belief: cp.state === "failed_safe" ? "failed" : "committed", note: "From checkpoint." };
  },
};

export const CALLERS = {
  naive,
  reference_eager: reference("eager"),
  reference_cautious: reference("cautious"),
  limbo,
};
export const CALLER_IDS = Object.keys(CALLERS);
