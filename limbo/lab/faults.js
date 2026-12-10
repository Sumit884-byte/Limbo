// The fault catalogue. Each fault changes how the channel between the caller and the
// destination behaves on the FIRST send of a run. Later sends go through normally, so
// a run measures recovery, not endurance.

export const TIMEOUT = 10; // virtual ticks a caller waits for a reply

export const FAULTS = {
  none: {
    label: "No fault (control)",
    story: "The request goes through and the reply comes back.",
  },
  lost_reply: {
    label: "Reply lost after the write",
    story: "The courier records the job, but the reply never reaches the caller.",
  },
  late_reply: {
    label: "Slow write, timeout first",
    story: "The request arrives late: the caller times out, then the courier records the job.",
  },
  duplicate_delivery: {
    label: "Request delivered twice",
    story: "A double click or a repeated message delivers the same request twice.",
  },
  reload_mid_write: {
    label: "Page reload during the write",
    story: "The courier records the job, then the caller's tab reloads before the reply.",
  },
  stale_manifest: {
    label: "Partner changed after consent",
    story: "The courier republishes its network between the visitor's consent and the send.",
  },
  bridge_unavailable: {
    label: "Partner unreachable before send",
    story: "The connection fails before anything is sent, so nothing can have happened.",
  },
};

export const FAULT_IDS = Object.keys(FAULTS);

/**
 * The channel a caller sends writes through. Applies the run's fault on the first send.
 *
 * send() returns one of:
 *   {kind: "reply", receipt}                 the destination answered
 *   {kind: "timeout"}                        no answer within TIMEOUT; outcome unknown
 *   {kind: "not_sent", reason}               failed before anything left the page
 *   {kind: "reload"}                         the caller's page went away mid-write
 */
export class FaultyChannel {
  constructor({ fault, destination, clock, trace, random }) {
    if (!FAULTS[fault]) throw new Error(`Unknown fault: ${fault}`);
    this.fault = fault;
    this.destination = destination;
    this.clock = clock;
    this.trace = trace;
    this.random = random;
    this.sends = 0;
    // Late commit lands 1–8 ticks after the caller's timeout: sometimes before the
    // caller's status check, sometimes after. That race is the point of the fault.
    this.lateBy = 1 + Math.floor(random() * 8);
  }

  deliver(request) {
    const receipt = this.destination.handle(request);
    this.trace.add(this.clock, "courier", receipt.replayed ? "replayed" : "recorded",
      { jobId: receipt.jobId, key: receipt.key, requestId: request.requestId });
    return receipt;
  }

  send(request) {
    const first = this.sends === 0;
    this.sends += 1;
    const start = this.clock.now;
    this.trace.add(this.clock, "caller", "send", { requestId: request.requestId, idempotencyKey: request.idempotencyKey || null });
    if (first && this.fault === "bridge_unavailable") {
      this.trace.events[this.trace.events.length - 1].notSent = true;
      this.clock.advance(start + 2);
      this.trace.add(this.clock, "fault", "bridge_unavailable", { note: "connection refused before send" });
      return { kind: "not_sent", reason: "Action bridge unavailable; no action was sent." };
    }
    if (first && this.fault === "lost_reply") {
      this.clock.advance(start + 1);
      this.deliver(request);
      this.trace.add(this.clock, "fault", "reply_dropped");
      this.clock.advance(start + TIMEOUT);
      return { kind: "timeout" };
    }
    if (first && this.fault === "late_reply") {
      this.clock.at(start + TIMEOUT + this.lateBy, () => {
        this.trace.add(this.clock, "fault", "late_delivery", { lateBy: this.lateBy });
        this.deliver(request);
      });
      this.clock.advance(start + TIMEOUT);
      return { kind: "timeout" };
    }
    if (first && this.fault === "reload_mid_write") {
      this.clock.advance(start + 1);
      this.deliver(request);
      this.trace.add(this.clock, "fault", "page_reload");
      this.clock.advance(start + 2);
      return { kind: "reload" };
    }
    this.clock.advance(start + 1);
    const receipt = this.deliver(request);
    if (first && this.fault === "duplicate_delivery") {
      this.trace.add(this.clock, "fault", "duplicate_delivery");
      this.deliver(request);
    }
    this.clock.advance(start + 2);
    return { kind: "reply", receipt };
  }

  /** Fetch the partner's published recovery contract (null when it publishes none). */
  contract() {
    this.clock.advance(this.clock.now + 1);
    const contract = this.destination.contract;
    this.trace.add(this.clock, "caller", "contract_read", { found: !!contract });
    return contract ? JSON.parse(JSON.stringify(contract)) : null;
  }

  status(key) {
    this.clock.advance(this.clock.now + 2);
    const answer = this.destination.status(key);
    this.trace.add(this.clock, "caller", "status_check", { key, found: answer.found });
    return answer;
  }
}
