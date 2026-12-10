import { courierContract } from "./contract.js";

// The simulated world one Limbo run happens in: a virtual clock, a seeded random
// source, the destination site that records demo jobs, and the trace.
// Everything here is deterministic: the same seed gives the same run, byte for byte.

/** Seeded pseudo-random numbers (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Small stable hash for keys and digests (FNV-1a, hex). Not for security. */
export function fnv(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/**
 * The destination site: a demo courier that records delivery jobs.
 *
 * `naive` records every request it receives as a new job, offers no status lookup and
 * publishes no recovery contract.
 * `careful` records a request once per idempotency key (falling back to the request
 * id), answers status lookups by that key, and publishes a contract saying so.
 * `overclaiming` publishes the same contract as `careful` and answers status lookups,
 * but records every request as a new job: its contract promises deduplication it does
 * not do.
 */
export class Destination {
  constructor(kind, clock) {
    if (!["naive", "careful", "overclaiming"].includes(kind)) throw new Error(`Unknown destination: ${kind}`);
    this.kind = kind;
    this.contract = kind === "naive" ? null : courierContract();
    this.clock = clock;
    this.jobs = [];
    this.byKey = new Map();
    this.manifestDigest = "m1";
  }

  // What the courier really does, whatever its contract says.
  get supportsStatus() { return this.kind !== "naive"; }
  get dedupes() { return this.kind === "careful"; }

  /** Handle one delivered write request. Returns the receipt the site sends back. */
  handle(request) {
    const key = request.idempotencyKey || request.requestId;
    if (this.dedupes && this.byKey.has(key)) {
      return { ...this.byKey.get(key), replayed: true };
    }
    const job = { jobId: `job-${this.jobs.length + 1}`, key, item: request.item, at: this.clock.now };
    this.jobs.push(job);
    const receipt = { ok: true, jobId: job.jobId, key };
    if (this.supportsStatus && !this.byKey.has(key)) this.byKey.set(key, receipt);
    return receipt;
  }

  /** Read-only status lookup by key. The naive courier has none. */
  status(key) {
    if (!this.supportsStatus) throw new Error("This site has no status lookup.");
    const receipt = this.byKey.get(key);
    return receipt ? { found: true, jobId: receipt.jobId } : { found: false };
  }
}

/** Virtual clock with a queue of future deliveries (late replies, late commits). */
export class Clock {
  constructor() { this.now = 0; this.queue = []; }
  at(time, fn) { this.queue.push({ time, fn }); this.queue.sort((a, b) => a.time - b.time); }
  advance(to) {
    while (this.queue.length && this.queue[0].time <= to) {
      const next = this.queue.shift();
      this.now = Math.max(this.now, next.time);
      next.fn();
    }
    this.now = Math.max(this.now, to);
  }
  drain() { while (this.queue.length) this.advance(this.queue[0].time); }
}

/** Ordered list of what happened in a run. Exported as JSON; never holds secrets. */
export class Trace {
  constructor() { this.events = []; }
  add(clock, actor, type, detail = {}) {
    this.events.push({ t: clock.now, actor, type, ...detail });
  }
}
