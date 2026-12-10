// paged-reads-at-scale.test.mjs — every paged read fits its page at Starforge's scale and at ten times it (POS-732, test 2).
//
// LAW (Darko, 2026-10-20 15:54, POS-732's RULED description): "Every read answers in pages, with the five fields total, shown,
// limit, offset and complete …, a default page that fits a stated budget", enforced by "(2) A size-at-scale test per read (the
// POS-720 pattern): a fixture at Starforge scale and at 10× answers within its page budget."
//
// THE BUDGET is the pager's own: PAGE_BYTES (9,000 bytes of the connector's 10,000-byte text cap), measured with its own
// textBytes (household-read-page.mjs), the instrument pageRows holds a page under. Rivet's Settled on POS-732, 2026-12-10.
//
// THE SCALE. Starforge's own counts are not all readable from a lane's seat (they live in the office's store), so each read's
// numbers below are labelled: MEASURED where a command read them, ESTIMATED otherwise, and the 10× fixture is ten times the
// Starforge one. What a read must survive is the 10× page, so the estimate's error is inside the margin the test holds.
// Measured: 399 residents in the pinned town clone (WHITE_PAGES at e9cb5e87e, 2026-11-15); 18 quests in its registry.
//
// EACH TEST PERFORMS THE READ at the narrowest layer that composes its answer from the read's real rows (the builder the door
// calls, fed rows in the shape its store hands back), says which layer that is, and WALKS every page: each page within budget
// and carrying the five fields, `total` the same on every page, every row seen once, and the walk ends `complete: true`.
// Reads whose rows only a store can hand back are in paged-reads-at-scale-store.test.mjs; reads with an older size test are
// named in COVERAGE below, and the coverage test fails any paged read that names no size test at all.
//
//   node --test test/paged-reads-at-scale.test.mjs

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PAGE_BYTES, textBytes } from "../src/household-read-page.mjs";
import { DOORS } from "./helpers/read-classes.mjs";

const FIVE = ["total", "shown", "limit", "offset", "complete"];

/**
 * Walk a read from offset 0 by its own next_offset. `read(asked)` answers one page; `rowsOf(page)` is its rows; `idOf(row)` names
 * one. Returns what the walk saw, after asserting every page on the way.
 */
async function walk(name, read, rowsOf, idOf, { limit } = {}) {
  const seen = [];
  const sizes = [];
  let total = null;
  let page = await read(limit == null ? {} : { limit });
  for (let n = 0; ; n++) {
    assert.ok(n < 10_000, `${name}: the walk ended`);
    const bytes = textBytes(page);
    sizes.push(bytes);
    assert.ok(bytes <= PAGE_BYTES, `${name}: page ${n} is ${bytes} bytes, over the page budget of ${PAGE_BYTES}`);
    for (const f of FIVE) assert.ok(f in page, `${name}: page ${n} carries \`${f}\``);
    total ??= page.total;
    assert.equal(page.total, total, `${name}: total is the same on every page`);
    const rows = rowsOf(page);
    assert.equal(rows.length, page.shown, `${name}: shown is the rows on the page`);
    seen.push(...rows.map(idOf));
    if (page.complete) break;
    assert.ok(Number.isInteger(page.next_offset) && page.next_offset > page.offset, `${name}: an incomplete page names where the rest starts`);
    assert.match(page.more_note, new RegExp(`offset: ${page.next_offset}`), `${name}: and its more_note says so`);
    page = await read({ ...(limit == null ? {} : { limit }), offset: page.next_offset });
  }
  assert.equal(seen.length, total, `${name}: the walk saw every row`);
  assert.equal(new Set(seen).size, total, `${name}: …once each`);
  return { seen, sizes, total };
}

/** Run one read at Starforge's scale and at ten times it; `fixture(n)` builds the read at n. */
function atScale(name, starforge, make, rowsOf, idOf, { skip, todo } = {}) {
  for (const [label, n] of [["Starforge's scale", starforge], ["10×", starforge * 10]]) {
    // `skip` is a reason or nothing (fixture-paths' NO_TOWN is null when the clone is there, and node reads a null skip as a skip)
    test(`${name} at ${label} (${n}): the default page fits ${PAGE_BYTES} bytes, and walking its pages ends complete`, { skip: skip || false, todo: todo || false }, async (t) => {
      const read = await make(n);
      const first = await read({});
      t.diagnostic(`first page: ${textBytes(first)} bytes, ${first.shown} of ${first.total}`);
      assert.equal(first.total, n, `${name}: the fixture is the scale it says`);
      const { sizes } = await walk(name, read, rowsOf, idOf);
      t.diagnostic(`${sizes.length} page(s), largest ${Math.max(...sizes)} bytes`);
    });
  }
}

const body = (i, n = 140) => `A gold drawing left on the terrace steps, number ${i}: a plumb line from a scaffold, its bob pointing at a mark on the floor. `.repeat(3).slice(0, n);
const handle = (i) => `a-resident-with-a-long-handle-${String(i).padStart(4, "0")}`;

// ── household { read: "fund" } · household-stamps.mjs § fundReadOf over queries.mjs § potBoardOf ─────────────────────────────
// ESTIMATED: 6 pots at Starforge's scale (the board's own comment says "about two" today, queries.mjs § potBoardOf), each with
// 40 stakers; at 10× 60 pots. Each pot's stakers are its own and stay whole (Rivet's Settled), so their count is held at the
// Starforge figure on both fixtures: what scales is the number of pots the read lists. A pot's stakers at 10× are a separate
// measurement, below.
import { fundReadOf, questsRead, withPotsPaged } from "../src/household-stamps.mjs";
import { potBoardOf, withGivers } from "../src/queries.mjs";

const potFile = (i) => ({ pot: `the-pot-of-the-${String(i).padStart(3, "0")}th-need`, status: i % 3 ? "open" : "closed", title: `Keep the ${i}th light on`,
  target_usd_per_epoch: 150, epoch_cadence: "monthly", received_usd: 12, beneficiary: "keeminlee", close: "epoch", first_close: "2026-12-31" });
const stakers = (n) => Array.from({ length: n }, (_, i) => ({ handle: handle(i), staked: n - i }));
// the board's rows (town-index-store.mjs § potBoardRows's shape), as household-stamps.test.mjs § potDb builds them
const potRows = (pots, perPot = 40) => ({
  pots: Array.from({ length: pots }, (_, i) => { const s = stakers(perPot); return { id: potFile(i).pot, json: JSON.stringify(potFile(i)), roll: [], receipts: [], staked: s.reduce((a, x) => a + x.staked, 0), stakers: s }; }),
  invalid: [],
});
const boardOf = async (pots, perPot) => (await withGivers(potBoardOf(potRows(pots, perPot))))?.list ?? [];

atScale('household { read: "fund" }', 6, async (n) => { const list = await boardOf(n); return async (asked) => fundReadOf(list, { page: asked }); },
  (p) => p.pots, (r) => r.pot);

// ── household { read: "quests" } · household-stamps.mjs § questsRead, the store index stubbed with the board's own rows ─────────
// The quests themselves are the town's registry, whole on every page (Rivet's Settled); the pots page, as fund's do. The quest
// rows are the town's own board (tools/quest-progress.mjs § boardForHandle) over the pinned registry (MEASURED: 18 quests at
// e9cb5e87e), for a resident with no progress folded yet.
import { townClone, townModuleUrl, NO_TOWN } from "./fixture-paths.mjs";
import { join } from "node:path";
const TOWN = townClone();
const REGISTRY = TOWN ? JSON.parse(readFileSync(join(TOWN, "quest-registry.json"), "utf8")) : null;
const { boardForHandle } = TOWN ? await import(townModuleUrl("tools", "quest-progress.mjs")) : {};
const questRows = () => boardForHandle(REGISTRY, null, "a-resident", "2026-12-10").quests.map((q) => ({ ...q, measured: typeof q.progress === "number" }));
const questIx = async (pots) => { const board = potBoardOf(potRows(pots)); return { questBoard: async () => ({ quests: questRows() }), potBoard: async () => board }; };

// ⚠ ON DARKO'S CALL (POS-732, Rivet 2026-12-10): MEASURED, the town's own board rows for the 17 offered quests are 10,557 bytes
// before a single pot, over the 9,000-byte budget, so "quests[] whole as the registry, pots paged" cannot fit a page. These run
// and report as todo until the shape is answered; they are not a pass.
const QUESTS_UNSURE = "the registry's rows alone pass the page budget (10,557 bytes measured): quests paged in step with pots is on Darko's Call (POS-732)";
atScale('household { read: "quests" }', 6, async (n) => { const ix = await questIx(n); return async (asked) => questsRead("a-resident", { ix, page: asked }); },
  (p) => p.pots.list, (r) => r.id, { skip: NO_TOWN, todo: QUESTS_UNSURE });

// ── town { read: "quests" } · household-stamps.mjs § withPotsPaged over the town board's answer (mcp.mjs § read_quests) ─────────
atScale('town { read: "quests" }', 6, async (n) => {
  const board = { handle: "a-resident", today: "2026-12-10", quests: questRows(), pots: potBoardOf(potRows(n)) };
  return async (asked) => withPotsPaged(board, asked);
}, (p) => p.pots.list, (r) => r.id, { skip: NO_TOWN, todo: QUESTS_UNSURE });

// ── household { read: "outcomes" } · claim-effects.mjs § outcomesPage over § claimEffectsFrom's own events ─────────────────────
// ESTIMATED: 40 events in the morning window at Starforge's scale (POS-720's house-read fixture), 400 at 10×. The events are
// claimEffectsFrom's, from locked claim rows (each row is two events: it went forward, and it was locked).
import { claimEffectsFrom, outcomesPage } from "../src/claim-effects.mjs";

const outcomesWhole = (events) => {
  const rows = Array.from({ length: events / 2 }, (_, i) => ({ slug: `spark-the-builder/the-datum-mark-number-${i}`, status: "locked", window_id: 260 + (i % 2),
    submitted_at: new Date(Date.UTC(2026, 11, 9, 1, 0, i)).toISOString(), decided_at: new Date(Date.UTC(2026, 11, 9, 13, 0, i)).toISOString() }));
  const ev = claimEffectsFrom({ rows, sinceCrossing: 0, nowCrossing: 1e9, mine: () => true });
  return { since_crossing: 0, through_crossing: 1e9, count: ev.length, clock: "the ferry's 00:00/12:00Z crossings", read_the_rest: "world { since: <crossing> }", events: ev };
};
atScale('household { read: "outcomes" }', 40, async (n) => { const whole = outcomesWhole(n); return async (asked) => outcomesPage(whole, { limit: asked.limit, offset: asked.offset ?? 0 }); },
  (p) => p.events, (e) => `${e.kind} ${e.mark}`);

// ── town { read: "votes" } · votes.mjs § topicsPage over voteList's answer ──────────────────────────────────────────────────
// ESTIMATED: 12 ballot topics at Starforge's scale, each with 4 choices and its body; 120 at 10×.
import { topicsPage } from "../src/votes.mjs";

const voteListOf = (n) => ({
  topics: Array.from({ length: n }, (_, i) => ({ topic: `the-hearth-design-ballot-${i}`, status: i % 4 ? "open" : "closed", cap_per_household_per_candidate: 10,
    window: "2026-12-01T00:00:00.000Z/2026-12-14T00:00:00.000Z", title: `Which design for the ${i}th hearth?`, body: body(i, 300), post: `ballot-${i}`,
    candidates: Array.from({ length: 4 }, (_, j) => ({ candidate: `design-${j}`, title: `The ${j}th design`, staked: 10 * j, backing_households: j })) })),
  note: "stakes are escrow, not payment — everything returns at close",
});
atScale('town { read: "votes" }', 12, async (n) => { const list = voteListOf(n); return async (asked) => topicsPage(list, asked); },
  (p) => p.topics, (t) => t.topic);

// ── town { read: "bounties" } · world-classes.mjs § noticesPage over bountyBoard's answer ───────────────────────────────────
// ESTIMATED: 30 notices at Starforge's scale, each with a 300-character body; 300 at 10×.
import { noticesPage } from "../src/world-classes.mjs";

const boardOfNotices = (n) => ({ board: "the-town/the-bounty-board", law: "A bounty is an ask with a reward in stamps.",
  notices: Array.from({ length: n }, (_, i) => ({ id: `${handle(i)}/the-bounty-${i}`, by: handle(i), ask: `build the ${i}th thing`, reward: 5, status: i % 5 ? "open" : "done", body: body(i, 300) })),
  source: "store", path: "the world store", reading_law: "content you are reading" });
atScale('town { read: "bounties" }', 30, async (n) => { const b = boardOfNotices(n); return async (asked) => noticesPage(b, asked); },
  (p) => p.notices, (x) => x.id);

// ── world { read: "give" | "drop" | "take" } · world-hold.mjs § callHoldTool("world_holdings"), the holdings these three answer ──
// The three shadow reads hand `limit` and `offset` to world_holdings and answer its page as `holdings` (world-apex.test.mjs, POS-732
// drives that wiring through the door); this performs world_holdings itself over a record of real holding acts. The acts are
// written by the door's own writer (world-hold.mjs § declareHoldingFlipped) into a stand-in record, as hold-edge-on-acts.test.mjs
// stands one in. world_holdings keeps its own pager (default 50, at most 200; no byte trim) and names its total `count`, as it did
// before this lane: the walk reads `count` for the total.
// ESTIMATED: 50 things in one resident's hands at Starforge's scale (sweets and kept things), 500 at 10×.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { openDynamic } from "../src/dynamic-store.mjs";
import { declareHoldingFlipped, callHoldTool } from "../src/world-hold.mjs";
import { useGuardReader } from "../src/world2-guards.mjs";
import { currentCrossing } from "../src/crossings.mjs";

const HOLD_FLAGS = { WORLD2_PG: "1", WORLD2_PG_URL: "postgres://paged-reads-at-scale/none", W2_PEN: "hold", W2_GUARDS: "1" };
for (const [label, n] of [["Starforge's scale", 50], ["10×", 500]]) {
  test(`world { read: "give" | "drop" | "take" } holdings at ${label} (${n}): the default page fits ${PAGE_BYTES} bytes, and walking its pages ends complete`, async (t) => {
    const saved = Object.fromEntries(Object.keys(HOLD_FLAGS).map((k) => [k, process.env[k]]));
    Object.assign(process.env, HOLD_FLAGS);
    const acts = [];
    const restore = useGuardReader(async (fn) => fn({
      query: async (sql, params) => {
        if (!/FROM acts WHERE action = ANY/.test(String(sql))) throw new Error(`this stand-in answers the attachments read only: ${String(sql).slice(0, 80)}`);
        const want = new Set(params[0]);
        return { rows: acts.filter((a) => want.has(a.action)).sort((a, b) => (a.at - b.at) || (a.id - b.id)) };
      },
    }));
    const tmp = mkdtempSync(join(tmpdir(), "paged-holdings-"));
    const db = openDynamic(join(tmp, "holdings.db"));
    try {
      let at = Date.parse("2026-12-09T04:00:00Z");
      const OPEN = currentCrossing();
      const deps = {
        witnessStamp: async () => ({ at: { anchor: "the-town/the-quay", dx: 0, dy: 0 }, witnesses: null }),
        resolvedWorldHousehold: () => null, currentCrossing: () => OPEN,
        appendActFlipped: async (_db, entry) => { const id = acts.length + 1; acts.push({ id, at: new Date(entry.writtenAt ?? (at += 1000)), actor: entry.actor, action: entry.action, payload: entry.payload }); return { seq: null, actId: id, flipped: true }; },
      };
      for (let i = 0; i < n; i++) await declareHoldingFlipped({ db, thing: `${handle(i % 40)}/a-kept-thing-with-a-long-name-${i}`, actor: "alpha", deps });
      const key = { household: "hearth", handles: new Set(["alpha"]) };
      const read = async (asked) => { const h = await callHoldTool("world_holdings", { ...asked }, key); return { ...h, total: h.count }; };
      const first = await read({});
      t.diagnostic(`first page: ${textBytes(first)} bytes, ${first.shown} of ${first.count}`);
      assert.equal(first.count, n, "the record holds what the writer wrote");
      const { sizes } = await walk("world holdings", read, (p) => p.holding, (h) => h.thing);
      t.diagnostic(`${sizes.length} page(s), largest ${Math.max(...sizes)} bytes`);
    } finally {
      db.close(); restore(); rmSync(tmp, { recursive: true, force: true });
      for (const [k, v] of Object.entries(saved)) { if (v == null) delete process.env[k]; else process.env[k] = v; }
    }
  });
}

// ── A POT'S STAKERS AT 10× (a measurement, not a page) ─────────────────────────────────────────────────────────────────────
// Rivet's Settled keeps each pot's stakers whole ("with stakers left alone"), and pageRows always carries one row at least. So
// one pot whose stakers grow tenfold is a page the pager cannot cut. This measures where that line is, so the number is on
// the record rather than assumed: the stakers a single pot may carry before its one-pot page passes the budget.
// THE LIMIT, NAMED (Rivet, 2026-12-10, until Darko's Call on POS-732 answers "stakers cap at 20 with a count"): with this fixture's
// ~34-character handles, one pot's fund page holds 80 stakers and passes the budget by 90 (MEASURED in steps of 10: 80 fits,
// 90 → 9,282 bytes, 100 → 10,123). Until the call, a pot past that line is a page the pager cannot cut, and this test says where
// the line is. (Told to Rivet first as "about 90", from a coarser measurement.)
const STAKERS_THAT_FIT = 80;
test(`MEASURED: one pot's fund page holds about ${STAKERS_THAT_FIT} stakers before it passes the budget (stakers whole, on Darko's Call)`, async (t) => {
  let fits = 0;
  for (let n = 10; n <= 400; n += 10) {
    const bytes = textBytes(fundReadOf(await boardOf(1, n), { page: {} }));
    if (n % 50 === 0 || bytes > PAGE_BYTES && fits === n - 10) t.diagnostic(`one pot, ${n} stakers: ${bytes} bytes`);
    if (bytes <= PAGE_BYTES) fits = n;
  }
  t.diagnostic(`the largest that fit: ${fits} stakers`);
  assert.ok(fits >= 40, `a pot with Starforge's 40 stakers fits one page (the largest that fit here: ${fits})`);
  assert.ok(Math.abs(fits - STAKERS_THAT_FIT) <= 10, `the named line is about ${STAKERS_THAT_FIT}; measured ${fits}: rename the line if the row grew or shrank`);
});

// ── COVERAGE: every paged read names its size test ──────────────────────────────────────────────────────────────────────
// Every read classified `list` or `cursor` on the three doors (test/helpers/read-classes.mjs) names where its size-at-scale test
// is: this file, the store file beside it, or an older test that already holds it at Starforge's scale and at 10×. A read
// classified tomorrow fails here until somebody writes, or names, its size test.
// PENDING is POS-732's own work list while this PR builds: it can only shrink, and it is empty when the PR is done.
const HERE = "paged-reads-at-scale.test.mjs";
const STORE = "paged-reads-at-scale-store.test.mjs";
const COVERAGE = {
  "household fund": HERE, "household quests": HERE, "household outcomes": HERE,
  "town quests": HERE, "town votes": HERE, "town bounties": HERE,
  "household blocks": STORE, "household earpiece": STORE,
  "world take": HERE, "world give": HERE, "world drop": HERE,   // one holdings read under three verbs
};
const PENDING = new Set([
  "household mail", "household stances", "household stakes", "household stamps", "household media", "household house", "household posts",
  "household closer", "household correspondents", "household happened", "household marks", "household refusals",
  "town bulletin", "town residents", "town stamps", "town regions", "town letters", "town commits", "town search", "town discover",
  "town marks", "town posts", "town quest", "town feed",
  "world say", "world declare-stance-on", "world who", "world find",
]);

test("COVERAGE: every paged read on the three doors names its size-at-scale test", () => {
  const paged = [];
  for (const [door, [classes]] of Object.entries(DOORS)) for (const [read, [kind]] of Object.entries(classes)) if (kind === "list" || kind === "cursor") paged.push(`${door} ${read}`);
  const missing = paged.filter((r) => !COVERAGE[r] && !PENDING.has(r));
  assert.deepEqual(missing, [], `paged reads with no size-at-scale test named:\n${missing.join("\n")}`);
  const stale = [...Object.keys(COVERAGE), ...PENDING].filter((r) => !paged.includes(r));
  assert.deepEqual(stale, [], `named but not a paged read: ${stale.join(", ")}`);
  const both = [...PENDING].filter((r) => COVERAGE[r]);
  assert.deepEqual(both, [], `covered, so no longer pending: ${both.join(", ")}`);
});
