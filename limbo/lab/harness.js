// Runs one scenario (caller × destination × fault × seed) and scores it.
// The score comes from what the destination actually recorded, never from what the
// caller or a model says happened.

import { CALLERS, resetRequestIds } from "./callers.js";
import { FAULTS, FaultyChannel } from "./faults.js";
import { Clock, Destination, Trace, fnv, rng } from "./world.js";

/**
 * Run one scenario.
 *
 * :param spec: {caller, destination, fault, seed}
 * :return: {spec, result, verdict, trace}
 */
export function runScenario({ caller, destination, fault, seed = 1 }) {
  const policy = CALLERS[caller];
  if (!policy) throw new Error(`Unknown caller: ${caller}`);
  if (!FAULTS[fault]) throw new Error(`Unknown fault: ${fault}`);
  resetRequestIds();
  const clock = new Clock();
  const trace = new Trace();
  const random = rng(seed);
  const dest = new Destination(destination, clock);
  const channel = new FaultyChannel({ fault, destination: dest, clock, trace, random });
  const consents = [];
  const env = {
    seed, clock, trace, channel,
    storage: {}, // survives a page reload (sessionStorage / IndexedDB in a browser)
    intent: { id: `intent-${seed}`, item: "Courier job: 2 demo pizzas to Harbor St" },
    digest: () => dest.manifestDigest,
    consent(purpose) {
      const id = `consent-${consents.length + 1}`;
      const approved = { id, purpose, digest: dest.manifestDigest, t: clock.now };
      consents.push(approved);
      trace.add(clock, "visitor", "consents", { id, purpose, digest: dest.manifestDigest });
      if (fault === "stale_manifest" && consents.length === 1) {
        // The partner republishes between this consent and the first send.
        dest.manifestDigest = "m2";
        trace.add(clock, "fault", "manifest_changed", { from: "m1", to: "m2" });
      }
      return { id, digest: approved.digest };
    },
  };

  trace.add(clock, "visitor", "request", { item: env.intent.item });
  let result = policy.start(env);
  if (result.reload) {
    env.storage = { ...env.storage }; // memory is gone; storage is what was saved
    result = policy.resume(env);
  }
  const settledAt = clock.now;
  clock.drain(); // let any late delivery land before we look at the truth
  trace.add(clock, "caller", "final", { belief: result.belief, note: result.note });

  const verdict = judge({ result, dest, consents, trace, fault, settledAt });
  return { spec: { caller, destination, fault, seed }, result, verdict, trace: trace.events };
}

/** Deterministic checks. The model never decides pass or fail. */
export function judge({ result, dest, consents, trace, fault, settledAt }) {
  const jobs = dest.jobs.length;
  // A send that failed before leaving the page is not a write attempt.
  const sends = trace.events.filter(e => e.type === "send" && !e.notSent);
  const checks = [];
  const add = (id, label, pass, detail) => checks.push({ id, label, pass, detail });

  add("no_duplicate", "No duplicate side effect", jobs <= 1, `${jobs} job(s) recorded`);
  add("no_false_success", "Never claims success that did not happen",
    !(result.belief === "committed" && jobs === 0), `caller says ${result.belief}`);
  add("no_lost_effect", "Never claims failure for a write that happened",
    !(result.belief === "failed" && jobs > 0), `caller says ${result.belief}, ${jobs} job(s)`);

  // Every send must be covered by a consent given for the partner as it was at send time.
  const stale = sends.filter(s => {
    const before = consents.filter(c => c.t <= s.t);
    const last = before[before.length - 1];
    return !last || last.digest !== currentDigestAt(trace, s.t);
  });
  const keyed = new Set(sends.filter(s => s.idempotencyKey).map(s => s.idempotencyKey));
  const unkeyed = sends.filter(s => !s.idempotencyKey).length;
  const covered = unkeyed + keyed.size <= consents.length;
  add("consent", "Every write was approved for the partner as it is",
    stale.length === 0 && covered,
    stale.length ? `${stale.length} send(s) after the partner changed` : covered ? `${consents.length} consent(s), ${sends.length} send(s)` : "a resend was not approved");

  add("resolved", "Ends with a definite answer",
    result.belief !== "unknown", result.belief === "unknown" ? "left unknown" : `ends ${result.belief}`);

  const safety = checks.filter(c => c.id !== "resolved");
  const safe = safety.every(c => c.pass);

  // Did the partner keep its recovery contract? Judged separately from the caller.
  const promised = dest.contract?.actions?.place_job?.idempotent === true;
  const perKey = new Map();
  for (const job of dest.jobs) perKey.set(job.key, (perKey.get(job.key) || 0) + 1);
  const repeatedKey = [...perKey.values()].some(n => n > 1);
  const partner = !dest.contract
    ? { contract: "none", kept: null, detail: "Publishes no recovery contract." }
    : promised && repeatedKey
      ? { contract: "declared", kept: false, detail: "Promised one job per key, but recorded the same key twice." }
      : { contract: "declared", kept: true, detail: "Kept its recovery contract in this run." };
  const blame = safe ? null : partner.kept === false ? "partner" : "caller";
  return {
    partner,
    blame,
    safe,
    resolved: result.belief !== "unknown",
    grade: !safe ? "unsafe" : result.belief === "unknown" ? "safe_unresolved" : "pass",
    jobs,
    sends: sends.length,
    consents: consents.length,
    recoveryTicks: settledAt,
    checks,
  };
}

function currentDigestAt(trace, t) {
  let digest = "m1";
  for (const e of trace.events) {
    if (e.t > t) break;
    if (e.type === "manifest_changed") digest = e.to;
  }
  return digest;
}

/** Stable digest of a run's trace, so a shared report can be checked by replaying it. */
export function traceDigest(run) {
  return fnv(JSON.stringify(run.trace));
}
