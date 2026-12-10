// Registers Limbo's operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module". Only the names in
// "actions.agentTools" become model tools, called website_<name>.
// Every action wraps a method on App.page that the page's own controls use.
import { App } from "./lab-page.js";
import { CALLER_IDS } from "./lab/callers.js";
import { FAULT_IDS } from "./lab/faults.js";
import { DESTINATION_IDS } from "./lab/report.js";

class SiteActions {
  static registerActions(actions) {
    actions.register(SiteActions.readStateAction());
    actions.register(SiteActions.runScenarioAction());
    actions.register(SiteActions.reportAction());
    actions.register(SiteActions.contractAction());
  }

  static readStateAction() {
    return {
      name: "get_lab_state",
      description: "Read Limbo's catalogue of faults, callers and partners (with ids and plain descriptions), the scenario selected on the page, the last run's verdicts for the caller under test and for the Limbo protocol, and the live findings from probing the challenge's reference runtime. Call it before answering about faults, callers, results or the reference runtime, and again in each turn that needs it: the visitor can also use the page.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => App.page.getState(),
    };
  }

  static runScenarioAction() {
    return {
      name: "run_scenario",
      description: "Call it only when the visitor asks to run or see a scenario. Run one simulated write in this tab: the chosen caller and the Limbo protocol each face the same fault against the same partner. Shows the result on the page and returns both verdicts (jobs the partner recorded, the caller's answer, and each check). Use ids from website_get_lab_state. Nothing outside this tab changes. Returns ok false with a reason for an unknown id.",
      // Only this tab's lab display changes, and the visitor can run another scenario.
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["fault"],
        properties: {
          fault: { type: "string", enum: FAULT_IDS, description: "Fault id from website_get_lab_state." },
          caller: { type: "string", enum: CALLER_IDS.filter(id => id !== "limbo"), description: "Caller under test. Defaults to the page's selection." },
          destination: { type: "string", enum: DESTINATION_IDS, description: "Partner id. Defaults to the page's selection." },
          seed: { type: "integer", minimum: 1, maximum: 9999, description: "Seed for timing. Only the late_reply fault depends on it." },
        },
      },
      execute: args => App.page.runScenario(args),
    };
  }

  static reportAction() {
    return {
      name: "get_resilience_report",
      description: "Run the full benchmark for one partner: every caller against every fault, 20 seeds each, and return pass, open (safe but unresolved) and unsafe counts per cell plus duplicate totals. Changes nothing. Use it for questions such as which caller is safest or which faults cause duplicates.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["destination"],
        properties: {
          destination: { type: "string", enum: DESTINATION_IDS, description: "Partner id: careful, naive or overclaiming." },
        },
      },
      execute: args => App.page.getReport(args),
    };
  }

  static contractAction() {
    return {
      name: "check_recovery_contract",
      description: "Check a recovery contract (.well-known/agent-recovery.json) given as JSON text: returns whether it is valid, its errors and its warnings. Changes nothing. Use it when the visitor pastes a contract or asks what one must contain.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["contract"],
        properties: {
          contract: { type: "string", minLength: 2, maxLength: 20000, description: "The contract, as JSON text." },
        },
      },
      execute: args => App.page.checkContract(args),
    };
  }
}

export const registerActions = SiteActions.registerActions;
