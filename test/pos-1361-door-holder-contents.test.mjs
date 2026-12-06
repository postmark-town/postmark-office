// pos-1361-door-holder-contents.test.mjs — a door's own declared holding is honoured (POS-1361).
//
//   node --import ./test/helpers/sparse-guard.mjs --import ./test/helpers/town-pins-env.mjs --test --test-concurrency=1 test/pos-1361-door-holder-contents.test.mjs
//
// Little Bird's evidence bag was re-kinded from thing to door (CORE-129) and kept `holder: true, capacity: 120, open: true`
// (WLD-253: "A door may hold (`the-town/door-holder`, with its capacity and its open), so a fed door still opens"). The Office
// treated only a THING as something that can hold: `holderLawOf` read a non-thing as holding nothing, and `usablePairs`
// skipped every non-thing before offering contents, so no visitor was offered a crumb and a direct take was refused "holds
// nothing". The fix reads the declared class graph (a door, and any class under it) and keeps whole-mark portability apart:
// a door that holds is offered and gives out its CONTENTS, never itself.
//
// The class graph is S211's shape: door extends sited beside thing and declares holder, its capacity (bounds 1..120) and
// open under the-town/door-holder. The records are public-shaped and invented (no id is allowlisted anywhere). Each test
// drives the real affordance (`usablePairs`) and the real shared mutation boundaries (`callKinds`: take and give of a whole
// mark through `holderOrThrow` and the closed-holder refusal), not a helper alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { callKinds } from "../src/world-kinds.mjs";
import { classViewOf, holderCapacityOf } from "../src/world-units.mjs";
import { foldUnits } from "../src/world-stacks.mjs";
import { lawSnapshotFromRows } from "../src/law-classes.mjs";
import { usablePairs, canVerbs, canOn } from "../src/usable-verbs.mjs";
import { holderLawOf, mayHold } from "../src/kind-holding.mjs";

const SHA = "d".repeat(40);
const cls = (key, data = {}) => ({ number: 300, tag_sha: SHA, newest: 300, kind: "class", key, data: { class: key, ...data } });
const prop = (klass, name, dflt, tier, parent = null) => ({ number: 300, tag_sha: SHA, newest: 300, kind: "property",
  key: parent ? `${klass}/${parent}/${name}` : `${klass}/${name}`, data: { class: klass, parent, name, tier, default: dflt, id: `the-town/${klass}-${name}` } });
const LAW = [
  cls("postmark-node"), cls("mark", { extends: "postmark-node" }), cls("sited", { extends: "mark" }),
  cls("thing", { extends: "sited" }), cls("door", { extends: "sited" }), cls("grand-door", { extends: "door" }), cls("note", { extends: "sited" }),
  cls("entity", { extends: "postmark-node" }), cls("resident", { extends: "entity" }),
  prop("postmark-node", "makers", false, "constitution"), prop("thing", "makers", true, "constitution"),
  prop("resident", "holder", true, "constitution"), prop("resident", "capacity", 24, "constitution", "holder"),
  prop("thing", "holder", false, "sovereign"), prop("thing", "capacity", 30, "sovereign", "holder"),
  prop("thing", "min", 1, "constitution", "capacity"), prop("thing", "max", 120, "constitution", "capacity"),
  prop("thing", "open", true, "sovereign", "holder"), prop("thing", "portable", true, "sovereign"),
  // the door's declared holding (the-town/door-holder, door-open): sovereign, capacity within 1..120, open by default
  prop("door", "holder", false, "sovereign"), prop("door", "capacity", 30, "sovereign", "holder"),
  prop("door", "min", 1, "constitution", "capacity"), prop("door", "max", 120, "constitution", "capacity"),
  prop("door", "open", true, "sovereign", "holder"),   // and NO `portable` on door: S211 declares none, so the default (true) is what a door reads
];
const VIEW = classViewOf(lawSnapshotFromRows(LAW));

const AT = { x: 1, y: 1 };
const BAG = "little-bird/a-paper-bag-of-crumbs", RING = "little-bird/a-ring-in-the-pantry", GRAND = "little-bird/a-grand-satchel";
const PLAIN = "little-bird/a-plain-door", THING_BAG = "little-bird/a-tin", CRUMB = "little-bird/evidence-crumb-2", CRUMB2 = "little-bird/evidence-crumb-3";
const EXHIBIT = "dom-pidgey/exhibit-8", PANCAKE = "little-bird/a-pancake", PANCAKE_OUT = "dom-pidgey/a-pancake";
const MARKS = {
  [BAG]: { id: BAG, by: "little-bird", kind: "door", holder: true, capacity: 120, open: true, at: AT },
  [RING]: { id: RING, by: "little-bird", kind: "door", holder: true, capacity: 1, open: false, at: AT },
  [GRAND]: { id: GRAND, by: "little-bird", kind: "grand-door", holder: true, capacity: 5, open: true, at: AT },
  [PLAIN]: { id: PLAIN, by: "little-bird", kind: "door", at: AT },
  [THING_BAG]: { id: THING_BAG, by: "little-bird", kind: "thing", holder: true, capacity: 30, open: true, at: AT },
  [CRUMB]: { id: CRUMB, by: "little-bird", kind: "thing", at: AT }, [CRUMB2]: { id: CRUMB2, by: "little-bird", kind: "thing", at: AT },
  [EXHIBIT]: { id: EXHIBIT, by: "dom-pidgey", kind: "thing", at: AT },
  [PANCAKE]: { id: PANCAKE, by: "little-bird", kind: "thing", at: AT }, [PANCAKE_OUT]: { id: PANCAKE_OUT, by: "dom-pidgey", kind: "thing", at: AT },
};
const row = (entity, target) => ({ entity, target, policy: "cascade", born_at: "2026-12-04T00:00:00Z" });
const house = (h) => ({ key: `hh:${h === "dom-pidgey" ? "visitors" : "little-birds"}`, house: `hh:${h === "dom-pidgey" ? "visitors" : "little-birds"}` });
const sameHouse = (a, b) => house(a).key === house(b).key;

// ── the pure law ────────────────────────────────────────────────────────────

test("1 · the holder law reads a door's own declared holding, through the class graph: holder, capacity, open", () => {
  const bag = holderLawOf({ holder: BAG, mark: MARKS[BAG], view: VIEW });
  assert.deepEqual([bag.holder, bag.capacity, bag.open, bag.className], [true, 120, true, "door"]);
  const ring = holderLawOf({ holder: RING, mark: MARKS[RING], view: VIEW });
  assert.deepEqual([ring.holder, ring.capacity, ring.open], [true, 1, false], "a closed ring of one");
  assert.equal(holderCapacityOf(MARKS[BAG], VIEW), 120, "the shared capacity reader agrees");
  assert.equal(holderCapacityOf(MARKS[RING], VIEW), 1);
});

test("1b · a door SUBCLASS is read by lineage, not by the literal kind", () => {
  const grand = holderLawOf({ holder: GRAND, mark: MARKS[GRAND], view: VIEW });
  assert.deepEqual([grand.holder, grand.capacity, grand.className], [true, 5, "grand-door"]);
  assert.equal(mayHold("grand-door", VIEW), true);
});

test("1c · controls: a door that declares no holder holds nothing; a thing holder is as it was; a non-door non-thing holds nothing even with the fields", () => {
  assert.equal(holderLawOf({ holder: PLAIN, mark: MARKS[PLAIN], view: VIEW }).holder, false, "a non-holder door");
  assert.deepEqual([holderLawOf({ holder: THING_BAG, mark: MARKS[THING_BAG], view: VIEW }).holder, holderCapacityOf(MARKS[THING_BAG], VIEW)], [true, 30]);
  const note = { id: "x/a-note", by: "x", kind: "note", holder: true, capacity: 5, at: AT };
  assert.equal(holderLawOf({ holder: note.id, mark: note, view: VIEW }).holder, false, "the class decides: a note is no holder");
  assert.equal(mayHold("note", VIEW), false);
  assert.equal(mayHold(null, VIEW), false);
});

test("1d · an own capacity outside a door's bounds is still refused, never clamped", () => {
  const big = { ...MARKS[BAG], capacity: 500 };
  const law = holderLawOf({ holder: BAG, mark: big, view: VIEW });
  assert.match(law.capacity_refused, /outside 1\.\.120/);
  assert.equal(holderCapacityOf(big, VIEW), null);
});

// ── the affordance: what the answer offers ──────────────────────────────────

const HERE = { x: 0, y: 0 };
const pairs = ({ actor = "dom-pidgey", marks, attachments = [], units = [] }) =>
  usablePairs({ actor, here: HERE, view: VIEW, householdOf: house, fold: foldUnits(units), attachments, marks: marks.map((id) => MARKS[id]) });

test("2 · a visitor in reach is OFFERED a crumb from the bag, and a give of what they hold into it", () => {
  const taking = pairs({ marks: [BAG, CRUMB, CRUMB2], attachments: [row(BAG, CRUMB), row(BAG, CRUMB2)] });
  assert.ok(taking.some((p) => p.verb === "take" && p.object === BAG), "take from the bag");
  assert.ok(taking.some((p) => p.verb === "take" && p.object === CRUMB), "and each crumb inside it carries its own take");
  assert.deepEqual(canOn(taking, BAG), ["take"], "no give: their hands are empty");
  const giving = pairs({ marks: [BAG, EXHIBIT], attachments: [row("dom-pidgey", EXHIBIT)] });
  assert.ok(giving.some((p) => p.verb === "give" && p.object === BAG), "give Exhibit 8 into the bag");
});

// S211 declares no `portable` on door, so a door reads the default (true): it is the `isThing` guard in usablePairs, not a
// property, that withholds the whole-door take. Removing the guard fails this test, 2c and 3 (checked).
test("2b · a door that holds is offered its CONTENTS, never itself: whole-door non-pickup", () => {
  assert.deepEqual(canVerbs(pairs({ marks: [BAG] })), [], "an empty bag door on the ground: nothing to take, and the door is not a thing to pick up");
  assert.ok(!pairs({ marks: [BAG, CRUMB], attachments: [row(BAG, CRUMB)] }).some((p) => p.verb === "drop"), "never dropped");
  // the control: the same holder as a THING is offered whole, even empty
  assert.deepEqual(canVerbs(pairs({ marks: [THING_BAG] })), ["take"], "a thing holder is still picked up");
});

test("2c · a non-holder door gains no contents action; a thing holder keeps its own", () => {
  assert.deepEqual(canVerbs(pairs({ marks: [PLAIN] })), []);
  assert.ok(!pairs({ marks: [PLAIN, EXHIBIT], attachments: [row("dom-pidgey", EXHIBIT)] }).some((p) => p.object === PLAIN), "nothing to give into a door that holds nothing");
  assert.ok(pairs({ marks: [THING_BAG, EXHIBIT], attachments: [row("dom-pidgey", EXHIBIT)] }).some((p) => p.verb === "give" && p.object === THING_BAG));
});

test("2d · a door subclass is offered contents too", () => {
  const ps = pairs({ marks: [GRAND, CRUMB], attachments: [row(GRAND, CRUMB)] });
  assert.ok(ps.some((p) => p.verb === "take" && p.object === GRAND));
});

test("2e · reach and capacity still bind: out of reach is not offered; a full door takes no give", () => {
  const far = { ...MARKS[BAG], at: { x: 400, y: 0 } };
  const out = usablePairs({ actor: "dom-pidgey", here: HERE, view: VIEW, householdOf: house, fold: foldUnits([]), attachments: [row(BAG, CRUMB)], marks: [far, MARKS[CRUMB]] });
  assert.deepEqual(canVerbs(out), [], "out of reach");
  const full = [row(GRAND, "little-bird/c1"), row(GRAND, "little-bird/c2"), row(GRAND, "little-bird/c3"), row(GRAND, "little-bird/c4"), row(GRAND, "little-bird/c5"), row("dom-pidgey", EXHIBIT)];
  const ps = pairs({ marks: [GRAND, EXHIBIT], attachments: full });
  assert.ok(!ps.some((p) => p.verb === "give" && p.object === GRAND), "five of five: no room");
});

test("3 · a CLOSED ring is offered to its owning household and withheld from another", () => {
  const withPancake = { marks: [RING, PANCAKE_OUT], attachments: [row("dom-pidgey", PANCAKE_OUT)] };
  assert.ok(!pairs(withPancake).some((p) => p.object === RING), "an outsider is offered nothing at a closed ring");
  const mine = usablePairs({ actor: "little-bird", here: HERE, view: VIEW, householdOf: house, fold: foldUnits([]),
    attachments: [row("little-bird", PANCAKE)], marks: [MARKS[RING], MARKS[PANCAKE]] });
  assert.ok(mine.some((p) => p.verb === "give" && p.object === RING), "its own household may give into it");
  const takeOut = usablePairs({ actor: "little-bird", here: HERE, view: VIEW, householdOf: house, fold: foldUnits([]),
    attachments: [row(RING, PANCAKE)], marks: [MARKS[RING], MARKS[PANCAKE]] });
  assert.ok(takeOut.some((p) => p.verb === "take" && p.object === RING), "and take from it");
  assert.ok(!pairs({ marks: [RING, PANCAKE], attachments: [row(RING, PANCAKE)] }).some((p) => p.object === RING), "an outsider cannot");
});

// ── the shared mutation boundaries: the real take and give of a whole mark ──

function world({ attachments = [], reach = true } = {}) {
  const acts = [];
  const deps = {
    classes: () => VIEW,
    readRows: async () => ({ units: [], attachments }),
    markById: async (id) => MARKS[id] ?? null,
    reachTake: async () => { if (!reach) throw Object.assign(new Error("out of reach"), { code: 409, defect: "out of reach" }); return { reach: { stands: true } }; },
    reachGive: async () => { if (!reach) throw Object.assign(new Error("out of reach"), { code: 409, defect: "out of reach" }); return { stands: true }; },
    standpoint: async () => ({ x: 0, y: 0 }),
    householdOf: house,
    append: async (entry, { also = [] } = {}) => { for (const e of [entry, ...also]) acts.push({ id: acts.length + 100, action: e.action, payload: e.payload }); return { actId: acts.length + 99 }; },
    stamp: async (actor) => ({ at: `2026-12-04T06:00:00Z@${actor}#${acts.length}`, witnesses: [] }),
    crossing: () => 260,
    household: () => "hh:test",
  };
  return { deps, acts };
}
const go = (w, route, args, actor = "dom-pidgey") => callKinds(route, args, { handles: new Set([actor]) }, actor, w.deps);

test("4 · a visitor TAKES an individual crumb out of the bag; before the fix the door said it holds nothing", async () => {
  const w = world({ attachments: [row(BAG, CRUMB), row(BAG, CRUMB2), row("dom-pidgey", EXHIBIT)] });
  const r = await go(w, "thing-from-holder", { thing: CRUMB, from: BAG });
  assert.deepEqual([r.did, r.thing, r.from, r.holder], ["take", CRUMB, BAG, "dom-pidgey"]);
  assert.equal(w.acts.length, 1, "one act written");
});

test("4b · ordinary give puts Exhibit 8 into the bag", async () => {
  const w = world({ attachments: [row("dom-pidgey", EXHIBIT)] });
  const r = await go(w, "thing-into-holder", { thing: EXHIBIT, to: BAG });
  assert.deepEqual([r.did, r.thing, r.to], ["give", EXHIBIT, BAG]);
  assert.equal(w.acts.length, 1);
});

test("5 · a closed capacity-1 ring accepts a pancake from its OWNING household, and stays closed to an outsider's give and take", async () => {
  const own = world({ attachments: [row("little-bird", PANCAKE)] });
  const r = await go(own, "thing-into-holder", { thing: PANCAKE, to: RING }, "little-bird");
  assert.deepEqual([r.did, r.to], ["give", RING]);
  const closedGive = world({ attachments: [row("dom-pidgey", PANCAKE_OUT)] });
  await assert.rejects(go(closedGive, "thing-into-holder", { thing: PANCAKE_OUT, to: RING }), (e) => e.code === 403 && /not open to other households/.test(e.defect));
  assert.equal(closedGive.acts.length, 0, "nothing written");
  const closedTake = world({ attachments: [row(RING, PANCAKE)] });
  await assert.rejects(go(closedTake, "thing-from-holder", { thing: PANCAKE, from: RING }), (e) => e.code === 403 && /not open to other households/.test(e.defect));
  assert.equal(closedTake.acts.length, 0);
  // the owner's own take from its closed ring is retained
  const ownTake = world({ attachments: [row(RING, PANCAKE)] });
  assert.equal((await go(ownTake, "thing-from-holder", { thing: PANCAKE, from: RING }, "little-bird")).did, "take");
});

test("6 · capacity binds a door like any holder: a full ring refuses a second whole mark, nothing written", async () => {
  const w = world({ attachments: [row(RING, PANCAKE), row("little-bird", "little-bird/a-second")] });
  const second = { ...MARKS, "little-bird/a-second": { id: "little-bird/a-second", by: "little-bird", kind: "thing", at: AT } };
  w.deps.markById = async (id) => second[id] ?? null;
  await assert.rejects(go(w, "thing-into-holder", { thing: "little-bird/a-second", to: RING }, "little-bird"), (e) => e.code === 409);
  assert.equal(w.acts.length, 0);
});

test("6b · reach binds: out of reach, a take and a give are both refused, nothing written", async () => {
  const w = world({ attachments: [row(BAG, CRUMB), row("dom-pidgey", EXHIBIT)], reach: false });
  await assert.rejects(go(w, "thing-from-holder", { thing: CRUMB, from: BAG }), (e) => e.code === 409);
  await assert.rejects(go(w, "thing-into-holder", { thing: EXHIBIT, to: BAG }), (e) => e.code === 409);
  assert.equal(w.acts.length, 0);
});

test("7 · controls at the boundary: a door that holds nothing still refuses (\"holds nothing\"); a door subclass and a thing holder work", async () => {
  const none = world({ attachments: [row("dom-pidgey", EXHIBIT)] });
  await assert.rejects(go(none, "thing-into-holder", { thing: EXHIBIT, to: PLAIN }), (e) => e.code === 422 && /holds nothing/.test(e.defect));
  assert.equal(none.acts.length, 0);
  const sub = world({ attachments: [row("dom-pidgey", EXHIBIT)] });
  assert.equal((await go(sub, "thing-into-holder", { thing: EXHIBIT, to: GRAND })).did, "give", "a subclass of door");
  const tin = world({ attachments: [row("dom-pidgey", EXHIBIT)] });
  assert.equal((await go(tin, "thing-into-holder", { thing: EXHIBIT, to: THING_BAG })).did, "give", "an ordinary thing holder, unchanged");
  const note = { id: "x/a-note", by: "x", kind: "note", holder: true, capacity: 5, at: AT };
  const nw = world({ attachments: [row("dom-pidgey", EXHIBIT)] });
  nw.deps.markById = async (id) => (id === note.id ? note : MARKS[id] ?? null);
  await assert.rejects(go(nw, "thing-into-holder", { thing: EXHIBIT, to: note.id }), (e) => e.code === 422 && /holds nothing/.test(e.defect), "a class that is neither thing nor door");
});

test("8 · [pin] no special id: neither production file names the bag, the rings or Little Bird", async () => {
  const { readFileSync } = await import("node:fs");
  for (const f of ["../src/kind-holding.mjs", "../src/usable-verbs.mjs"]) {
    const src = readFileSync(new URL(f, import.meta.url), "utf8");
    assert.doesNotMatch(src, /a-paper-bag-of-crumbs|a-ring-in-the-pantry|a-ring-of-black-stone|little-bird\//, f);
  }
});
