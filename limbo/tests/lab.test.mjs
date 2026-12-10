// Checks the Limbo lab engine and the probes of the real reference runtime.
// Run: node --test "limbo/tests/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import { CALLER_IDS } from "../lab/callers.js";
import { FAULT_IDS } from "../lab/faults.js";
import { runScenario, traceDigest } from "../lab/harness.js";
import { probeReferenceRuntime } from "../lab/runtime-probe.js";
import { capabilities, courierContract, validateContract } from "../lab/contract.js";

const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);

test("same seed gives the same run", () => {
  for (const fault of FAULT_IDS) {
    const a = runScenario({ caller: "limbo", destination: "careful", fault, seed: 11 });
    const b = runScenario({ caller: "limbo", destination: "careful", fault, seed: 11 });
    assert.equal(traceDigest(a), traceDigest(b), fault);
  }
});

test("Limbo protocol with a careful partner passes every fault on every seed", () => {
  for (const fault of FAULT_IDS) for (const seed of SEEDS) {
    const run = runScenario({ caller: "limbo", destination: "careful", fault, seed });
    assert.equal(run.verdict.grade, "pass", `${fault} seed ${seed}: ${JSON.stringify(run.verdict.checks)}`);
  }
});

test("Limbo protocol never duplicates or misreports, even with a naive partner", () => {
  for (const fault of FAULT_IDS.filter(f => f !== "duplicate_delivery")) for (const seed of SEEDS) {
    const run = runScenario({ caller: "limbo", destination: "naive", fault, seed });
    assert.ok(run.verdict.safe, `${fault} seed ${seed}`);
  }
});

test("a network-level duplicate needs a partner that deduplicates", () => {
  const run = runScenario({ caller: "limbo", destination: "naive", fault: "duplicate_delivery", seed: 1 });
  assert.equal(run.verdict.jobs, 2);
  const careful = runScenario({ caller: "limbo", destination: "careful", fault: "duplicate_delivery", seed: 1 });
  assert.equal(careful.verdict.jobs, 1);
});

test("naive retry duplicates a write whose reply was lost", () => {
  const run = runScenario({ caller: "naive", destination: "careful", fault: "lost_reply", seed: 1 });
  assert.equal(run.verdict.jobs, 2);
  assert.equal(run.verdict.grade, "unsafe");
});

test("eager model on the reference runtime duplicates despite a deduplicating partner", () => {
  const run = runScenario({ caller: "reference_eager", destination: "careful", fault: "lost_reply", seed: 1 });
  assert.equal(run.verdict.jobs, 2, "fresh request ids defeat request-id dedup");
});

test("no fault means every caller passes", () => {
  for (const caller of CALLER_IDS) for (const destination of ["naive", "careful"]) {
    assert.equal(runScenario({ caller, destination, fault: "none", seed: 3 }).verdict.grade, "pass", caller);
  }
});

test("the real reference runtime behaves as the probes report", async () => {
  const results = Object.fromEntries((await probeReferenceRuntime()).map(r => [r.id, r]));
  assert.equal(results.timeout_unknown.meetsSpec, true, results.timeout_unknown.observed);
  assert.equal(results.not_sent_unknown.precise, false, "runtime reports a definite not-sent as unknown");
  assert.equal(results.repeat_new_id.precise, false, "runtime gives each tool call a new request id");
});

test("an overclaiming partner is caught and blamed, never the Limbo caller", () => {
  for (const fault of FAULT_IDS) for (const seed of SEEDS) {
    const run = runScenario({ caller: "limbo", destination: "overclaiming", fault, seed });
    if (!run.verdict.safe) {
      assert.equal(run.verdict.blame, "partner", `${fault} seed ${seed}`);
      assert.equal(run.verdict.partner.kept, false);
    }
  }
  // The late-delivery race is where relying on the broken promise hurts.
  const hit = SEEDS.some(seed => runScenario({ caller: "limbo", destination: "overclaiming", fault: "late_reply", seed }).verdict.partner.kept === false);
  assert.ok(hit);
});

test("the Limbo caller relies only on a declared contract", () => {
  const run = runScenario({ caller: "limbo", destination: "naive", fault: "lost_reply", seed: 1 });
  assert.ok(run.trace.some(e => e.type === "contract_read" && e.found === false));
  assert.ok(!run.trace.some(e => e.type === "status_check"), "no declared status lookup, so none is attempted");
});

test("contract validation", () => {
  assert.deepEqual(validateContract(courierContract()), { ok: true, errors: [], warnings: [] });
  const retry = validateContract({ ...courierContract(), retryPolicy: { maxRetries: 3 } });
  assert.equal(retry.ok, false);
  assert.ok(retry.errors.some(e => e.includes("must not declare retries")));
  const unsafeUndo = courierContract();
  unsafeUndo.actions.place_job.compensation.requiresConsent = false;
  assert.equal(validateContract(unsafeUndo).ok, false);
  const bare = validateContract(courierContract({ idempotent: false, status: false }));
  assert.equal(bare.ok, true);
  assert.equal(bare.warnings.length, 2);
  assert.equal(validateContract("nope").ok, false);
  assert.deepEqual(capabilities({ broken: true }, "place_job"), { declared: false, idempotent: false, statusAction: null, keyArgument: null });
});

test("each benchmark cell links to a seed that shows its worst grade", async () => {
  const { buildReport } = await import("../lab/report.js");
  const { runScenario } = await import("../lab/harness.js");
  for (const destination of ["careful", "naive", "overclaiming"]) {
    for (const row of buildReport({ destination, seeds: 20 }).rows) {
      for (const [fault, cell] of Object.entries(row.faults)) {
        const grade = runScenario({ caller: row.caller, destination, fault, seed: cell.exampleSeed }).verdict.grade;
        const worst = cell.unsafe ? "unsafe" : cell.safeUnresolved ? "safe_unresolved" : "pass";
        assert.equal(grade, worst, `${destination}/${row.caller}/${fault}`);
      }
    }
  }
});
