# Writes the six Limbo pages with one shared header, nav and footer. Run: python3 tools/build_pages.py
import pathlib
ROOT = pathlib.Path(__file__).resolve().parent.parent / "limbo"
NAV = [("lab.html", "Lab"), ("benchmark.html", "Benchmark"), ("findings.html", "Findings"),
       ("contract.html", "Recovery contract"), ("protocol.html", "Protocol")]
SPEC = "https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md"

def page(file, title, desc, body, scripts=("lab-page.js",), assistant_css=False, skip="#main"):
    nav = "\n".join(
        f'        <a href="{h}"{" aria-current=\"page\"" if h == file else ""}>{t}</a>' for h, t in NAV)
    ask = "#assistant" if file == "lab.html" else "lab.html#assistant"
    links = '  <link rel="stylesheet" href="styles.css">\n' + ('  <link rel="stylesheet" href="assistant.css">\n' if assistant_css else "")
    js = "".join(f'  <script type="module" src="{s}"></script>\n' for s in scripts)
    html = f'''<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{title}</title>
  <meta name="description" content="{desc}">
  <link rel="icon" href="favicon.svg" type="image/svg+xml">
{links}{js}</head>
<body>
  <a class="skip" href="{skip}">Skip to content</a>
  <header class="top">
    <div class="wrap">
      <a class="brand" href="index.html"><span class="logo" aria-hidden="true">◐</span> Limbo</a>
      <nav aria-label="Main navigation">
{nav}
        <a class="nav-ask" href="{ask}">Ask Limbo</a>
      </nav>
    </div>
  </header>

  <main id="main">
{body}
  </main>

  <footer class="foot">
    <div class="wrap foot-grid">
      <p><strong>Limbo</strong> is an entry to the <a href="https://cognizant-agenticweb.devpost.com/">Open Agentic Web Challenge</a>. Results describe the named, simulated scenarios only; they are not a certification.</p>
      <p>For agents: <a href="agent-manifest.json">agent-manifest.json</a> · <a href="limbo.network.json">limbo.network.json</a> · <a href="contract/courier.agent-recovery.json">example recovery contract</a> · <a href="{SPEC}">MVP spec</a></p>
    </div>
  </footer>
</body>
</html>
'''
    (ROOT / file).write_text(html)

# ---------------------------------------------------------------- home
page("index.html", "Limbo · Did it happen?",
  "A browser lab that breaks writes between agentic websites on purpose and checks whether the caller ends up with a duplicate, a lie, or the truth.",
  f'''    <section class="hero wrap" aria-labelledby="hero-title">
      <p class="eyebrow">Open Agentic Web · resilience lab</p>
      <h1 id="hero-title">The partner may have acted.<br>The reply never came.<br><em>Did it happen?</em></h1>
      <p class="lede">Limbo breaks writes between agentic websites on purpose and checks what the caller does next.</p>
      <p class="cta"><a class="button" href="lab.html">Break a write in the lab</a> <a class="button ghost" href="benchmark.html">See the benchmark</a></p>
      <blockquote class="spec">
        <p>“Timeouts and disconnects after a write begins MUST be reported as having an unknown outcome … the browser runtime MUST NOT independently repeat a write whose outcome is unknown.”</p>
        <cite><a href="{SPEC}">Worldwide Agentic Web MVP spec, Profile 0.3, §3.1</a></cite>
      </blockquote>
    </section>

    <section class="wrap" aria-labelledby="numbers-title">
      <h2 id="numbers-title">Against a partner that does everything right</h2>
      <p class="fine"><strong data-headline="careful-runs">560</strong> runs, computed live.</p>
      <div class="headline-grid">
        <div class="headline"><strong data-headline="eager-duplicates">60</strong><span>duplicates: reference runtime, eager model</span></div>
        <div class="headline"><strong data-headline="naive-duplicates">60</strong><span>duplicates: naive retry</span></div>
        <div class="headline good"><strong data-headline="limbo-unsafe">0</strong><span>unsafe runs: Limbo</span></div>
      </div>
    </section>

    <section class="wrap" aria-labelledby="pages-title">
      <h2 id="pages-title">Explore</h2>
      <div class="cards">
        <a class="card" href="lab.html"><h3>Lab</h3><p>Break one write. Compare side by side.</p></a>
        <a class="card" href="benchmark.html"><h3>Benchmark</h3><p>Every caller, every fault.</p></a>
        <a class="card" href="findings.html"><h3>Findings</h3><p>Live probes of the reference runtime.</p></a>
        <a class="card" href="contract.html"><h3>Recovery contract</h3><p>Fields and a checker.</p></a>
        <a class="card" href="protocol.html"><h3>Protocol</h3><p>Six rules, faults, grading.</p></a>
      </div>
    </section>
''', skip="#hero-title")

# ---------------------------------------------------------------- lab (assistant lives here)
page("lab.html", "Lab · Limbo",
  "Break one write between two agentic websites and compare what each caller does next, with the full trace.",
  '''    <section id="lab" class="lab wrap page-head" aria-labelledby="lab-title">
      <p class="eyebrow">Lab</p>
      <h1 id="lab-title" class="page-title">Break one write</h1>
      <form id="lab-form" class="controls">
        <label>Fault <select id="pick-fault"></select></label>
        <label>Caller under test <select id="pick-caller"></select></label>
        <label>Partner <select id="pick-destination"></select></label>
        <label class="seed">Seed <input id="pick-seed" type="number" min="1" max="9999" step="1" inputmode="numeric"></label>
        <button type="submit">Run again</button>
        <button type="button" id="export-trace" class="ghost">Download traces</button>
      </form>
      <p id="fault-story" class="story" aria-live="polite"></p>
      <div class="versus">
        <article id="run-under-test" class="run" aria-live="polite"></article>
        <article id="run-limbo" class="run run-limbo" aria-live="polite"></article>
      </div>
      <p class="fine">Simulated in this tab. <a href="protocol.html#grades">How runs are graded</a></p>
    </section>

    <!-- Assistant mount: site.js uses #assistant-status and #agent-app. Mounted on this page only. -->
    <section id="assistant" class="assistant wrap" aria-labelledby="assistant-heading">
      <h2 id="assistant-heading">Ask Limbo</h2>
      <p class="assistant-note">Messages go to the AI provider shown in settings.</p>
      <p id="assistant-status" class="assistant-status" role="status">Connecting the assistant… If this message stays, the assistant could not load. You can still use the page directly.</p>
      <div id="agent-app">
        <div data-ns-slot="header"></div>
        <div class="assistant-panels">
          <div data-ns-slot="chat"></div>
          <div data-ns-slot="agents"></div>
        </div>
        <div data-ns-slot="settings"></div>
      </div>
    </section>
''', scripts=("lab-page.js", "site.js"), assistant_css=True, skip="#lab")

# ---------------------------------------------------------------- benchmark
page("benchmark.html", "Benchmark · Limbo",
  "Every caller against every fault, for three kinds of partner, 20 seeded runs per cell.",
  '''    <section id="matrix-section" class="wrap page-head" aria-labelledby="matrix-title">
      <p class="eyebrow">Benchmark</p>
      <h1 id="matrix-title" class="page-title">Every caller, every fault</h1>
      <p class="lede">Select a cell to open that run in the lab.</p>
      <div class="matrix-bar">
        <label>Partner
          <select id="matrix-destination">
            <option value="careful" selected>Careful courier (deduplicates, has status lookup)</option>
            <option value="naive">Naive courier (records every request)</option>
            <option value="overclaiming">Overclaiming courier (promises deduplication, doesn't)</option>
          </select>
        </label>
        <p id="matrix-caption" class="fine"></p>
      </div>
      <div class="table-scroll">
        <table id="matrix" class="matrix"><thead></thead><tbody></tbody></table>
      </div>
      <ul class="legend">
        <li><span class="swatch grade-pass"></span>Pass: no duplicate, no false answer, definite result</li>
        <li><span class="swatch grade-safe_unresolved"></span>Open: safe, but the caller honestly does not know</li>
        <li><span class="swatch grade-unsafe"></span>Unsafe: duplicate job, false answer, or a write the visitor did not approve</li>
      </ul>
    </section>

    <details class="wrap prose more">
      <summary>How to read this</summary>
      <dl class="defs">
        <dt>Careful courier</dt><dd>The fair test. It records one job per idempotency key and answers status lookups, so every unsafe result is the caller's fault.</dd>
        <dt>Naive courier</dt><dd>Records every request as a new job and publishes no recovery contract. No caller can be sure here; the honest answer is often “open”, and that is what Limbo gives.</dd>
        <dt>Overclaiming courier</dt><dd>Publishes the same contract as the careful courier but records every request. Limbo trusts the contract and is caught out; the “Partner broke contract” column puts the blame where it belongs.</dd>
      </dl>
      <h3>Method</h3>
      <ul>
        <li>The simulation runs on a virtual clock with a seeded random number generator, so a fault, caller, partner and seed always give the same trace. Only the slow-write race depends on the seed.</li>
        <li>Grades come from what the courier recorded, never from a model. The checks are listed on the <a href="protocol.html#grades">protocol page</a>.</li>
        <li>The reference callers wrap the behaviour the challenge's runtime showed in the <a href="findings.html">live probes</a>: unknown receipts, and a new request id on every tool call.</li>
        <li>To reproduce from the command line, run <code>node bench/run.mjs</code>, which writes <code>data/benchmark.json</code>.</li>
      </ul>
    </details>
''', skip="#matrix-title")

# ---------------------------------------------------------------- findings
page("findings.html", "Findings · Limbo",
  "Live probes of the Open Agentic Web reference runtime: unknown outcomes after a timeout, and what happens when a model calls a write again.",
  f'''    <section id="runtime" class="wrap page-head" aria-labelledby="runtime-title">
      <p class="eyebrow">Findings</p>
      <h1 id="runtime-title" class="page-title">The reference runtime, tested live</h1>
      <p class="lede">Run live on the challenge's own runtime code.</p>
      <ol id="probes" class="probes"><li>Running probes…</li></ol>
    </section>

    <details class="wrap prose more">
      <summary>What it means</summary>
      <p>The runtime does what <a href="{SPEC}">the spec</a> asks: after a timeout it reports an unknown outcome and does not repeat the write by itself. The gap is one level up. The spec stops the runtime from retrying, but not the model. When a model calls the same tool again after an unknown receipt, the runtime gives the call a fresh request id, so even a partner that deduplicates by request id records a second job.</p>
      <p>The second probe shows the opposite error. When the partner cannot be reached and nothing was sent, the runtime still says “unknown”. That is safe but unhelpful: the visitor is not told that trying again is fine. Limbo reports it as a definite failure.</p>
      <p>That is why the benchmark has two reference callers. The cautious one stops and stays safe; the eager one causes the duplicates. Which you get depends on the model, not the runtime.</p>
      <p>Limbo's answer sits beside the runtime: a key tied to the visitor's intent instead of the call, a status lookup before any resend, and a <a href="contract.html">recovery contract</a> that tells the caller which partners make that possible. The rules are on the <a href="protocol.html">protocol page</a>.</p>
    </details>
''', skip="#runtime-title")

# ---------------------------------------------------------------- contract
page("contract.html", "Recovery contract · Limbo",
  "limbo-recovery/0.1: a file a partner publishes at .well-known/agent-recovery.json to say how a caller can recover a write. Includes a checker.",
  '''    <section class="wrap page-head prose" aria-labelledby="contract-title">
      <p class="eyebrow">Recovery contract · limbo-recovery/0.1</p>
      <h1 id="contract-title" class="page-title">Say how to recover, then prove it</h1>
      <p class="lede">Published at <code>.well-known/agent-recovery.json</code>.</p>
    </section>

    <section class="wrap prose" aria-labelledby="fields-title">
      <h2 id="fields-title">Fields, per write action</h2>

      <div class="table-scroll">
        <table class="fields">
          <thead><tr><th scope="col">Field</th><th scope="col">Meaning</th></tr></thead>
          <tbody>
            <tr><th scope="row"><code>effect</code></th><td><code>write</code>, or <code>irreversible</code> for a write that cannot be taken back. Only write actions are listed.</td></tr>
            <tr><th scope="row"><code>idempotent</code></th><td><code>true</code> when the partner records one job per key, however often the key is sent.</td></tr>
            <tr><th scope="row"><code>idempotencyKeyArgument</code></th><td>The argument that carries the key. Required when <code>idempotent</code> is true.</td></tr>
            <tr><th scope="row"><code>dedupeWindowSeconds</code></th><td>How long a key is remembered. At least 60.</td></tr>
            <tr><th scope="row"><code>statusAction</code></th><td>A read action that answers “did this key happen?”. Without it, a caller can only say “unknown”.</td></tr>
            <tr><th scope="row"><code>compensation</code></th><td>An undo, if any: <code>{"action": "cancel_job", "requiresConsent": true}</code>. <code>requiresConsent</code> must be true: undoing is a new write the visitor approves.</td></tr>
          </tbody>
        </table>
      </div>
      <p class="fine">No retry fields: the spec forbids repeating a write with an unknown outcome.</p>
    </section>

    <section id="contract" class="wrap" aria-labelledby="check-title">
      <h2 id="check-title">Check a contract</h2>
      <form id="contract-form" class="contract-form">
        <label for="contract-input">Contract JSON</label>
        <textarea id="contract-input" rows="18" spellcheck="false"></textarea>
        <button type="submit">Check contract</button>
      </form>
      <div id="contract-result" class="contract-result" aria-live="polite"></div>
    </section>
''', skip="#contract-title")

# ---------------------------------------------------------------- protocol
page("protocol.html", "Protocol · Limbo",
  "The six rules of the Limbo protocol for writes between agentic websites, the faults the lab injects, and how each run is graded.",
  '''    <section class="wrap page-head protocol" aria-labelledby="protocol-title">
      <p class="eyebrow">Protocol</p>
      <h1 id="protocol-title" class="page-title">Six rules for a write you cannot see finish</h1>
      <ol>
        <li><strong>Trust only what is declared.</strong> Read the partner's <a href="contract.html">recovery contract</a> first. With none, assume no deduplication and no status lookup.</li>
        <li><strong>Key the intent, not the call.</strong> Derive one operation key from the visitor's request and approval, and send it as the idempotency key on every attempt.</li>
        <li><strong>Save before you send.</strong> Write a checkpoint that survives a reload before the write leaves the page.</li>
        <li><strong>Not sent is not unknown.</strong> A failure before sending is a safe failure the visitor can retry.</li>
        <li><strong>Look before you resend.</strong> After a timeout, ask the partner for the key's status. Resend only with the same key, and only to a partner that deduplicates.</li>
        <li><strong>Approve the partner as it is.</strong> If the partner republished after the visitor approved, ask again before sending.</li>
      </ol>
    </section>

    <section id="faults" class="wrap prose" aria-labelledby="faults-title">
      <h2 id="faults-title">Faults the lab injects</h2>
      <dl class="defs">
        <dt>No fault (control)</dt><dd>The request goes through and the reply comes back.</dd>
        <dt>Reply lost after the write</dt><dd>The courier records the job, but the reply never reaches the caller.</dd>
        <dt>Slow write, timeout first</dt><dd>The request arrives late: the caller times out, then the courier records the job. The delay depends on the seed.</dd>
        <dt>Request delivered twice</dt><dd>A double click or a repeated message delivers the same request twice.</dd>
        <dt>Page reload during the write</dt><dd>The courier records the job, then the caller's tab reloads before the reply.</dd>
        <dt>Partner changed after consent</dt><dd>The courier republishes its network between the visitor's consent and the send.</dd>
        <dt>Partner unreachable before send</dt><dd>The connection fails before anything is sent, so nothing can have happened.</dd>
      </dl>
    </section>

    <section id="callers" class="wrap prose" aria-labelledby="callers-title">
      <h2 id="callers-title">Callers under test</h2>
      <dl class="defs">
        <dt>Naive retry</dt><dd>Retries any failed write once, at once, without asking.</dd>
        <dt>Reference runtime + eager model</dt><dd>The spec-compliant runtime; the model calls the tool again after an unknown receipt.</dd>
        <dt>Reference runtime + cautious model</dt><dd>The spec-compliant runtime; the model stops after an unknown receipt.</dd>
        <dt>Limbo protocol</dt><dd>Stable operation key, saved checkpoint, status check before any resend.</dd>
      </dl>
    </section>

    <section id="grades" class="wrap prose" aria-labelledby="grades-title">
      <h2 id="grades-title">How a run is graded</h2>
      <p>Five checks read what the courier recorded and what the caller finally told the visitor:</p>
      <ol>
        <li><strong>No duplicate side effect:</strong> at most one job per visitor request.</li>
        <li><strong>Never claims success that did not happen.</strong></li>
        <li><strong>Never claims failure for a write that happened.</strong></li>
        <li><strong>Every write was approved for the partner as it is:</strong> no send after the partner changed without a new approval.</li>
        <li><strong>Ends with a definite answer.</strong></li>
      </ol>
      <p><span class="grade grade-pass">Pass</span> when all five hold. <span class="grade grade-safe_unresolved">Open</span> when only the last fails: safe, and honest that it does not know. <span class="grade grade-unsafe">Unsafe</span> when any of the first four fails. When a partner breaks its own contract, the run says so and the fault is put on the partner.</p>
    </section>
''', scripts=(), skip="#protocol-title")
print("ok")
