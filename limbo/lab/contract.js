// Recovery contracts: what a partner site declares about how a caller can recover a
// write whose outcome is unknown. A partner publishes it beside its agent-manifest.json,
// at .well-known/agent-recovery.json. Limbo reads it, and then tests whether the partner
// actually keeps it: a contract is a claim, not a proof.
//
// Deliberately absent: any retry or backoff policy. The spec forbids the browser runtime
// from repeating a write whose outcome is unknown, so a contract never invites a blind
// retry. Recovery is a status lookup, then at most a resend with the SAME key.

export const CONTRACT_VERSION = "limbo-recovery/0.1";
export const CONTRACT_PATH = ".well-known/agent-recovery.json";

const NAME = /^[A-Za-z][\w-]{0,79}$/;

/**
 * Check a contract. Returns {ok, errors, warnings}. Never throws on bad input.
 */
export function validateContract(contract) {
  const errors = [];
  const warnings = [];
  const plain = v => !!v && typeof v === "object" && !Array.isArray(v);
  if (!plain(contract)) return { ok: false, errors: ["The contract must be a JSON object."], warnings };
  if (contract.specVersion !== CONTRACT_VERSION) errors.push(`specVersion must be "${CONTRACT_VERSION}".`);
  if (typeof contract.network !== "string" || !NAME.test(contract.network)) errors.push("network must be the network name from agent-manifest.json.");
  for (const key of Object.keys(contract)) {
    if (/retry|backoff/i.test(key)) errors.push(`"${key}": a recovery contract must not declare retries; the spec forbids repeating a write whose outcome is unknown.`);
    else if (!["specVersion", "network", "actions", "notes"].includes(key)) errors.push(`Unknown field "${key}".`);
  }
  if (!plain(contract.actions) || !Object.keys(contract.actions).length) {
    errors.push("actions must name at least one write action.");
    return { ok: false, errors, warnings };
  }
  for (const [name, a] of Object.entries(contract.actions)) {
    const at = `actions.${name}`;
    if (!NAME.test(name)) errors.push(`${at}: not a valid action name.`);
    if (!plain(a)) { errors.push(`${at} must be an object.`); continue; }
    for (const key of Object.keys(a)) {
      if (/retry|backoff/i.test(key)) errors.push(`${at}.${key}: a recovery contract must not declare retries.`);
      else if (!["effect", "idempotent", "idempotencyKeyArgument", "dedupeWindowSeconds", "statusAction", "compensation"].includes(key)) errors.push(`${at}: unknown field "${key}".`);
    }
    if (!["write", "irreversible"].includes(a.effect)) errors.push(`${at}.effect must be "write" or "irreversible".`);
    if (typeof a.idempotent !== "boolean") errors.push(`${at}.idempotent must be true or false.`);
    if (a.idempotent === true) {
      if (typeof a.idempotencyKeyArgument !== "string" || !NAME.test(a.idempotencyKeyArgument)) errors.push(`${at}.idempotencyKeyArgument must name the argument that carries the caller's key.`);
      if (!Number.isInteger(a.dedupeWindowSeconds) || a.dedupeWindowSeconds < 60) errors.push(`${at}.dedupeWindowSeconds must be a whole number of at least 60.`);
    }
    if (a.statusAction !== undefined && (typeof a.statusAction !== "string" || !NAME.test(a.statusAction))) errors.push(`${at}.statusAction must be an action name.`);
    if (a.statusAction === undefined) warnings.push(`${at}: no statusAction, so a caller can never resolve an unknown outcome; it can only tell the visitor to check.`);
    if (a.idempotent === false && a.statusAction === undefined) warnings.push(`${at}: neither idempotent nor checkable. After a timeout the only safe answer is "unknown".`);
    if (a.compensation !== undefined) {
      if (!plain(a.compensation) || typeof a.compensation.action !== "string" || !NAME.test(a.compensation.action)) errors.push(`${at}.compensation.action must be an action name.`);
      else if (a.compensation.requiresConsent !== true) errors.push(`${at}.compensation.requiresConsent must be true: an undo is a new write the visitor approves.`);
    }
  }
  return { ok: errors.length === 0, errors, warnings };
}

/**
 * What a caller may rely on for one action, from a VALID contract (or none).
 * With no contract, or an invalid one, it may rely on nothing.
 */
export function capabilities(contract, action) {
  const none = { declared: false, idempotent: false, statusAction: null, keyArgument: null };
  if (!contract || !validateContract(contract).ok) return none;
  const a = contract.actions[action];
  if (!a) return none;
  return {
    declared: true,
    idempotent: a.idempotent === true,
    statusAction: a.statusAction || null,
    keyArgument: a.idempotent ? a.idempotencyKeyArgument : null,
  };
}

/** The contract a demo courier publishes. A naive courier publishes none. */
export function courierContract({ idempotent = true, status = true } = {}) {
  const action = {
    effect: "irreversible",
    idempotent,
    ...(idempotent ? { idempotencyKeyArgument: "operationKey", dedupeWindowSeconds: 86400 } : {}),
    ...(status ? { statusAction: "get_job_status" } : {}),
    compensation: { action: "cancel_job", requiresConsent: true },
  };
  return { specVersion: CONTRACT_VERSION, network: "courier", actions: { place_job: action } };
}
