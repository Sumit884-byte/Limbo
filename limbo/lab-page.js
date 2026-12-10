// The Limbo Lab page: state, operations and rendering.
// The page's controls, the assistant's website_* tools (site-actions.js) and the tests
// all call the same methods on App.page, so they share one set of rules.

import { CALLERS } from "./lab/callers.js";
import { CONTRACT_PATH, courierContract, validateContract } from "./lab/contract.js";
import { FAULTS } from "./lab/faults.js";
import { runScenario } from "./lab/harness.js";
import { buildReport, catalogue, DESTINATIONS, summarizeRun } from "./lab/report.js";
import { probeReferenceRuntime } from "./lab/runtime-probe.js";

const ACTOR_LABELS = { visitor: "Visitor", caller: "Caller", runtime: "Runtime", model: "Model", fault: "Fault", courier: "Courier" };

/** Plain words for each trace event. */
function describe(e) {
  switch (e.type) {
    case "request": return `Asks for: ${e.item}`;
    case "contract_read": return e.found ? "Reads the partner's recovery contract" : "Finds no recovery contract; will rely on nothing";
    case "consents": return `Approves "${e.purpose}" for partner version ${e.digest}`;
    case "checkpoint": return `Saves checkpoint ${e.opKey} (${e.state}) before sending`;
    case "send": return e.notSent ? "Tries to send, but the partner cannot be reached" : `Sends write ${e.requestId}${e.idempotencyKey ? ` with key ${e.idempotencyKey}` : " (no idempotency key)"}`;
    case "recorded": return `Records ${e.jobId} for ${e.key}`;
    case "replayed": return `Recognises ${e.key} and returns ${e.jobId} again (no new job)`;
    case "reply_dropped": return "Drops the courier's reply";
    case "late_delivery": return `Delivers the request ${e.lateBy} tick(s) after the caller gave up`;
    case "duplicate_delivery": return "Delivers the same request a second time";
    case "page_reload": return "Reloads the caller's page; memory is gone";
    case "manifest_changed": return `Partner republishes: version ${e.from} → ${e.to}`;
    case "bridge_unavailable": return "Refuses the connection before anything is sent";
    case "retry": return `Retries at once after ${e.reason}, with a new request id`;
    case "receipt_unknown": return `Reports "unknown" (${e.cause === "not_sent" ? "even though nothing was sent" : e.cause})`;
    case "calls_tool_again": return "Calls the same write tool again";
    case "asks_again": return `Asks again: ${e.reason}`;
    case "digest_changed": return `Sees the partner changed (${e.consented} → ${e.now}); asks again before sending`;
    case "failed_safe": return "Marks it failed: nothing was sent, safe to try again";
    case "unknown": return `Marks ${e.opKey} unknown; will not resend blind`;
    case "status_check": return `Looks up ${e.key}: ${e.found ? "found" : "not found"}`;
    case "resend_same_key": return `Resends with the same key ${e.opKey} (the partner's contract says it deduplicates)`;
    case "resume": return `Resumes from saved checkpoint (state: ${e.state})`;
    case "final": return `Final answer: ${e.belief}. ${e.note}`;
    default: return e.type;
  }
}

const GRADE_TEXT = {
  pass: "Pass",
  safe_unresolved: "Safe, unresolved",
  unsafe: "Unsafe",
};

class LabPage {
  constructor() {
    this.selection = { caller: "reference_eager", destination: "careful", fault: "lost_reply", seed: 1 };
    this.lastRuns = null;
    this.probes = null;
    this.version = 0;
  }

  /** Everything the assistant may read: the catalogue, the selection and the last result. */
  getState() {
    return {
      version: this.version,
      ...catalogue(),
      selection: { ...this.selection },
      lastRun: this.lastRuns ? {
        underTest: summarizeRun(this.lastRuns.underTest),
        limbo: summarizeRun(this.lastRuns.limbo),
      } : null,
      runtimeFindings: this.probes,
      notes: [
        "All runs are simulated in this browser tab. No real orders, payments or messages are sent.",
        "Scores come from what the simulated courier recorded, never from a model.",
        "Seeds change the timing of the late delivery race; other faults are the same on every seed.",
      ],
    };
  }

  /**
   * Run one scenario for the chosen caller and for the Limbo protocol side by side.
   * Refuses unknown ids with {ok: false, reason} before changing anything.
   */
  runScenario({ caller = this.selection.caller, destination = this.selection.destination, fault = this.selection.fault, seed = this.selection.seed } = {}) {
    if (!CALLERS[caller]) return { ok: false, reason: `Unknown caller "${caller}".`, field: "caller" };
    if (!DESTINATIONS[destination]) return { ok: false, reason: `Unknown partner "${destination}".`, field: "destination" };
    if (!FAULTS[fault]) return { ok: false, reason: `Unknown fault "${fault}".`, field: "fault" };
    if (!Number.isInteger(seed) || seed < 1 || seed > 9999) return { ok: false, reason: "Seed must be a whole number from 1 to 9999.", field: "seed" };
    this.selection = { caller, destination, fault, seed };
    this.lastRuns = {
      underTest: runScenario({ caller, destination, fault, seed }),
      limbo: runScenario({ caller: "limbo", destination, fault, seed }),
    };
    this.version += 1;
    this.render();
    return { ok: true, version: this.version, underTest: summarizeRun(this.lastRuns.underTest), limbo: summarizeRun(this.lastRuns.limbo) };
  }

  /** The full matrix for one partner: every caller against every fault. */
  getReport({ destination = this.selection.destination, seeds = 20 } = {}) {
    if (!DESTINATIONS[destination]) return { ok: false, reason: `Unknown partner "${destination}".`, field: "destination" };
    return { ok: true, ...buildReport({ destination, seeds }) };
  }

  async runProbes() {
    this.probes = await probeReferenceRuntime();
    this.renderProbes();
    return this.probes;
  }

  /**
   * Check a recovery contract given as JSON text. Changes nothing.
   */
  checkContract({ contract }) {
    if (typeof contract !== "string" || contract.length > 20000) return { ok: false, reason: "Give the contract as JSON text, at most 20,000 characters." };
    let parsed;
    try { parsed = JSON.parse(contract); }
    catch (error) { return { ok: false, reason: `Not valid JSON: ${error.message}` }; }
    const result = validateContract(parsed);
    return { ok: true, valid: result.ok, errors: result.errors, warnings: result.warnings, publishAt: CONTRACT_PATH };
  }

  /** The last runs' full traces, for download. */
  exportTraces() {
    if (!this.lastRuns) return null;
    return { exportedFrom: "Limbo Lab", underTest: this.lastRuns.underTest, limbo: this.lastRuns.limbo };
  }

  // ---- Rendering (each part renders only on a page that has its elements; none in the bridge or tests) ----

  has(selector) {
    return typeof document !== "undefined" && typeof document.querySelector === "function" && !!document.querySelector(selector);
  }

  /** Read a scenario from the address, such as lab.html?fault=late_reply&caller=naive&partner=careful&seed=3. */
  selectionFromUrl() {
    if (typeof location === "undefined") return {};
    const q = new URLSearchParams(location.search);
    const pick = {};
    if (CALLERS[q.get("caller")] && q.get("caller") !== "limbo") pick.caller = q.get("caller");
    if (FAULTS[q.get("fault")]) pick.fault = q.get("fault");
    if (DESTINATIONS[q.get("partner")]) pick.destination = q.get("partner");
    const seed = Number(q.get("seed"));
    if (Number.isInteger(seed) && seed >= 1 && seed <= 9999) pick.seed = seed;
    return pick;
  }

  mount() {
    if (this.has("#lab-form")) this.mountLab();
    if (this.has("#matrix")) this.mountMatrix();
    if (this.has("#contract-form")) this.mountContract();
    if (this.has("[data-headline]")) this.renderHeadline();
    this.runProbes();
  }

  mountLab() {
    this.selection = { ...this.selection, ...this.selectionFromUrl() };
    const cat = catalogue();
    const fill = (id, items, selected) => {
      const select = document.querySelector(id);
      select.replaceChildren(...items.map(item => {
        const option = document.createElement("option");
        option.value = item.id; option.textContent = item.label; option.selected = item.id === selected;
        return option;
      }));
    };
    fill("#pick-caller", cat.callers.filter(c => c.id !== "limbo"), this.selection.caller);
    fill("#pick-fault", cat.faults, this.selection.fault);
    fill("#pick-destination", cat.destinations, this.selection.destination);
    document.querySelector("#pick-seed").value = String(this.selection.seed);
    document.querySelector("#lab-form").addEventListener("submit", event => {
      event.preventDefault();
      this.runScenario({
        caller: document.querySelector("#pick-caller").value,
        fault: document.querySelector("#pick-fault").value,
        destination: document.querySelector("#pick-destination").value,
        seed: Number(document.querySelector("#pick-seed").value) || 1,
      });
    });
    for (const id of ["#pick-caller", "#pick-fault", "#pick-destination"]) {
      document.querySelector(id).addEventListener("change", () => document.querySelector("#lab-form").requestSubmit());
    }
    document.querySelector("#export-trace").addEventListener("click", () => this.download());
    this.runScenario(this.selection);
  }

  mountMatrix() {
    const select = document.querySelector("#matrix-destination");
    const wanted = typeof location !== "undefined" ? new URLSearchParams(location.search).get("partner") : null;
    if (DESTINATIONS[wanted]) select.value = wanted;
    select.addEventListener("change", event => this.renderMatrix(event.target.value));
    this.renderMatrix(select.value);
  }

  mountContract() {
    const contractInput = document.querySelector("#contract-input");
    contractInput.value = JSON.stringify(courierContract(), null, 2);
    document.querySelector("#contract-form").addEventListener("submit", event => {
      event.preventDefault();
      this.renderContractCheck(this.checkContract({ contract: contractInput.value }));
    });
    this.renderContractCheck(this.checkContract({ contract: contractInput.value }));
  }

  /** Fill [data-headline] elements with numbers computed now, so the home page never drifts from the lab. */
  renderHeadline() {
    const careful = buildReport({ destination: "careful", seeds: 20 });
    const row = id => careful.rows.find(r => r.caller === id).totals;
    const values = {
      "careful-runs": careful.rows.reduce((n, r) => n + r.totals.runs, 0),
      "limbo-unsafe": row("limbo").unsafe,
      "eager-duplicates": row("reference_eager").duplicates,
      "naive-duplicates": row("naive").duplicates,
      "all-runs": Object.keys(DESTINATIONS).reduce((n, d) => n + buildReport({ destination: d, seeds: 20 }).rows.reduce((m, r) => m + r.totals.runs, 0), 0),
    };
    for (const el of document.querySelectorAll("[data-headline]")) {
      const value = values[el.dataset.headline];
      if (value !== undefined) el.textContent = value.toLocaleString("en");
    }
  }

  render() {
    if (!this.has("#lab-form") || !this.lastRuns) return;
    const { fault, destination } = this.selection;
    document.querySelector("#fault-story").textContent = `${FAULTS[fault].story} Partner: ${DESTINATIONS[destination].label.toLowerCase()}. ${DESTINATIONS[destination].summary}`;
    this.renderRun("#run-under-test", this.lastRuns.underTest);
    this.renderRun("#run-limbo", this.lastRuns.limbo);
    const sync = (id, value) => { const el = document.querySelector(id); if (el.value !== String(value)) el.value = String(value); };
    sync("#pick-caller", this.selection.caller);
    sync("#pick-fault", this.selection.fault);
    sync("#pick-destination", this.selection.destination);
    sync("#pick-seed", this.selection.seed);
  }

  renderRun(selector, run) {
    const box = document.querySelector(selector);
    const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
    const head = el("div", "run-head");
    head.append(el("h3", null, CALLERS[run.spec.caller].label), el("span", `grade grade-${run.verdict.grade}`, GRADE_TEXT[run.verdict.grade]));
    const stats = el("div", "run-stats");
    for (const [label, value] of [["Jobs the courier recorded", run.verdict.jobs], ["Caller's answer", run.result.belief], ["Writes sent", run.verdict.sends], ["Approvals asked", run.verdict.consents]]) {
      const stat = el("div", typeof value === "number" ? "stat" : "stat stat-word");
      stat.append(el("strong", null, String(value)), el("span", null, label));
      stats.append(stat);
    }
    const checks = el("ul", "checks");
    for (const check of run.verdict.checks) {
      const li = el("li", check.pass ? "ok" : check.id === "resolved" ? "warn" : "bad");
      li.append(el("span", "mark", check.pass ? "✓" : check.id === "resolved" ? "?" : "✗"), el("span", null, `${check.label}`), el("small", null, check.detail));
      checks.append(li);
    }
    const partner = el("p", `partner-line ${run.verdict.partner.kept === false ? "bad" : ""}`);
    partner.append(el("strong", null, "Partner: "), document.createTextNode(run.verdict.partner.detail));
    if (run.verdict.blame) partner.append(el("span", `blame blame-${run.verdict.blame}`, run.verdict.blame === "partner" ? "Fault lies with the partner" : "Fault lies with the caller"));
    const timeline = el("ol", "timeline");
    for (const e of run.trace) {
      const li = el("li", `ev actor-${e.actor}`);
      li.append(el("span", "t", `t${e.t}`), el("span", "actor", ACTOR_LABELS[e.actor] || e.actor), el("span", "what", describe(e)));
      timeline.append(li);
    }
    const details = el("details", "trace");
    details.open = true;
    details.append(el("summary", null, `Trace · ${run.trace.length} events`), timeline);
    box.replaceChildren(head, stats, checks, partner, details);
  }

  renderMatrix(destination) {
    if (!this.has("#matrix")) return;
    const report = buildReport({ destination, seeds: 20 });
    const table = document.querySelector("#matrix");
    const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
    const head = el("tr");
    head.append(el("th", null, "Caller"));
    for (const f of report.faults) { const th = el("th", null, FAULTS[f].label); th.scope = "col"; head.append(th); }
    head.append(el("th", null, "Duplicate jobs"), el("th", null, "Partner broke contract"));
    const body = report.rows.map(row => {
      const tr = el("tr", row.caller === "limbo" ? "limbo-row" : "");
      const th = el("th", null, row.label); th.scope = "row"; tr.append(th);
      for (const f of report.faults) {
        const c = row.faults[f];
        const grade = c.unsafe ? "unsafe" : c.safeUnresolved ? "safe_unresolved" : "pass";
        const td = el("td", `cell grade-${grade}`);
        td.title = `${c.pass} pass, ${c.safeUnresolved} safe but unresolved, ${c.unsafe} unsafe of ${c.runs}`;
        const link = el("a", null, c.unsafe ? `${c.unsafe}/${c.runs} unsafe` : c.safeUnresolved ? `${c.safeUnresolved}/${c.runs} open` : "pass");
        const caller = row.caller === "limbo" ? "reference_eager" : row.caller;
        link.href = `lab.html?${new URLSearchParams({ caller, fault: f, partner: destination, seed: String(c.exampleSeed) })}`;
        link.title = `${td.title}. Open seed ${c.exampleSeed} in the lab.`;
        td.append(link);
        tr.append(td);
      }
      tr.append(el("td", row.totals.duplicates ? "dup bad" : "dup", String(row.totals.duplicates)));
      tr.append(el("td", row.totals.partnerBroke ? "dup bad" : "dup", String(row.totals.partnerBroke)));
      return tr;
    });
    table.replaceChildren(el("thead"), el("tbody"));
    table.tHead.append(head);
    table.tBodies[0].append(...body);
    const runs = report.rows.reduce((n, r) => n + r.totals.runs, 0);
    document.querySelector("#matrix-caption").textContent = `${runs} seeded runs against the ${DESTINATIONS[destination].label.toLowerCase()}, 20 seeds per cell.`;
  }

  renderContractCheck(result) {
    if (!this.has("#contract-result")) return;
    const box = document.querySelector("#contract-result");
    const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
    if (!result.ok) { box.replaceChildren(el("p", "contract-bad", result.reason)); return; }
    const head = el("p", result.valid ? "contract-ok" : "contract-bad", result.valid ? `Valid. Publish it at ${result.publishAt}, beside agent-manifest.json.` : `Not valid: ${result.errors.length} problem(s).`);
    const list = el("ul", "contract-issues");
    for (const e of result.errors) list.append(el("li", "bad", e));
    for (const w of result.warnings) list.append(el("li", "warn", w));
    box.replaceChildren(head, ...(list.children.length ? [list] : []));
  }

  renderProbes() {
    if (!this.has("#probes") || !this.probes) return;
    const list = document.querySelector("#probes");
    list.replaceChildren(...this.probes.map(p => {
      const li = document.createElement("li");
      const ok = p.precise !== false && p.meetsSpec !== false;
      li.className = ok ? "probe ok" : "probe gap";
      const q = document.createElement("h3"); q.textContent = p.question;
      const o = document.createElement("p"); o.className = "observed"; o.textContent = `Observed: ${p.observed || p.error}`;
      const f = document.createElement("p"); f.textContent = p.finding || "";
      li.append(q, o, f);
      return li;
    }));
  }

  download() {
    const data = this.exportTraces();
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    const { caller, fault, destination, seed } = this.selection;
    link.href = URL.createObjectURL(blob);
    link.download = `limbo-${caller}-${fault}-${destination}-seed${seed}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
}

export class App {
  static page = new LabPage();
}

if (typeof document !== "undefined" && typeof document.querySelector === "function") {
  App.page.mount();
}
