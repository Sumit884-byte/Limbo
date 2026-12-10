// Checks how the skill's runtime fits consent cards to the limits on each visitor
// message (issue #129). The time a visitor spends reading a card is theirs, so it does
// not use up the message's 90 seconds. A partner call over a limit is skipped without a
// card, so the visitor is only asked about a call that will run.
// Run from the repository root: node --test "tests/**/*.test.mjs"
// The sites, the router and the key are fakes behind a stub fetch. No model is called.
// The clock is moved forward instead of waiting, so each test takes milliseconds.
import assert from "node:assert/strict";
import test from "node:test";
import { Engine } from "../../../../skills/agentify-website/runtime/engine.js";
import { FakeSites } from "./fake_sites.mjs";

/**
 * Runs one visitor turn through the Engine, on a caller site whose front agent calls a
 * partner network, and records each consent card the visitor is shown.
 */
class ConsentLimitsTest {
  /**
   * Build sites where the caller's front agent calls the partner as scripted, then
   * answers. The partner's front agent answers at once.
   *
   * :param calls: The tools the caller's front agent calls, one per model call.
   * :return: The fake sites.
   */
  static sites(calls) {
    const caller = FakeSites.network({}, [
      FakeSites.agent("caller_front", [FakeSites.PARTNER_URL], {}),
    ]);
    const partner = FakeSites.network({}, [
      FakeSites.agent("partner_front", [], {}),
    ]);
    return new FakeSites(caller, partner, {
      caller_front: calls,
    });
  }

  /**
   * Move Date.now() forward as if time had passed, until restore().
   *
   * :return: The clock: skip(ms) moves it on, restore() puts back the real one.
   */
  static clock() {
    const realNow = Date.now;
    let skipped = 0;
    Date.now = () => realNow() + skipped;
    return {
      skip(ms) {
        skipped += ms;
      },
      restore() {
        Date.now = realNow;
      },
    };
  }

  /**
   * Run one visitor turn on the caller site.
   *
   * :param sites: The fake sites.
   * :param answer: Called for each card with what it shows and its number, from 0.
   *   Returns the visitor's answer: "allow", "always" or "decline".
   * :return: The run: the cards shown, the trace events and the turn's result.
   */
  static async runTurn(sites, answer) {
    const run = {
      cards: [],
      trace: [],
      result: null,
    };
    sites.install();
    try {
      const engine = new Engine({
        originUrl: FakeSites.CALLER,
        byokKey: FakeSites.KEY,
        modelOverride: "visitor-model",
      });
      engine.onConsent = async (info) => {
        run.cards.push(info);
        return answer(info, run.cards.length - 1);
      };
      run.trace = engine.trace.events;
      run.result = await engine.runTurn(FakeSites.REQUEST);
    } finally {
      sites.restore();
    }
    return run;
  }

  /**
   * The reasons of the run's skipped partner calls.
   *
   * :param run: The run from runTurn().
   * :return: Each composition_limit note's reason, in order.
   */
  static skips(run) {
    const reasons = [];
    for (const event of run.trace) {
      if (event.phase === "note" && event.kind === "composition_limit") {
        reasons.push(event.reason);
      }
    }
    return reasons;
  }

  /**
   * A visitor who reads a card for 95 seconds, then allows it, gets the call. The time
   * on the card does not count against the message's 90 seconds.
   */
  static async testCardTimeIsTheVisitors() {
    const sites = ConsentLimitsTest.sites([FakeSites.PARTNER_TOOL]);
    const clock = ConsentLimitsTest.clock();
    try {
      const run = await ConsentLimitsTest.runTurn(sites, () => {
        clock.skip(95_000);
        return "allow";
      });
      assert.equal(run.cards.length, 1);
      assert.deepEqual(ConsentLimitsTest.skips(run), [], "The allowed call was skipped.");
      assert.equal(sites.calls("partner_front"), 1, "The partner did not run after the visitor allowed it.");
      assert.equal(run.result.text, "caller_front answer");
      assert.deepEqual(sites.unexpected, []);
    } finally {
      clock.restore();
    }
  }

  /**
   * The 90 seconds still hold for the agents' own time. When they pass during a model
   * call, the partner call is skipped, and the visitor is not asked about it.
   */
  static async testAgentTimeStillCounts() {
    const sites = ConsentLimitsTest.sites([FakeSites.PARTNER_TOOL]);
    const clock = ConsentLimitsTest.clock();
    const chat = sites.chat.bind(sites);
    sites.chat = (init) => {
      // The front agent's first model call takes 91 seconds.
      if (sites.requests.length === 0) {
        clock.skip(91_000);
      }
      return chat(init);
    };
    try {
      const run = await ConsentLimitsTest.runTurn(sites, () => "allow");
      assert.equal(run.cards.length, 0, "The visitor was asked about a call that was then skipped.");
      assert.deepEqual(ConsentLimitsTest.skips(run), ["the composition deadline was reached"]);
      assert.equal(sites.calls("partner_front"), 0);
      assert.equal(run.result.text, "caller_front answer");
    } finally {
      clock.restore();
    }
  }

  /**
   * A second call to the same partner in one message is skipped without a card.
   */
  static async testSecondCallHasNoCard() {
    const sites = ConsentLimitsTest.sites([FakeSites.PARTNER_TOOL, FakeSites.PARTNER_TOOL]);
    const run = await ConsentLimitsTest.runTurn(sites, () => "allow");
    assert.equal(run.cards.length, 1, "The visitor was asked about a call that was then skipped.");
    assert.deepEqual(ConsentLimitsTest.skips(run), ["that network was already consulted for this query"]);
    assert.equal(sites.calls("partner_front"), 1);
  }

  /**
   * Two calls to the same partner in one model step run in parallel. Only one asks, and
   * the partner runs once.
   */
  static async testParallelCallsAskOnce() {
    const sites = ConsentLimitsTest.sites([]);
    const chat = sites.chat.bind(sites);
    sites.chat = (init) => {
      if (sites.requests.length > 0) {
        return chat(init);
      }
      // The front agent's first model call asks for the partner twice at once.
      sites.requests.push({
        agent: "caller_front",
        model: JSON.parse(init.body).model,
      });
      const calls = [];
      for (const index of [0, 1]) {
        calls.push({
          index: index,
          id: `call_caller_front_parallel_${index}`,
          function: {
            name: FakeSites.PARTNER_TOOL,
            arguments: JSON.stringify({request: FakeSites.REQUEST}),
          },
        });
      }
      return FakeSites.reply({tool_calls: calls}, "tool_calls");
    };
    const run = await ConsentLimitsTest.runTurn(sites, () => "allow");
    assert.equal(run.cards.length, 1, "Both parallel calls asked the visitor.");
    assert.deepEqual(ConsentLimitsTest.skips(run), ["that network was already consulted for this query"]);
    assert.equal(sites.calls("partner_front"), 1);
    assert.equal(run.result.text, "caller_front answer");
  }

  /**
   * A call the visitor declined does not use up the partner's one call per message. The
   * agent can ask again, and the visitor can allow it.
   */
  static async testDeclineGivesThePlaceBack() {
    const sites = ConsentLimitsTest.sites([FakeSites.PARTNER_TOOL, FakeSites.PARTNER_TOOL]);
    const answers = ["decline", "allow"];
    const run = await ConsentLimitsTest.runTurn(sites, (info, index) => answers[index]);
    assert.equal(run.cards.length, 2);
    assert.deepEqual(ConsentLimitsTest.skips(run), []);
    assert.equal(sites.calls("partner_front"), 1, "The call the visitor allowed did not run.");
  }
}

test("time on a consent card does not count against the message's 90 seconds", ConsentLimitsTest.testCardTimeIsTheVisitors);
test("the agents' own time still counts, and a call past the deadline asks nothing", ConsentLimitsTest.testAgentTimeStillCounts);
test("a second call to the same partner is skipped without a card", ConsentLimitsTest.testSecondCallHasNoCard);
test("two parallel calls to the same partner ask once", ConsentLimitsTest.testParallelCallsAskOnce);
test("a declined call does not use up the partner's one call", ConsentLimitsTest.testDeclineGivesThePlaceBack);
