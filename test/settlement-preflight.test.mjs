// settlement-preflight.test.mjs — a saved removal's town returns against the World's own verdict, pure (POS-1292).
//
//   node --test test/settlement-preflight.test.mjs
//
// Darko 2026-11-30, POS-1292/a: "Serious means it can't be undone: a settlement about to pay stamps back on a mark it shouldn't be
// removing. That blocks, before the seal." "Everything else warns, and we fix it." The comparison, the three answers and their
// words, with the World's verdict handed in. The real verdict over a real saved decision, the funding read under the exec's locks,
// the block before any return or seal and the warnings are test/settlement-seal.test.mjs's (POS-1292 · …). Synthetic marks.

import test from "node:test";
import assert from "node:assert/strict";
import { compareReturns, preflightDecision, preflightWords } from "../src/settlement-preflight.mjs";

const SHED = [{ mark: "bo/shed", leaving: ["bo/shed", "bo/shed-name"] }];
const BENCH = { mark: "cy/bench", leaving: ["cy/bench"] };
const decision = (townReturns) => ({ window_id: 502, settlement: 12, header: { digest: "x", law_sha: "l" }, town_returns: townReturns, decided_at: "2026-10-03T06:00:00Z" });
const verdictOf = (targets) => async () => ({ town_targets: targets });
const ask = (townReturns, opts) => preflightDecision(null, decision(townReturns), { worldRepo: "/w", headerOf: (d) => d.header, ...opts });

test("the comparison is by mark: what the saved returns take away and the verdict keeps, and what the verdict returns that the decision does not", () => {
  assert.deepEqual(compareReturns(SHED, SHED), { keeps: [], missing: [] });
  assert.deepEqual(compareReturns([BENCH, ...SHED], SHED), { keeps: ["cy/bench"], missing: [] });
  assert.deepEqual(compareReturns(SHED, [BENCH, ...SHED]), { keeps: [], missing: ["cy/bench"] });
  assert.deepEqual(compareReturns([{ mark: "bo/shed", leaving: ["bo/shed"] }], SHED), { keeps: [], missing: ["bo/shed-name"] }, "a subtree mark counts");
  assert.deepEqual(compareReturns(SHED, [{ mark: "bo/shed", leaving: ["bo/shed"] }]), { keeps: ["bo/shed-name"], missing: [] }, "a subtree mark the verdict keeps is kept");
});

test("the three answers: agrees, disagrees with the kept marks, unmeasured with why; never a throw", async () => {
  assert.deepEqual(await ask(SHED, { takesAway: verdictOf(SHED) }), { settlement: 12, window: 502, status: "agrees", keeps: [], missing: [] });
  assert.deepEqual(await ask([BENCH, ...SHED], { takesAway: verdictOf(SHED) }), { settlement: 12, window: 502, status: "disagrees", keeps: ["cy/bench"], missing: [] });
  const broken = await ask(SHED, { takesAway: async () => { throw new Error("no engine at l\nmore"); } });
  assert.deepEqual([broken.status, broken.why], ["unmeasured", "the World's verdict could not be rebuilt from S12's frozen header: no engine at l"]);
  const blind = await ask(SHED, { takesAway: async () => ({ slugs: new Set() }) });
  assert.equal(blind.status, "unmeasured", "a fold that names no town returns is no verdict");
  const none = await preflightDecision(null, decision(SHED), { worldRepo: null, takesAway: verdictOf(SHED) });
  assert.deepEqual([none.status, none.why], ["unmeasured", "no World repository to rebuild the verdict in (no --world-repo), so the saved returns were not checked"]);
  assert.equal((await ask(null, { takesAway: async () => { throw new Error("never asked"); } })).status, "agrees", "a decision with no town returns pays nothing back, so there is nothing to check");
});

test("the verdict is asked of the saved header, at the decision's number, with decide: the clearing's own question", async () => {
  let asked = null;
  await ask(SHED, { takesAway: async (p, header, opts) => { asked = { header, opts }; return { town_targets: SHED }; } });
  assert.deepEqual(asked.header, { digest: "x", law_sha: "l", settlement: 12 });
  assert.deepEqual(asked.opts, { worldRepo: "/w", townRepo: null, decide: true });
});

// THE WORDS DARKO SEES (the Build report quotes these): a funded block, an unfunded disagreement, a dry one, and could-not-measure
test("the words: a funded block, an unfunded warning, a dry rehearsal, could not measure, and a return the decision missed", () => {
  const dis = { settlement: 12, window: 502, status: "disagrees", keeps: ["cy/bench"], missing: [] };
  assert.equal(preflightWords(dis, { funded: { "cy/bench": 4 } }),
    "BLOCKED, a funded wrong removal: S12 (window 502) would pay stamps back on cy/bench (4✦), which the World's own verdict, rebuilt from its frozen header and pinned law, keeps. Nothing was paid back and nothing is sealed for it or after it; the decision stands as saved, and a person reads it (POS-1292/a)");
  assert.equal(preflightWords(dis),
    "warning: S12 (window 502) takes away cy/bench, which the World's own verdict, rebuilt from its frozen header and pinned law, keeps; no stamps stand on it, so nothing pays back, and the settlement goes on (POS-1292/a: we fix it)");
  assert.equal(preflightWords(dis, { dry: true }),
    "dry: S12 (window 502) takes away cy/bench, which the World's own verdict, rebuilt from its frozen header and pinned law, keeps; a real crossing reads the stamps on it when it pays, and blocks before the seal if any stand (POS-1292/a)");
  assert.equal(preflightWords({ settlement: 12, window: 502, status: "unmeasured", why: "no engine at l" }),
    "could not measure: S12 (window 502)'s town returns were not checked against the World's own verdict, so they pay as decided — no engine at l. A person reads it (POS-1292/a: a warning, not a refusal)");
  assert.equal(preflightWords({ settlement: 12, window: 502, status: "agrees", keeps: [], missing: ["cy/bench"] }),
    "warning: the World's own verdict for S12 (window 502) also returns cy/bench, which its saved decision does not; nothing extra is paid (POS-1292/a: we fix it)");
  assert.equal(preflightWords({ settlement: 12, window: 502, status: "agrees", keeps: [], missing: [] }), null, "agreement says nothing");
});
