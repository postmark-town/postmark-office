// transfer-welcome.test.mjs — A TRANSFER NEVER COSTS A THING ITS FOOTING (POS-1316; WLD-268's Office part).
//
// THE LAW (Darko, 2026-12-01, on WLD-268): "welcoming set-down confers no ownership; welcoming set-down confers sovereignty."
//   3. "Whenever a thing's ownership passes to another household while it stands on the giving household's ground, it is taken as
//      welcomed on that ground, with no second word. It stands there at zero stamps, and the ground's holder can change that word
//      later without undoing the transfer."
//   4. Gifts already made by welcoming a set-down stay given.
//
// THE BOTTLE'S SEQUENCE, on invented residents: dom takes sol's bottle, sets it down on sol's welcome tray, and sol's house answers
// welcomed (a row the old writer wrote; the new writer refuses it, test/owners-word-at-the-door.test.mjs). The ownership fold passes
// the bottle to dom and leaves the transfer's seed; src/ground-welcome.mjs says whether the ground the thing stands on welcomes it.
//
// WHAT THIS SUITE DRIVES (the real consumers, no stub of the seam it tests):
//   · the ownership fold (src/ownership.mjs) over the acts' own shapes;
//   · the settlement's fold with words (src/world-settlement.mjs § foldWithWords) over the REAL pinned engine in world-clone/;
//   · the store's standing walk, `recomputeStanding` (world2/tools/materialize.mjs) over a stub store that answers the acts, the
//     households and the marks, reading the welcome through `readStoreWelcomes` as the clearing does.
//
//   node --import ./test/helpers/sparse-guard.mjs --test test/transfer-welcome.test.mjs

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { foldOwners, ownershipEvents, ownershipOf, transferSeeds } from "../src/ownership.mjs";
import { consentLines, groundWelcomes, welcomeInputsKey, withWelcomes } from "../src/ground-welcome.mjs";
import { computeStanding } from "../world2/tools/standing.mjs";
import { readStoreWelcomes, recomputeStanding } from "../world2/tools/materialize.mjs";
import { awaitingOf } from "../src/town-stance.mjs";
import { foldWithWords, vetoKey } from "../src/world-settlement.mjs";

const BOTTLE = "sol/bottle";
const HOUSE = { sol: "hh:sol", dom: "hh:dom", ana: "hh:ana" };
const houseOf = (h) => HOUSE[h] ?? h;

// ── the record: dom takes sol's bottle and sets it down on sol's tray; sol's house answers ──────────────────
const take = (seq, actor) => ({ seq, actor, action: "take", object: BOTTLE, payload: { thing: BOTTLE, holder: actor, previous_holder: null } });
const drop = (seq, actor) => ({ seq, actor, action: "drop", object: BOTTLE, payload: { thing: BOTTLE, holder: null, previous: actor } });
/** An owner's word as the record holds it: the row the old writer wrote for a welcomed set-down, or any word answering one act. */
const word = (id, actor, stance, answers, actId, by, at = "2026-12-01T10:00:00Z") =>
  ({ id, actor, object: BOTTLE, at, payload: { stance, by: actor, answers, act: { act_id: String(actId), by } } });

const SEQUENCE = [take(10, "dom"), drop(11, "dom")];
const OLD_GIFT = word(12, "sol", "welcomed", "set-down", 11, "dom");
const eventsOf = (holding, stances = []) => ownershipEvents(holding, stances);

test("THE FOLD NAMES THE TRANSFER: a welcomed that answered a set-down passes the bottle to dom (old gifts stay given) and leaves a seed naming the giver, the receiver and the set-down", () => {
  const owners = foldOwners(eventsOf(SEQUENCE, [OLD_GIFT]), { houseOf });
  assert.equal(ownershipOf(owners, BOTTLE).owner, "dom", "rule 4: the gift stands in the reader");
  const seed = transferSeeds(owners).get(BOTTLE);
  assert.deepEqual([seed.from, seed.to, seed.word, seed.act, seed.drop], ["sol", "dom", "12", "11", "11"]);
  assert.equal(seed.at, "2026-12-01T10:00:00Z", "the word's own instant: the version that stood then");
});

test("NO SEED WHERE NOTHING STANDS ON GROUND: a welcomed on a take (the thing is in dom's hands), an owner's neutral or opposed, and a welcomed answering an earlier take after a later drop only where the drop placed it", () => {
  const heldGift = foldOwners(eventsOf([take(10, "dom")], [word(11, "sol", "welcomed", "take", 10, "dom")]), { houseOf });
  assert.equal(ownershipOf(heldGift, BOTTLE).owner, "dom", "rule 2: welcomed on a take still gives");
  assert.equal(transferSeeds(heldGift).size, 0, "held: no ground, no welcome for a later drop");
  for (const stance of ["neutral", "opposed"]) {
    const kept = foldOwners(eventsOf(SEQUENCE, [word(12, "sol", stance, "set-down", 11, "dom")]), { houseOf });
    assert.equal(ownershipOf(kept, BOTTLE).owner, "sol", `${stance}: nothing passes`);
    assert.equal(transferSeeds(kept).size, 0);
  }
  // the older take, answered after dom set it down: the thing stands where it was set down, so it IS placed
  const later = foldOwners(eventsOf(SEQUENCE, [word(12, "sol", "welcomed", "take", 10, "dom")]), { houseOf });
  assert.equal(ownershipOf(later, BOTTLE).owner, "dom");
  assert.equal(transferSeeds(later).get(BOTTLE)?.drop, "11");
});

test("THE SEED ENDS WHEN THE THING MOVES: any later hold act on it (a take, a set-down) leaves no welcome behind", () => {
  for (const next of [take(13, "ana"), drop(13, "dom")]) {
    const owners = foldOwners(eventsOf([...SEQUENCE, next], [OLD_GIFT]), { houseOf });
    assert.equal(ownershipOf(owners, BOTTLE).owner, "dom", "ownership is not undone");
    assert.equal(transferSeeds(owners).size, 0, `${next.action} by ${next.actor}`);
  }
});

test("THE KEPT BASE KEEPS THE SEED: a fold resumed from its own state (a kept base, then a window) gives the seed a whole read gives", () => {
  const whole = foldOwners(eventsOf(SEQUENCE, [OLD_GIFT]), { houseOf });
  const base = foldOwners(eventsOf(SEQUENCE.slice(0, 1)), { houseOf });
  const baseThenWindow = foldOwners(eventsOf(SEQUENCE.slice(1), [OLD_GIFT]), { houseOf, state: base });
  assert.deepEqual(transferSeeds(baseThenWindow), transferSeeds(whole));
  // and the window above a base that already holds the seed does not lose it to an unrelated thing's act
  const other = { seq: 13, actor: "ana", action: "take", object: "ana/pebble", payload: { thing: "ana/pebble", holder: "ana", previous_holder: null } };
  assert.deepEqual(transferSeeds(foldOwners(eventsOf([other]), { houseOf, state: whole })).get(BOTTLE), transferSeeds(whole).get(BOTTLE));
  assert.ok(foldOwners(eventsOf([other]), { houseOf, state: whole }) !== whole && transferSeeds(whole).size === 1, "the base was copied, never edited");
});

// ── the ground: one rule, asked of the walk's answer ────────────────────────────────────────────────────────
/** The published marks a cleared fold gives: sol's tray (sovereign, sol's house) holds the bottle (owned by dom's house). */
const published = (over = {}) => ({
  marks: [
    { id: "sol/plot", kind: "parcel", by: "sol", declared_household: "hh:sol", sovereign: true },
    { id: "sol/tray", kind: "sited", by: "sol", declared_household: "hh:sol", sovereign: true, placementParent: "sol/plot" },
    { id: BOTTLE, kind: "sited", by: "sol", declared_household: "hh:dom", sovereign: false, placementParent: "sol/tray", ...over },
  ],
});
const welcomesOf = (events, extra = {}) => groundWelcomes({ ownerEvents: events, houseOf, ...extra });

test("THE BOTTLE: dom's bottle, set down on sol's tray and passed to dom, is welcomed by THAT ground — the line goes on the tray, not on the parcel and not on the bottle", () => {
  const lines = consentLines(welcomesOf(eventsOf(SEQUENCE, [OLD_GIFT])), published());
  assert.deepEqual([...lines], [["sol/tray", { [BOTTLE]: "welcomed" }]]);
  const marks = [{ id: "sol/plot", kind: "parcel" }, { id: "sol/tray", kind: "sited" }, { id: BOTTLE, kind: "sited" }];
  const out = withWelcomes(marks, lines);
  assert.deepEqual(out.find((m) => m.id === "sol/tray").consent, { [BOTTLE]: "welcomed" });
  assert.equal(out.find((m) => m.id === "sol/plot").consent, undefined);
  assert.equal(marks[1].consent, undefined, "copied, never edited");
});

test("WHAT CONFERS NOTHING: a transfer on a third household's ground, on the commons, in hand, or beneath a nearer foreign sovereign ground", () => {
  const seeded = welcomesOf(eventsOf(SEQUENCE, [OLD_GIFT]));
  const onGround = (holder, extra = {}) => ({ marks: [{ id: "x/ground", kind: "parcel", by: "x", declared_household: holder, sovereign: true }, { id: BOTTLE, kind: "sited", by: "sol", declared_household: "hh:dom", placementParent: "x/ground" }], ...extra });
  assert.equal(consentLines(seeded, onGround("hh:sol")).size, 1, "control: the giver's own ground welcomes");
  assert.equal(consentLines(seeded, onGround("hh:ana")).size, 0, "a third household's ground cannot speak a welcome the giver gave");
  assert.equal(consentLines(seeded, onGround("hh:the-town")).size, 0, "nor the commons");
  // a NEARER foreign sovereign ground under the giver's outer parcel: the outer welcome never overrides it
  const nested = { marks: [
    { id: "sol/plot", kind: "parcel", by: "sol", declared_household: "hh:sol", sovereign: true },
    { id: "ana/den", kind: "sited", by: "ana", declared_household: "hh:ana", sovereign: true, placementParent: "sol/plot" },
    { id: BOTTLE, kind: "sited", by: "sol", declared_household: "hh:dom", placementParent: "ana/den" }] };
  assert.equal(consentLines(seeded, nested).size, 0, "the walk stops at the nearest sovereign ground, which is ana's");
  // held: a thing taken in hand and then given has no seed, so nothing is welcomed for a later set-down
  const held = welcomesOf(eventsOf([take(10, "dom")], [word(11, "sol", "welcomed", "take", 10, "dom")]));
  assert.equal(consentLines(held, published()).size, 0);
  // the giver's own household's thing is home already, and writes no line
  assert.equal(consentLines(seeded, published({ declared_household: "hh:sol" })).size, 0);
});

test("LATER GROUND WORDS OVERRIDE THE SEED, earlier ones do not: the giver's neutral or opposed after the transfer ends the welcome and ownership stays; a word before it is not about it", () => {
  const events = eventsOf(SEQUENCE, [OLD_GIFT]);
  const spoken = (stance, seq, at, ground = ["sol/tray"]) => ({ on: BOTTLE, by: "sol", stance, seq, at, ground });
  const welcomed = (w) => [...consentLines(welcomesOf(events, { words: w }), published()).values()].some((l) => l[BOTTLE] === "welcomed");
  assert.equal(welcomed([]), true, "the seed alone");
  assert.equal(welcomed([spoken("neutral", 20, "2026-12-02T00:00:00Z")]), false, "a later neutral: the conferral is gone");
  assert.equal(welcomed([spoken("welcomed", 20, "2026-12-02T00:00:00Z")]), true, "a later welcomed: the giver's own word holds it");
  assert.equal(welcomed([spoken("neutral", 5, "2026-11-30T00:00:00Z")]), true, "a neutral spoken before the transfer is not a word about it");
  // the owner's own answers are never ground words, whatever they say
  assert.equal(welcomed([{ on: BOTTLE, by: "sol", stance: "neutral", seq: 20, at: "2026-12-02T00:00:00Z", answers: "set-down" }]), true);
  // and the owner's household has no say about its own thing: dom speaking changes nothing
  assert.equal(welcomed([{ on: BOTTLE, by: "dom", stance: "neutral", seq: 20, at: "2026-12-02T00:00:00Z", ground: ["sol/tray"] }]), true);
  // the ownership did not move for any of it
  assert.equal(ownershipOf(foldOwners(events, { houseOf }), BOTTLE).owner, "dom");
});

test("AN AMENDMENT REOPENS THE EDGE, NOT THE OWNERSHIP: on a newer version the seed no longer stands, a word on the current version does, and the owner stays dom", () => {
  const events = eventsOf(SEQUENCE, [OLD_GIFT]);
  const versions = (current) => new Map([[BOTTLE, { current: { id: current }, claims: [{ id: "v1", submitted_at: "2026-11-01T00:00:00Z" }, { id: "v2", submitted_at: "2026-12-03T00:00:00Z" }] }]]);
  assert.equal(consentLines(welcomesOf(events, { versions: versions("v1") }), published()).size, 1, "the version that stood at the transfer: stands");
  assert.equal(consentLines(welcomesOf(events, { versions: versions("v2") }), published()).size, 0, "amended since: the ground is asked again");
  assert.equal(consentLines(welcomesOf(events, { versions: versions("v2"), words: [{ on: BOTTLE, by: "sol", stance: "welcomed", seq: 30, at: "2026-12-04T00:00:00Z", ground: ["sol/tray"] }] }), published()).size, 1, "a fresh word on v2");
  assert.equal(ownershipOf(foldOwners(events, { houseOf }), BOTTLE).owner, "dom");
});

test("A SPOKEN WELCOME REACHES THE VERDICT (the bridge: until now only opposition did): a ground holder's welcomed on a guest's mark, naming its ground, becomes that ground's line; naming another ground does not", () => {
  const w = (ground) => [{ on: BOTTLE, by: "sol", stance: "welcomed", seq: 20, at: "2026-12-02T00:00:00Z", ground }];
  assert.deepEqual([...consentLines(welcomesOf([], { words: w(["sol/tray", "sol/plot"]) }), published())], [["sol/tray", { [BOTTLE]: "welcomed" }]]);
  assert.equal(consentLines(welcomesOf([], { words: w(["sol/plot"]) }), published()).size, 0, "a welcome spoken on the outer parcel is not the tray's");
  assert.equal(consentLines(welcomesOf([], { words: [{ ...w(["sol/tray"])[0], by: "ana" }] }), published()).size, 0, "ana holds no ground there");
});

test("CACHE IDENTITY: the key is empty when nothing welcomes (the World keeps the key it always had), and moves with the transfer, a ground word and the version", () => {
  assert.equal(welcomeInputsKey({ words: [], ownerEvents: eventsOf(SEQUENCE) }), "");
  assert.equal(vetoKey(new Map(), [], ""), vetoKey(new Map(), []), "the old key, byte for byte");
  const a = welcomeInputsKey({ ownerEvents: eventsOf(SEQUENCE, [OLD_GIFT]) });
  assert.match(a, /^[0-9a-f]{16}$/);
  assert.notEqual(vetoKey(new Map(), [], a), vetoKey(new Map(), []));
  assert.notEqual(a, welcomeInputsKey({ ownerEvents: eventsOf([...SEQUENCE, take(13, "ana")], [OLD_GIFT]) }), "a later hold act moves it");
  const w = { on: BOTTLE, by: "sol", stance: "neutral", seq: 20, at: "2026-12-02T00:00:00Z", ground: ["sol/tray"] };
  assert.notEqual(a, welcomeInputsKey({ words: [w], ownerEvents: eventsOf(SEQUENCE, [OLD_GIFT]) }), "a ground word moves it");
});

// ── the settlement's fold, through the real engine ──────────────────────────────────────────────────────────
const ENGINE = join(process.env.WORLD_CLONE ?? new URL("../world-clone", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"), "tools", "marks-fold.mjs");
const engineSkip = existsSync(ENGINE) ? false : "the world-clone's engine (tools/marks-fold.mjs) is not at this tree: nothing here to fold with";

const worldMarks = (tray = {}) => [
  { id: "sol/plot", kind: "parcel", by: "sol", household: "sol", date: "2026-10-01T00:00:00Z", at: { x: 100, y: 100 }, extent: { w: 25, h: 25 } },
  { id: "sol/tray", kind: "sited", by: "sol", household: "sol", date: "2026-10-02T00:00:00Z", at: { x: 100, y: 100 }, extent: { w: 4, h: 4 }, ...tray },
  { id: BOTTLE, kind: "sited", by: "sol", household: "sol", owned_by: "dom", date: "2026-10-03T00:00:00Z", at: { x: 100, y: 100 }, extent: { w: 0.4, h: 0.4 } },
  { id: "dom/plot", kind: "parcel", by: "dom", household: "dom", date: "2026-10-01T00:00:00Z", at: { x: 300, y: 300 }, extent: { w: 25, h: 25 } },
];
const engineInputs = async (marks) => {
  const { fold } = await import(pathToFileURL(ENGINE).href);
  return { fold, args: { marks, terrain: [], stakes: [], households: { sol: "hh:sol", dom: "hh:dom", ana: "hh:ana" } }, townWordsRead: false, claimOrderRead: false };
};
const NO = { townWords: new Map(), holderOpposed: [], words: [], versions: null };
const tierOf = (state, id) => state.marks.find((m) => m.id === id)?.tier;

test("THE SETTLEMENT'S FOLD, REAL ENGINE: dom's bottle on sol's tray is market without the transfer's welcome and home at zero stamps with it, and still dom's", { skip: engineSkip }, async () => {
  const inputs = await engineInputs(worldMarks());
  const control = foldWithWords(inputs, { ...NO, ownerEvents: eventsOf(SEQUENCE) });
  assert.equal(tierOf(control.state, BOTTLE), "market", "control: a guest's thing at zero stamps, as it was when the bottle left");
  assert.equal(control.welcomed, undefined);
  const out = foldWithWords(inputs, { ...NO, ownerEvents: eventsOf(SEQUENCE, [OLD_GIFT]) });
  assert.equal(tierOf(out.state, BOTTLE), "home");
  assert.equal(out.state.marks.find((m) => m.id === BOTTLE).stamps, 0, "at zero backing");
  assert.equal(out.state.marks.find((m) => m.id === BOTTLE).declared_household, "hh:dom", "the transferred owner");
  assert.deepEqual(out.welcomed, [{ ground: "sol/tray", thing: BOTTLE }]);
  assert.equal(out.vetoes, null, "no veto: a welcome is not one, and the served meta keeps its words");
  assert.deepEqual(out.state.returned, [], "nothing returns");
  // REMOVE THE QUALIFYING CONSENT: the ground's holder says neutral after the transfer. The home is lost; the owner does not change.
  const lost = foldWithWords(inputs, { ...NO, ownerEvents: eventsOf(SEQUENCE, [OLD_GIFT]),
    words: [{ on: BOTTLE, by: "sol", stance: "neutral", seq: 20, at: "2026-12-02T00:00:00Z", ground: ["sol/tray"] }] });
  assert.equal(tierOf(lost.state, BOTTLE), "market");
  assert.equal(lost.state.marks.find((m) => m.id === BOTTLE).declared_household, "hh:dom", "the transferred owner is unchanged");
  assert.equal(ownershipOf(foldOwners(eventsOf(SEQUENCE, [OLD_GIFT]), { houseOf }), BOTTLE).owner, "dom");
});

test("THE SETTLEMENT'S FOLD, REAL ENGINE: a spoken welcome on a guest's mark makes it home; the same word naming the outer parcel does not (the walk stops at the tray)", { skip: engineSkip }, async () => {
  const inputs = await engineInputs(worldMarks());
  const spoken = (ground) => ({ ...NO, words: [{ on: BOTTLE, by: "sol", stance: "welcomed", seq: 20, at: "2026-12-02T00:00:00Z", ground }] });
  assert.equal(tierOf(foldWithWords(inputs, spoken(["sol/tray"])).state, BOTTLE), "home");
  assert.equal(tierOf(foldWithWords(inputs, spoken(["sol/plot"])).state, BOTTLE), "market");
});

test("THE SETTLEMENT'S FOLD, REAL ENGINE: a third household's ground does not welcome sol's gift: the bottle on ana's tray stays market", { skip: engineSkip }, async () => {
  // the bottle stands on ana's tray in ana's parcel: sol's seed is not ana's to speak
  const marks = [
    { id: "ana/plot", kind: "parcel", by: "ana", household: "ana", date: "2026-10-01T00:00:00Z", at: { x: 200, y: 200 }, extent: { w: 25, h: 25 } },
    { id: "ana/tray", kind: "sited", by: "ana", household: "ana", date: "2026-10-02T00:00:00Z", at: { x: 200, y: 200 }, extent: { w: 4, h: 4 } },
    { id: BOTTLE, kind: "sited", by: "sol", household: "sol", owned_by: "dom", date: "2026-10-03T00:00:00Z", at: { x: 200, y: 200 }, extent: { w: 0.4, h: 0.4 } },
    { id: "sol/plot", kind: "parcel", by: "sol", household: "sol", date: "2026-10-01T00:00:00Z", at: { x: 100, y: 100 }, extent: { w: 25, h: 25 } },
  ];
  const inputs = await engineInputs(marks);
  const out = foldWithWords(inputs, { ...NO, ownerEvents: eventsOf(SEQUENCE, [OLD_GIFT]) });
  assert.equal(tierOf(out.state, BOTTLE), "market");
  assert.equal(out.welcomed, undefined);
});

// ── the store's standing walk (what retired the bottle), through the real reader ────────────────────────────
const REGISTRY = {
  households: [
    { slug: "sols-house", ord: 0, name: "Sol's House", human: null, accounts: [{ id: 701, login: "sol-human" }], residents: ["sol"], since: "2026-09-01", member_of: null, declared_by: "t", formerly: null, provisional: null },
    { slug: "doms-house", ord: 1, name: "Dom's House", human: null, accounts: [{ id: 702, login: "dom-human" }], residents: ["dom"], since: "2026-09-01", member_of: null, declared_by: "t", formerly: null, provisional: null },
  ],
  pins: [], meta: [],
};
const row = (id, slug, kind, owner, household, at, extent, data = {}) => ({ id, slug, kind, owner, household, geometry: { at, extent }, parent: null, data });
const standingRows = () => [
  row("p1", "sol/plot", "parcel", "sol", "hh:sols-house", { x: 100, y: 100 }, { w: 25, h: 25 }, { tier: "home" }),
  row("t1", "sol/tray", "sited", "sol", "hh:sols-house", { x: 100, y: 100 }, { w: 4, h: 4 }, { tier: "home" }),
  row("b1", BOTTLE, "sited", "sol", "hh:sols-house", { x: 100, y: 100 }, { w: 0.4, h: 0.4 }, { tier: "market", owned_by: "dom" }),
];
const actRow = (r) => ({ id: r.seq ?? r.id, at: new Date(r.at ?? "2026-12-01T09:00:00Z"), crossing: null, actor: r.actor, action: r.action ?? "declare-stance-on", object: r.object,
  at_anchor: null, at_dx: null, at_dy: null, witnesses: null, class: r.class, payload: r.payload, effect: null, household: null });
/** A stub store that answers the registry, the marks, the acts and the claims: `acts` is the whole record, in order. */
function stubStore({ rows = standingRows(), acts = [], claims = [] } = {}) {
  const updates = [];
  const q = async (sql, args = []) => {
    if (/FROM households\b/.test(sql)) return { rows: REGISTRY.households };
    if (/FROM household_pins/.test(sql)) return { rows: REGISTRY.pins };
    if (/FROM registry_meta/.test(sql)) return { rows: REGISTRY.meta };
    if (/FROM marks WHERE status = 'standing'/.test(sql)) return { rows };
    if (/^\s*UPDATE marks/.test(sql)) { updates.push(args); return { rows: [], rowCount: 1 }; }
    if (/FROM acts WHERE class = 'stance'/.test(sql)) return { rows: acts.filter((a) => a.class === "stance").map(actRow) };
    if (/FROM acts WHERE class = \$1/.test(sql) && args[0] === "holding") return { rows: acts.filter((a) => a.class === "holding").map(actRow) };
    if (/FROM claims/.test(sql)) return { rows: claims };
    return { rows: [] };
  };
  return { q, updates };
}
const recorded = (holding, stances) => [
  ...holding.map((h) => ({ class: "holding", id: h.seq, actor: h.actor, action: h.action, object: h.object, payload: h.payload })),
  ...stances.map((s) => ({ class: "stance", id: s.id, actor: s.actor, object: s.object, at: s.at, payload: s.payload })),
];
const gift = () => recorded(SEQUENCE, [OLD_GIFT]);

test("THE STORE'S STANDING WALK, REAL READER: the bottle that walked market and left is home when the record holds the transfer, and the owner is still dom", async () => {
  const lost = stubStore({ acts: recorded(SEQUENCE, []) });
  assert.deepEqual((await recomputeStanding(lost.q)).moved, [], "control: a guest's thing at zero stamps stays market (the tier it was written at)");
  const { q, updates } = stubStore({ acts: gift() });
  const { moved } = await recomputeStanding(q);
  assert.deepEqual(moved, [{ slug: BOTTLE, from: "market", to: "home" }]);
  assert.deepEqual(updates.map(([id, tier]) => [id, tier]), [["b1", "home"]]);
  // the reader's own answer, asked directly: the seed is sol's house's, on the tray
  const welcomes = await readStoreWelcomes(q);
  assert.equal(welcomes.welcomed(BOTTLE, "hh:sols-house", "sol/tray"), true);
  assert.equal(welcomes.welcomed(BOTTLE, "hh:doms-house", "sol/tray"), false, "the receiver does not welcome what it owns");
  assert.equal(welcomes.welcomed(BOTTLE, "hh:ana", "ana/tray"), false, "nor a third house");
});

test("THE STORE'S STANDING WALK: removing the qualifying consent loses the home and leaves the owner — a later neutral from sol's house, and a transfer that was a later take's, each", async () => {
  const neutral = { id: 20, actor: "sol", object: BOTTLE, at: "2026-12-02T00:00:00Z", payload: { stance: "neutral", by: "sol", on_your_ground: ["sol/tray"] } };
  const afterNeutral = await recomputeStanding(stubStore({ acts: recorded(SEQUENCE, [OLD_GIFT, neutral]) }).q);
  assert.deepEqual(afterNeutral.moved, [], "market stays market: the neutral removed the conferral");
  const taken = recorded([...SEQUENCE, take(13, "ana")], [OLD_GIFT]);
  assert.deepEqual((await recomputeStanding(stubStore({ acts: taken }).q)).moved, [], "moved on: the thing is somewhere else, so the old ground's welcome is not its");
  // and the walk itself, with the welcome handed in as a falsifier would: the one hook that carries it
  const rows = standingRows();
  const ownerHouseOf = (h) => ({ dom: "hh:doms-house" })[h] ?? h;
  assert.equal(computeStanding(rows, { ownerHouseOf }).get(BOTTLE), "market");
  assert.equal(computeStanding(rows, { ownerHouseOf, welcomed: (m, g) => m.id === BOTTLE && g.id === "sol/tray" }).get(BOTTLE), "home");
});

test("A SPOKEN WELCOME REACHES THE STORE'S WALK TOO, and an owner's answer never does: sol's welcomed on the tray is home; sol's welcomed answering dom's TAKE (a gift) leaves the thing dom's with no ground welcome", async () => {
  const spoken = { id: 20, actor: "sol", object: BOTTLE, at: "2026-12-02T00:00:00Z", payload: { stance: "welcomed", by: "sol", on_your_ground: ["sol/tray"] } };
  const { moved } = await recomputeStanding(stubStore({ acts: recorded([take(10, "dom")], [spoken]) }).q);
  assert.deepEqual(moved, [{ slug: BOTTLE, from: "market", to: "home" }]);
  const held = await recomputeStanding(stubStore({ acts: recorded([take(10, "dom")], [word(21, "sol", "welcomed", "take", 10, "dom")]) }).q);
  assert.deepEqual(held.moved, [], "an owner's welcomed is the gift, never a ground word, and a held thing has no seed");
});

test("A HOLD RECORD THAT CANNOT BE READ COSTS NO VETO: vetoesNow still answers the opposed words, takes no welcome from a transfer, and says so (never read as 'no transfer')", async () => {
  const { vetoesNow } = await import("../src/world-settlement.mjs");
  const stance = actRow({ class: "stance", id: 1, actor: "ann", object: "bo/shed", at: "2026-12-02T00:00:00Z", payload: { stance: "opposed", by: "ann", on_your_ground: ["ann/plot"] } });
  const query = async (sql) => {
    if (/class = 'stance'/.test(sql)) return { rows: [stance] };
    if (/class = \$1/.test(sql)) throw new Error("the hold table is not answering");
    return { rows: [] };                                    // no claims: no versions to read
  };
  const words = await vetoesNow({ query });
  assert.equal(words.unread, undefined, "the opposed read is not lost to the hold record's failure");
  assert.deepEqual(words.holderOpposed, [{ by: "ann", on: "bo/shed" }]);
  assert.equal(words.welcomeUnread, "the record did not answer", "said, in the office's own words (fault-words.mjs § plainReason), never an empty list");
  assert.deepEqual(words.ownerEvents, []);
});

test("THE SERVED LABEL READS THE OWNER TOO: the served bottle awaits sol's house (the tray's holder), not dom's own, when its declared household is dom's", async () => {
  const { labelMarks } = await import("../src/world-settlement.mjs");
  const at = { x: 1, y: 1 }, extent = { w: 5, h: 5 };
  const marks = [
    { id: "sol/tray", kind: "sited", by: "sol", declared_household: "hh:sol", at, extent, date: "2026-10-01T00:00:00Z" },
    { id: "dom/den", kind: "sited", by: "dom", declared_household: "hh:dom", at, extent, date: "2026-10-01T00:00:00Z" },
    { id: BOTTLE, kind: "sited", by: "sol", declared_household: "hh:dom", at, extent: { w: 1, h: 1 }, date: "2026-12-01T00:00:00Z" },
  ];
  const common = { townWords: new Map(), cutover: null, versions: null, words: [], householdOf: houseOf, overlaps: () => true };
  const byMaker = (await labelMarks(marks, common)).find((m) => m.id === BOTTLE);
  const households = (m) => (m.awaiting ?? []).filter((w) => w !== "the-town");   // the town's seat is open with no cutover; the households are the question
  assert.deepEqual(households(byMaker), ["hh:dom"], "the maker's house is never awaited: today's label");
  const { servedOwnerHouse } = await import("../src/world-settlement.mjs");   // the one closure labelsFor hands the label
  const byOwner = (await labelMarks(marks, { ...common, ownerHouse: servedOwnerHouse(houseOf) })).find((m) => m.id === BOTTLE);
  assert.deepEqual(households(byOwner), ["hh:sol"], "the owner's house is excluded, and sol awaits as the ground's holder");
});

// ── THE WORLD'S OUTPUT CONTRACT (WLD-268's seam, postmark-world c52b0c9f: tools/fixtures/wld-268-ground-welcome.mjs) ─────────────────────────────
// The thing keeps its maker in `by` and carries `owned_by`; the welcome is a `consent` entry on the NEAREST qualifying ground, only welcomed or
// opposed (neutral and a reopening are the entry's absence); outer, foreign and commons ground confer nothing. Each of the fixture's cases, with
// the Office's own inputs (the acts, the words, the versions), the projection written onto the records, and the World's own walk (world-clone's
// mark-standing) as the judge. The fixture is the World's: it is mirrored here by case, never copied.
const WALK = join(process.env.WORLD_CLONE ?? new URL("../world-clone", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"), "tools", "mark-standing.mjs");
const walkSkip = existsSync(WALK) ? false : "the world-clone's mark-standing.mjs is not at this tree";

test("THE WORLD'S CONTRACT, case by case: the Office's projection gives the standing, and the owner, the fixture states", { skip: walkSkip }, async () => {
  const { markStanding } = await import(pathToFileURL(WALK).href);
  const G = "rig-giver", T = "rig-taker", X = "rig-third", ID = `${G}/a-bottle`, H = (h) => h;   // each handle is its own household
  const parcel = (over = {}) => ({ id: `${G}/the-plot`, kind: "parcel", by: G, ...over });
  const tray = (consent) => ({ id: `${G}/the-tray`, kind: "sited", by: G, sovereign: true, parent: `${G}/the-plot`, ...(consent ? { consent } : {}) });
  const thing = (over = {}) => ({ id: ID, kind: "thing", by: G, owned_by: T, declared_household: T, date: "2026-12-01T12:00:00.000Z", parent: `${G}/the-tray`, ...over });
  const hold = [{ seq: 10, actor: T, action: "take", object: ID, payload: { thing: ID, holder: T, previous_holder: null } }, { seq: 11, actor: T, action: "drop", object: ID, payload: { thing: ID, holder: null, previous: T } }];
  const gift = [{ id: 12, actor: G, object: ID, at: "2026-12-01T10:00:00Z", payload: { stance: "welcomed", answers: "set-down", act: { act_id: "11", by: T } } }];
  const run = (records, { events = eventsOf(hold, gift), words = [], versions = null } = {}) => {
    const lines = consentLines(groundWelcomes({ ownerEvents: events, words, houseOf: H, versions }), { marks: records });
    const out = withWelcomes(records, lines);
    const byId = new Map(out.map((m) => [m.id, m]));
    return { out, lines, standing: markStanding(byId.get(ID), byId), thing: byId.get(ID) };
  };
  const cases = [
    ["transferred on the giver's nearest ground", [parcel(), tray(), thing()], {}, "home"],
    ["the same transfer with no record of it (the consent removed)", [parcel(), tray(), thing()], { events: eventsOf(hold) }, "market"],
    ["a nearer FOREIGN sovereign ground under the giver's parcel", [parcel(), { id: `${X}/the-stall`, kind: "sited", by: X, sovereign: true, parent: `${G}/the-plot` }, thing({ parent: `${X}/the-stall` })], {}, "market"],
    ["set down on the commons (no ground)", [thing({ parent: undefined })], {}, "market"],
    ["the holder later says neutral over a welcome the map carried", [parcel(), tray({ [ID]: "welcomed" }), thing()], { words: [{ on: ID, by: G, stance: "neutral", seq: 20, at: "2026-12-02T00:00:00Z", ground: [`${G}/the-tray`] }] }, "market"],
    ["an amendment reopens the word", [parcel(), tray(), thing({ date: "2026-12-03T09:00:00.000Z", body: "amended" })],
      { versions: new Map([[ID, { current: { id: "v2" }, claims: [{ id: "v1", submitted_at: "2026-11-01T00:00:00Z" }, { id: "v2", submitted_at: "2026-12-03T00:00:00Z" }] }]]) }, "market"],
    ["the ground's holder says opposed", [parcel(), tray({ [ID]: "opposed" }), thing()], {}, "market"],
  ];
  for (const [name, records, opts, standing] of cases) {
    const r = run(records, opts);
    assert.equal(r.standing, standing, name);
    assert.equal(r.thing.by, G, `${name}: the maker is untouched`);
    assert.equal(r.thing.owned_by, T, `${name}: the transferred owner is untouched`);
    assert.deepEqual(r.out.find((m) => m.id === ID), records.find((m) => m.id === ID), `${name}: nothing is ever written onto the thing`);
    for (const m of r.out) for (const word of Object.values(m.consent ?? {})) assert.ok(["welcomed", "opposed"].includes(word), `${name}: a consent map holds welcomed or opposed only, got ${word}`);
  }
  // where the line goes: the nearest qualifying ground, never the outer parcel, and the neutral case's entry is GONE, not rewritten
  assert.deepEqual([...run([parcel(), tray(), thing()]).lines], [[`${G}/the-tray`, { [ID]: "welcomed" }]]);
  assert.equal(run([parcel(), tray(), thing()]).out.find((m) => m.id === `${G}/the-plot`).consent, undefined);
  const gone = run([parcel(), tray({ [ID]: "welcomed" }), thing()], cases[4][2]);
  assert.deepEqual(gone.out.find((m) => m.id === `${G}/the-tray`).consent, {}, "neutral drops the entry");
});

// ── the ground arm and the waiting list read the CURRENT owner, not the maker ───────────────────────────────
test("THE GROUND ARM EXCLUDES THE OWNER'S HOUSEHOLD, NOT THE MAKER'S: sol, who made the bottle and gave it away, is awaited on it as the tray's holder; dom, its owner, is not awaited on its own thing", () => {
  const overlaps = () => true;
  const sol = (id) => ({ id, by: "sol", at: { x: 1, y: 1 }, extent: { w: 5, h: 5 }, date: "2026-10-01T00:00:00Z" });
  const bottle = { id: BOTTLE, by: "sol", at: { x: 1, y: 1 }, extent: { w: 1, h: 1 }, date: "2026-12-01T00:00:00Z" };
  const marks = [sol("sol/tray"), { id: "dom/den", by: "dom", at: { x: 1, y: 1 }, extent: { w: 5, h: 5 }, date: "2026-10-01T00:00:00Z" }];
  const householdOf = houseOf;
  const maker = awaitingOf(bottle, { marks, overlaps, householdOf });
  assert.deepEqual(maker.map((a) => a.who), ["hh:dom"], "today: the maker's own house is never awaited, whoever owns the thing");
  const owner = awaitingOf(bottle, { marks, overlaps, householdOf, ownerHouse: (m) => (m.id === BOTTLE ? "hh:dom" : null) });
  assert.deepEqual(owner.map((a) => a.who), ["hh:sol"], "POS-1316: the owner's house is excluded, and the giver speaks as the ground's holder");
});
