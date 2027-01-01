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

test("1 · the drop's stake (world-hold § ownerAndHouses): the owner from the fold, and a 503 when the record cannot say (POS-1977)", async () => {
  const { ownerAndHouses } = await import("../src/world-hold.mjs");
  const owner = async (record) => (await ownerAndHouses(THING, { record })).owner;
  assert.equal(await owner(async () => ({ owners: given("cy") })), "cy", "given: its owner's ground is cy's");
  assert.equal(await owner(async () => ({ owners: new Map() })), "mason", "never given: its maker's");
  for (const record of [async () => { throw new Error("store down"); }, async () => ({ owners: null }), async () => ({})])
    await assert.rejects(owner(record), (e) => e.code === 503 && /could not be read/.test(e.defect), "unread: the set-down waits (POS-1977)");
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
  assert.equal(broken, null, "an unread registry: null, and the fold says its owners are unread (POS-1977)");
});

test("1 · [pin] the office's keeper and the store twin's fold both take their household key from ownerHouseKeys", () => {
  const strip0 = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  assert.match(strip0(readFileSync(join(ROOT, "src/world-kinds.mjs"), "utf8")), /houses: async \(\) => \{[^\n]*import\("\.\/ownership-read\.mjs"\)\)\.ownerHouseKeys\(\)/, "the keeper's");
  assert.match(strip0(readFileSync(join(ROOT, "src/held-view.mjs"), "utf8")), /ownerHouseKeys\(\{ via: p \}\)/, "the twin's, from its own store");
});

test("1 · whose place a conversation is in (households.mjs § placeHouseholdNameOf): the house of the one it was given to, and its maker's while it was given to nobody", async () => {
  const { placeHouseholdNameOf } = await import("../src/households.mjs");
  const nameOf = placeHouseholdNameOf({ households: { masons: { name: "The Masons", residents: ["mason"] }, cys: { name: "Cy's House", residents: ["cy"] } } });
  const tent = { id: "mason/a-tent", by: "mason", kind: "sited", class: "thing" };
  assert.equal(nameOf(tent), "The Masons");
  assert.equal(nameOf({ ...tent, owned_by: "cy" }), "Cy's House", "given: no longer its maker's place");
  assert.equal(nameOf({ ...tent, owned_by: "cy", declared_household: "hh:masons" }), "The Masons", "the fold's own key answers first, as it always did");
  assert.equal(nameOf({ ...tent, owned_by: "nobody-known" }), null, "a house the registry does not hold is never guessed, nor the maker's said for it");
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
    ["src/world-hold.mjs", "export async function ownerAndHouses(", /ownersSnapshot\(/],
    ["src/world-stance.mjs", "export async function ownershipFor(", /ownerLookup\(/],
    ["src/world-stance.mjs", "export async function ownerHouseLookup(", /ownersSnapshot\(/],
    ["src/world-units.mjs", "ownerOf: (id) =>", /ownerAndHouses\(/],
    ["src/world-kinds.mjs", "export const titleNow =", /ownersSnapshot\(/],
    // search (postmark#5773) reached main with its own read of the kept record; joined here, it asks the one lookup
    ["src/world.mjs", "export async function worldFind(", /titleNow\(/],
    ["src/world-find.mjs", "export function findMarks(", /owner: ownerOfMark\(m, owners\)/],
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

// ── 2b · THE NEW-READER CENSUS: a new door that asks for the maker where it means the owner ─────────────
//
// Darko (POS-1783, 2026-12-22): "a test that fails when a new one asks for the maker instead". The pins above hold the
// doors POS-1783 found; this census FINDS them. It discovers every place in src/ that means the owner and reads the
// MAKER SHORTCUT (`.by`, a mark's maker) by two paths:
//   A · a line that names the owner (owner, owned, ownership, whose …) and reads `.by`;
//   B · a function NAMED for the owner (ownerOf, whoseIs, …) whose body reads `.by` on any line.
// Each one found must be a maker use the law keeps, named below with why: a maker's right (words, amends, withdrawal),
// a comparison with the maker (is it given? print `owned_by` only when it differs), the rule's own fold, an actor's `.by`
// that is not a mark's maker, or a fallback a door's contract already rules. A new owner reader that returns `.by` is in
// none of them and reds HERE, naming its own line. Still a source scan (the weakest instrument): an owner reader under a
// name and on lines that never say "owner" or "whose" passes it.
const OWNER_WORD = /\b(?:owner|owners|ownerOf|ownerNow|owned|ownedBy|ownership|whose)\w*\b/i;
const MAKER_SHORTCUT = /(?:\?\.|\.)by\b(?!\s*\()/;
const OWNER_DEF = /(?:\bfunction\s+|\b(?:const|let|var)\s+|^\s*(?:async\s+)?)([A-Za-z_$][\w$]*(?:[oO]wner|[wW]hose)[\w$]*|(?:[oO]wner|[wW]hose)[\w$]*)\s*(?::\s*(?:async\s*)?|=\s*(?:async\s*)?)?(?:function\b[^(]*)?\(/gm;
// comments blanked to spaces, so line numbers stay true
const blank = (src) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

/** The span of a definition's body: from just after its "(" past the params to a { … } block, or an arrow's expression. */
function bodySpan(src, from) {
  let i = from, depth = 1;
  while (i < src.length && depth > 0) { if (src[i] === "(") depth++; else if (src[i] === ")") depth--; i++; }
  let j = i + /^\s*(?:=>\s*)?/.exec(src.slice(i))[0].length;
  let k = j, d = 0;
  if (src[j] === "{") {
    for (; k < src.length; k++) { if (src[k] === "{") d++; else if (src[k] === "}" && --d === 0) break; }
    return [j, k + 1];
  }
  for (; k < src.length; k++) { const c = src[k]; if ("([{".includes(c)) d++; else if (")]}".includes(c)) { if (d === 0) break; d--; } else if ((c === ";" || c === "\n" || c === ",") && d === 0) break; }
  return [j, k];
}

/** Every owner-meaning maker shortcut in one file's source: `[{ file, line, text, path }]`, each line once. */
export function makerShortcuts(file, source) {
  const src = blank(source);
  const lines = src.split("\n");
  const out = new Map();
  lines.forEach((l, i) => { if (OWNER_WORD.test(l) && MAKER_SHORTCUT.test(l)) out.set(i + 1, { file, line: i + 1, text: l.trim(), path: "A" }); });
  for (const d of src.matchAll(OWNER_DEF)) {
    const [a, b] = bodySpan(src, d.index + d[0].length);
    const first = src.slice(0, a).split("\n").length;
    src.slice(a, b).split("\n").forEach((l, i) => {
      if (MAKER_SHORTCUT.test(l) && !out.has(first + i)) out.set(first + i, { file, line: first + i, text: lines[first + i - 1].trim(), path: `B (${d[1]})` });
    });
  }
  return [...out.values()];
}

// THE MAKER USES THE LAW KEEPS: file, a fragment of the line, and why. Matched by text, not line number.
const MAKER_USES = [
  ["doorstep-stakes.mjs", "if (!mine.has(m.by) && !(owner != null", "the stakes warning warns the maker AND the owner (w54, office#1571): the maker's row is kept beside the owner's"],
  ["doorstep-stakes.mjs", "owner != null && owner !== m.by ? { owned_by: owner }", "a comparison with the maker: `owned_by` printed only when it differs (D-O1)"],
  ["event-sparks.mjs", "credit: { by: m.owner ?? d.by", "authorship credit on a spark (the store's `owner` column is the maker); a word, not title"],
  ["house-bundle.mjs", "${r.by} took ${r.thing}, which is ${r.owner}'s", "`r.by` is the taker of the act, named beside the owner"],
  ["households.mjs", "const owner = ownedBy(mark) ?? mark.by ?? mark.household ?? null;", "a place's house: its printed owner first, and its maker where none is printed (D-O1: owned_by only when not the maker)"],
  ["store-writedown.mjs", "rootHolds.set(m.id, { id: m.id, by: m.by ?? null", "`whose` is the mark whose filing holds the place, and `by` names whose folder the file lies in: a mark is filed under its maker, whoever owns it"],
  ["household-activity.mjs", "const owner = mark.by ?? mark.household ?? null;", "the house light's fallback key: the fold's `declared_household` (already the owner's for a thing owned apart, world-settlement § servedOwnerHouse) answers first"],
  ["ownership.mjs", "st.owner = act.by; st.outing = null;", "THE RULE: a welcomed take gives the thing to the taker (`act.by` is the taker)"],
  ["ownership.mjs", "{ from: giver, to: act.by,", "THE RULE: the transfer's seed names the taker"],
  ["ownership.mjs", "return same(st.putIn.by, st.owner)", "THE RULE: who put the thing in the open holder"],
  ["ownership.mjs", "export const printedOwnerOf = (m, id = m?.id) => ownedBy(m) ?? String(m?.by ?? makerOf(id));", "THE RULE: the printed owner, else the maker (D-O1: owned_by only when not the maker)"],
  ["town-stance.mjs", "const own = ownerHouse?.(mark) ?? houseOf(householdOf, mark.by);", "ownerHouse answers null for a maker-owned thing by contract (POS-1316), so the maker's house is the owner's there"],
  ["world-settlement.mjs", "return dh && m.by !== \"the-town\" && dh !== householdOf(m.by) ? dh : null;", "a comparison with the maker: the served owner house only when it is not the maker's (POS-1316)"],
  ["world-stance.mjs", "o.owner === m?.by ? null : houseOf(householdOf, String(o.owner))", "a comparison with the maker: null for a maker-owned thing (ownerHouseLookup's contract)"],
  ["world-stance.mjs", "was set down by ${act.by}. This set-down word does not record a gift", "`act.by` is who set it down"],
  ["world-stance.mjs", "the owner's house gives ${on} to ${act.by} to keep", "`act.by` is the taker"],
  ["world-stance.mjs", "the owner's house lends ${on} to ${act.by}", "`act.by` is the taker"],
  ["world-stance.mjs", "owner: st.owner, act: act.kind, by: act.by,", "`act.by` is the actor of the awaited take or set-down"],
  ["world-stance.mjs", "...(r.owner !== r.made_by ? { owner: r.owner } : {}), set_down_by: r.by", "`r.by` is who set it down; the owner is printed only when not the maker"],
  ["world-stance.mjs", "const ownerNow = own?.owner ?? target.by;", "POS-1316's ground exclusion: the owner from ownershipFor, and the maker only where the record could not be read, as that door's contract rules (\"A holding record that could not be read leaves the maker as the owner, as today\")"],
  ["world-stance.mjs", "const gaveAway = ownerNow !== target.by;", "a comparison with the maker: given away?"],
  ["world-stance.mjs", "gaveAway && target.by === by ? ` — you made it and", "a maker's word: \"you made it\""],
  ["world.mjs", "if (!belongs(owner) || belongs(String(m.by ?? makerOfId(id)))) continue;", "the owned shelf leaves out what the household MADE (its maker's lists hold those)"],
  ["world2-fold.mjs", "rec.by = row.owner;", "the store's `owner` column IS the maker, mapped to `by`"],
];
const allowed = (hit) => MAKER_USES.find(([f, has]) => f === hit.file && hit.text.includes(has));

test("2b · THE NEW-READER CENSUS: every owner-meaning maker shortcut in src/ is a maker use the law keeps, named with why", () => {
  const hits = srcFiles().flatMap((p) => makerShortcuts(p.replace(/^src\//, ""), read(p)));
  assert.ok(hits.length >= MAKER_USES.length, `the census found ${hits.length} owner-meaning maker shortcuts: its discovery is live`);
  const unexplained = hits.filter((h) => !allowed(h)).map((h) => `src/${h.file}:${h.line} [path ${h.path}] ${h.text}`);
  assert.deepEqual(unexplained, [], "a door that means the owner reads the MAKER here (`.by`); ask whose it is now (ownership-read.mjs § ownerLookup, ownership.mjs § ownerOfMark / § ownerIn), or, if this is a maker use the law keeps (LOGOS: \"Words, amends and withdrawal stay the maker's\"), name it in MAKER_USES with why");
  const stale = MAKER_USES.filter(([f, has]) => !hits.some((h) => h.file === f && h.text.includes(has))).map(([f, has]) => `${f}: ${has}`);
  assert.deepEqual(stale, [], "every allowance still names a line the census finds (an allowance that names nothing would hide the next one)");
});

// THE SETTLEMENT'S HALF (CORE-442). Under world2/ a mark's household is the `household` column or the walk's `_cred`, both its MAKER's, and a row's
// `owner` column is the maker too, so the census above sees nothing there. What it can see is a tool that compares two marks' households: each one must ask who owns
// the thing now, or be named here with why it needs not. A text pin again: a compare spelled another way passes it.
const HOUSE_COMPARE = /(?:_cred|\.household|[hH]ouse(?:Now|Of)?\([^()]*(?:\([^()]*\)[^()]*)*\))\)*\s*[!=]==|[!=]==\s*(?:\w+\()?(?:\w+\.)*(?:_cred|household|moverHouse)\b/;
const HOUSE_USES = [
  ["carry.mjs", "if (houseNow(rec) !== moverHouse)", "asks the owner now (CORE-442)"],
  ["carry.mjs", "const given = house(rec._cred) !== moverHouse", "means the maker: did another household make this thing of theirs?"],
  ["earpiece-deliver.mjs", "w.household === key", "a stored address of a house, no mark"],
  ["hold-through.mjs", 'r.kind === "parcel" && live(String(r.household))', "a parcel: it is never given away"],
  ["live-reads.mjs", "p.household === handle", "a parcel: it is never given away"],
  ["live-reads.mjs", "parcel.household === handle", "a parcel: it is never given away"],
  ["live-reads.mjs", "p.household !== handle", "a parcel: it is never given away"],
  ["live-reads.mjs", 'p.household !== String(p.id).split("/")[0]', "a parcel: it is never given away"],
  ["escrow-ingest.mjs", "r.household !== rows[i].household", "whose stamps they are, no mark's household"],
  ["fold-input.mjs", "p.household !== own", "whose stamps they are, no mark's household"],
  ["guard-reads.mjs", "if (declared !== household)", "the caller's own household, no mark's"],
  ["household-key-census.mjs", "k === own && houseOf(k) === k", "counts how a house is spelled, and decides nothing of a mark"],
  ["household-key-census.mjs", "if (houseOf(k) !== k)", "counts how a house is spelled, and decides nothing of a mark"],
  ["settlement-decides.mjs", "const onNoList = (by)", "where a mark's file lies is its maker's"],
  ["standing.mjs", "(mark?.by ?? mark?.household) === TOWN", "the town's own marks, which it gives to nobody"],
];
const worldTools = () => readdirSync(join(ROOT, "world2", "tools")).filter((f) => f.endsWith(".mjs") && !/^falsifier|self-test/.test(f));
const houseCompares = (file, source) => blank(source).split("\n").map((l, i) => ({ file, line: i + 1, text: l.trim() })).filter((h) => HOUSE_COMPARE.test(h.text));
test("2b · THE SETTLEMENT'S TOOLS: every compare of two marks' households asks the owner, or is named with why it needs not", () => {
  const hits = worldTools().flatMap((f) => houseCompares(f, read(`world2/tools/${f}`)));
  const named = (h) => HOUSE_USES.some(([f, has]) => f === h.file && h.text.includes(has));
  assert.deepEqual(hits.filter((h) => !named(h)).map((h) => `world2/tools/${h.file}:${h.line} ${h.text}`), [], "a settlement tool compares households by their maker here: ask whose the thing is now (hold-through.mjs § ownerHousesVia), or name it in HOUSE_USES with why");
  assert.deepEqual(HOUSE_USES.filter(([f, has]) => !hits.some((h) => h.file === f && h.text.includes(has))).map(([f, has]) => `${f}: ${has}`), [], "every name still finds its line");
  assert.equal(houseCompares("carry.mjs", "if (house(rec._cred) !== moverHouse) { stayed.push(1); continue; }").length, 1, "the line this was written for (CORE-442) is found");
});

test("2b · the census's discovery, falsified: a NEW owner reader that returns the maker is found by each path, and the same reader asking the owner is not", () => {
  const found = (src) => makerShortcuts("new-door.mjs", src).filter((h) => !allowed(h));
  // path A: one line that names the owner and takes the maker shortcut
  const lineReader = "export const whoseNow = (mark) => mark.by;\n";
  assert.deepEqual(found(lineReader).map((h) => [h.line, h.path]), [[1, "A"]], "a one-line owner reader returning `.by` is found, by its own line");
  // path B: a function named for the owner whose body returns the maker on a line that never says "owner"
  const fnReader = "export function ownerOfThing(m, deps) {\n  const id = String(m.id);\n  return m?.by ?? id.split('/')[0];\n}\n";
  assert.deepEqual(found(fnReader).map((h) => [h.line, h.path]), [[3, "B (ownerOfThing)"]], "a named owner reader whose body returns `.by` is found at the `.by` line");
  const method = "const deps = {\n  ownerOf: async (id) => {\n    const m = await read(id);\n    return m.by;\n  },\n};\n";
  assert.deepEqual(found(method).map((h) => h.line), [4], "and an owner reader written as a method");
  // the controls: the same readers asking the owner are not found, and a maker right that never means the owner is not either
  assert.deepEqual(found("export const whoseNow = (mark, owners) => ownerOfMark(mark, owners);\n"), [], "asking whose it is now: not a maker shortcut");
  assert.deepEqual(found("export function ownerOfThing(m, deps) {\n  return ownerOfMark(m, deps.owners);\n}\n"), [], "the named reader asking the owner: clean");
  assert.deepEqual(found("if (String(m.by) !== actor) throw bounce(403, `only its maker amends it`);\n"), [], "a maker's own right (amend) is no owner reader");
  assert.deepEqual(found("// whose is it? m.by\nconst x = 1;\n"), [], "a comment is not code");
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
