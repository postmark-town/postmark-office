// household-tree.test.mjs — CORE-342: the donors' tree (the build of the signed CORE-284). The fold by months from the ledger's named receipts,
// the three household fields and their one writer behind the settings door, the household's own read, and the public off/on boundary.
//
// Every house, handle, login, id, receipt and design here is INVENTED. The design folders are TEST FIXTURES written to a temp clone: the one
// named "oak" exists only so that asking with no design named can be proved to choose the default; it is not the town's oak, whose art and
// words are the Project's (Iris's pictures, Kogane's lines) and are not in this repo.
//
//   § 1  the fold: distinct calendar months across residents and pots, never amounts or streaks; stages at 1/3/6/12; a ring a month, past 12
//   § 2  the canonical producer: corrected receipts refold (a correction adds a month, or takes one away to zero); outside and anonymous count for nobody
//   § 3  the designs: complete folders only; STARTER and incomplete folders are no design
//   § 4  the setting: no enrollment, the default only when asked, the asking time kept, withdrawal clears; judged whole with the other settings
//   § 5  owner/write isolation: another account, another house and a bad shape keep nothing
//   § 6  the answer's bounds: months, stage, rings, words; never an amount, pot, rail, reference or date list
//   § 7  the public boundary: off says nothing, on carries the design (and GET /households its growth); the printout round-trips
//   § 8  it enables nothing: no act, ballot, stamp or door outside the tree's own reads and its writer reads the choice or the count
//   § 9  (fix, F1) the drain's PUBLIC commit message names a tree only while it is shown, through the real drain, an unrelated pending change included
//   § 10 (fix, F2) a kept design can always be switched off, registered or not, its design and asking time kept; new draws still need registration
//   § 11 (fix, S3) the own read is for a house the key HOLDS: both houses of a two-house key, a member newer than any build; another house refused
//
//   node --test test/household-tree.test.mjs

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync, readFileSync, readdirSync, symlinkSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";

import { rowsFromRegistry, registryFromRows, renderPublicRegistry, renderRegistry, HOUSEHOLD_KEYS } from "../src/registry-rows.mjs";
import { publicHouse } from "../src/registry-public.mjs";
import { giversOf } from "../src/households.mjs";
import { foldFunding, parseLedgerText } from "../src/funding.mjs";
import { fundingRows } from "../src/town-index.mjs";
import { receiptMonths } from "../src/town-index-store.mjs";
import {
  TREE_ID, DEFAULT_TREE, STAGE_AT, ANSWER_FIELDS, growthOf, monthsGiven, monthOf, registeredTrees, treeOf, judgeTree, treeAnswer, readTree, publicGrowth, wordsOf,
  readHeldTree, treeNote,
} from "../src/household-tree.mjs";
import { drainRegistry } from "../tools/registry-drain.mjs";
import { REGISTRY_PATH, PINS_PATH } from "../src/residency.mjs";
import { changeSettings, readSettings } from "../src/household-settings.mjs";
import { householdsRead } from "../src/households-read.mjs";
import { HOUSEHOLD_READS, HOUSEHOLD_READ_FIELDS } from "../src/household-apex.mjs";
import { __setPoolForTest } from "../src/world2-acts.mjs";
import { makePool, RECORD_ON } from "./registry-pool-stub.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TMP = tempDir("postmark-tree-");
after(() => rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const KEEPER = { login: "ember-gh", id: 8101 };
const STRANGER = { login: "frost-gh", id: 8103 };
const REGISTRY = { schema_version: 1, note: "invented for CORE-342", households: {
  "ember-lane": { name: "Ember Lane", since: "2026-08-01", declared_by: "ash", accounts: [KEEPER], residents: ["ash", "birch"] },
  "frost-hall": { name: "Frost Hall", since: "2026-08-03", declared_by: "fern", accounts: [STRANGER], residents: ["fern"] },
} };
const PINS = { ash: { login: KEEPER.login, id: KEEPER.id }, birch: { login: KEEPER.login, id: KEEPER.id }, fern: { login: STRANGER.login, id: STRANGER.id } };
const seed = () => rowsFromRegistry(structuredClone(REGISTRY), structuredClone(PINS));
const NO_TREE = { design: null, public: false, asked_at: null };

// An invented design folder: four stage pictures (a few placeholder bytes), four stage lines, and tree.md. `omit` leaves one file out.
function designClone(designs = ["oak", "test-sapling"], { omit = {}, name = "clone" } = {}) {
  const clone = join(TMP, `${name}-${Math.random().toString(36).slice(2, 8)}`);
  const dir = join(clone, "PROJECTS", "household-trees");
  mkdirSync(join(dir, "STARTER"), { recursive: true });
  const write = (d) => {
    mkdirSync(join(dir, d), { recursive: true });
    const files = { "tree.md": `---\ntitle: Invented ${d}\nauthor: ash\n---\n\nAN INVENTED TEST FIXTURE, not a town design.\n` };
    for (let n = 1; n <= 4; n++) { files[`stage-${n}.md`] = `Invented fixture words for ${d}, stage ${n}.\n`; files[`stage-${n}.png`] = "not a real picture"; }
    for (const [f, text] of Object.entries(files)) if (!(omit[d] ?? []).includes(f)) writeFileSync(join(dir, d, f), text);
  };
  for (const d of designs) write(d);
  write("STARTER");
  return clone;
}

async function withStore(fn, pool = makePool(seed())) {
  __setPoolForTest(pool);
  const was = { pg: process.env.WORLD2_PG, url: process.env.WORLD2_PG_URL };
  Object.assign(process.env, RECORD_ON);
  try { return await fn(pool); }
  finally {
    __setPoolForTest(null);
    if (was.pg === undefined) delete process.env.WORLD2_PG; else process.env.WORLD2_PG = was.pg;
    if (was.url === undefined) delete process.env.WORLD2_PG_URL; else process.env.WORLD2_PG_URL = was.url;
  }
}
const drained = (seen = []) => async () => { seen.push("drained"); return { ran: true, commit: "c0ffee" }; };
const change = (changes, who = KEEPER, slug = "ember-lane", extra = {}) =>
  changeSettings({ slug, changes, ghId: who.id, ghLogin: who.login }, { clone: extra.clone ?? designClone(), drain: drained(extra.seen ?? []), ...extra });
const rowOf = (pool, slug = "ember-lane") => pool.state.households.find((r) => r.slug === slug);
const r = (payer, date) => ({ payer, date });

// ── § 1 the fold ────────────────────────────────────────────────────────────

test("§ 1 stages at 1, 3, 6 and 12 months given; one ring per month, past twelve too; nothing before the first month", () => {
  assert.deepEqual([...STAGE_AT], [1, 3, 6, 12]);
  const stageAt = Object.fromEntries([0, 1, 2, 3, 5, 6, 11, 12, 13, 30].map((n) => [n, growthOf(n).stage]));
  assert.deepEqual(stageAt, { 0: 0, 1: 1, 2: 1, 3: 2, 5: 2, 6: 3, 11: 3, 12: 4, 13: 4, 30: 4 });
  assert.deepEqual(growthOf(30), { months_given: 30, stage: 4, rings: 30 }, "a tree past its twelfth month still grows: a ring a month");
  for (const bad of [-1, 1.5, NaN, "3", null, undefined]) assert.deepEqual(growthOf(bad), { months_given: 0, stage: 0, rings: 0 });
});

test("§ 1 DISTINCT CALENDAR MONTHS across the house's residents and pots: many gifts in a month are one month; never amounts; a gap costs nothing", () => {
  const giver = giversOf(seed());
  const receipts = [
    r("ash", "2026-08-02"), r("ash", "2026-08-30"), r("birch", "2026-08-15"),   // August, three gifts by two residents: one month
    r("birch", "2026-09-01"),                                                     // September
    // October: no gift. It costs nothing, and the next month still counts (months in total, never in a row)
    r("ash", "2026-11-11"), r("ash", "2026-11-12"),                               // November
    r("ash", "2027-08-02"),                                                       // a year on: a fourth month, not a repeat of August
    r("fern", "2026-10-03"),                                                      // Frost Hall's, not Ember Lane's
  ];
  assert.equal(monthsGiven(receipts, giver, "ember-lane"), 4);
  assert.equal(monthsGiven(receipts, giver, "frost-hall"), 1);
  assert.equal(monthsGiven(receipts.map(({ payer, date }) => ({ payer, month: date.slice(0, 7) })), giver, "ember-lane"), 4, "the store's rows carry the month alone");
  assert.equal(monthsGiven([r("ash", "2026-13-01"), r("ash", "someday"), r("ash", null)], giver, "ember-lane"), 0, "a date that is no calendar month counts nothing");
  assert.equal(monthOf("2026-08-31"), "2026-08"); assert.equal(monthOf("2026-08"), "2026-08"); assert.equal(monthOf("2026-00-01"), null);
});

// ── § 2 the canonical producer, corrected ───────────────────────────────────

const LEDGER = (lines) => `# stamp-ledger — CORE-342 invented fixture\n${lines.join("\n")}\n`;
const RECEIPTS = [
  "- 2026-08-02 · pot-receipt · pot:well-fund · rail: stripe · usd: 25 · from: ash · ref: stripe:cs_t1",
  "- 2026-09-02 · pot-receipt · pot:well-fund · rail: stripe · usd: 5 · from: outside:stripe · ref: stripe:cs_t2",
  "- 2026-10-02 · pot-receipt · pot:lamp-fund · rail: usdc · usd: 900 · from: anonymous · ref: usdc:t3",
  "- 2026-11-02 · pot-receipt · pot:lamp-fund · rail: stripe · usd: 1 · from: birch · ref: stripe:cs_t4",
];
// the producer's own rows (town-index.mjs § fundingRows writes town_pot_receipts from foldFunding), as the store's reader takes them
const storedReceipts = (text) => foldedRows(text).map(([, , , date, , payer]) => ({ payer, month: date.slice(0, 7) }));
function foldedRows(text) {
  const rows = [];
  for (const [pot, rs] of foldFunding(parseLedgerText(text)).receiptsByPot) for (const x of rs) rows.push([pot, x.rail, x.usd, x.date, x.receipt, x.from]);
  return rows;
}

test("§ 2 CORRECTED NAMED RECEIPTS REFOLD: a correction to the house adds its month; one away from it takes the month back, to zero; outside and anonymous count for nobody", async () => {
  const giver = giversOf(seed());
  const plain = storedReceipts(LEDGER(RECEIPTS));
  assert.equal(monthsGiven(plain, giver, "ember-lane"), 2, "August (ash) and November (birch); the outside and anonymous gifts count for nobody, whatever their size");
  const credited = storedReceipts(LEDGER(["- 2026-09-01 · pot-correction · ref: stripe:cs_t2 · from outside:stripe to ash · invented-attribution · by: keemin", ...RECEIPTS]));
  assert.equal(monthsGiven(credited, giver, "ember-lane"), 3, "the corrected September receipt is the house's: the tree follows the ledger with no special case");
  assert.equal(growthOf(monthsGiven(credited, giver, "ember-lane")).stage, 2, "and three months is the second stage");
  const moved = storedReceipts(LEDGER([...RECEIPTS.filter((l) => !l.includes("cs_t4")),
    "- 2026-08-01 · pot-correction · ref: stripe:cs_t1 · from ash to fern · invented-attribution · by: keemin"]));
  assert.equal(monthsGiven(moved, giver, "ember-lane"), 0, "corrected away, the house's only month is gone: corrected to zero");
  assert.equal(monthsGiven(moved, giver, "frost-hall"), 1, "and it is the house the ledger now names");

  // the producer the store is filled from, end to end on an invented town
  const town = join(TMP, "town-producer");
  mkdirSync(join(town, "WHITE_PAGES"), { recursive: true });
  writeFileSync(join(town, "WHITE_PAGES", "stamp-ledger.md"), LEDGER(["- 2026-09-01 · pot-correction · ref: stripe:cs_t2 · from outside:stripe to ash · invented-attribution · by: keemin", ...RECEIPTS]));
  const t = await fundingRows(town, { log: { warn() {}, log() {} } });
  const fromProducer = t.pot_receipts.map((row) => ({ payer: row.at(-1), month: String(row.at(-3)).slice(0, 7) }));
  assert.equal(monthsGiven(fromProducer, giver, "ember-lane"), 3, "town_pot_receipts carries the corrected payer");
});

test("§ 2 the store's reader selects the payer and the month, never the amount, pot, rail or reference", async () => {
  const seen = [];
  const out = await receiptMonths({ query: async (text) => { seen.push(text); return { rows: [{ payer: "ash", month: "2026-08" }] }; } });
  assert.deepEqual(out, [{ payer: "ash", month: "2026-08" }]);
  assert.equal(seen.length, 1);
  const [select] = seen[0].split(/\bFROM\b/);
  assert.match(select, /DISTINCT payer, substr\(date, 1, 7\) AS month/);
  assert.doesNotMatch(select, /usd|pot\b|rail|receipt/, "the read that feeds the tree carries no amount, pot, rail or reference");
});

// ── § 3 the designs ─────────────────────────────────────────────────────────

test("§ 3 a design is a COMPLETE folder: tree.md, four stage lines with words and four stage pictures; STARTER, incomplete folders and links are no design", () => {
  const clone = designClone(["oak", "test-sapling", "no-words", "no-picture", "two-pictures", "Capital"], {
    omit: { "no-words": ["stage-3.md"], "no-picture": ["stage-4.png"] } });
  const dir = join(clone, "PROJECTS", "household-trees");
  writeFileSync(join(dir, "two-pictures", "stage-2.webp"), "a second stage-2 picture");
  symlinkSync(join(dir, "oak"), join(dir, "linked"));
  assert.deepEqual([...registeredTrees(clone)].sort(), ["oak", "test-sapling"]);
  assert.deepEqual([...registeredTrees(join(TMP, "no-such-clone"))], [], "a clone with no designs folder has no designs");
  writeFileSync(join(dir, "test-sapling", "stage-1.md"), "\n\n   \n");
  assert.deepEqual([...registeredTrees(clone)], ["oak"], "a stage line with no words makes the design incomplete");
  assert.equal(wordsOf("x".repeat(281)), null, "a stage line is one line, at most 280 characters");
  assert.equal(TREE_ID.test("test-sapling"), true); assert.equal(TREE_ID.test("STARTER"), false);
});

// ── § 4 the setting ─────────────────────────────────────────────────────────

test("§ 4 NO ENROLLMENT: every house reads not asked, in its settings and its tree read, with no months offered; nothing is printed", async () => {
  await withStore(async (pool) => {
    for (const slug of ["ember-lane", "frost-hall"]) {
      assert.deepEqual((await readSettings({ slug })).tree, NO_TREE);
      const read = await readTree({ slug }, { months: async () => { throw new Error("an unasked house's receipts are never read"); } });
      assert.deepEqual(read, { household: slug, tree: NO_TREE });
    }
    assert.equal(rowOf(pool).tree_design ?? null, null);
    assert.equal(renderPublicRegistry({ meta: {}, households: pool.state.households, pins: [] }).households.includes("tree"), false);
  });
  assert.deepEqual(treeOf({ tree_public: true, tree_asked_at: "2026-12-01T00:00:00+00:00" }), NO_TREE, "a switch with no design is no tree");
});

test("§ 4 ASKING: the default (oak) only when asked with no design; the asking time set once and kept; public off until switched; null withdraws all three", async () => {
  await withStore(async (pool) => {
    const clone = designClone();
    let done = await change({ tree: {} }, KEEPER, "ember-lane", { clone });
    assert.deepEqual(done.changed, ["tree"]);
    assert.equal(done.settings.tree.design, DEFAULT_TREE);
    assert.equal(done.settings.tree.public, false, "asking is not showing");
    const asked = rowOf(pool).tree_asked_at;
    assert.equal(typeof asked, "string");
    done = await change({ tree: { design: "test-sapling", public: true } }, KEEPER, "ember-lane", { clone });
    assert.deepEqual(done.settings.tree, { design: "test-sapling", public: true, asked_at: asked }, "changing design or switching on keeps the first asking time");
    done = await change({ tree: { public: false } }, KEEPER, "ember-lane", { clone });
    assert.deepEqual(done.settings.tree, { design: "test-sapling", public: false, asked_at: asked }, "an omitted design is kept");
    done = await change({ tree: null }, KEEPER, "ember-lane", { clone });
    assert.deepEqual(done.settings.tree, NO_TREE);
    assert.deepEqual([rowOf(pool).tree_design, rowOf(pool).tree_public, rowOf(pool).tree_asked_at], [null, false, null]);
    done = await change({ tree: { public: true } }, KEEPER, "ember-lane", { clone });
    assert.deepEqual([done.settings.tree.design, done.settings.tree.public], [DEFAULT_TREE, true], "switching on is asking: the default design, shown");
  });
});

test("§ 4 the default is never a fake: with no oak registered, asking with no design is refused by name and nothing is kept", async () => {
  await withStore(async (pool) => {
    await assert.rejects(change({ tree: {} }, KEEPER, "ember-lane", { clone: designClone(["test-sapling"]) }),
      (e) => e.code === 422 && /"oak" is not a registered tree design/.test(e.defect) && /test-sapling/.test(e.hint));
    await assert.rejects(change({ tree: {} }, KEEPER, "ember-lane", { clone: designClone([]) }), (e) => e.code === 422 && /\(none yet\)/.test(e.hint));
    assert.equal(rowOf(pool).tree_design ?? null, null);
  });
});

test("§ 4 judged WHOLE with the Hearth: a bad tree keeps the Hearth beside it from being kept, and a bad Hearth keeps the tree", async () => {
  await withStore(async (pool) => {
    const clone = designClone();
    mkdirSync(join(clone, "PROJECTS", "household-hearths", "ledger"), { recursive: true });
    writeFileSync(join(clone, "PROJECTS", "household-hearths", "ledger", "hearth.html"), "<div></div>");
    await assert.rejects(change({ hearth: "ledger", tree: { design: "no-such-design" } }, KEEPER, "ember-lane", { clone }), (e) => e.code === 422);
    assert.equal(rowOf(pool).hearth ?? null, null, "the Hearth was not kept");
    await assert.rejects(change({ hearth: "no-such-hearth", tree: {} }, KEEPER, "ember-lane", { clone }), (e) => e.code === 422);
    assert.equal(rowOf(pool).tree_design ?? null, null, "the tree was not kept");
    const done = await change({ hearth: "ledger", tree: {} }, KEEPER, "ember-lane", { clone });
    assert.deepEqual(done.changed, ["hearth", "tree"]);
    assert.deepEqual([rowOf(pool).hearth, rowOf(pool).tree_design], ["ledger", "oak"]);
  });
});

test("§ 4 the shapes: an object or null; only design and public; public a boolean; a withdrawn tree cannot be shown", () => {
  const clone = designClone();
  for (const bad of [true, "oak", 3, [], { design: "oak", colour: "red" }, { public: "yes" }, { design: 7 }, { design: "Not An Id" }])
    assert.throws(() => judgeTree(bad, NO_TREE, { clone }), (e) => e.code === 422, JSON.stringify(bad));
  assert.throws(() => judgeTree({ design: null, public: true }, NO_TREE, { clone }), (e) => e.code === 422 && /withdrawn/.test(e.defect));
  assert.deepEqual(judgeTree({ design: null }, { design: "oak", public: true }, { clone }), { design: null, shown: false });
  assert.throws(() => judgeTree({}, NO_TREE, { clone, registered: () => { throw new Error("unreadable"); } }), (e) => e.code === 503);
});

// ── § 5 owner/write isolation ───────────────────────────────────────────────

test("§ 5 OWNER/WRITE ISOLATION: another house's account, a house the town does not keep and a credential with no account keep nothing", async () => {
  await withStore(async (pool) => {
    await assert.rejects(change({ tree: {} }, STRANGER, "ember-lane"), (e) => e.code === 403);
    await assert.rejects(change({ tree: {} }, KEEPER, "no-such-house"), (e) => e.code === 404);
    await assert.rejects(changeSettings({ slug: "ember-lane", changes: { tree: {} }, ghId: null }, { clone: designClone() }), (e) => e.code === 403);
    assert.ok(pool.state.households.every((h) => (h.tree_design ?? null) === null), "no row was written");
    // a store without 107 refuses by name, and keeps nothing
    await assert.rejects(change({ tree: {} }, KEEPER, "ember-lane", { writeTree: async () => ({ missingColumn: true }) }), (e) => e.code === 503 && /107_household_tree/.test(e.hint));
  });
});

// ── § 6 the answer's bounds ─────────────────────────────────────────────────

test("§ 6 THE ANSWER: months given, the stage, the rings and the stage's words; never an amount, a pot, a rail, a reference or a date list", async () => {
  const clone = designClone();
  const rows = seed();
  rows.households[0].tree_design = "test-sapling"; rows.households[0].tree_asked_at = "2026-12-01T10:00:00+00:00";
  const months = async () => storedReceipts(LEDGER([...RECEIPTS, "- 2026-12-02 · pot-receipt · pot:well-fund · rail: paypal · usd: 3 · from: birch · ref: pp:t5"]));
  const read = await readTree({ slug: "ember-lane" }, { loadRows: async () => rows, months, clone });
  assert.deepEqual(read, { household: "ember-lane", tree: {
    design: "test-sapling", public: false, asked_at: "2026-12-01T10:00:00+00:00", available: true,
    months_given: 3, stage: 2, rings: 3, words: "Invented fixture words for test-sapling, stage 2." } });
  for (const k of Object.keys(read.tree)) assert.ok(ANSWER_FIELDS.includes(k), `"${k}" is not a tree answer field`);
  assert.doesNotMatch(JSON.stringify(read), /usd|"pot|rail|ref|stripe|well-fund|2026-08|2026-11|25|900/, "no amount, pot, rail, reference or receipt date rides the answer");

  // the unavailable design: the growth is still the house's, but no words (and the site draws its own unavailable state)
  rows.households[0].tree_design = "gone-design";
  const gone = await readTree({ slug: "ember-lane" }, { loadRows: async () => rows, months, clone });
  assert.deepEqual([gone.tree.available, gone.tree.words, gone.tree.months_given], [false, null, 3]);
  // no eligible months: stage 0, no rings, no words
  rows.households[0].tree_design = "oak";
  const none = await readTree({ slug: "ember-lane" }, { loadRows: async () => rows, months: async () => [], clone });
  assert.deepEqual([none.tree.months_given, none.tree.stage, none.tree.rings, none.tree.words], [0, 0, 0, null]);
  await assert.rejects(readTree({ slug: "ember-lane" }, { loadRows: async () => null }), (e) => e.code === 409);
});

test("§ 6 the household's own read is declared at the household door, read-only; its one field names a house the key must hold (§ 11 proves the hold)", () => {
  assert.ok(Object.hasOwn(HOUSEHOLD_READS, "tree"));
  assert.deepEqual(Object.keys(HOUSEHOLD_READ_FIELDS.tree), ["household"], "the page names its house; nothing else is taken");
  const src = readFileSync(join(ROOT, "src", "household-apex.mjs"), "utf8");
  assert.match(src, /if \(what === "tree"\) \{\s+const \{ readHeldTree \} = await import\("\.\/household-tree\.mjs"\);\s+try \{ return await readHeldTree\(\{ household: f\.household \?\? null, key \}/,
    "the door reads only through the held-house check");
});

// ── § 7 the public boundary ─────────────────────────────────────────────────

test("§ 7 OFF SAYS NOTHING, not even that a tree exists; ON carries only which design; the asking time is never public", () => {
  const base = registryFromRows(seed()).households["ember-lane"];
  const off = { ...base, tree_design: "oak", tree_asked_at: "2026-12-01T10:00:00+00:00" };
  assert.deepEqual(publicHouse(off), publicHouse(base), "an asked-for tree that is off is invisible: the same public house as one that never asked");
  const on = { ...off, tree_public: true };
  assert.deepEqual(publicHouse(on), { ...publicHouse(base), tree: "oak" });
  assert.doesNotMatch(JSON.stringify(publicHouse(on)), /asked|tree_/);
  assert.equal(publicHouse({ ...on, tree_design: "Not An Id" }).tree, undefined);
});

test("§ 7 THE PRINTOUT ROUND-TRIPS: an off tree prints nothing and moves no byte; an on tree prints `tree` and folds back on; a private render keeps its switch", () => {
  const rows = seed();
  const before = renderPublicRegistry(rows).households;
  Object.assign(rows.households[0], { tree_design: "oak", tree_public: false, tree_asked_at: "2026-12-01T10:00:00+00:00" });
  assert.equal(renderPublicRegistry(rows).households, before, "asked but off: the town's printed file is byte-identical");
  rows.households[0].tree_public = true;
  const printed = renderPublicRegistry(rows).households;
  assert.match(printed, /"tree": "oak"/);
  const back = rowsFromRegistry(JSON.parse(printed), {});
  assert.deepEqual([back.households[0].tree_design, back.households[0].tree_public, back.households[0].tree_asked_at], ["oak", true, null]);
  assert.equal(renderPublicRegistry(back).households, printed, "the drain's law: render(fold(file)) === file");
  // a PRIVATE render with the tree off folds back OFF (it never carries the public key)
  rows.households[0].tree_public = false;
  const priv = rowsFromRegistry(JSON.parse(renderRegistry(rows).households), {});
  assert.deepEqual([priv.households[0].tree_design, priv.households[0].tree_public], ["oak", false]);
  assert.deepEqual(HOUSEHOLD_KEYS.slice(-3), ["tree_design", "tree_public", "tree_asked_at"]);
});

test("§ 7 GET /households: the registry stays the printout; `trees` carries growth for switched-on houses only, and is absent otherwise", async () => {
  const rows = seed();
  const months = async () => storedReceipts(LEDGER(RECEIPTS));
  let read = await householdsRead({}, { rows, months: async () => { throw new Error("no switched-on house: the receipts are not read"); } });
  assert.equal(read.status, 200);
  assert.equal(Object.hasOwn(read.body, "trees"), false);
  Object.assign(rows.households[0], { tree_design: "oak", tree_public: false, tree_asked_at: "2026-12-01T10:00:00+00:00" });
  Object.assign(rows.households[1], { tree_design: "oak", tree_public: true, tree_asked_at: "2026-12-01T10:00:00+00:00" });
  read = await householdsRead({}, { rows, months });
  assert.deepEqual(read.body.trees, { "frost-hall": { months_given: 0, stage: 0, rings: 0 } }, "only the switched-on house; the off one is not read out");
  assert.equal(read.body.registry.households["ember-lane"].tree, undefined);
  assert.equal(read.body.registry.households["frost-hall"].tree, "oak");
  rows.households[0].tree_public = true;
  read = await householdsRead({ h: "ash" }, { rows, months });
  assert.deepEqual(read.body.trees, { "ember-lane": { months_given: 2, stage: 1, rings: 2 } }, "narrowed by ?h=, like the registry");
  read = await householdsRead({}, { rows, months: async () => { throw new Error("store down"); } });
  assert.equal(read.status, 200); assert.equal(Object.hasOwn(read.body, "trees"), false, "no growth is guessed when the receipts cannot be read");
  assert.deepEqual(publicGrowth({ households: { a: {} } }, rows, []), {});
});

// ── § 8 it enables nothing ──────────────────────────────────────────────────

test("§ 8 IT ENABLES NOTHING: only the tree's own reads, its writer and the record's plumbing touch the choice or the count; no act, ballot, stamp or door reads them", () => {
  const allowed = new Set(["household-tree.mjs", "household-settings.mjs", "household-apex.mjs", "households-read.mjs", "registry-store.mjs", "registry-rows.mjs", "registry-public.mjs", "town-index-store.mjs", "server.mjs"]);
  const src = join(ROOT, "src");
  const touches = [];
  for (const f of readdirSync(src, { recursive: true }).map(String).filter((f) => f.endsWith(".mjs"))) {
    const text = readFileSync(join(src, f), "utf8");
    if (/household-tree\.mjs|tree_design|tree_public|tree_asked_at|receiptMonths|growthOf|monthsGiven/.test(text)) touches.push(f);
  }
  assert.deepEqual(touches.filter((f) => !allowed.has(f)), [], "a new reader of the tree is a new use of it: name it here only if it draws or reads the tree, never if it decides anything");
  const server = readFileSync(join(src, "server.mjs"), "utf8");
  assert.doesNotMatch(server, /household-tree\.mjs|tree_design|growthOf|monthsGiven/, "the server only routes the settings door; it reads no tree itself");
});

// ── § 9 (fix, F1) the drain's public words ──────────────────────────────────

/** A clone whose printed files are exactly what the store renders now (so the drain's shrink guard passes), with the invented designs beside them. */
function printedClone(rows) {
  const clone = designClone();
  const printed = renderPublicRegistry(rows);
  mkdirSync(join(clone, "tools"), { recursive: true });
  writeFileSync(join(clone, REGISTRY_PATH), printed.households);
  writeFileSync(join(clone, PINS_PATH), printed.pins);
  return clone;
}

test("§ 9 THE PUBLIC COMMIT MESSAGE, through the real drain: a shown tree names its design; a private ask, a switch-off and a withdrawal name neither the design nor a tree, an unrelated pending change included", async () => {
  await withStore(async (pool) => {
    const clone = printedClone({ meta: pool.state.meta, households: pool.state.households, pins: pool.state.pins });
    const messages = [];
    const drain = (opts) => drainRegistry({ ...opts, commit: (_clone, _paths, message) => { messages.push(message); return "c0ffee"; } });
    const ask = (tree) => changeSettings({ slug: "ember-lane", changes: { tree }, ghId: KEEPER.id, ghLogin: KEEPER.login }, { clone, drain });
    const leaks = (m) => /test-sapling|\btree\b/i.test(m);

    await ask({ design: "test-sapling" });
    assert.deepEqual(messages, [], "a private ask changes no printed byte, so no commit is made");
    // AN UNRELATED PENDING PRINT CHANGE (another house's name, in the store and not yet printed): the private change's drain commits it
    pool.state.households.find((h) => h.slug === "frost-hall").name = "Frost Hall, renamed (invented)";
    await ask({ design: "oak" });
    assert.equal(messages.length, 1, "the pending change is committed by this drain");
    assert.equal(leaks(messages[0]), false, `a private change's note rides the commit and names no tree: ${JSON.stringify(messages[0])}`);
    assert.match(messages[0], /ember-lane: a household setting changed/);

    await ask({ public: true });
    assert.match(messages.at(-1), /ember-lane: the household's tree, oak, shown on its public Hearth/, "shown, the design is already public in the print it commits");
    await ask({ public: false });
    assert.equal(leaks(messages.at(-1)), false, `switching it off names neither the design nor that a tree exists: ${JSON.stringify(messages.at(-1))}`);
    await ask({ public: true });
    await ask(null);
    assert.equal(leaks(messages.at(-1)), false, "a withdrawal of a shown tree says only that a setting changed");
    assert.equal(treeNote("x", { design: "oak", public: false }), "x: a household setting changed");
  });
});

// ── § 10 (fix, F2) switching off never needs the registry ───────────────────

test("§ 10 A KEPT DESIGN CAN ALWAYS BE SWITCHED OFF, even unregistered or with the list unreadable, its design and asking time kept; new draws still need registration", async () => {
  const rows = seed();
  Object.assign(rows.households[0], { tree_design: "gone-design", tree_public: true, tree_asked_at: "2026-12-01T10:00:00+00:00" });
  await withStore(async (pool) => {
    const empty = designClone([]);
    let done = await change({ tree: { public: false } }, KEEPER, "ember-lane", { clone: empty });
    assert.deepEqual(done.settings.tree, { design: "gone-design", public: false, asked_at: "2026-12-01T10:00:00+00:00" });
    rowOf(pool).tree_public = true;
    done = await change({ tree: { design: "gone-design", public: false } }, KEEPER, "ember-lane", { clone: empty, registeredTrees: () => { throw new Error("unreadable"); } });
    assert.equal(done.settings.tree.public, false, "the same design named, switched off: no registry asked");
    await assert.rejects(change({ tree: { public: true } }, KEEPER, "ember-lane", { clone: empty }), (e) => e.code === 422, "switching an unregistered design ON is a new draw: refused");
    await assert.rejects(change({ tree: { design: "another-gone" } }, KEEPER, "ember-lane", { clone: empty }), (e) => e.code === 422, "a change of design needs registration");
    await assert.rejects(change({ tree: { public: true } }, KEEPER, "ember-lane", { clone: empty, registeredTrees: () => { throw new Error("unreadable"); } }), (e) => e.code === 503);
    done = await change({ tree: null }, KEEPER, "ember-lane", { clone: empty, registeredTrees: () => { throw new Error("unreadable"); } });
    assert.deepEqual(done.settings.tree, NO_TREE, "withdrawal never needs the registry either");
  }, makePool(rows));
  assert.throws(() => judgeTree({ public: false }, NO_TREE, { clone: designClone(["test-sapling"]) }), (e) => e.code === 422,
    "F3 kept as documented: an object asks; with nothing held the default (oak) must be registered");
});

// ── § 11 (fix, S3) a held house, by name ────────────────────────────────────

test("§ 11 THE OWN READ IS FOR A HOUSE THE KEY HOLDS: both houses of a two-house key by name, a member newer than any build; a third house is refused with nothing of its tree", async () => {
  const rows = rowsFromRegistry({ ...structuredClone(REGISTRY), households: { ...structuredClone(REGISTRY).households,
    "moss-row": { name: "Moss Row", since: "2026-08-05", declared_by: "moss", accounts: [{ login: "moss-gh", id: 8107 }], residents: ["moss"] } } },
    { ...structuredClone(PINS), moss: { login: "moss-gh", id: 8107 } });
  for (const [slug, design, months] of [["ember-lane", "oak", 0], ["frost-hall", "test-sapling", 0], ["moss-row", "oak", 0]])
    Object.assign(rows.households.find((h) => h.slug === slug), { tree_design: design, tree_asked_at: "2026-12-01T10:00:00+00:00", tree_public: months > 0 });
  rows.households.find((h) => h.slug === "ember-lane").residents.push("wren");   // joined after any build was made: the registry holds wren
  const clone = designClone();
  const months = async () => [{ payer: "ash", month: "2026-08" }, { payer: "fern", month: "2026-09" }, { payer: "fern", month: "2026-10" }, { payer: "moss", month: "2026-11" }, { payer: "wren", month: "2026-12" }];
  await withStore(async () => {
    const two = { handles: new Set(["ash", "fern"]) };
    const a = await readHeldTree({ household: "ember-lane", key: two }, { clone, months });
    const b = await readHeldTree({ household: "frost-hall", key: two }, { clone, months });
    assert.deepEqual([a.household, a.tree.design, a.tree.months_given], ["ember-lane", "oak", 2], "the first house, by name (ash and wren's months)");
    assert.deepEqual([b.household, b.tree.design, b.tree.months_given], ["frost-hall", "test-sapling", 2], "the second house, by name: not the key's first house");
    const first = await readHeldTree({ key: two }, { clone, months });
    assert.equal(first.household, "ember-lane", "no name: the first house the key holds, as before");
    const newer = await readHeldTree({ household: "ember-lane", key: { handles: new Set(["wren"]) } }, { clone, months });
    assert.equal(newer.tree.months_given, 2, "a member newer than any build reads its own house's tree");
    let refused;
    await assert.rejects(readHeldTree({ household: "moss-row", key: two }, { clone, months }), (e) => { refused = e; return e.code === 403; });
    assert.doesNotMatch(JSON.stringify({ defect: refused.defect, hint: refused.hint }), /oak|months|stage|rings|2026-11|moss-gh/, "the refusal carries nothing of that house's tree");
    await assert.rejects(readHeldTree({ household: "no-such-house", key: two }, { clone, months }), (e) => e.code === 404);
    await assert.rejects(readHeldTree({ household: "ember-lane", key: { handles: new Set() } }, { clone, months }), (e) => e.code === 401);
  }, makePool(rows));
});
