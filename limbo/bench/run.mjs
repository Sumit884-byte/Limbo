// Runs the full Limbo benchmark and writes data/benchmark.json.
// Run from the repository root: node limbo/bench/run.mjs [seeds]
import { writeFile, mkdir } from "node:fs/promises";
import { buildReport, DESTINATION_IDS } from "../lab/report.js";
import { probeReferenceRuntime } from "../lab/runtime-probe.js";

const seeds = Number(process.argv[2] || 20);
const reports = DESTINATION_IDS.map(destination => buildReport({ destination, seeds }));
const probes = await probeReferenceRuntime();
const out = {
  generatedBy: "limbo/bench/run.mjs",
  seedsPerCell: seeds,
  totalRuns: reports.reduce((n, r) => n + r.rows.reduce((m, row) => m + row.totals.runs, 0), 0),
  reports,
  probes,
};
await mkdir(new URL("../data/", import.meta.url), { recursive: true });
await writeFile(new URL("../data/benchmark.json", import.meta.url), JSON.stringify(out, null, 1) + "\n");

console.log(`${out.totalRuns} runs (${seeds} seeds per cell)\n`);
for (const report of reports) {
  console.log(`Destination: ${report.destination}`);
  console.log(`  ${"caller".padEnd(34)} pass  unresolved  unsafe  duplicates`);
  for (const row of report.rows) {
    const t = row.totals;
    console.log(`  ${row.label.padEnd(34)} ${String(t.pass).padStart(4)}  ${String(t.safeUnresolved).padStart(10)}  ${String(t.unsafe).padStart(6)}  ${String(t.duplicates).padStart(10)}`);
  }
}
console.log("\nReference runtime probes:");
for (const p of probes) console.log(`  - ${p.id}: ${p.observed}`);
