// town-words-in-store-reads.test.mjs — EVERY READ OF THE TOWN'S OWN MARKS SAYS THE PRINTED WORDS (POS-2165).
//
//   node --test test/town-words-in-store-reads.test.mjs
//
// /world/state has taken the town's own words from the printed World since POS-2050. Four public reads take the store's rows as
// they lie: `/world2/mark`, the full `/world2/marks`, `/world2/investigate` and `/world2/apex`; so does the rows fold behind
// W2_FOLD. They follow the same rule now (src/world-settlement.mjs § townAuthoredRows).
//
// THE RIG. A real store with real seals (helpers/settlement-seed.mjs), read as `office_api` through the doors themselves with the
// World's own engine. S12 and S13 are printed; each tag is a commit of its own in a borrowed clone, whose world-state.json says
// what the town has written since. The rows in `marks` still say what the town first wrote. Everything here is invented.

import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";
import { startStore } from "./helpers/embedded-store.mjs";
import { settlementRig, MARKS, WORLD, LAW_SHA } from "./helpers/settlement-seed.mjs";

const store = await startStore({ db: "town_words_in_store_reads_test" });
after(() => store.stop());
const skip = store.skip ?? false;
process.env.WORLD2_PG = "1";
if (!skip) process.env.WORLD2_PG_URL = store.url("office_api");
const { world2Serve } = await import("../src/world2-serve.mjs");
const { servedSettlement, resetSettlementCaches, townAuthoredRows } = await import("../src/world-settlement.mjs");
const { foldFromStore } = await import("../src/world2-fold.mjs");
const { importWorldToolAt } = await import("../src/world-tool.mjs");
const { materializeAtRef } = await import("../src/world-branches.mjs");
const { owner, asOffice, seal, seed } = settlementRig(store);

// a shared clone of the world clone (its objects borrowed, nothing written to it), for printed Worlds of our own
const REPO = join(tempDir("town-words-world-"), "world");
execFileSync("git", ["clone", "-q", "--shared", "--no-checkout", WORLD, REPO]);
after(() => rmSync(join(REPO, ".."), { recursive: true, force: true }));
const git = (input, ...a) => execFileSync("git", ["-C", REPO, ...a], { encoding: "utf8", input }).trim();
function printed(marks) {
  const blob = git(JSON.stringify({ marks }, null, 2), "hash-object", "-w", "--stdin");
  const world = git(`100644 blob ${blob}\tworld-state.json\n`, "mktree");
  const tree = git(`040000 tree ${world}\tWORLD\n`, "mktree");
  return git("", "-c", "user.name=t", "-c", "user.email=t@t", "commit-tree", tree, "-p", LAW_SHA, "-m", "a printed World");
}

const HOUSE = "the-town/striking-house", ENGINE = "the-town/striking-engine", WHEEL = "the-town/wheelhouse", BENCH = "cy/bench";
const OLD = "Struck here from mail alone.", ACT = "Struck here, says an act.";
const NEW = { S12: "Struck here for witnessed acts.", S13: "Struck here for witnessed acts, most of them letters.", S14: "Struck here, as the act said, and printed." };
const box = (x, y, w, h) => ({ at: { x, y }, extent: { w, h } });
// the store's rows: a placed mark, a property under it (no place), a wheelhouse, and a resident's bench
const rowsOf = (houseBody = OLD) => [
  { slug: HOUSE, kind: "sited", owner: "the-town", body: houseBody, geometry: box(200, 200, 20, 20), parent: null,
    data: { date: "2026-09-04", tier: "constitution", mechanic: "timetable", version: 3, locked_by: "founder", _act_id: "77" } },
  { slug: ENGINE, kind: "property", owner: "the-town", body: "The running proof: stamps come from mail.", geometry: null, parent: HOUSE,
    data: { date: "2026-09-05", tier: "constitution", name: "engine", of: HOUSE, default: 5 } },
  { slug: WHEEL, kind: "sited", owner: "the-town", body: "The wheelhouse.", geometry: box(240, 200, 4, 4), parent: null, data: { date: "2026-09-06", tier: "constitution" } },
];
// what a printout folded from the town's files: newer words, a newer default, no `mechanic` on the house any more, and (to show
// they are NOT taken) another place, standing, stamps, holder and parent; the resident's bench says something else again
const printedMarks = (words) => [
  { id: HOUSE, kind: "sited", by: "the-town", household: "the-town", tier: "market", date: "2026-12-30", at: { x: 9, y: 9 }, extent: { w: 1, h: 1 }, stamps: 7, held_by: "rei", body: words, image: "/shelf/house.png" },
  { id: ENGINE, kind: "property", by: "the-town", household: "the-town", tier: "market", parent: WHEEL, date: "2026-09-05", name: "engine", of: HOUSE, default: 7, body: "The running proof: stamps come from witnessed acts." },
  { id: WHEEL, kind: "sited", by: "the-town", household: "the-town", tier: "constitution", date: "2026-09-06", mechanic: "timetable", body: "The wheelhouse." },
  { id: BENCH, kind: "sited", by: "cy", household: "cy", tier: "market", at: { x: 1, y: 1 }, extent: { w: 1, h: 1 }, body: "A bench, painted green." },
];
const TAGS = { S12: printed(printedMarks(NEW.S12)), S13: printed(printedMarks(NEW.S13)), S14: printed(printedMarks(NEW.S14)) };
const at = (n) => ({ counted: true, cutover: "S10", settlement_inferred: n, how: "row" });
const window = (c, id) => c.query("INSERT INTO windows (id, opens_at, closes_at, status, cleared_at) VALUES ($1, $2, $2::timestamptz + interval '12 hours', 'closed', $2)",
  [id, new Date(Date.UTC(2026, 9, 2, 6) + (id - 502) * 12 * 3600e3).toISOString()]);
const BENCH_ROW = { ...MARKS.bench, data: { ...(MARKS.bench.data ?? {}), mechanic: "timetable", version: 9 } };

async function stand(c, rows, lockedWindow) {
  for (const m of rows) {
    const g = m.geometry, bbox = g ? `((${g.at.x},${g.at.y}),(${g.at.x + g.extent.w},${g.at.y + g.extent.h}))` : null;
    await c.query(`INSERT INTO marks (id, slug, kind, owner, household, body, geometry, bbox, status, locked_window, data, parent)
      VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7::box, 'standing', $8, $9, (SELECT id FROM marks WHERE slug = $10))`,
    [m.slug, m.kind, m.owner, `hh:${m.owner}`, m.body, g ? JSON.stringify(g) : null, bbox, lockedWindow, JSON.stringify(m.data), m.parent]);
  }
}
/** S12 and S13 printed, the rows locked by S13's window at the latest. */
async function seedTown() {
  await owner((c) => c.query("DELETE FROM marks"));
  await seed({ cutover: "S10" });
  await owner(async (c) => {
    for (const id of [502, 503]) await window(c, id);
    await seal(c, { id: 3, window: 502, number: 12, marks: [MARKS.plot, BENCH_ROW, ...rowsOf()], stances: at(12) });
    await seal(c, { id: 4, window: 503, number: 13, marks: [MARKS.plot, BENCH_ROW, ...rowsOf()], stances: at(13) });
    for (const [n, t] of [[12, TAGS.S12], [13, TAGS.S13]]) await c.query("UPDATE settlements SET tag_sha = $1 WHERE number = $2", [t, n]);
    await stand(c, [BENCH_ROW], 501);
    await stand(c, rowsOf(), 503);
    await c.query("DELETE FROM projection_heads WHERE repo = 'world-law'");
    await c.query("INSERT INTO projection_heads (repo, sha, ingested_at) VALUES ('world-law', $1, now())", [LAW_SHA]);
  });
}
if (!skip) beforeEach(seedTown);

const get = (path, query, repo = REPO) => asOffice((p) => world2Serve(path, new URLSearchParams(query), { p, worldRepo: repo }));
const one = async (slug, repo) => (await get("/world2/mark", { slug }, repo)).body;
const list = async (query, repo) => (await get("/world2/marks", { full: "true", ...query }, repo)).body;
const inList = (l, slug) => l.marks.find((m) => m.slug === slug);
const look = async (mark, repo) => (await get("/world2/investigate", { mark }, repo)).body;
const near = async (repo) => (await get("/world2/apex", { x: "205", y: "205" }, repo)).body;
const state = () => asOffice((p) => servedSettlement(p, { worldRepo: REPO }));
const rowIn = (slug) => owner(async (c) => (await c.query("SELECT * FROM marks WHERE slug = $1", [slug])).rows[0]);
/** The house's words in each of the four reads, and the engine's in the three that hold it. */
async function said(repo) {
  const whole = await list({ all: "true" }, repo), house = await look(HOUSE, repo);
  return { mark: (await one(HOUSE, repo)).body, placed: inList(await list({}, repo), HOUSE).body, whole: inList(whole, HOUSE).body,
    investigate: house.body, apex: (await near(repo)).records[HOUSE]?.body };
}
const all = (words) => ({ mark: words, placed: words, whole: words, investigate: words, apex: words });

test("each read says of the town's marks what /world/state says: the words, the date, a default, a field the row never had", { skip }, async () => {
  const world = await state(), house = world.marks.find((m) => m.id === HOUSE), engine = world.marks.find((m) => m.id === ENGINE);
  assert.equal(house.body, NEW.S13);
  assert.deepEqual(await said(REPO), all(NEW.S13));
  for (const row of [await one(HOUSE), inList(await list({ all: "true" }), HOUSE)])
    assert.deepEqual([row.body, row.data.date, row.data.image], [house.body, house.date, house.image]);
  for (const row of [await one(ENGINE), inList(await list({ all: "true" }), ENGINE)])
    assert.deepEqual([row.body, row.data.default, row.data.name], [engine.body, engine.default, engine.name]);
  const looked = await look(ENGINE);
  assert.ok(JSON.stringify(looked).includes("witnessed acts") && !JSON.stringify(looked).includes("come from mail"), JSON.stringify(looked).slice(0, 400));
  assert.match((await one(HOUSE)).town_authored.from, new RegExp(`${TAGS.S13}, the World S13 printed`));
  const whole = (await list({ all: "true" })).town_authored;
  assert.deepEqual([whole.marks, whole.taken, whole.not_printed], [3, [ENGINE, HOUSE, WHEEL], undefined], "the three of the town, and no resident's among them");
  assert.match((await near()).town_authored.from, /S13/);
  assert.match((await look(HOUSE)).town_authored.from, /S13/);
});

test("what stays the store's: place, parent, standing and hands, and in `data` its own keys and what no printed mark says", { skip }, async () => {
  const before = await rowIn(HOUSE), row = await one(HOUSE);
  for (const k of ["id", "slug", "kind", "owner", "household", "geometry", "bbox", "status", "locked_window", "parent"]) assert.deepEqual(row[k], before[k], k);
  assert.deepEqual([row.data.tier, row.data._act_id, row.data.locked_by], ["constitution", "77", "founder"]);
  assert.equal(row.data.held_by, undefined, "the store says nobody holds it");
  assert.equal(row.data.version, 3, "no mark of this printed World says a version, so its absence tells nothing and the store's stays");
  assert.equal("mechanic" in row.data, false, "the wheelhouse says a mechanic, so this World publishes them, and the house's is gone from its file");
  assert.equal((await one(ENGINE)).parent, before.id, "the engine still hangs where the store filed it");
  assert.deepEqual(await rowIn(HOUSE), before, "and the store itself is as it was");
});

test("a resident's mark is answered byte for byte as the row says, with nothing beside it", { skip }, async () => {
  const row = JSON.stringify(await rowIn(BENCH));
  assert.equal(JSON.stringify(await one(BENCH)), row);
  assert.equal(JSON.stringify(inList(await list({}), BENCH).data), JSON.stringify((await rowIn(BENCH)).data));
  assert.equal(inList(await list({}), BENCH).body, BENCH_ROW.body);
  const beside = (await get("/world2/apex", { x: "301", y: "301" })).body.records[BENCH];
  assert.deepEqual([beside.body, beside.mechanic], [BENCH_ROW.body, "timetable"], "and standing beside it");
  const looked = await look(BENCH);
  assert.deepEqual([looked.body, looked.town_authored, looked.town_authored_unread], [BENCH_ROW.body, undefined, undefined]);
});

test("a town mark changed by an act: the act's words from the clearing on, and the printed World's once that settlement is printed", { skip }, async () => {
  assert.deepEqual(await said(REPO), all(NEW.S13));
  // the clearing of window 504 writes the act's words into the row; S14 is not printed yet
  await owner(async (c) => {
    await window(c, 504);
    await c.query("UPDATE marks SET body = $2, locked_window = 504 WHERE slug = $1", [HOUSE, ACT]);
  });
  assert.deepEqual(await said(REPO), all(ACT), "S13's World is older than the act, so it doesn't speak over it");
  const l = await list({ all: "true" });
  assert.deepEqual(l.town_authored.newer_than_printed, [HOUSE]);
  assert.equal(inList(l, ENGINE).data.default, 7, "the town's other marks keep the printed words meanwhile");
  // S14 is printed and tagged
  await owner(async (c) => {
    await seal(c, { id: 5, window: 504, number: 14, marks: [MARKS.plot, BENCH_ROW, ...rowsOf(ACT)], stances: at(14) });
    await c.query("UPDATE settlements SET tag_sha = $1 WHERE number = 14", [TAGS.S14]);
  });
  resetSettlementCaches();
  assert.deepEqual(await said(REPO), all(NEW.S14));
  assert.equal((await list({ all: "true" })).town_authored.newer_than_printed, undefined);
  assert.equal((await state()).marks.find((m) => m.id === HOUSE).body, NEW.S14, "as /world/state");
});

test("a printed World that can't be read, or none yet: the store's words, and every answer says so", { skip }, async () => {
  const saysSo = async (repo, why) => {
    assert.deepEqual(await said(repo), all(OLD));
    for (const r of [await one(HOUSE, repo), await list({}, repo), await look(HOUSE, repo), await near(repo)]) {
      assert.match(r.town_authored_unread ?? "", why);
      assert.equal(r.town_authored, undefined);
    }
    assert.equal((await one(BENCH, repo)).town_authored_unread, undefined, "a resident's mark has nothing to say about it");
  };
  await saysSo(WORLD, /the store's words here: the World S13 printed could not be read/);   // a clone without the tag's commit
  await owner((c) => c.query("DELETE FROM settlements"));
  await saysSo(REPO, /holds no settlement with a sealed World yet/);
});

// A mark's kind has two spellings, `kind: <k>` and `class: <k>` on a sited mark, and WLD-74's rule reads both. The row and the file may
// each use another one.
const HALL = "the-town/deep-hall", INNER = "the-town/inner-room", LAMP = "cy/inner-lamp";
for (const [name, row, file] of [
  ["the row the older one, the file the newer", { kind: "sited", class: "dungeon" }, { kind: "dungeon" }],
  ["the row the newer one, the file the older", { kind: "dungeon" }, { kind: "sited", class: "dungeon" }],
  ["both the older one", { kind: "sited", class: "dungeon" }, { kind: "sited", class: "dungeon" }],
  ["both the newer one", { kind: "dungeon" }, { kind: "dungeon" }],
]) test(`what kind of mark it is stays the store's in either spelling, so all four reads sort it alike: ${name}`, { skip }, async () => {
  const town = { by: "the-town", household: "the-town", tier: "constitution", date: "2026-09-04" };
  const tag = printed([...printedMarks(NEW.S13), { id: "the-town/dungeon", kind: "class", class: "dungeon", ...town, body: "a class" },
    { id: HALL, ...file, ...town, body: "The hall, in newer words." }, { id: INNER, kind: "sited", ...town, body: "The room, in newer words." }]);
  await owner(async (c) => {
    const at = (slug, by, side, extra, body) => ({ slug, kind: extra.kind, owner: by, body, geometry: box(600, 600, side, side), parent: null, data: { date: "2026-09-04", tier: by === "cy" ? "market" : "constitution", ...(extra.class ? { class: extra.class } : {}) } });
    await stand(c, [at(HALL, "the-town", 60, row, "The hall."), at(INNER, "the-town", 20, { kind: "sited" }, "The room."), at(LAMP, "cy", 2, { kind: "sited" }, "A lamp.")], 503);
    await c.query("UPDATE settlements SET tag_sha = $1 WHERE number = 13", [tag]);
  });
  resetSettlementCaches();
  const hall = await one(HALL);
  assert.deepEqual([hall.body, hall.kind, hall.data.class], ["The hall, in newer words.", row.kind, row.class]);
  assert.equal((await look(HALL)).body, "The hall, in newer words.");
  for (const slug of [INNER, LAMP]) {
    assert.equal((await get("/world2/mark", { slug })).code, 404, slug);
    assert.equal((await get("/world2/investigate", { mark: slug })).code, 404, slug);
    assert.equal(inList(await list({ all: "true" }), slug), undefined, slug);
    assert.equal((await get("/world2/apex", { x: "601", y: "601" })).body.records[slug], undefined, slug);
  }
});

test("/world/state keeps it too, by the same list: the sight function finds the same marks inside in either spelling", { skip }, async () => {
  const verbs = await import(pathToFileURL(join(materializeAtRef(WORLD, LAW_SHA, "tools"), "tools", "world-verbs.mjs")).href);   // as world2-serve.mjs § engine loads it
  const town = { by: "the-town", household: "the-town", tier: "constitution", date: "2026-09-04" };
  const mark = (slug, by, side, kind, cls, body) => ({ slug, kind, owner: by, body, geometry: box(600, 600, side, side), parent: null, data: { date: "2026-09-04", tier: by === "cy" ? "market" : "constitution", ...(cls ? { class: cls } : {}) } });
  await owner(async (c) => {
    await window(c, 504);
    await seal(c, { id: 5, window: 504, number: 14, stances: at(14),
      marks: [MARKS.plot, BENCH_ROW, ...rowsOf(), mark(HALL, "the-town", 60, "sited", "dungeon", "The hall."), mark(INNER, "the-town", 20, "sited", null, "The room."), mark(LAMP, "cy", 2, "sited", null, "A lamp.")] });
    await c.query("UPDATE settlements SET tag_sha = $1 WHERE number = 14", [printed([...printedMarks(NEW.S13), { id: "the-town/dungeon", kind: "class", class: "dungeon", ...town, body: "a class" },
      { id: HALL, kind: "dungeon", ...town, body: "The hall, in newer words." }, { id: INNER, kind: "sited", ...town, body: "The room, in newer words." }])]);
  });
  resetSettlementCaches();
  const world = await state(), hall = world.marks.find((m) => m.id === HALL);
  assert.deepEqual([hall.body, hall.kind, hall.class], ["The hall, in newer words.", "sited", "dungeon"]);
  const seen = new Set(verbs.standpointSight({ marks: world.marks }, {}).marks.map((m) => m.id));
  assert.deepEqual([HALL, INNER, LAMP, BENCH].map((id) => seen.has(id)), [true, false, false, true]);
});

test("an object whose keys only stand in another order is the same word, and isn't said to be taken", { skip }, async () => {
  const table = { vessel: "the ferry", pace: 405, stops: ["quay", "mill"] };
  const marks = printedMarks(NEW.S13).map((m) => (m.id === WHEEL ? { ...m, timetable: table } : m));
  await owner(async (c) => {
    await c.query("UPDATE marks SET data = data || $2 WHERE slug = $1", [WHEEL, JSON.stringify({ mechanic: "timetable", timetable: table })]);
    await c.query("UPDATE settlements SET tag_sha = $1 WHERE number = 13", [printed(marks)]);
  });
  const wheel = await one(WHEEL);
  assert.notEqual(JSON.stringify(wheel.data.timetable), JSON.stringify(table), "the store does keep its keys in an order of its own");
  assert.deepEqual([wheel.data.timetable, wheel.town_authored.taken], [table, []]);
});

test("the list without `full` carries no words, and says nothing of them", { skip }, async () => {
  const r = (await get("/world2/marks", { all: "true" })).body;
  assert.ok(r.marks.length >= 4 && r.marks.every((m) => !("body" in m) && !("data" in m)));
  assert.equal(r.town_authored, undefined);
});

test("the rows fold says the printed words too, and folds the rows as they lie when it is given no World to read", { skip }, async () => {
  await owner(async (c) => {
    await c.query("DELETE FROM projection_heads WHERE repo = 'town'");
    await c.query("INSERT INTO projection_heads (repo, sha, ingested_at) SELECT 'town', town_sha, now() FROM world_snapshots LIMIT 1");
  });
  const { fold } = await importWorldToolAt(materializeAtRef(WORLD, LAW_SHA, "tools"), LAW_SHA, "marks-fold.mjs", { gitRepo: WORLD });
  const terrain = { features: [], regions: [] };
  const folded = (worldRepo) => asOffice((p) => foldFromStore(p, { fold, terrain, worldRepo }));
  const now = await folded(REPO);
  assert.equal(now.marks.find((m) => m.id === HOUSE).body, NEW.S13);
  assert.match(now.meta.town_authored.from, /S13/);
  const bare = await folded(null);
  assert.equal(bare.marks.find((m) => m.id === HOUSE).body, OLD);
  assert.equal(bare.meta.town_authored, undefined);
});

test("townAuthoredRows hands back the very rows it was given where it changes nothing", { skip }, async () => {
  const rows = Object.freeze([Object.freeze({ slug: BENCH, kind: "sited", owner: "cy", body: "A bench.", data: {}, locked_window: 1 })]);
  assert.deepEqual(await townAuthoredRows(null, rows, { worldRepo: REPO }), { rows }, "no town mark: not even a query");
  const same = [{ slug: WHEEL, kind: "sited", owner: "the-town", body: "The wheelhouse.", data: { date: "2026-09-06", mechanic: "timetable" }, locked_window: 503 }];
  const r = await asOffice((p) => townAuthoredRows(p, same, { worldRepo: REPO }));
  assert.equal(r.rows[0], same[0]);
  assert.deepEqual(r.meta.town_authored.taken, []);
});
