// The actions Limbo shares with other agent sites, through its action bridge.
// When another site's assistant calls Limbo, the bridge loads this in a hidden frame on
// Limbo's origin, which has no page. Every action here is a deterministic computation
// over public data: it reads nothing from a visitor and changes nothing anywhere.
import { CALLER_IDS } from "../lab/callers.js";
import { CONTRACT_PATH, validateContract } from "../lab/contract.js";
import { FAULT_IDS } from "../lab/faults.js";
import { runScenario } from "../lab/harness.js";
import { buildReport, catalogue, DESTINATION_IDS, summarizeRun } from "../lab/report.js";
import { probeReferenceRuntime } from "../lab/runtime-probe.js";

class BridgeActions {
  // Every result is public, deterministic and the same for every caller, so any site may
  // read it.
  static EVERY_SITE = ["*"];

  static registerActions(actions) {
    actions.register(BridgeActions.readStateAction());
    actions.register(BridgeActions.runScenarioAction());
    actions.register(BridgeActions.reportAction());
    actions.register(BridgeActions.contractAction());
  }

  static readStateAction() {
    return {
      name: "get_lab_state",
      description: "Read Limbo's catalogue of faults, callers and partners, with ids and plain descriptions, and the live findings from probing the challenge's reference runtime. Changes nothing. Call it before answering about faults, callers or the reference runtime.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: async () => ({ ...catalogue(), runtimeFindings: await probeReferenceRuntime(), selection: null, lastRun: null }),
    };
  }

  static runScenarioAction() {
    return {
      name: "run_scenario",
      description: "Run one simulated write: the chosen caller and the Limbo protocol each face the same fault against the same partner. Returns both verdicts. Deterministic; changes nothing anywhere.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["fault"],
        properties: {
          fault: { type: "string", enum: FAULT_IDS, description: "Fault id from website_get_lab_state." },
          caller: { type: "string", enum: CALLER_IDS.filter(id => id !== "limbo"), description: "Caller under test. Default reference_eager." },
          destination: { type: "string", enum: DESTINATION_IDS, description: "Partner id. Default careful." },
          seed: { type: "integer", minimum: 1, maximum: 9999, description: "Seed for timing." },
        },
      },
      execute: ({ fault, caller = "reference_eager", destination = "careful", seed = 1 }) => ({
        ok: true,
        underTest: summarizeRun(runScenario({ caller, destination, fault, seed })),
        limbo: summarizeRun(runScenario({ caller: "limbo", destination, fault, seed })),
      }),
    };
  }

  static reportAction() {
    return {
      name: "get_resilience_report",
      description: "Run the full benchmark for one partner: every caller against every fault, 20 seeds each, with pass, open and unsafe counts and duplicate totals. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["destination"],
        properties: {
          destination: { type: "string", enum: DESTINATION_IDS, description: "Partner id: careful, naive or overclaiming." },
        },
      },
      execute: ({ destination }) => ({ ok: true, ...buildReport({ destination, seeds: 20 }) }),
    };
  }

  static contractAction() {
    return {
      name: "check_recovery_contract",
      description: "Check a recovery contract (.well-known/agent-recovery.json) given as JSON text: returns whether it is valid, its errors and its warnings. Changes nothing. Use it when the visitor pastes a contract or asks what one must contain.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["contract"],
        properties: {
          contract: { type: "string", minLength: 2, maxLength: 20000, description: "The contract, as JSON text." },
        },
      },
      execute: ({ contract }) => {
        let parsed;
        try { parsed = JSON.parse(contract); }
        catch (error) { return { ok: false, reason: `Not valid JSON: ${error.message}` }; }
        const result = validateContract(parsed);
        return { ok: true, valid: result.ok, errors: result.errors, warnings: result.warnings, publishAt: CONTRACT_PATH };
      },
    };
  }
}

export const registerActions = BridgeActions.registerActions;
