// owner-at-every-door.test.mjs — WHOSE A THING IS NOW, ASKED ONE WAY (POS-1783).
//
// THE RULING. POS-1783/every-door-that-means-the-owner-in-one-pass (Darko, 2026-12-22, in the terminal): "One shared way
// to ask whose a thing is now, every door that means the owner uses it, and a test that fails when a new one asks for the
// maker instead. What stays the maker's by the law (words, amending, withdrawing) is not touched."
//
// THE LAW. World LOGOS/classes.md § Maker and owner; the three words: "The maker of a thing is fixed forever. Its OWNER is
// the one with the say, and starts as the maker." "a take moves the holding, never the ownership". "Words, amends and
// withdrawal stay the maker's."
//
// WHAT IS HELD HERE:
//   1. EACH DOOR'S OWN FAILURE CONTRACT, through the one lookup (src/ownership-read.mjs), unchanged: the drop's stake falls
//      back to the maker in silence; the owner's word says unread; ground judgment answers null; the closed holder's
//      reader throws (its door 503s, test/kind-door.test.mjs). A refusal is never weakened into a fallback.
//   2. THE CENSUS: no door in src/ folds its own owner answer any more (it asks the one lookup), and the sight's rule asks
//      the owner. A TEXT PIN, the weakest instrument, labelled so: it sees how the source asks, not what a read answers;
//      the behavioural readers are 1 above, test/outsider-lens.test.mjs (sight), test/verbs-when-usable.test.mjs (refill)
//      and the two portfolio files (the owned shelf).
//   3. THE OWNED SHELF'S ONE DECISION (world.mjs § ownedByHousehold), pure: a gift is on the receiver's owned shelf and
//      still on its maker's own list.
//
//   node --test test/owner-at-every-door.test.mjs

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const THING = "mason/a-lamp";
const given = (owner) => new Map([[THING, { owner, outing: null, putIn: null, seed: null }]]);
const HOUSES = { mason: "hh:mason", "mason-jr": "hh:mason", cy: "hh:cy", dee: "hh:dee" };
const householdOf = (h) => HOUSES[h] ?? null;

// ── 1 · each door's own contract ───────────────────────────────────────────────

test("1 · the drop's stake (world-hold § ownerNow): the owner from the fold, and the maker IN SILENCE when the record cannot say", async () => {
  const { ownerNow } = await import("../src/world-hold.mjs");
  assert.equal(await ownerNow(THING, { record: async () => ({ owners: given("cy") }) }), "cy", "given: its owner's ground is cy's");
  assert.equal(await ownerNow(THING, { record: async () => ({ owners: new Map() }) }), "mason", "never given: its maker's");
  assert.equal(await ownerNow(THING, { record: async () => { throw new Error("store down"); } }), "mason", "unread: the maker, as this door always answered");
  assert.equal(await ownerNow(THING, { record: async () => ({}) }), "mason", "no owners kept: the maker");
});

test("1 · the owner's word (world-stance § ownershipFor): { owner, outing } or { unreadable }, never a guessed owner", async () => {
  const { ownershipFor } = await import("../src/world-stance.mjs");
  assert.deepEqual(await ownershipFor(THING, { ownership: async () => ({ owner: "cy", outing: null }) }), { owner: "cy", outing: null }, "the falsifier's seam still stands in");
  if (process.env.WORLD2_PG === "1") return; // the rest reads an office with no store
  const r = await ownershipFor(THING);
  assert.equal(typeof r.unreadable, "string", "an office with no store says unread");
  assert.ok(!("owner" in r), "and names no owner: the word door refuses rather than judging the maker's");
});

test("1 · ground judgment (world-stance § ownerHouseLookup): the owner's house for a given thing, null for the maker's or an unread record", async () => {
  const { ownerHouseLookup } = await import("../src/world-stance.mjs");
  const look = await ownerHouseLookup(householdOf, { record: async () => ({ owners: given("cy") }) });
  assert.equal(look({ id: THING, by: "mason" }), "hh:cy", "given: judged on its owner's ground");
  assert.equal(look({ id: "mason/other", by: "mason" }), null, "a thing the record holds nothing on is its maker's: null, as before");
  assert.equal(look({ by: "mason" }), null, "a mark with no id is nobody's transfer");
  const home = await ownerHouseLookup(householdOf, { record: async () => ({ owners: given("mason") }) });
  assert.equal(home({ id: THING, by: "mason" }), null, "given back home: its maker's, null");
  assert.equal(await ownerHouseLookup(householdOf, { record: async () => { throw new Error("store down"); } }), null, "unread: null (the maker is the owner, as it always was)");
  assert.equal(await ownerHouseLookup(householdOf, { record: async () => ({ owners: new Map() }) }), null, "an empty fold: null");
});

test("1 · the closed holder's reader (world-units § liveUnitDeps().ownerOf) THROWS when the record cannot say: its door refuses, never guesses", async (t) => {
  if (process.env.WORLD2_PG === "1") return t.skip("reads an office with no store");
  const { liveUnitDeps } = await import("../src/world-units.mjs");
  const deps = await liveUnitDeps();
  await assert.rejects(deps.ownerOf(THING), "an unread record is a throw (world-kinds § refuseIfClosed turns it into a 503)");
});

test("1 · ONE HOUSEHOLD KEY for every fold: a store's own registry resolves housemates to one house, as the office's resolver does", async () => {
  const { ownerHouseKeys } = await import("../src/ownership-read.mjs");
  const { registryRowsVia } = await import("../src/registry-store.mjs");
  const { registryFromRows, pinsFromRows } = await import("../src/registry-rows.mjs");
  const { householdLookupOf } = await import("../src/households.mjs");
  const house = { slug: "masons", ord: 0, name: null, human: null, accounts: [], residents: ["mason", "mason-jr"], since: null,
    member_of: null, declared_by: null, formerly: [], provisional: false };
  const client = { query: async (sql) => ({ rows: /FROM households/i.test(sql) ? [house] : /FROM registry_meta/i.test(sql) ? [{ key: "schema_version", value: 1 }] : [] }) };
  const keyOf = await ownerHouseKeys({ via: client });
  assert.equal(keyOf("mason"), keyOf("mason-jr"), "two residents of one registered house fold as one house");
  assert.notEqual(keyOf("mason"), keyOf("cy"), "and a stranger is not of it");
  assert.equal(keyOf("cy"), "solo:cy", "a handle the registry does not name is its own house, as the office's keeper says");
  const rows = await registryRowsVia(client);
  const look = householdLookupOf(registryFromRows(rows), pinsFromRows(rows));
  for (const h of ["mason", "mason-jr"]) assert.equal(keyOf(h), look(h).key, "the registry's own key (households.mjs § householdLookupOf), not a stored spelling");
  const broken = await ownerHouseKeys({ via: { query: async () => { throw new Error("down"); } } });
  assert.equal(broken("mason"), "solo:mason", "an unread registry: every handle its own house, never a throw");
});

test("1 · [pin] the office's keeper and the store twin's fold both take their household key from ownerHouseKeys", () => {
  const strip0 = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  assert.match(strip0(readFileSync(join(ROOT, "src/world-kinds.mjs"), "utf8")), /houses: async \(\) => \(await import\("\.\/ownership-read\.mjs"\)\)\.ownerHouseKeys\(\)/, "the keeper's");
  assert.match(strip0(readFileSync(join(ROOT, "src/held-view.mjs"), "utf8")), /ownerHouseKeys\(\{ via: p \}\)/, "the twin's, from its own store");
});

// ── 2 · the census (a text pin, labelled) ──────────────────────────────────────

const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
const srcFiles = () => readdirSync(join(ROOT, "src")).filter((f) => f.endsWith(".mjs")).map((f) => `src/${f}`);
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const body = (src, head) => {
  const at = src.indexOf(head);
  assert.ok(at >= 0, `found ${head}`);
  const next = src.indexOf("\n}", at);
  return src.slice(at, next < 0 ? undefined : next);
};

test("2 · [pin] the strip ate comments and not code (the census's own control)", () => {
  const s = strip("const a = 1; // ownershipOf(x)\n/* ownershipOf(y) */ const b = ownershipOf(z);");
  assert.ok(!s.includes("ownershipOf(x)") && !s.includes("ownershipOf(y)"), "comments gone");
  assert.ok(s.includes("ownershipOf(z)") && s.includes("const a = 1;"), "code kept");
});

test("2 · [pin] THE CENSUS: no door folds its own owner answer — `ownershipOf(` is called only by the rule, the one lookup and the transfer question", () => {
  // the rule's own file, and the one transfer question that is not "whose is it" (world-kinds § takeOwnsNow: does THIS take
  // pass title?), which shares the one acquisition (pinned below)
  // The rule's two-argument call (`ownershipOf(owners, thing)`, ownership.mjs). A one-argument `ownershipOf(id)` is a reader
  // a door was HANDED (world-hold § whereThingStands's seam, fed from world-stance § ownershipFor), not a fold of its own.
  const FOLD_CALL = /\bownershipOf\s*\(\s*[\w.?]+\s*,/;
  const ALLOWED = new Set(["src/ownership.mjs", "src/world-kinds.mjs"]);
  const hits = srcFiles().filter((f) => !ALLOWED.has(f) && FOLD_CALL.test(strip(read(f))));
  assert.deepEqual(hits, [], "a door that wants whose a thing is asks ownership-read.mjs § ownerLookup / § ownersSnapshot, or ownership.mjs § ownerIn over a snapshot");
  const kinds = strip(read("src/world-kinds.mjs"));
  assert.equal((kinds.match(new RegExp(FOLD_CALL.source, "g")) ?? []).length, 1, "world-kinds asks it once, inside takeOwnsNow");
  assert.match(body(kinds, "async function takeOwnsNow("), FOLD_CALL, "and that once is the transfer question's");
  assert.ok(FOLD_CALL.test("x = ownershipOf(rec.owners, thing)") && !FOLD_CALL.test("ownershipOf(id)"), "the pattern tells the fold from a handed reader");
});

test("2 · [pin] each door POS-1783 found asking its own way now asks the one lookup, and none opens the keeper for owners itself", () => {
  const doors = [
    ["src/world-hold.mjs", "export async function ownerNow(", /ownerLookup\(/],
    ["src/world-stance.mjs", "export async function ownershipFor(", /ownerLookup\(/],
    ["src/world-stance.mjs", "export async function ownerHouseLookup(", /ownersSnapshot\(/],
    ["src/world-units.mjs", "ownerOf: async (id) => {", /ownerLookup\(/],
    ["src/world-kinds.mjs", "async function takeOwnsNow(", /ownersSnapshot\(/],
  ];
  for (const [file, head, asks] of doors) {
    const b = strip(body(read(file), head));
    assert.match(b, asks, `${file} § ${head} asks the one lookup`);
    assert.doesNotMatch(b, /holdRecordNow\s*\(/, `${file} § ${head} does not open the kept record for owners itself`);
  }
  const usable = strip(read("src/usable-verbs.mjs"));
  assert.match(usable, /owners \? ownerIn\(owners, m\.id\)\.owner : printedOwnerOf\(m, m\.id\)/, "the matrix asks the owner the way the door's reader does");
});

test("2 · [pin] where a read means \"yours\", it asks the owner, never `.by` (sight, the lens's line)", () => {
  const world = strip(read("src/world.mjs"));
  assert.match(world, /keep: isOutsiderLens\(lens\) \? null : \(m\) => own\.has\(ownerOfMark\(m, title\)\)/, "sight spares the owner's marks");
  assert.doesNotMatch(world, /own\.has\(m\.by\)/, "and no longer the maker's");
  assert.doesNotMatch(body(world, "export function hasPublishedMarks("), /owners\.has\(m\?\.by\)/, "the lens's first question asks the owner");
  assert.doesNotMatch(body(world, "export function yoursAreInAClosedPlace("), /owners\.has\(m\?\.by\)/, "and its second");
});

// ── 3 · the owned shelf's one decision ─────────────────────────────────────────

test("3 · a gift is on the receiver's OWNED shelf and still on its maker's own list; the owned row carries the maker beside the owner", async () => {
  const { ownedByHousehold, ownedRowOf } = await import("../src/world.mjs");
  const canon = [
    { id: THING, by: "mason", kind: "thing", body: "a lamp", at: { x: 1, y: 2 }, stamps: 1, owned_by: "cy" },
    { id: "mason/a-stool", by: "mason", kind: "thing", body: "a stool", at: { x: 3, y: 4 } },
    { id: "cy/a-cup", by: "cy", kind: "thing", body: "a cup", at: { x: 5, y: 6 } },
  ];
  const cys = (h) => HOUSES[h] === "hh:cy";
  const masons = (h) => HOUSES[h] === "hh:mason";
  const cyOwned = ownedByHousehold({ marks: canon, belongs: cys });
  assert.deepEqual(cyOwned.map((o) => [o.mark.id, o.owner]), [[THING, "cy"]], "cy owns the lamp mason made: it is on cy's owned shelf; cy's own cup is not (cy made it)");
  assert.deepEqual(ownedByHousehold({ marks: canon, belongs: masons }), [], "mason made the lamp: mason's owned shelf holds nothing mason made");
  // the maker's list is the maker's, untouched by the gift (worldMyMarks § published: residents.has(mark.by))
  assert.ok(canon.filter((m) => masons(m.by)).some((m) => m.id === THING), "and the lamp is still on mason's own published list, where its maker amends and withdraws it");
  const row = ownedRowOf(cyOwned[0]);
  assert.equal(row.by, "mason", "LOGOS: the maker is fixed forever");
  assert.equal(row.owner, "cy");
  assert.deepEqual(row.at, { x: 1, y: 2 });
  assert.equal(row.stamps, 1);
  // the kept fold wins over the printout: given on to dee since the settlement, it leaves cy's shelf
  assert.deepEqual(ownedByHousehold({ marks: canon, owners: given("dee"), belongs: cys }), [], "given on since the printout: not cy's any more");
  assert.deepEqual(ownedByHousehold({ marks: canon, owners: given("dee"), belongs: (h) => h === "dee" }).map((o) => o.mark.id), [THING], "dee's");
  // the decision judges by whatever roster it is handed, even one whose handle made nothing; that each door hands its WHOLE
  // roster, not canon's authors, is held at the doors (world2-my-marks-reads, my-marks-carry-where-they-stand)
  assert.deepEqual(ownedByHousehold({ marks: canon, owners: given("dee"), belongs: (h) => h === "dee" })[0].owner, "dee");
});

test("3 · made in hand joins the owned shelf once, never beside its canon copy, and a draft id is the household's own layer", async () => {
  const { ownedByHousehold, ownedRowOf } = await import("../src/world.mjs");
  const canon = [{ id: THING, by: "mason", kind: "thing", body: "a lamp", owned_by: "cy" }];
  const made = [
    { id: THING, by: "mason", kind: "thing", body: "the same lamp, also made in hand", held_by: "cy" },
    { id: "mason/a-candy", by: "mason", kind: "candy", body: "a candy", held_by: "cy" },
  ];
  const owners = new Map([["mason/a-candy", { owner: "cy" }]]);
  const picked = ownedByHousehold({ marks: canon, made, owners, belongs: (h) => h === "cy" });
  assert.deepEqual(picked.map((o) => o.mark.id), ["mason/a-candy", THING], "each thing once, canon's copy first, in id order");
  assert.equal(picked.find((o) => o.mark.id === THING).mark.body, "a lamp", "canon's record, not the made copy");
  const row = ownedRowOf(picked[0], { madeIds: new Set(["mason/a-candy"]) });
  assert.equal(row.made_in_hand, true);
  assert.equal(row.held_by, "cy");
  assert.ok(!("stamps" in row) && !("at" in row), "a thing made in hand has no stake and no place");
  assert.deepEqual(ownedByHousehold({ marks: canon, belongs: (h) => h === "cy", exclude: new Set([THING]) }), [], "an id on the household's own layer is not said twice");
});
