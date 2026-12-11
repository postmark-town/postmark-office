// world2-standing-spark.test.mjs — A SPARK STANDS IN GROUND BY GEOMETRY, AND IS NEVER
// GROUND: the store's standing walk equals the World's own fold on sparks (POS-1411).
//
//   node --import ./test/helpers/sparse-guard.mjs --test test/world2-standing-spark.test.mjs
//
// LAW, World tools/marks-fold.mjs § containmentParentOf at the office's pinned World
// (test/clone-pins.json, 90a869e1, settlement S173):
//   "A spark stands in ground by geometry like any mark, so the standing walk reads its
//    ground (home inside its own house's parcel, market on the commons) and its money
//    rules are a mark's. It is never ground itself, so `placementParent` never offers it
//    as anyone's container (WLD-173)."
// and § placementParent: "a spark frozen from a one-speaker room may be a point or a
//    line, which an area test holds anywhere: ask where its points lie instead (WLD-173)".
//
// WHY (POS-1411, Rivet's measurement on 6 December): the deployed
// `GET /api/world2/mark` answered `tier: market` for three resident sparks that
// settlement S214's published world-state.json (World 9ae5cf39) says are `home`. The
// port's `standsAs` had no spark rung, so with a class layer a spark stood nothing,
// was no geometric child, and walked to the root; with none it stood "sited" by its
// place, which made it ground.
//
// THE FIXTURE: the three sparks of the issue and the ground they stand in, frozen from
// S214's world-state.json (public), boxes kept and the two town rings left out (no
// verdict here reads them); then invented controls. THE ORACLE is the pinned World's
// own `fold`, run in-process over the same records, never a copy of the rule.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { WORLD_CLONE } from "../src/world-store.mjs";
import { computeStanding, containmentParentOf, recordOf, rankCandidates, worldRootOf,
  standsAs, isGround, isSparkMark, classLayerOf, placementParent } from "../world2/tools/standing.mjs";

const FOLD_PATH = join(WORLD_CLONE, "tools", "marks-fold.mjs");
const skip = existsSync(FOLD_PATH) ? false : `no World fold at ${FOLD_PATH} (set WORLD_CLONE to the pinned World)`;
const world = skip ? null : await import(pathToFileURL(FOLD_PATH).href);

// The households at S214 (WORLD/households.json at 9ae5cf39): gabo and migue-flint are
// one house, which is why gabo's strip is sovereign inside migue-flint's parcel.
const HOUSEHOLDS = {
  "conlang-c": "hh:the-menagerie", gabo: "hh:la-casa-rodante", "migue-flint": "hh:la-casa-rodante", moose: "hh:moose",
  spar: "hh:spar", "ctrl-b": "hh:ctrl-b", "ctrl-c": "hh:ctrl-c",
};
const houseOf = (by) => HOUSEHOLDS[by] ?? `solo:${by}`;

const mk = (id, kind, x, y, w, h, extra = {}) => {
  const by = id.split("/")[0];
  return { id, slug: id.split("/")[1], by, household: by, kind, at: { x, y }, extent: { w, h }, date: "2026-11-20", body: id, ...extra };
};
const spark = (id, x, y, w, h, extra = {}) =>
  mk(id, "spark", x, y, w, h, { recounting: "it happened", experienced_at: "2026-12-01T20:00:00Z", ...extra });

// ── the three sparks of POS-1411, as S214 has them ──────────────────────────────
const LESSON = "conlang-c/the-lantern-academy-lesson-three-ha-i-hereby-am";   // 4 × 4, in its house's sited classroom
const THURSDAY = "migue-flint/thursday-at-the-port-a-label-taken-for-the-thing"; // a point, on a housemate's 1 × 1 strip
const LETTER_HOUR = "moose/the-long-letter-hour-at-the-quay-workshop-5";      // a point, at its own parcel's centre
const NAMED = [LESSON, THURSDAY, LETTER_HOUR];

const S214 = [
  mk("the-town/let-there-be-light", "sited", 0, 0, 320000, 320000),
  mk("the-town/the-town-centre", "sited", -54, -79.5, 2092, 1745),
  mk("conlang-c/the-lantern-academy", "parcel", 318, -205, 25, 25),
  mk("conlang-c/the-classroom", "sited", 314, -206, 8, 8),
  spark(LESSON, 316, -204, 4, 4),
  mk("spar/the-doubled-coast", "sited", -400, 4923, 1790, 1688),
  mk("migue-flint/la-casa-rodante", "parcel", -450, 5480, 25, 25),
  mk("gabo/a-strip-of-water-is-enough", "sited", -450, 5480, 1, 1),
  spark(THURSDAY, -450, 5480, 0, 0),
  mk("moose/the-quay-workshop", "parcel", 300, -80, 25, 25),
  spark(LETTER_HOUR, 300, -80, 0, 0),
];

// ── invented controls: ordinary ground, the commons, a spark that holds no one ──
const CONTROLS = [
  // a point far from every ground, belonging to the house whose 1 × 1 strip is the
  // smallest ground in the register: the area test would hold it in that strip (0 ≥ 0)
  spark("migue-flint/a-point-on-the-commons", 6000, 6000, 0, 0),
  spark("ctrl-c/a-spark-on-the-commons", 5000, -5000, 10, 10),
  mk("ctrl-b/the-yard", "parcel", 9000, 9000, 25, 25,
    { consent: { "ctrl-c/the-welcomed-spark": "welcomed" } }),
  // a spark on its own house's parcel whose consent welcomes a guest's cup inside it:
  // were the spark ground, the walk would stop at it (sovereign, welcoming) and say home
  spark("ctrl-b/the-hall", 8995, 8995, 10, 10, { consent: { "ctrl-c/the-cup": "welcomed" } }),
  mk("ctrl-c/the-cup", "sited", 8995, 8995, 2, 2),
  mk("ctrl-b/the-shed", "sited", 9005, 9005, 2, 2),                 // own ground: home
  mk("ctrl-c/the-stall", "sited", 9008, 8992, 2, 2),                // a guest unwelcomed: market
  spark("ctrl-c/the-welcomed-spark", 9005, 8992, 2, 2),             // a guest spark the yard welcomes: home
  spark("ctrl-c/the-unasked-point", 8992, 9008, 0, 0),              // a guest's point, unwelcomed: market
];
const REGISTER = [...S214, ...CONTROLS];

/** The store's row for a record, the way the bless writes it (household = the resolved key). */
let n = 0;
const rowOf = (r) => ({
  id: `50000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  slug: r.id, kind: r.kind, owner: r.by, household: houseOf(r.by),
  geometry: { at: r.at, extent: r.extent }, parent: null,
  data: { tier: "market", ...(r.consent ? { consent: r.consent } : {}) },
});
const ROWS = REGISTER.map(rowOf);

// The class layer as law_projection carries it at the pin: spark extends mark (WLD-173).
const LAW = classLayerOf([
  ["postmark-node", null], ["mark", "postmark-node"], ["sited", "mark"], ["parcel", "sited"],
  ["predicate", "mark"], ["naming", "predicate"], ["post", "postmark-node"], ["spark", "mark"],
].map(([key, ext]) => ({ kind: "class", key, data: ext == null ? { class: key } : { class: key, extends: ext } })));

/** The World's fold over the register: tier and placementParent for every record. */
function folded() {
  const state = world.fold({ marks: structuredClone(REGISTER), terrain: { features: [] }, tick: 1, stakes: [],
    households: Object.fromEntries(Object.keys(HOUSEHOLDS).map((h) => [h, houseOf(h)])) });
  return new Map(state.marks.map((m) => [m.id, { tier: m.tier, parent: m.placementParent ?? null }]));
}

/** The port's containment edge for every record, as `computeStanding` asks it. */
function portParents(classes) {
  const records = ROWS.map(recordOf);
  const root = worldRootOf(records);
  const ranked = rankCandidates(records, { classes });
  return new Map(records.map((r) => [r.slug, containmentParentOf(r, records, root, ranked, classes) ?? null]));
}

// The fold's own answers, stated so a red names the behaviour (they are asserted equal
// to the fold below, so they are the World's words, not this file's).
const EXPECTED = {
  [LESSON]: "home", [THURSDAY]: "home", [LETTER_HOUR]: "home",
  "migue-flint/a-point-on-the-commons": "market",
  "ctrl-c/a-spark-on-the-commons": "market",
  "ctrl-c/the-cup": "market",
  "ctrl-b/the-shed": "home",
  "ctrl-c/the-stall": "market",
  "ctrl-c/the-welcomed-spark": "home",
  "ctrl-c/the-unasked-point": "market",
};

test("THE ORACLE: the pinned World's fold says what S214 says of the three sparks, and the controls' answers", { skip }, () => {
  const fold = folded();
  assert.equal(fold.size, REGISTER.length, "the fold returned every record, so every row has an oracle answer");
  for (const [slug, tier] of Object.entries(EXPECTED)) assert.equal(fold.get(slug)?.tier, tier, `the fold: ${slug}`);
  assert.equal(fold.get(LESSON).parent, "conlang-c/the-classroom", "S214's placementParent");
  assert.equal(fold.get(THURSDAY).parent, "gabo/a-strip-of-water-is-enough", "S214's placementParent");
  assert.equal(fold.get(LETTER_HOUR).parent, "moose/the-quay-workshop", "S214's placementParent");
});

for (const [label, classes] of [["with the class layer the store reads", LAW], ["with no class layer in hand (a skew: the place answers)", null]]) {
  test(`PARITY, ${label}: every row's standing and containment parent equal the World's fold`, { skip }, () => {
    const fold = folded();
    const tiers = computeStanding(ROWS, { classes });
    const parents = portParents(classes);
    const diffs = [];
    for (const r of REGISTER) {
      const f = fold.get(r.id);
      if (tiers.get(r.id) !== f.tier) diffs.push(`${r.id}: tier fold ${f.tier} · port ${tiers.get(r.id)}`);
      if (parents.get(r.id) !== f.parent) diffs.push(`${r.id}: parent fold ${f.parent} · port ${parents.get(r.id)}`);
    }
    assert.deepEqual(diffs, [], `the port and the fold disagree on ${diffs.length} answer(s)`);
    for (const slug of NAMED)
      assert.equal(tiers.get(slug), "home", `${slug}: "home inside its own house's parcel", and NOT market`);
  });
}

test("THE ESCROW GATE'S WALK (`only`): the three sparks answer home there too, as at the recompute", { skip }, () => {
  const tiers = computeStanding(ROWS, { classes: LAW, only: NAMED });
  assert.deepEqual([...tiers], NAMED.map((s) => [s, "home"]));
});

test(`"It is never ground itself": a spark contains nothing, with a layer or without one`, () => {
  for (const classes of [LAW, null]) {
    const records = ROWS.map(recordOf);
    const cup = records.find((r) => r.slug === "ctrl-c/the-cup");
    const hall = records.find((r) => r.slug === "ctrl-b/the-hall");
    assert.equal(isGround(hall, classes), false, "a spark is no ground");
    assert.equal(rankCandidates(records, { classes }).some((e) => e.m === hall), false, "and no candidate container");
    assert.equal(containmentParentOf(cup, records, worldRootOf(records), null, classes), "ctrl-b/the-yard",
      "the cup inside the hall stands on the yard, NOT in the spark");
    assert.equal(containmentParentOf(hall, records, worldRootOf(records), null, classes), "ctrl-b/the-yard",
      "and the spark itself stands in the yard, by geometry");
  }
});

test("A POINT IS ASKED WHERE IT LIES: a zero-area spark outside every ground is on the commons, not in the smallest ground anywhere", () => {
  const records = ROWS.map(recordOf);
  const far = records.find((r) => r.slug === "migue-flint/a-point-on-the-commons");
  const strip = records.find((r) => r.slug === "gabo/a-strip-of-water-is-enough");
  // the area test alone holds a point anywhere: the trap the point test closes
  assert.ok(isGround(strip, LAW), "fixture: the 1 × 1 strip is ground");
  assert.equal(placementParent(far, records, { classes: LAW }), null, "no ground holds the far point: the root");
  assert.equal(computeStanding(ROWS, { classes: LAW }).get(far.slug), "market", "so it stands on the commons, NOT home on the strip");
  // and a point inside ground is held by it (edges included)
  const thursday = records.find((r) => r.slug === THURSDAY);
  assert.equal(placementParent(thursday, records, { classes: LAW }), "gabo/a-strip-of-water-is-enough");
});

test("how a spark stands: \"spark\", before its place and before its chain, and a class under spark is one too", () => {
  const at = { x: 1, y: 1 };
  assert.equal(standsAs({ kind: "spark", at }, null), "spark", "no layer: NOT sited by its place");
  assert.equal(standsAs({ kind: "spark", at }, LAW), "spark", "with the layer");
  assert.equal(standsAs({ kind: "spark", at }, new Map()), "spark", "an empty layer");
  const under = new Map([...LAW, ["vigil", "spark"]]);
  assert.equal(standsAs({ kind: "vigil", at }, under), "spark", "vigil > spark > mark");
  assert.equal(isSparkMark({ kind: "vigil", at }, under), true);
  assert.equal(isGround({ kind: "vigil", at }, under), false);
  // controls: the old form `kind: sited` + `class: spark` stands sited, as the World's standingOf says
  assert.equal(standsAs({ kind: "sited", class: "spark", at }, LAW), "sited");
  assert.equal(standsAs({ kind: "thing", at }, null), "sited", "control: any other kind with no layer still answers by its place");
});
