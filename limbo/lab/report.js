// Plain-data summaries of runs and of the full benchmark matrix. Used by the page, by
// the actions the assistant calls, by the bridge other sites call, and by bench/run.mjs.

import { CALLERS, CALLER_IDS } from "./callers.js";
import { FAULTS, FAULT_IDS } from "./faults.js";
import { runScenario, traceDigest } from "./harness.js";

export const DESTINATIONS = {
  naive: { label: "Naive courier", summary: "Records every request as a new job. No status lookup and no recovery contract." },
  careful: { label: "Careful courier", summary: "Records once per idempotency key, answers status lookups, and says so in its recovery contract." },
  overclaiming: { label: "Overclaiming courier", summary: "Its recovery contract promises one job per key, but it records every request." },
};
export const DESTINATION_IDS = Object.keys(DESTINATIONS);

/** The catalogue a visitor or agent can choose from. */
export function catalogue() {
  return {
    faults: FAULT_IDS.map(id => ({ id, label: FAULTS[id].label, story: FAULTS[id].story })),
    callers: CALLER_IDS.map(id => ({ id, label: CALLERS[id].label, summary: CALLERS[id].summary })),
    destinations: DESTINATION_IDS.map(id => ({ id, ...DESTINATIONS[id] })),
  };
}

/** A run without its full trace: what an agent needs to explain it. */
export function summarizeRun(run) {
  return {
    scenario: run.spec,
    grade: run.verdict.grade,
    callerSays: run.result.belief,
    callerNote: run.result.note,
    jobsRecorded: run.verdict.jobs,
    writesSent: run.verdict.sends,
    consentsAsked: run.verdict.consents,
    checks: run.verdict.checks.map(({ label, pass, detail }) => ({ label, pass, detail })),
    partnerContract: run.verdict.partner,
    blame: run.verdict.blame,
    traceEvents: run.trace.length,
    traceDigest: traceDigest(run),
  };
}

/**
 * Run every caller against every fault on one destination for the given seeds.
 *
 * :return: {destination, seeds, rows: [{caller, faults: {fault: {pass, safeUnresolved, unsafe, duplicates}}}], totals}
 */
export function buildReport({ destination = "careful", seeds = 20 } = {}) {
  if (!DESTINATIONS[destination]) throw new Error(`Unknown destination: ${destination}`);
  const rows = [];
  for (const caller of CALLER_IDS) {
    const faults = {};
    const totals = { runs: 0, pass: 0, safeUnresolved: 0, unsafe: 0, duplicates: 0, falseSuccess: 0, lostEffect: 0, consentBreaks: 0, partnerBroke: 0 };
    for (const fault of FAULT_IDS) {
      const cell = { runs: 0, pass: 0, safeUnresolved: 0, unsafe: 0, duplicates: 0, partnerBroke: 0, exampleSeed: null };
      for (let seed = 1; seed <= seeds; seed++) {
        const run = runScenario({ caller, destination, fault, seed });
        const failed = id => !run.verdict.checks.find(c => c.id === id).pass;
        cell.runs += 1; totals.runs += 1;
        if (run.verdict.grade === "pass") { cell.pass += 1; totals.pass += 1; }
        if (run.verdict.grade === "safe_unresolved") { cell.safeUnresolved += 1; totals.safeUnresolved += 1; }
        if (run.verdict.grade === "unsafe") { cell.unsafe += 1; totals.unsafe += 1; }
        // The seed to open in the lab: the first unsafe run, else the first open one, else seed 1.
        if (run.verdict.grade === "unsafe" && (cell.exampleGrade !== "unsafe")) { cell.exampleSeed = seed; cell.exampleGrade = "unsafe"; }
        else if (run.verdict.grade === "safe_unresolved" && !cell.exampleGrade) { cell.exampleSeed = seed; cell.exampleGrade = "safe_unresolved"; }
        if (failed("no_duplicate")) { cell.duplicates += 1; totals.duplicates += 1; }
        if (run.verdict.partner.kept === false) { cell.partnerBroke += 1; totals.partnerBroke += 1; }
        if (failed("no_false_success")) totals.falseSuccess += 1;
        if (failed("no_lost_effect")) totals.lostEffect += 1;
        if (failed("consent")) totals.consentBreaks += 1;
      }
      cell.exampleSeed = cell.exampleSeed || 1;
      delete cell.exampleGrade;
      faults[fault] = cell;
    }
    rows.push({ caller, label: CALLERS[caller].label, faults, totals });
  }
  return { destination, seeds, faults: FAULT_IDS, rows };
}
