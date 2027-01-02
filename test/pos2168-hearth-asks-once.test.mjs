// pos2168-hearth-asks-once.test.mjs — within one Hearth the same question is asked once, and the answer is the one it always was (POS-2168).
//
//   node --test test/pos2168-hearth-asks-once.test.mjs
//
//   1. askOnce alone: the same arguments are asked once; a failure, or a value its reader calls no answer, is forgotten; each asker gets its own copy.
//   2. THE SAME ANSWER, BYTE FOR BYTE: a Hearth equals the one composed from its parts' standalone calls, each asking for itself, as it was made before.
//   3. ONCE: no resident is looked up twice, no outsider's board read twice, the day's ledger is read once for all the days, and the trips to the store are
//      fewer than a quarter.
//   3b. THE HOUSE TOO: one trip for what is asked of every member, and the answer is the one each resident's own reads gave, for a visitor and for its owner.
//   3c. When that one trip fails, each part asks for itself and the answer is the same.
//   3d. Nor can preparing fail an answer: the trip for all pairs fails and the store refuses the next one, and only the pair that met it says so.
//   3e. The idea dates read for everybody's household at once reach the household they are of.
//   4. A question that failed is asked again by the next part.
//   5. IT DIES WITH ITS ANSWER: the next Hearth sees what changed in between.
//   6. NOTHING IS SHARED: a Hearth held halfway, and one read beside it after a change, on the house's own key: each keeps its own town, and neither carries
//      an owner's word.

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import { askOnce, ideaIdsAskedOnce, indexAskedOnce } from "../src/ask-once.mjs";
import { hearthBundle } from "../src/hearth-bundle.mjs";
import { houseBundle } from "../src/house-bundle.mjs";
import { houseDoorstep } from "../src/house-doorstep.mjs";
import { storeIndexPooled } from "../src/town-index-store.mjs";
import { householdApex } from "../src/household-apex.mjs";
import { callTool } from "../src/mcp.mjs";
import { __setPoolForTest } from "../src/world2-acts.mjs";
import { poolFromClone, RECORD_ON } from "./registry-pool-stub.mjs";
import { indexStore } from "./helpers/office-under-test.mjs";
import { emptyTown, putValues } from "./fixture.mjs";
import { townClone, townModuleUrl } from "./fixture-paths.mjs";

const TOWN = townClone();
const SKIP = TOWN ? false : "no town clone beside the office: the quest board reads the town's own tools from it";
const HOUSE = "fixture-house";
const MEMBERS = ["r000", "r001", "r002", "r003"];
const OUT = ["out0", "out1", "out2", "out3", "out4"];
const DAY = new Date().toISOString().slice(0, 10);
const dayBefore = (n) => new Date(Date.parse(`${DAY}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

// ── a house of four, and five residents outside it, each of whom wrote with three of the four: fifteen pairs ──────────────────────────────────────────
const db = emptyTown();
const meta = (...v) => putValues(db, "meta", v);
meta("as_of", "first0000000000000000000000000000000000");
meta("town_path", "fixture");
meta("hydrated_counts", "{}");
if (TOWN) {
  const { townDay } = await import(townModuleUrl("tools", "quest-progress.mjs"));
  meta("quest_registry", readFileSync(join(TOWN, "quest-registry.json"), "utf8"));
  meta("quest_day", townDay());
}
for (const h of [...MEMBERS, ...OUT]) putValues(db, "residents", [h, JSON.stringify({ handle: h, is_office: false, last_active: `${dayBefore(1)}T10:00:00.000Z`,
  address: { data: { since: "2026-01-01", joined: "2026-06-10" } }, window_state: { hand_set: "2026-08-24", sections: [] } })]);
const letter = (id, from, to, day) => putValues(db, "letters", [id, from, to, day, null, "inbox", to, `WHITE_PAGES/${to}/inbox/${id}.md`,
  JSON.stringify({ id, from, to, body: `# ${id}\n\nA line from ${from}.` }), `${day}T08:00:00.000Z`]);
for (const [j, o] of OUT.entries()) for (let k = 0; k < 3; k++) { const m = MEMBERS[(j + k) % 4]; letter(`${o}-to-${m}`, o, m, dayBefore(2)); letter(`${m}-to-${o}`, m, o, dayBefore(1)); }
// one letter to several, whose column names only the first; one that never left its writer's outbox; one to a housemate
putValues(db, "letters", ["to-several", "r002", "out4", dayBefore(1), null, "inbox", "out4", "WHITE_PAGES/out4/inbox/to-several.md",
  JSON.stringify({ id: "to-several", from: "r002", to: "out4", toList: ["out4", "out0", "r001"], body: "# To several\n\nAll of you." }), `${dayBefore(1)}T09:00:00.000Z`]);
putValues(db, "letters", ["not-sailed", "r000", "out0", DAY, null, "outbox", "r000", "WHITE_PAGES/r000/outbox/not-sailed.md", JSON.stringify({ id: "not-sailed", from: "r000", to: "out0", body: "# Not yet" }), `${DAY}T00:00:01.000Z`]);
for (const h of [...MEMBERS, ...OUT].filter((h) => h !== "r002" && h !== "out2")) putValues(db, "quest_progress", [h, 1, 1, 1, 1, 1, "[]", "[]"], ["handle", "send", "receive", "house_size", "house_send", "house_receive", "sent_to", "heard_from"]);
putValues(db, "quest_standing", ["r000", JSON.stringify({ depth: { eachWay: 5, best: 5, since: dayBefore(3), friends: [{ with: "out0", threshold: 5, date: dayBefore(3) }] } })], ["handle", "json"]);

const IX = await indexStore(db, { db: "pos2168" });
const IX_RESTORE = await IX.useInProcess();
const scratch = mkdtempSync(join(tmpdir(), "postmark-pos2168-"));
mkdirSync(join(scratch, "tools"), { recursive: true });
writeFileSync(join(scratch, "tools", "households.json"), JSON.stringify({ households: {
  [HOUSE]: { name: "Fixture", human: "FIX", accounts: [{ login: "fixture", id: 1 }], residents: MEMBERS } } }));
const register = poolFromClone(scratch);
let registerRead = 0;   // how often the whole register of households is read
__setPoolForTest({ ...register, query: (...a) => { if (/FROM households/.test(typeof a[0] === "string" ? a[0] : a[0]?.text ?? "")) registerRead++; return register.query(...a); } });
const keep = { on: process.env.WORLD2_PG, url: process.env.WORLD2_PG_URL };
process.env.WORLD2_PG = RECORD_ON.WORLD2_PG;
process.env.WORLD2_PG_URL = RECORD_ON.WORLD2_PG_URL;

// every statement this process sends, and a way to hold or fail one: `on.query(text, params)` may return a promise to wait for first
const real = pg.Client.prototype.query;
const on = { query: null };
pg.Client.prototype.query = function (...a) {
  const held = on.query?.(typeof a[0] === "string" ? a[0] : a[0]?.text ?? "", a[1] ?? []);
  return held ? held.then(() => real.apply(this, a)) : real.apply(this, a);
};
after(async () => {
  pg.Client.prototype.query = real;
  __setPoolForTest(null);
  if (keep.on === undefined) delete process.env.WORLD2_PG; else process.env.WORLD2_PG = keep.on;
  if (keep.url === undefined) delete process.env.WORLD2_PG_URL; else process.env.WORLD2_PG_URL = keep.url;
  await IX_RESTORE(); await IX.stop();
  rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const NOW = Date.now();
const ownerKey = { household: HOUSE, handles: new Set(MEMBERS) };
const ctx = () => ({ clone: TOWN, asOf: null, nowMs: NOW });
const hearth = (key = null) => householdApex({ read: "hearth", household: HOUSE }, key, ctx());
const standalone = (via) => via.door === "household"
  ? householdApex({ read: via.read, args: via.args }, null, ctx())
  : callTool({ posts: "read_posts", feed: "read_feed", pair: "read_pair" }[via.read], via.args, { db: null, key: null, asOf: null, canWrite: false, clone: TOWN });
/** As sent, with the walkers roll's own running clock (a number, `at`) held: it moves between any two calls. */
const sent = (v) => JSON.stringify(v, (k, x) => (k === "at" && typeof x === "number" ? 0 : x));
/** What `fn` asked of the store: each statement's text with its values, and how often. */
async function asked(fn) {
  const seen = new Map();
  on.query = (text, params) => { const k = `${text.replace(/\s+/g, " ").trim()} ${JSON.stringify(params)}`; seen.set(k, (seen.get(k) ?? 0) + 1); };
  try { await fn(); } finally { on.query = null; }
  return seen;
}
/** The index's own pen, which deletes and inserts (never updates), in one transaction as the ingest writes. */
async function ingest(...statements) {
  const w = await IX.store.connect("law_ingester");
  try { await w.query("BEGIN"); for (const [sql, params] of statements) await w.query(sql, params); await w.query("COMMIT"); } finally { await w.end(); }
}
const moveIndex = (to) => ingest(["DELETE FROM town_meta WHERE key = 'as_of'"], ["INSERT INTO town_meta (key, value, digest) VALUES ('as_of', $1, 'moved')", [to]]);

test("1 · askOnce: once for the same arguments, a failure is forgotten, each asker has its own copy", async () => {
  let n = 0;
  const f = askOnce(async (x) => { n++; if (x === "bad" && n < 3) throw new Error("no answer"); return { x, n }; });
  const [a, b] = await Promise.all([f("one"), f("one")]);
  assert.deepEqual([a, b, n], [{ x: "one", n: 1 }, { x: "one", n: 1 }, 1]);
  a.x = "changed";
  assert.equal((await f("one")).x, "one", "what one asker did to its copy, no other sees");
  await assert.rejects(f("bad"), /no answer/);
  assert.equal((await f("bad")).n, 3, "asked again after the failure");
  let m = 0;
  const g = ideaIdsAskedOnce(async () => ({ ids: m++ ? ["an-idea"] : null }));
  assert.deepEqual([await g(), await g(), await g(), m], [{ ids: null }, { ids: ["an-idea"] }, { ids: ["an-idea"] }, 2], "an idea list that could not be read is not kept");
});

test("2 · the same answer, byte for byte, as when every part asks for itself", { skip: SKIP }, async () => {
  const one = await hearth();
  assert.equal(one.error, undefined, JSON.stringify(one).slice(0, 400));
  assert.equal(one.parts.pairs.length, 15);
  assert.equal(one.parts.days.length, 4);
  const before = await hearthBundle({ slug: HOUSE, nowMs: NOW }, standalone);
  assert.equal(sent(one), sent(before));
  const quests = one.parts.house.data.quests;
  assert.ok(MEMBERS.every((h) => quests[h]?.quests?.length), "the boards are real ones, not reads that failed alike");
  const met = one.parts.pairs.find((p) => p.via.args.a === "r000" && p.via.args.b === "out0");
  assert.deepEqual(met.data.milestones, [{ threshold: 5, date: dayBefore(3), by: "r000" }], "and a remembered board still gives a pair its milestone");
});

test("3 · each question once: a resident, a board, the day's ledger; fewer than a quarter of the trips", { skip: SKIP }, async () => {
  const seen = await asked(hearth);
  const of = (re) => [...seen].filter(([k]) => re.test(k));
  const people = (re) => of(re).flatMap(([k, n]) => JSON.parse(k.slice(k.lastIndexOf(" [") + 1))[0].flatMap((h) => Array(n).fill(h))).sort();
  assert.deepEqual(people(/^SELECT handle FROM town_residents WHERE handle = ANY/), [...MEMBERS, ...OUT].sort(), "each of the nine looked up once: the house's with the house, the others with the pairs");
  assert.deepEqual(people(/FROM town_quest_progress WHERE handle = ANY/), [...MEMBERS, ...OUT].sort(), "and each board's rows read once");
  // (the house part's one doorstep looks its own resident up inside its own read, which is not the index's hasResident)
  assert.deepEqual(of(/^SELECT 1 FROM town_residents WHERE handle = \$1 /).map(([k, n]) => [k.slice(-8), n]), [['["r000"]', 1]]);
  assert.deepEqual(of(/FROM town_quest_progress WHERE handle = \$1 /), []);
  assert.equal(of(/FROM town_letters\s+WHERE .*from_h = ANY\(\$1::text\[\]\) AND .*from_h = ANY\(\$2/s).length, 1, "the letters of all fifteen pairs in one statement");
  const before = await asked(() => hearthBundle({ slug: HOUSE, nowMs: NOW }, standalone));
  registerRead = 0;
  await hearth();
  const few = registerRead;
  registerRead = 0;
  await hearthBundle({ slug: HOUSE, nowMs: NOW }, standalone);
  assert.ok(few <= 2, `the register of households is read ${few} times, and ${registerRead} when every part asks for itself`);
  const ledger = (m) => m.get("SELECT max(seq) AS s FROM stamp_lines []");
  assert.deepEqual([ledger(before), ledger(seen)], [6, 3], "the ties' window, the last twelve hours and the day: three windows, not one for each of the four days");
  const trips = (m) => m.get("BEGIN READ ONLY []");
  assert.ok(trips(seen) < trips(before) / 4, `${trips(seen)} trips, ${trips(before)} when every part asks for itself`);
});

// the house as it was read before: an index that can't read several calls in one trip, so every resident's every read is its own
const each = () => { const { together, ...ix } = storeIndexPooled(TOWN); return ix; };
const house = (key, ix) => houseBundle({ household: HOUSE }, { ...ctx(), key, odb: null, ...(ix ? { ix } : {}) });

test("3b · the house: the same answer in one trip for every member, for a visitor and for its owner", { skip: SKIP }, async () => {
  for (const key of [null, ownerKey]) {
    let now, was;
    const few = await asked(async () => { now = await house(key); });
    const many = await asked(async () => { was = await house(key, each()); });
    assert.equal(sent(now), sent(was), key ? "its owner" : "a visitor");
    assert.equal(now.ashore.length, 4);
    const trips = (m) => m.get("BEGIN READ ONLY []");
    assert.ok(trips(few) < trips(many) / 2, `${trips(few)} trips, ${trips(many)} before (${key ? "its owner" : "a visitor"})`);
  }
});

test("3b2 · and with its doorstep part, where the two share what they ask of a resident: the same answer, fewer trips", { skip: SKIP }, async () => {
  for (const key of [null, ownerKey]) {
    const both = async (ix) => [await house(key, ix), await houseDoorstep({ household: HOUSE, key }, { clone: TOWN, odb: null, asOf: null, db: null, ix })];
    let now, was;
    const few = await asked(async () => { now = await both(indexAskedOnce(storeIndexPooled(TOWN))); });
    const many = await asked(async () => { was = await both(each()); });
    assert.equal(sent(now), sent(was), key ? "its owner" : "a visitor");
    assert.equal(now[1].viewer, key ? "house" : "town");
    const trips = (m) => m.get("BEGIN READ ONLY []");
    assert.ok(trips(few) < trips(many) / 2, `${trips(few)} trips, ${trips(many)} before (${key ? "its owner" : "a visitor"})`);
    const standings = [...few].filter(([k]) => /FROM standing_acts WHERE handle = ANY/.test(k)).reduce((a, [, n]) => a + n, 0);
    assert.equal(standings, 1, "each resident's standing in the record is asked once, for all of them");
  }
});

test("3c · when the one trip for all fails, each part asks for itself, and the answer is the same", { skip: SKIP }, async () => {
  const good = await hearth();
  let failed = 0;
  on.query = (text) => (/= ANY\(\$1::text\[\]\)/.test(text) && /FROM town_(residents|quest_progress) WHERE handle/.test(text) ? (failed++, Promise.reject(new Error("the trip for all failed"))) : null);
  let bad;
  try { bad = await hearth(); } finally { on.query = null; }
  assert.ok(failed >= 2, "the house's trip and the pairs' trip");
  assert.equal(sent(bad), sent(good));
});

test("3d · the trip for all pairs fails, and the store refuses the very next one: the first pair alone says so, as it did before", { skip: SKIP }, async () => {
  let refuse = 0;   // how many of the next trips the store takes no call for
  const gone = () => Promise.reject(Object.assign(new Error("Connection terminated unexpectedly"), { code: "ECONNRESET" }));
  const refused = (h) => h.parts.pairs.filter((p) => p.data.error).map((p) => `${p.via.args.a}/${p.via.args.b}`);
  let now, was, failed = 0;
  try {
    on.query = (text) => {
      if (/AS recipients FROM town_letters/.test(text) && failed++ === 0) { refuse = 1; return gone(); }   // the trip for all pairs, and not one pair's own read
      return text === "BEGIN READ ONLY" && refuse > 0 ? (refuse--, gone()) : null;
    };
    now = await hearth();
    assert.deepEqual([failed, refuse], [1, 0], "the trip for all pairs failed once, and the next was refused");
    let first = true;
    was = await hearthBundle({ slug: HOUSE, nowMs: NOW }, (via) => { if (via.read === "pair" && first) { first = false; refuse = 1; } return standalone(via); });
  } finally { on.query = null; }
  assert.equal(now.error, undefined, "the Hearth answers");
  assert.deepEqual(refused(now), ["r000/out0"]);
  assert.equal(sent(now), sent(was), "the house, the posts, the days and the other pairs stand, as when every part asked for itself");
});

test("3e · the idea dates read beforehand for everybody's household reach the household they are of", { skip: SKIP }, async () => {
  const POSTS = [["an-idea", "r001", "2026-09-01"], ["another", "out0", "2026-09-02"]].map(([id, author, date]) => ({ id, author, fields: { origin: { date } } }));
  let asks = 0;
  const had = process.env.IDEA_POSTS;
  process.env.IDEA_POSTS = "1";
  const pen = await import("../src/world2-pen.mjs");
  pen.__setPoolForTest({ options: { max: 1 }, on() {}, connect: async () => ({ on() {}, removeListener() {}, release() {}, query: async (text, params) => {
    if (!/FROM posts WHERE class/.test(String(text))) return { rows: [] };
    asks++;
    return { rows: POSTS.filter((p) => params[1].includes(p.author)) };
  } }) });
  // a board that answers only its household's idea dates, as questBoardWith asks for them
  const board = { rows: null, compose: async (_rows, handle, { asks: a }) => a.ideaDates((await a.householdOf(handle))?.residents ?? [handle]) };
  const ix = indexAskedOnce({ questBoard: Object.assign(async (h, o) => board.compose(null, h, o), { rows: () => ({}), compose: board.compose }), hasResident: async () => true, asOf: async () => null,
    stampLinesSince: async () => null, questRegistry: async () => null, recordStanding: async () => null, standing: async () => null, home: async () => null, deliveredTo: async () => null,
    together: async (calls) => calls.map(() => ({})) });
  try {
    await ix.ahead(["r000", "r003", "out0", "out1"].map((h) => ["questBoard", h]));
    const dates = {};
    for (const h of ["r000", "r003", "out0", "out1"]) dates[h] = await ix.questBoard(h);
    assert.deepEqual(dates, { r000: [{ by: "r001", date: "2026-09-01" }], r003: [{ by: "r001", date: "2026-09-01" }], out0: [{ by: "out0", date: "2026-09-02" }], out1: [] });
    assert.equal(asks, 1, "asked once, for all of them");
  } finally { pen.__setPoolForTest(null); if (had === undefined) delete process.env.IDEA_POSTS; else process.env.IDEA_POSTS = had; }
});

test("4 · a question that failed is asked again by the next part", { skip: SKIP }, async () => {
  let failed = 0;
  on.query = (text, params) => (/FROM town_quest_progress WHERE handle = ANY/.test(text) ? Promise.reject(new Error("the trip for all failed"))
    : /FROM town_quest_progress WHERE handle/.test(text) && params[0] === "out1" && failed++ === 0 ? Promise.reject(new Error("the board could not be read")) : null);
  let one;
  try { one = await hearth(); } finally { on.query = null; }
  const pairs = one.parts.pairs.filter((p) => p.via.args.b === "out1");
  assert.equal(pairs.length, 3);
  assert.deepEqual(pairs.map((p) => p.data.milestones_unavailable !== undefined), [true, false, false], "the one that met the failure says so; the next two asked again");
  assert.equal(failed, 2, "and the second answer was kept");
});

test("5 · it dies with its answer: the next Hearth sees what changed in between", { skip: SKIP }, async () => {
  const dates = (h) => new Set([h.parts.house, ...h.parts.days, ...h.parts.pairs].map((p) => p.data.as_of));
  const one = await hearth();
  await moveIndex("second000000000000000000000000000000000");
  await ingest(["DELETE FROM town_residents WHERE handle = 'r003'"]);
  const two = await hearth();
  assert.deepEqual([...dates(one)], ["first0000000000000000000000000000000000"]);
  assert.deepEqual([...dates(two)], ["second000000000000000000000000000000000"]);
  assert.equal(one.parts.days.length, 4);
  assert.deepEqual(two.parts.days.map((d) => d.via.args.handle), ["r000", "r001", "r002"], "r003 is gone from the index, and from the next Hearth");
});

test("6 · two Hearths at once share nothing, on the house's key or without one", { skip: SKIP }, async () => {
  await moveIndex("third0000000000000000000000000000000000");
  let go, reached;
  const gate = new Promise((r) => { go = r; });
  const there = new Promise((r) => { reached = r; });
  let first = true;
  on.query = (text) => { if (first && /^SELECT id, json FROM town_letters WHERE id = ANY/.test(text)) { first = false; reached(); return gate; } return null; };
  let held, beside;
  try {
    const visitor = hearth();                  // stops at its first pair, with the house, the ties and the days already asked
    await Promise.race([there, visitor.then(() => { throw new Error("the Hearth ended without stopping at a pair: this test holds nothing"); })]);
    await moveIndex("fourth000000000000000000000000000000000");
    beside = await hearth(ownerKey);           // read whole while the other waits
    go();
    held = await visitor;
  } finally { go(); on.query = null; }
  const pairDates = (h) => [...new Set(h.parts.pairs.map((p) => p.data.as_of))];
  assert.deepEqual(pairDates(held), ["third0000000000000000000000000000000000"], "the one that began before the change keeps its own moment to its end");
  assert.deepEqual(pairDates(beside), ["fourth000000000000000000000000000000000"], "the one beside it asked for itself");
  const again = await hearth();
  assert.equal(sent(again), sent(beside), "and the owner's Hearth is the visitor's: no word of the key's in it");
});
