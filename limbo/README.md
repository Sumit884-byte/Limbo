# Limbo

**The partner may have acted. The reply never came. Did it happen?**

Limbo is an open agentic website that breaks writes between agentic websites on purpose
and scores what the caller does next, from what the partner actually recorded. It is an
entry to the Open Agentic Web Challenge and follows the Worldwide Agentic Web MVP spec,
Profile 0.3 (18 November 2026).

The spec (§3.1) says a write that times out after it begins MUST be reported as an
unknown outcome, and the browser runtime MUST NOT repeat it on its own. Limbo tests
whether that rule actually keeps visitors safe, and what else a caller needs.

## What it shows

- **Lab:** pick a fault, a caller and a partner. The caller under test and the Limbo
  protocol face the same fault side by side, with a full trace and deterministic checks.
- **Recovery contract:** a partner can publish `.well-known/agent-recovery.json`
  declaring, per write action, whether a repeated key is recorded once and which read
  reports a key's status. The page checks a pasted contract; the lab checks whether a
  partner keeps it. Example: `contract/courier.agent-recovery.json`.
- **Benchmark:** 4 callers × 7 faults × 3 partners × 20 seeds = 1,680 seeded runs.
  Seeds change only the timing of the late-delivery race; the other faults are the same
  on every seed.
- **Reference runtime probes:** three probes call the challenge's own runtime code
  (`runtime/`, copied unchanged from the agentify-website skill) with a demo action and
  no model.
- **Assistant:** a one-agent network (`limbo_guide`) with three website tools. Other
  agentic websites can call it; its bridge shares only deterministic reads.

## Findings so far

From `node bench/run.mjs` and the probes:

| Caller (careful partner) | Unsafe runs | Duplicate jobs |
| --- | --- | --- |
| Naive retry | 80 / 140 | 60 |
| Reference runtime + eager model | 80 / 140 | 60 |
| Reference runtime + cautious model | 40 / 140 | 20 |
| Limbo protocol | 0 / 140 | 0 |

Reference runtime, tested directly:

1. A write that times out is reported `unknown` and is not repeated. **Meets the spec.**
2. A failure before anything was sent ("Action bridge unavailable … no action was
   sent") is also reported `unknown`. Safe, but the visitor cannot tell it is safe to
   try again.
3. Each tool call gets a fresh `crypto.randomUUID()` request id (`runner.js`). If the
   model calls the same write again after `unknown`, a partner that deduplicates by
   request id records two jobs. The runtime keeps the letter of the rule; the model can
   still repeat the write.

Against the **overclaiming courier**, whose contract promises deduplication it does not
do, the Limbo protocol has 35 unsafe runs out of 140, all blamed on the partner: 20 from
duplicate deliveries and 15 from the late-delivery race, where Limbo resent with the
same key because the contract said that was safe. A contract is a claim; the lab tests it.

"Eager model" and "cautious model" are modelled behaviours, not measurements of a
specific LLM. The probes above are measurements of the runtime code.

## The Limbo protocol

0. Trust only what is declared: read the partner's recovery contract first. With none,
   assume no deduplication and no status lookup.
1. Key the intent, not the call: one operation key from the visitor's request and
   approval, sent as the idempotency key on every attempt.
2. Save a checkpoint that survives a reload before the write leaves the page.
3. A failure before sending is a safe failure, not `unknown`.
4. After a timeout, look the key up before any resend; resend only with the same key and
   only to a partner that deduplicates.
5. If the partner republished after the visitor approved, ask again before sending.

## Files

| Path | What it is |
| --- | --- |
| `index.html` | Overview: the problem, headline numbers computed live, links to each page |
| `lab.html` | The lab and the assistant (the only page that mounts it, as the skill requires) |
| `benchmark.html`, `findings.html`, `contract.html`, `protocol.html` | Benchmark matrix, reference-runtime probes, recovery contract and checker, protocol and grading |
| `styles.css`, `lab-page.js` | Shared styles; `App.page` holds state and operations and renders whichever sections a page has |
| `../tools/build_pages.py` | Writes the six pages from one shared header, nav and footer |
| `../devserver/limbo-gemini.mjs` | Local server whose chat uses a Gemini key from an `.env` file, held server-side |
| `lab/` | Deterministic engine: world, faults, callers, harness, report, runtime probes |
| `site-actions.js` | The page's operations as `website_*` tools |
| `limbo.hocon` | Network source; `limbo.network.json` is built from it |
| `agent-manifest.json`, `links.json` | Public bundle files |
| `bridge/bridge-actions.js` | Reads shared with other agentic websites (`"*"`: public, deterministic) |
| `site.js`, `assistant.css` | Assistant mount, from the skill's templates |
| `runtime/` | The challenge's browser runtime, unchanged |
| `lab/contract.js`, `contract/` | Recovery contract validator and an example contract |
| `bench/run.mjs` | Writes `data/benchmark.json` |
| `tests/` | Conformance and engine tests |

Generated (do not edit): `limbo.network.json`, `agent-mcp.json`, `.well-known/`,
`bridge/action-bridge.html`, `bridge/agent-manifest.json`.

## Run and check

From the repository root (Node 22+):

```shell
SKILL=vendor/agentic-web/skills/agentify-website
node $SKILL/scripts/build_network.mjs limbo/limbo.hocon --manifest limbo/agent-manifest.json --check
node --test "limbo/tests/*.test.mjs"
node limbo/bench/run.mjs
node $SKILL/scripts/serve_site.mjs limbo --port 8090
```

Open http://127.0.0.1:8090/. The lab, benchmark and probes need no key. The assistant
needs your own LLM key in ⚙ AI model settings.

## Limits

- Every run is a simulation in the visitor's tab. No real orders, payments or messages.
- Results describe the named scenarios only. They are not a certification.
- The courier is simulated in-page; a second-origin demo partner is planned.
- The network file, including its instructions, is public.
