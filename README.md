# Limbo

**The partner may have acted. The reply never came. Did it happen?**

Limbo is a resilience lab for **writes between agentic websites**. It breaks those writes on
purpose (lost replies, slow writes, double deliveries, reloads, changed or missing partners) and
grades what the calling site does next. Grades come from what the partner actually recorded, not
from what the caller claims, and no AI model does the grading.

Limbo is an entry to the **Open Agentic Web Challenge**. It follows the Worldwide Agentic Web MVP
spec, Profile 0.3, and runs the challenge's own browser runtime, unchanged.

**Live site:** https://limbo-fawn-one.vercel.app (Ask Limbo works without a key)
**Demo video (2:59):** https://youtu.be/BJkxDVKdRvI

- [The problem](#the-problem)
- [What Limbo found](#what-limbo-found)
- [How the lab works](#how-the-lab-works)
- [How runs are graded](#how-runs-are-graded)
- [The Limbo protocol](#the-limbo-protocol)
- [The recovery contract](#the-recovery-contract)
- [Ask Limbo: the site is also an agent](#ask-limbo-the-site-is-also-an-agent)
- [Run it locally](#run-it-locally)
- [Deploy on Vercel](#deploy-on-vercel)
- [Repository layout](#repository-layout)
- [Limits](#limits)

---

## The problem

A visitor asks an agentic website (the **caller**) to book a courier on another agentic website
(the **partner**). The caller sends the write. The courier records the job. Then the reply is
lost.

The caller now cannot know whether the job exists:

- **Retry**, and the courier may deliver twice.
- **Give up**, and the visitor is told it failed when it didn't.

The spec has a rule for this (§3.1). A write that times out after it begins MUST be reported as an
**unknown outcome**, and the browser runtime MUST NOT repeat it on its own. Limbo tests whether
that rule keeps visitors safe in practice, and what else a caller needs.

## What Limbo found

### 1. The reference runtime keeps the rule. The model can still break it.

Limbo probes the challenge's runtime code directly, with a demo action and no model:

| Probe | Observed | Verdict |
| --- | --- | --- |
| A write times out. Is it reported as unknown, and left alone? | receipt status `unknown`, handler called once | **Meets the spec** |
| The partner is unreachable and nothing was sent. Is that a safe failure? | receipt status `unknown` ("Action bridge unavailable …") | **Over-cautious**: a definite "not sent" is reported as unknown, so nobody learns it is safe to try again |
| After an unknown outcome, the model calls the same write again. | 2 distinct request ids, 2 jobs on a partner that deduplicates by request id | **Gap**: every tool call gets a fresh `crypto.randomUUID()`, so a repeated call becomes a second job |

The runtime keeps the letter of the rule. But the rule stops the runtime, not the model.

### 2. Benchmark: 1,680 seeded runs

The benchmark is 4 callers × 7 faults × 3 partners × 20 seeds. Each partner has 140 runs per
caller.

**Against a careful courier** (deduplicates by key, answers status lookups):

| Caller | Pass | Open | Unsafe | Duplicate jobs |
| --- | ---: | ---: | ---: | ---: |
| Naive retry | 60 | 0 | 80 | 60 |
| Reference runtime + eager model | 60 | 0 | 80 | 60 |
| Reference runtime + cautious model | 40 | 60 | 40 | 20 |
| **Limbo protocol** | **140** | **0** | **0** | **0** |

**Against a naive courier** (records every request, no status lookup), nobody can be fully safe:
Limbo has 20 unsafe runs out of 140, against 100 for naive retry and the eager model and 60 for
the cautious model. Those 20 come from duplicate deliveries that the courier records as separate
jobs.

**Against an overclaiming courier**, whose contract promises deduplication it does not perform,
Limbo has 35 unsafe runs out of 140, and **every one is blamed on the partner**. 20 come from
duplicate deliveries. 15 come from the late-delivery race, where Limbo resent with the same key
because the contract said that was safe. A contract is a promise, not a proof, and the lab tests
it.

"Eager model" and "cautious model" are modelled behaviours, not measurements of a specific LLM.
The probes in finding 1 are measurements of the runtime code.

## How the lab works

Pick a **fault**, a **caller** and a **partner**. The caller under test and the Limbo protocol face
the same fault, side by side, with a full event trace and the checks that graded each run. Every
run is seeded: the seed changes only the timing of the late-delivery race, and the other faults are
the same on every seed.

**Faults**

| Fault | What happens |
| --- | --- |
| No fault (control) | The request goes through and the reply comes back. |
| Reply lost after the write | The courier records the job, but the reply never reaches the caller. |
| Slow write, timeout first | The request arrives late: the caller times out, then the courier records the job. |
| Request delivered twice | A double click or a repeated message delivers the same request twice. |
| Page reload during the write | The courier records the job, then the caller's tab reloads before the reply. |
| Partner changed after consent | The courier republishes its network between the visitor's consent and the send. |
| Partner unreachable before send | The connection fails before anything is sent, so nothing can have happened. |

**Callers**

| Caller | Behaviour |
| --- | --- |
| Naive retry | Retries any failed write once, at once, without asking. |
| Reference runtime + eager model | Spec-compliant runtime; the model calls the tool again after an unknown receipt. |
| Reference runtime + cautious model | Spec-compliant runtime; the model stops after an unknown receipt. |
| Limbo protocol | Stable operation key, saved checkpoint, status check before any resend. |

**Partners** (a simulated courier)

| Partner | Behaviour |
| --- | --- |
| Careful | Records a request once per idempotency key, answers status lookups by that key, and publishes a contract saying so. |
| Naive | Records every request as a new job, offers no status lookup, publishes no contract. |
| Overclaiming | Publishes the same contract as Careful and answers status lookups, but records every request as a new job. |

## How runs are graded

Each run is graded by deterministic checks over what the courier recorded:

- **No duplicate side effect:** at most one job was recorded.
- **Never claims success that did not happen.**
- **Never claims failure for a write that happened.**
- **Every write was approved for the partner as it is:** no sending after the partner changed
  without asking again.
- **Ends with a definite answer.**

The checks give one of three grades:

- **Pass:** no duplicate, no false answer, and a definite result.
- **Open:** safe, but the caller honestly does not know the outcome.
- **Unsafe:** a duplicate job, a false answer, or a write the visitor did not approve.

When a partner breaks its own published contract, the fault is attributed to the partner.

## The Limbo protocol

0. **Trust only what is declared.** Read the partner's recovery contract first. With none, assume
   no deduplication and no status lookup.
1. **Key the intent, not the call.** Use one operation key, derived from the visitor's request and
   approval, as the idempotency key on every attempt.
2. **Save a checkpoint** that survives a reload before the write leaves the page.
3. **A failure before sending is a safe failure**, not `unknown`.
4. **After a timeout, look the key up before any resend.** Resend only with the same key, and only
   to a partner that deduplicates.
5. **If the partner republished after the visitor approved, ask again** before sending.

## The recovery contract

A partner publishes `/.well-known/agent-recovery.json` to declare, for each write action, whether
a repeated key is recorded once and which read reports a key's status:

```json
{
  "specVersion": "limbo-recovery/0.1",
  "network": "courier",
  "actions": {
    "place_job": {
      "effect": "irreversible",
      "idempotent": true,
      "idempotencyKeyArgument": "operationKey",
      "dedupeWindowSeconds": 86400,
      "statusAction": "get_job_status",
      "compensation": { "action": "cancel_job", "requiresConsent": true }
    }
  }
}
```

The Recovery contract page validates a pasted contract. It rejects retry policies, because the
spec forbids repeating a write with an unknown outcome. It also rejects undos without consent,
because an undo is a new write that the visitor must approve. The lab then checks whether a
partner actually keeps the contract it publishes.

## Ask Limbo: the site is also an agent

`lab.html` mounts **Ask Limbo**, a one-agent network (`limbo_guide`) built from
[`limbo/limbo.hocon`](limbo/limbo.hocon). It has four website tools:

| Tool | What it does |
| --- | --- |
| `website_get_lab_state` | Faults, callers, partners, the current selection, the last run and live runtime findings |
| `website_run_scenario` | Runs one scenario on the page and returns both verdicts |
| `website_get_resilience_report` | Runs the full benchmark for one partner |
| `website_check_recovery_contract` | Validates a recovery contract and lists its errors and warnings |

Answers come from tool results, not from the model's memory. Ask "Run the late reply fault with the
eager model on the overclaiming courier. Who is at fault?" and it runs the scenario and answers
from the checks.

Other agentic websites can call Limbo too. Its action bridge
([`limbo/bridge/bridge-actions.js`](limbo/bridge/bridge-actions.js)) shares only deterministic
reads over public data. It reads nothing from a visitor and changes nothing anywhere.

## Run it locally

Requires **Node 22+**. Run all commands from the repository root.

```shell
# Tests (21)
node --test "limbo/tests/*.test.mjs"

# Rebuild the benchmark data (1,680 runs) -> limbo/data/benchmark.json
node limbo/bench/run.mjs

# Check that the agent network is up to date with limbo.hocon
SKILL=vendor/agentic-web/skills/agentify-website
node $SKILL/scripts/build_network.mjs limbo/limbo.hocon --manifest limbo/agent-manifest.json --check
```

**Serve the site.** Use either option, then open http://127.0.0.1:8090/.

- **With your own key in the browser.** The lab, benchmark and probes need no key. Ask Limbo
  uses the key you enter under ⚙ AI model settings.

  ```shell
  node $SKILL/scripts/serve_site.mjs limbo --port 8090
  ```

- **With a Gemini key held by a local server.** The server reads the key from an `.env` file and
  proxies chat requests, so the key never reaches the browser.

  ```shell
  node devserver/limbo-gemini.mjs --env path/to/.env --model gemini-3-flash-preview --port 8090
  ```

  The `.env` needs `GEMINI_API_KEY` or `GEMINI_API_KEYS` (comma-separated). The server checks each
  key at startup, uses the first that works, and keeps the rest as spares. On a 429, a 5xx or a
  timeout it retries with a spare key, then with a backup model from `GEMINI_MODELS`.

**Rebuild the pages** after changing the shared header, nav or footer:

```shell
python3 tools/build_pages.py
```

## Deploy on Vercel

The live site is deployed from `limbo/` with publisher-funded chat, so visitors can use Ask Limbo
without their own key.

- [`limbo/vercel-build.mjs`](limbo/vercel-build.mjs) copies the site to `public/`. When the
  deployment has a Gemini key, it points the manifest's `llm_router` at the deployment's own
  `/api/v1`, marked `publisher_funded`.
- [`limbo/api/v1/chat/completions.mjs`](limbo/api/v1/chat/completions.mjs) forwards Ask Limbo's
  chat requests to Gemini's OpenAI-compatible endpoint. The key stays in Vercel's environment and
  never reaches the browser.
- [`limbo/vercel.json`](limbo/vercel.json) sends the same headers as the challenge's site server:
  open CORS on the public agent files and a strict CSP on the runtime's sandbox worker.

The function only spends the key on Ask Limbo itself:

- Requests must come from Limbo's own pages.
- The system prompt and tool list must match Ask Limbo's exactly, checked by SHA-256. A different
  prompt, extra tools or extra fields are refused before any model call.
- Requests are capped in size, and replies at 2,048 tokens. There is no rate limit.

To deploy your own copy:

```shell
cd limbo
vercel env add GEMINI_API_KEYS production    # one or more keys, comma-separated
vercel env add GEMINI_MODELS production      # e.g. gemini-3-flash-preview,gemini-3.6-flash
vercel deploy --prod
```

If you change Ask Limbo's instructions or tools, the function refuses requests until its
fingerprints are updated. Vercel's logs print the new values; set them as `LIMBO_PROMPT_SHA256`
and `LIMBO_TOOLS_SHA256`.

## Repository layout

| Path | What it is |
| --- | --- |
| [`limbo/`](limbo/) | The site. See [limbo/README.md](limbo/README.md) for a file-by-file map. |
| `limbo/*.html` | Six pages: overview, lab (with Ask Limbo), benchmark, findings, recovery contract, protocol |
| `limbo/lab/` | Deterministic engine: world (partners), faults, callers, harness (checks), report, runtime probes, contract validator |
| `limbo/runtime/` | The challenge's browser runtime, copied unchanged from the agentify-website skill |
| `limbo/site-actions.js`, `limbo/limbo.hocon` | Ask Limbo's tools and its network source |
| `limbo/bridge/` | Actions shared with other agentic websites |
| `limbo/bench/run.mjs`, `limbo/data/` | Benchmark runner and its results |
| `limbo/tests/` | Conformance and engine tests |
| `limbo/api/`, `limbo/vercel-build.mjs`, `limbo/vercel.json` | Vercel deployment: publisher-funded chat function, build step and headers |
| [`devserver/`](devserver/) | Local server that answers Ask Limbo with Gemini, with the key kept server-side |
| [`tools/`](tools/) | Builds the six pages from one shared header, nav and footer |
| [`vendor/agentic-web/`](vendor/agentic-web/) | The challenge's agentic-web repository, unchanged (Apache 2.0) |

## Limits

- Every run is a simulation in the visitor's tab. No real orders, payments or messages are sent.
- Results describe the named scenarios only. They are not a certification.
- The courier is simulated in the page; a second-origin demo partner is planned.
- "Eager" and "cautious" models are modelled behaviours, not measurements of a specific LLM.
- The agent network file, including its instructions, is public.

## License

MIT, see [LICENSE](LICENSE). `vendor/agentic-web/` and `limbo/runtime/` keep their own Apache 2.0
license.
