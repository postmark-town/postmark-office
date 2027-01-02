// passages-only-what-is-new.test.mjs — the look reads the passages that are new,
// not every passage ever made (POS-2207; first built and reviewed as POS-1523's
// `campaign-scale-passages`, whose tests these are, carried onto today's train.
// Darko, 2026-09-27: "let's aim to have essentially everything snapshotted per
// settlement/clearing, and only live compute the delta").
//
// NEW SINCE THAT BRANCH: the served answer is kept per identical input (POS-1224)
// and the parse is read through the rename lens (POS-1908). So every answer
// derived here goes through the office's own `parsedLedger`, and three tests at
// the end hold what sits downstream of the rows: the frozen era rewritten, a
// rename adopted, and a record that cannot be read, each under a grown set.
//
// `enter-exit-ledger.mjs § livePassageRows` kept the passage set under a mark,
// `max(id), count(*)`, and re-read ALL of it whenever the mark moved. At a
// gathering one passage lands between almost every pair of looks, so the whole
// set came back almost every time. It now fetches the rows past the kept head
// and proves, against the record, that the kept rows plus those are the set.
//
// THE INSTRUMENT IS A DIFFERENTIAL, ON THE SUITE'S REAL STORE. Two instances of
// the module read one record: `whole` with the seam off (the whole re-read on
// every moved mark, as before) and `grown` with it on. After every step their
// answers, and every answer derived from them, are deep-equal, and both are the
// record's own rows read by a third road (the owner's plain SELECT).
//
// EVERY WAY "THE NEW ROWS ARE A SUFFIX" CAN BE FALSE has its own test below, and
// each asserts WHICH arm answered and why (`__lastPassageRead`), so a case that
// agreed only because both sides read everything cannot pass:
//
//   a late commit         two open transactions, the higher id committed first
//   a row gone            deleted as the owner with the append-only trigger off
//   an earlier instant    under an order that carries the instant
//   another store         the table rebuilt under the same ids; the server restarted
//
// ── THE FLIPS (run after the commit; the red lines go in the report) ────────
//
//   1. the proof stops comparing the count: "a late commit beside a new row",
//      "a row gone" and "a commit landing BETWEEN a look's statements" go red
//      BY THE REASON ONLY. The ids' sum (or, for a row landing after the
//      fetch, the head) is a second tell for the same rows, so the answer
//      stays right and names the other check. With
//      the count AND the sum gone, "a late commit beside a new row" and the
//      differential go red on the rows: the late commit is missing for ever.
//   2. the new rows are appended without asking whether they sort after the
//      kept tail: "an earlier instant, under an order that carries it" goes red.
//   3. a count that fell answers the kept rows: "a row gone" goes red.
//   4. the proof stops comparing the store: "the table rebuilt" goes red on the
//      rows, "the server restarted" by the reason.
//   5. the proof stops comparing the ids' sum: "a row gone beside a late commit
//      and a new row" goes red on the rows.
//   6. the proof stops comparing the head: "the proof's head" goes red on the
//      rows.
//   7. the growths are never counted against the bound: "a kept row rewritten
//      in place" and "the collision" go red (the wrong rows are served past it).
//   8. a read stores its result whatever is kept by then: "an older look that
//      finishes after a newer one" goes red.
//   9. the served answer is kept whatever the frozen file says: "the frozen era
//      rewritten" goes red.
//  10. `parsedLedger` hands back the parse without the lens: "a rename adopted"
//      goes red.
//  11. a record that cannot be read answers the kept rows: "a record that cannot
//      be read" goes red.
//
// WHAT THE BOUND TESTS STATE RATHER THAN HIDE: with the append-only trigger
// switched off, a rewritten row and an arithmetic collision are served WRONG by
// the grown path for up to the bound's growths. Those tests assert the wrong
// answer while it lasts, so a change that makes growing see them shows up there.
//
// Invented data throughout: made-up handles and mark ids, fixed instants. No
// row here is any resident's.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { startStore } from "./helpers/embedded-store.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import * as live from "../world2/tools/live-reads.mjs";
import { __setPoolForTest } from "../src/world2-acts.mjs";
import { adoptLensFrom, __forgetLens } from "../src/resident-rename.mjs";

// Three instances of one module, each with its own kept set, the way the
// office's main thread and its read workers each hold their own.
const whole = await import("../src/enter-exit-ledger.mjs?read=whole");
const grown = await import("../src/enter-exit-ledger.mjs?read=grown");
const other = await import("../src/enter-exit-ledger.mjs?read=grown-other");
const INSTANCES = { whole, grown, other };
const seams = (order = null, maxGrowths = undefined) => {
  whole.__passagesForTest({ grow: false, order });
  grown.__passagesForTest({ grow: true, order, maxGrowths });
  other.__passagesForTest({ grow: true, order, maxGrowths });
};
seams();

const store = await startStore({ db: "passages_what_is_new", own: true });
const ENV = Object.freeze({ WORLD2_PG: "1", WORLD2_PG_URL: store.url("office_api") });
const { default: pg } = await import("pg");

// The frozen era the served ledger is derived over: two invented passages.
const REPO = tempDir("passages-what-is-new-");
mkdirSync(join(REPO, "WORLD"), { recursive: true });
writeFileSync(join(REPO, whole.LEDGER_FROZEN),
  "# the frozen era (invented)\n\n- 2026-08-01T00:00:00.000Z · inv-r00 · enters inv-h0/hall · at 100.0000 · word neutral\n- 2026-08-01T00:10:00.000Z · inv-r00 · exits inv-h0/hall · at 100.0100\n");

// ── the record, and everything asked of it ──────────────────────────────────

let pool, owner, api1, api2, api3;
const seen = [];          // every statement the office's passage read sent: { who, text, rows }
let who = "-";
let refuse = null;        // a statement the record will not answer (a test sets it)
let pause = null;         // a statement whose answer is kept back until a test lets it go (`pauseAfter`, below)
const counted = (p) => ({ async query(text, params) {
  const flat = String(text).replace(/\s+/g, " ").trim();
  if (refuse?.test(flat)) throw new Error("the record does not answer this here");
  const r = await p.query(text, params);
  seen.push({ who, text: flat, rows: r.rows.length });
  if (pause?.on.test(flat)) { const held = pause; pause = null; held.reached.resolve(); await held.release.promise; }
  return r;
} });
async function connectAll() {
  pool = new pg.Pool({ connectionString: store.url("office_api"), max: 2 });
  pool.on("error", () => {});
  __setPoolForTest(counted(pool));
  owner = await store.connect("world2_owner");
  api1 = await store.connect("office_api");
  api2 = await store.connect("office_api");
  api3 = await store.connect("office_api");
}
async function closeAll() {
  __setPoolForTest(null);
  for (const c of [owner, api1, api2, api3]) await c?.end().catch(() => {});
  await pool?.end().catch(() => {});
}
await connectAll();
after(async () => { await closeAll(); await store.stop(); });

const IS_ROWS = /^SELECT id, at, crossing, actor, action, payload FROM acts/;
const IS_MARK = /^SELECT max\(id\) AS hw, count\(\*\) AS n FROM acts/;
const IS_NEW_ROWS = /^SELECT id, at, crossing, actor, action, payload FROM acts .* AND acts\.id > \$2/;
const IS_PROOF = /^SELECT max\(id\) AS hw, count\(\*\) AS n, sum\(id\) AS total/;

// A look held BETWEEN two of its statements, with no clock in it: the record's answer to the first statement that
// matches is kept back until the test lets it go (`pause`, read by the counted pool above). `reached` settles when the
// look is parked there.
const deferred = () => { let resolve; const promise = new Promise((ok) => { resolve = ok; }); return { promise, resolve }; };
function pauseAfter(on) { pause = { on, reached: deferred(), release: deferred() }; return pause; }
/** Start a look on the grown instance and park it after the statement `on`; `go()` lets it finish and answers what it answered. */
async function parkedLook(on) {
  const held = pauseAfter(on);
  who = "grown:parked";
  const answer = grown.livePassageRows({ env: ENV });
  await held.reached.promise;
  return { go: async () => { held.release.resolve(); const got = await answer; return { got, last: grown.__lastPassageRead() }; } };
}
const fetched = (asked) => asked.filter((q) => IS_ROWS.test(q.text)).reduce((n, q) => n + q.rows, 0);

/** One look through one instance: its answer, what it asked the record, and which arm answered. */
async function look(name) {
  const mod = INSTANCES[name];
  who = name;
  const from = seen.length;
  const got = await mod.livePassageRows({ env: ENV });
  return { got, asked: seen.slice(from), last: mod.__lastPassageRead() };
}

/** The record's own rows by a third road: the owner's plain SELECT, in id order. */
async function truth() {
  const { rows } = await owner.query(
    "SELECT id, payload FROM acts WHERE action = ANY($1) AND payload->>'_ledger' IS NULL ORDER BY id", [live.PASSAGE_ACTIONS]);
  return rows.map((r) => ({ seq: Number(r.id), payload: r.payload }));
}

/** The vendored grammar's parse of a served ledger, in the shape the engine's parse answers (`{ acts }`): one parser, so the
 *  office's kept parse (`parsedLedger`) is keyed on it as the callers' engine parse is. */
function parseLedger(text) {
  const acts = [];
  for (const line of String(text).split("\n").filter((l) => l.startsWith("- "))) {
    const m = line.match(live.ENTER_EXIT_RE);
    if (!m) continue;
    acts.push({ iso: m[1], handle: m[2], act: m[3], mark: m[4], at: +m[5], word: m[6] ?? (m[3] === "enters" ? live.DEFAULT_ENTRY_WORD : null) });
  }
  return { acts };
}

/** Every answer the callers derive from the kept set: the lines, the served ledger, its parse read through the rename lens
 *  (`parsedLedger`, as `occupancyNowAll` reads it), and the occupancy folded from that. */
async function derivedOf(name, rows) {
  const mod = INSTANCES[name];
  who = `${name}:derived`;
  const served = await mod.servedEnterExitLedger(REPO, { env: ENV });
  const named = mod.parsedLedger(parseLedger, served.ledger).acts;
  const occ = live.occupancyAt(named);
  return {
    lines: mod.journalLinesIn(rows), served, unparsed: served.acts - named.length, passages: named.length, named,
    inside: [...occ].sort((a, b) => (a[0] < b[0] ? -1 : 1)),
    occupants: [...live.occupantsOf(occ)].sort((a, b) => (a[0] < b[0] ? -1 : 1)),
  };
}

/** Both paths look; their answers and every derived answer are deep-equal. With the record's own order, both are the record's rows too. */
async function bothAgree(label, { idOrder = true } = {}) {
  const a = await look("whole");
  const b = await look("grown");
  assert.equal(a.got.unread, null, `${label}: the whole re-read could not read the record (${a.got.unread})`);
  assert.deepEqual(b.got, a.got, `${label}: the grown set is not what the whole re-read gives (the grown read answered "${b.last?.how}": ${b.last?.why})`);
  if (idOrder) assert.deepEqual(a.got.rows, await truth(), `${label}: the whole re-read is not the record's own rows`);
  const da = await derivedOf("whole", a.got.rows), db = await derivedOf("grown", b.got.rows);
  assert.deepEqual(db, da, `${label}: an answer derived from the grown set differs`);
  assert.equal(da.unparsed, 0, `${label}: a fixture line does not parse, so the occupancy compared is not the whole record's`);
  return { a, b, derived: da };
}

async function fresh() {
  // a test that failed inside a transaction leaves it open, and the TRUNCATE below would wait on its lock for ever
  for (const c of [api1, api2, api3, owner]) await c.query("ROLLBACK");
  pause = null;
  await owner.query("TRUNCATE acts RESTART IDENTITY CASCADE");
  for (const m of Object.values(INSTANCES)) m.__forgetPassages();
}

// ── invented passages, in the pen's own shape ───────────────────────────────

const T0 = Date.UTC(2026, 9, 1, 12);
const HANDLES = Array.from({ length: 12 }, (_, i) => `inv-r${String(i).padStart(2, "0")}`);
const MARKS = Array.from({ length: 9 }, (_, i) => `inv-h${i % 3}/room-${Math.floor(i / 3)}`);
let tick = 0;

/** One passage act as `crossing-exec.mjs` hands it to `acts`: the action, and `payload.ledger` + `payload.lines` verbatim (one line per mark crossed). */
async function put(c, { handle = HANDLES[0], act = "enter", marks = [MARKS[0]], at = null, word = "neutral" } = {}) {
  tick += 1;
  const ms = at ?? T0 + tick * 1000;
  const ferry = (220 + tick / 10000).toFixed(4);
  const verb = act === "enter" ? "enters" : "exits";
  const lines = marks.map((m) => `- ${new Date(ms).toISOString()} · ${handle} · ${verb} ${m} · ferry ${ferry}${act === "enter" ? ` · word ${word}` : ""}`);
  const { rows } = await c.query(
    "INSERT INTO acts (at, crossing, actor, action, object, class, payload) VALUES ($1, $2, $3, $4, $5, 'frame', $6) RETURNING id",
    [new Date(ms), ferry, handle, act, marks[marks.length - 1], JSON.stringify({ ledger: whole.LEDGER_NEW, lines, summary: `${handle} ${verb} ${marks.join(", ")}` })]);
  return Number(rows[0].id);
}
/** A row the passage read must never return: another act, or a founding-era passage (`_ledger`). */
async function putOther(c, founding) {
  tick += 1;
  const payload = founding
    ? { _ledger: true, iso: new Date(T0).toISOString(), handle: HANDLES[1], act: "enters", mark: MARKS[1], at: 150, word: "neutral", line: "- founding" }
    : { text: "an invented say" };
  await c.query("INSERT INTO acts (at, crossing, actor, action, class, payload) VALUES ($1, 220, $2, $3, 'frame', $4)",
    [new Date(T0 + tick * 1000), HANDLES[1], founding ? "legacy:enter" : "say", JSON.stringify(payload)]);
}
/** Delete rows as the owner with the append-only trigger off: what a migration or a restore that does not respect it would do. */
/** Rewrite one row's payload in place, as the owner with the trigger off. */
async function rewriteAsOwner(id, payload) {
  await owner.query("BEGIN");
  try {
    await owner.query("ALTER TABLE acts DISABLE TRIGGER acts_append_only");
    const { rowCount } = await owner.query("UPDATE acts SET payload = $2 WHERE id = $1", [id, JSON.stringify(payload)]);
    await owner.query("ALTER TABLE acts ENABLE TRIGGER acts_append_only");
    await owner.query("COMMIT");
    return rowCount;
  } catch (e) { await owner.query("ROLLBACK"); throw e; }
}
async function deleteAsOwner(ids) {
  await owner.query("BEGIN");
  try {
    await owner.query("ALTER TABLE acts DISABLE TRIGGER acts_append_only");
    const { rowCount } = await owner.query("DELETE FROM acts WHERE id = ANY($1)", [ids]);
    await owner.query("ALTER TABLE acts ENABLE TRIGGER acts_append_only");
    await owner.query("COMMIT");
    return rowCount;
  } catch (e) { await owner.query("ROLLBACK"); throw e; }
}

// A seeded generator, so a red names a sequence anyone can replay.
function mulberry32(a) {
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ── the differential ────────────────────────────────────────────────────────

test("THE DIFFERENTIAL: over a long random run of enters and exits, the grown set and every answer derived from it are the whole re-read's, after every step", async (t) => {
  await fresh();
  const SEED = 20261211;
  const rnd = mulberry32(SEED);
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const upTo = (n) => 1 + Math.floor(rnd() * n);
  const within = new Map(HANDLES.map((h) => [h, []]));   // a model of who is in what, only to make the exits plausible
  const passage = () => {
    const handle = pick(HANDLES);
    const stack = within.get(handle);
    if (stack.length && rnd() < 0.35) { const mark = pick(stack); stack.length = stack.indexOf(mark); return { handle, act: "exit", marks: [mark] }; }
    const marks = [...new Set(Array.from({ length: rnd() < 0.3 ? upTo(3) : 1 }, () => pick(MARKS)))];   // a chained enter: one act, one line per mark
    for (const m of marks) if (!stack.includes(m)) stack.push(m);
    return { handle, act: "enter", marks, word: rnd() < 0.08 ? "opposed" : pick(["neutral", "welcomed"]) };
  };
  const tally = { kept: 0, grown: 0, whole: 0 };
  const whys = new Map();
  const cost = { whole: 0, grown: 0 };
  const step = async (label) => {
    const { a, b } = await bothAgree(`seed ${SEED}, ${label}`);
    tally[b.last.how] += 1;
    if (b.last.how === "whole") whys.set(b.last.why, (whys.get(b.last.why) ?? 0) + 1);
    cost.whole += fetched(a.asked); cost.grown += fetched(b.asked);
  };
  await step("an empty record");
  const STEPS = 320;
  for (let i = 0; i < STEPS; i++) {
    const roll = rnd();
    const label = (kind) => `step ${i} (${kind})`;
    if (roll < 0.40) { await put(api1, passage()); await step(label("one passage")); }
    else if (roll < 0.55) {
      // a burst between two looks: in one transaction, or one statement after another
      const n = 1 + upTo(11), together = rnd() < 0.5;
      if (together) await api1.query("BEGIN");
      for (let k = 0; k < n; k++) await put(api1, passage());
      if (together) await api1.query("COMMIT");
      await step(label(`a burst of ${n}`));
    } else if (roll < 0.65) {
      // the same instant, to the millisecond, on several rows
      const at = T0 + (tick + 1) * 1000;
      for (let k = 0, n = 1 + upTo(3); k < n; k++) await put(api1, { ...passage(), at });
      await step(label("one instant on several rows"));
    } else if (roll < 0.72) {
      // an instant earlier than rows already kept (a held act released late, a clock set back)
      await put(api1, { ...passage(), at: T0 - upTo(5000) * 1000 });
      await step(label("an instant before the kept tail"));
    } else if (roll < 0.80) {
      // rows the passage read never returns: they move ids and nothing else
      for (let k = 0, n = upTo(4); k < n; k++) await putOther(api1, rnd() < 0.5);
      if (rnd() < 0.5) await put(api1, passage());
      await step(label("other acts and founding-era rows"));
    } else if (roll < 0.86) { await step(label("nothing new")); await step(label("nothing new, again")); }
    else if (roll < 0.90) {
      // an id drawn and never committed
      await api2.query("BEGIN"); await put(api2, passage()); await api2.query("ROLLBACK");
      if (rnd() < 0.6) await put(api1, passage());
      await step(label("a rolled-back passage"));
    } else {
      // a late commit: api2 draws the LOWER id and holds it open while higher ids commit and are read
      await api2.query("BEGIN");
      await put(api2, passage());
      for (let k = 0, n = upTo(3); k < n; k++) await put(api1, passage());
      await step(label("higher ids committed over an open transaction"));
      if (rnd() < 0.5) await put(api1, passage());        // sometimes a new row lands with it, so the head moves too
      await api2.query("COMMIT");
      if (rnd() < 0.3) await put(api1, passage());
      await step(label("the lower id commits"));
    }
  }
  const total = tally.kept + tally.grown + tally.whole;
  t.diagnostic(`seed ${SEED}: ${total} looks compared; the grown path answered kept ${tally.kept}, grown ${tally.grown}, whole ${tally.whole}; rows fetched: whole path ${cost.whole}, grown path ${cost.grown}`);
  for (const [why, n] of whys) t.diagnostic(`  whole re-read x${n}: ${why}`);
  // THE CONTROL: the comparison is not two whole re-reads agreeing with each other.
  assert.ok(tally.grown >= 150, `the grown path grew its set only ${tally.grown} times in ${total} looks: the differential is not exercising it`);
  assert.ok(tally.whole >= 10, `the grown path fell back only ${tally.whole} times: the late commits in this run are not reaching it`);
  assert.ok([...whys.keys()].some((w) => /late commit/.test(w)), "no fallback in this run names a late commit");
  assert.ok(cost.grown * 5 < cost.whole, `the grown path fetched ${cost.grown} rows against the whole path's ${cost.whole}`);
});

// ── a late commit, made for real ────────────────────────────────────────────

test("a late commit: the lower id becomes visible after the higher one was read, and is in the next answer, in its place", async () => {
  await fresh();
  for (let k = 0; k < 5; k++) await put(api1, { handle: HANDLES[k], marks: [MARKS[k]] });
  await bothAgree("five passages kept");

  await api2.query("BEGIN");
  const low = await put(api2, { handle: HANDLES[6], marks: [MARKS[6]] });      // drawn first, held open
  const high = await put(api1, { handle: HANDLES[7], marks: [MARKS[7]] });     // drawn second, committed first
  assert.ok(low < high, "the open transaction holds the lower id");
  let r = await bothAgree("the higher id is committed and read");
  assert.equal(r.b.last.how, "grown", "the higher id alone is a suffix, and is fetched as one");
  assert.deepEqual(r.b.got.rows.map((x) => x.seq).slice(-2), [low - 1, high], "the lower id is not visible yet");

  await api2.query("COMMIT");
  r = await bothAgree("the lower id commits");
  assert.deepEqual(r.b.got.rows.map((x) => x.seq).slice(-3), [low - 1, low, high], "the late commit is missing from the grown set, or out of its place");
  assert.equal(r.b.last.how, "whole", "a late commit cannot be appended: the set is read again");
  assert.match(r.b.last.why, /^a late commit: the count grew and the head did not move/);
});

test("a late commit beside a new row: the head moves, the suffix looks whole, and only the count says a row is unaccounted for", async () => {
  await fresh();
  for (let k = 0; k < 5; k++) await put(api1, { handle: HANDLES[k], marks: [MARKS[k]] });
  await bothAgree("five passages kept");
  await api2.query("BEGIN");
  const low = await put(api2, { handle: HANDLES[6], marks: [MARKS[6]] });
  const high = await put(api1, { handle: HANDLES[7], marks: [MARKS[7]] });
  let r = await bothAgree("the higher id is read while the lower is open");
  assert.equal(r.b.last.how, "grown");

  await api2.query("COMMIT");                                                   // the lower id appears ...
  const newer = await put(api1, { handle: HANDLES[8], marks: [MARKS[8]] });    // ... and a new row lands before the next look
  r = await bothAgree("the lower id commits beside a new row");
  assert.deepEqual(r.b.got.rows.map((x) => x.seq).slice(-3), [low, high, newer],
    "the late commit is missing: reading `id > kept head` alone would never see it again");
  assert.equal(r.b.last.how, "whole");
  assert.match(r.b.last.why, /^the count does not add up/, "the count is the tell: it grew by two and one row came back past the head");
  // and the set that follows is grown from the right place
  await put(api1, { handle: HANDLES[9], marks: [MARKS[0]] });
  r = await bothAgree("one more passage after the fallback");
  assert.equal(r.b.last.how, "grown");
  assert.equal(fetched(r.b.asked), 1);
});

// ── a row gone ──────────────────────────────────────────────────────────────

test("a row gone: a kept row deleted behind the trigger's back is gone from the next answer", async () => {
  await fresh();
  const ids = [];
  for (let k = 0; k < 6; k++) ids.push(await put(api1, { handle: HANDLES[k], marks: [MARKS[k]] }));
  await bothAgree("six passages kept");
  // THE CONTROL: the trigger is live, so the delete below really is a bypass.
  await assert.rejects(owner.query("DELETE FROM acts WHERE id = $1", [ids[2]]), /append-only|append only|cannot|not allowed|forbid/i);

  assert.equal(await deleteAsOwner([ids[2]]), 1);
  let r = await bothAgree("one kept row deleted");
  assert.deepEqual(r.b.got.rows.map((x) => x.seq), ids.filter((id) => id !== ids[2]), "the deleted row is still in the grown set");
  assert.equal(r.b.last.how, "whole");
  assert.match(r.b.last.why, /^a row gone: the count fell/);

  // gone, with new rows beside it: the count still grows, and does not add up
  assert.equal(await deleteAsOwner([ids[4]]), 1);
  const a = await put(api1, { handle: HANDLES[7], marks: [MARKS[7]] });
  const b = await put(api1, { handle: HANDLES[8], marks: [MARKS[8]] });
  r = await bothAgree("a kept row deleted beside two new ones");
  assert.deepEqual(r.b.got.rows.map((x) => x.seq), [...ids.filter((id) => id !== ids[2] && id !== ids[4]), a, b]);
  assert.equal(r.b.last.how, "whole");
  assert.match(r.b.last.why, /^the count does not add up/);
});

test("a row gone beside a late commit and a new row: the count adds up, and the ids' sum does not", async () => {
  await fresh();
  const ids = [];
  for (let k = 0; k < 6; k++) ids.push(await put(api1, { handle: HANDLES[k], marks: [MARKS[k]] }));
  await bothAgree("six passages kept");
  await api2.query("BEGIN");
  const low = await put(api2, { handle: HANDLES[6], marks: [MARKS[6]] });
  const high = await put(api1, { handle: HANDLES[7], marks: [MARKS[7]] });
  let r = await bothAgree("kept, with a lower id still open");
  assert.equal(r.b.last.how, "grown");

  // (the commit comes first only because turning the trigger off waits on the open transaction's lock; nothing looks in between)
  await api2.query("COMMIT");                                                   // one row appears below the kept head ...
  assert.equal(await deleteAsOwner([ids[1]]), 1);                               // ... one kept row goes ...
  const newer = await put(api1, { handle: HANDLES[8], marks: [MARKS[8]] });    // ... and one lands past it
  r = await bothAgree("a delete, a late commit and a new row between two looks");
  assert.deepEqual(r.b.got.rows.map((x) => x.seq), [...ids.filter((id) => id !== ids[1]), low, high, newer]);
  assert.equal(r.b.last.how, "whole");
  assert.match(r.b.last.why, /^the ids' sum does not add up/, "one gone and one late leave the count right; the ids no longer add up");
});

// ── ordering ────────────────────────────────────────────────────────────────

test("an earlier instant: the record's own order is by id, so a row dated before the kept tail is still a suffix", async () => {
  // THE PREMISE, checked rather than assumed: the passage order carries no instant (live-reads.mjs § PASSAGE_ORDER_KEYS,
  // narrowed on purpose in POS-154). If the keys are ever re-united with the departures', this is where it shows.
  assert.deepEqual(live.PASSAGE_ORDER_KEYS.map((k) => k.name), ["era", "id"]);
  await fresh();
  for (let k = 0; k < 4; k++) await put(api1, { handle: HANDLES[k], marks: [MARKS[k]] });
  await bothAgree("four passages kept");
  const early = await put(api1, { handle: HANDLES[5], marks: [MARKS[5]], at: T0 - 86_400_000 });
  const r = await bothAgree("a passage dated a day before the kept tail");
  assert.equal(r.b.got.rows.at(-1).seq, early, "by id, the early-dated row is last");
  assert.equal(r.b.last.how, "grown");
});

test("an earlier instant, under an order that carries it: the new row sorts before kept rows, so nothing is appended", async () => {
  // The same read under the departures' keys (era, instant, id), through the seam: what this read would have to do the
  // day its order takes the instant. The whole re-read puts the early row first; an append would put it last.
  const byInstant = { sql: live.DEPARTURE_ORDER_SQL, keys: live.DEPARTURE_ORDER_KEYS };
  try {
    seams(byInstant);
    await fresh();
    const ids = [];
    for (let k = 0; k < 4; k++) ids.push(await put(api1, { handle: HANDLES[k], marks: [MARKS[k]] }));
    await bothAgree("four passages kept", { idOrder: false });

    const later = await put(api1, { handle: HANDLES[4], marks: [MARKS[4]] });
    let r = await bothAgree("a later instant", { idOrder: false });
    assert.equal(r.b.last.how, "grown", "a row that sorts after the kept tail is appended");

    const early = await put(api1, { handle: HANDLES[5], marks: [MARKS[5]], at: T0 - 86_400_000 });
    r = await bothAgree("an instant a day before every kept row", { idOrder: false });
    assert.deepEqual(r.a.got.rows.map((x) => x.seq), [early, ...ids, later], "the control: under this order the whole re-read puts the early row first");
    assert.deepEqual(r.b.got.rows.map((x) => x.seq), [early, ...ids, later], "the early row was appended after rows it sorts before");
    assert.equal(r.b.last.how, "whole");
    assert.match(r.b.last.why, /^the order: a new row sorts before the kept tail/);
  } finally { seams(); for (const m of Object.values(INSTANCES)) m.__forgetPassages(); }
});

// ── what it costs ───────────────────────────────────────────────────────────

test("nothing new: one statement, the mark, and no row fetched", async () => {
  await fresh();
  for (let k = 0; k < 8; k++) await put(api1, { handle: HANDLES[k], marks: [MARKS[k]] });
  await bothAgree("eight passages kept");
  for (const name of ["grown", "whole"]) {
    const { got, asked, last } = await look(name);
    assert.equal(got.rows.length, 8);
    assert.equal(asked.length, 1, `${name}: ${asked.length} statements for a look with nothing new: ${asked.map((q) => q.text.slice(0, 60)).join(" / ")}`);
    assert.match(asked[0].text, IS_MARK, "and it is the mark");
    assert.equal(fetched(asked), 0);
    assert.equal(last.how, "kept");
  }
});

test("WHAT IT SAVES: with 3,000 passages kept and one landing between looks, the look fetches one row, not all of them", async (t) => {
  await fresh();
  const KEPT = 3000;
  await owner.query(
    `INSERT INTO acts (at, crossing, actor, action, object, class, payload)
     SELECT to_timestamp($2::double precision + g), 210 + g / 10000.0, 'inv-r' || lpad((g % 40)::text, 2, '0'),
            CASE WHEN g % 3 = 0 THEN 'exit' ELSE 'enter' END, 'inv-h' || (g % 9) || '/room-' || (g % 5), 'frame',
            jsonb_build_object('ledger', $3::text, 'lines', jsonb_build_array(
              '- ' || to_char(to_timestamp($2::double precision + g) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS".000Z"') || ' · inv-r' || lpad((g % 40)::text, 2, '0')
              || CASE WHEN g % 3 = 0 THEN ' · exits ' ELSE ' · enters ' END || 'inv-h' || (g % 9) || '/room-' || (g % 5)
              || ' · ferry ' || to_char(210 + g / 10000.0, 'FM999.0000') || CASE WHEN g % 3 = 0 THEN '' ELSE ' · word neutral' END))
       FROM generate_series(1, $1::int) g`, [KEPT, T0 / 1000 - 400_000, whole.LEDGER_NEW]);
  const first = await bothAgree("3,000 passages, first read");
  assert.equal(first.a.got.rows.length, KEPT);
  assert.equal(fetched(first.a.asked), KEPT, "the first read is the whole set on both paths");
  assert.equal(fetched(first.b.asked), KEPT);
  assert.equal(first.derived.passages, KEPT + 2, "every seeded line parses (with the frozen era's two)");

  const LOOKS = 12;
  const before = [], afterward = [], statements = { whole: new Set(), grown: new Set() };
  for (let i = 1; i <= LOOKS; i++) {
    await put(api1, { handle: HANDLES[i % 12], marks: [MARKS[i % 9]] });
    const { a, b } = await bothAgree(`look ${i} with one new passage`);
    before.push(fetched(a.asked)); afterward.push(fetched(b.asked));
    statements.whole.add(a.asked.length); statements.grown.add(b.asked.length);
    assert.equal(b.last.how, "grown");
  }
  assert.deepEqual(before, Array.from({ length: LOOKS }, (_, i) => KEPT + i + 1), "before: every look re-reads every passage");
  assert.deepEqual(afterward, Array.from({ length: LOOKS }, () => 1), "after: every look reads the one new passage");
  assert.deepEqual([[...statements.whole], [...statements.grown]], [[2], [3]], "before: the mark and the whole set; after: the mark, the new rows, and the proof");
  t.diagnostic(`rows fetched per look with ${KEPT} kept and one new passage between looks: before ${before[0]}..${before.at(-1)} (2 statements), after 1 (3 statements)`);
});

// ── instances, and stores ───────────────────────────────────────────────────

test("two instances of the module keep their own sets: one growing does not move the other", async () => {
  await fresh();
  for (let k = 0; k < 3; k++) await put(api1, { handle: HANDLES[k], marks: [MARKS[k]] });
  await bothAgree("three passages kept");                          // `grown` holds three; `other` has not looked yet
  await put(api1, { handle: HANDLES[3], marks: [MARKS[3]] });
  let o = await look("other");
  assert.equal(o.last.how, "whole", "an instance that has kept nothing reads the whole set, whatever another instance holds");
  assert.equal(fetched(o.asked), 4);
  let r = await bothAgree("the first instance looks after the second");
  assert.equal(r.b.last.how, "grown");
  assert.equal(fetched(r.b.asked), 1, "the first instance still had its own three, and fetched its own one");
  assert.deepEqual(o.got, r.a.got);

  await put(api1, { handle: HANDLES[4], marks: [MARKS[4]] });
  await put(api1, { handle: HANDLES[5], marks: [MARKS[5]] });
  o = await look("other");
  assert.equal(o.last.how, "grown");
  assert.equal(fetched(o.asked), 2, "the second instance grows from its own head");
  r = await bothAgree("both instances, two passages later");
  assert.equal(fetched(r.b.asked), 2);
  assert.deepEqual(o.got, r.a.got);
  assert.notEqual(o.got.rows, r.b.got.rows, "two instances handed back one array");
});

test("looks that overlap in one instance: each answers a set the record really held, and the set kept afterwards still grows right", async () => {
  // The act doors can ask while another ask is in flight (two connections on the ACTS pool). Each overlapping read
  // starts from the set kept when it began and proves its own rows; whichever finishes last is the one kept.
  await fresh();
  for (let k = 0; k < 5; k++) await put(api1, { handle: HANDLES[k], marks: [MARKS[k]] });
  await bothAgree("five passages kept");
  await put(api1, { handle: HANDLES[5], marks: [MARKS[5]] });
  const six = await truth();
  who = "grown:overlap";
  const early = Array.from({ length: 4 }, () => grown.livePassageRows({ env: ENV }));
  await put(api1, { handle: HANDLES[6], marks: [MARKS[6]] });      // lands while those four are in flight
  const seven = await truth();
  const late = Array.from({ length: 4 }, () => grown.livePassageRows({ env: ENV }));
  for (const got of await Promise.all(early)) {
    assert.equal(got.unread, null);
    assert.ok([six, seven].some((set) => { try { assert.deepEqual(got.rows, set); return true; } catch { return false; } }),
      `an overlapping look answered ${got.rows.length} rows that are neither the six before the passage nor the seven after`);
  }
  for (const got of await Promise.all(late)) assert.deepEqual(got.rows, seven, "a look begun after the passage landed did not see it");
  await put(api1, { handle: HANDLES[7], marks: [MARKS[7]] });
  const r = await bothAgree("one more passage after the overlap");
  assert.equal(r.b.got.rows.length, 8);
});

test("an older look that finishes after a newer one stores nothing over it: the kept set never goes backwards", async () => {
  await fresh();
  for (let k = 0; k < 5; k++) await put(api1, { handle: HANDLES[k], marks: [MARKS[k]] });
  await bothAgree("five passages kept");
  await put(api1, { handle: HANDLES[5], marks: [MARKS[5]] });
  const older = await parkedLook(IS_PROOF);                        // it has fetched the sixth row and proved it, and has stored nothing yet
  await put(api1, { handle: HANDLES[6], marks: [MARKS[6]] });
  const newer = await look("grown");                               // begins from the same five, fetches two, and finishes first
  assert.equal(newer.last.how, "grown");
  assert.equal(newer.got.rows.length, 7);
  const old = await older.go();
  assert.equal(old.got.rows.length, 6, "the older look answers its own proved set");
  // THE TELL: with nothing new, the kept set is the newer look's seven, so the mark is its key and nothing is fetched.
  const quiet = await look("grown");
  assert.equal(quiet.last.how, "kept", "the older look stored its six rows over the newer look's seven");
  assert.equal(quiet.asked.length, 1);
  assert.deepEqual(quiet.got.rows, await truth());
});

test("a commit landing BETWEEN a look's statements: after the mark, after the new rows, after the proof", async () => {
  await fresh();
  for (let k = 0; k < 5; k++) await put(api1, { handle: HANDLES[k], marks: [MARKS[k]] });
  await bothAgree("five passages kept");

  // after the mark, before the new rows are fetched: the fetch sees it, and the proof accounts for both
  await put(api1, { handle: HANDLES[5], marks: [MARKS[5]] });
  let parked = await parkedLook(IS_MARK);
  await put(api1, { handle: HANDLES[6], marks: [MARKS[6]] });
  let r = await parked.go();
  assert.deepEqual(r.got.rows, await truth(), "a passage landing after the mark is missing or misplaced");
  assert.equal(r.got.rows.length, 7);
  assert.equal(r.last.how, "grown");

  // after the new rows, before the proof: the proof counts a row the fetch did not return, so nothing is grown
  await put(api1, { handle: HANDLES[7], marks: [MARKS[7]] });
  parked = await parkedLook(IS_NEW_ROWS);
  await put(api1, { handle: HANDLES[8], marks: [MARKS[8]] });
  r = await parked.go();
  assert.deepEqual(r.got.rows, await truth(), "a passage landing between the new rows and their proof is missing");
  assert.equal(r.got.rows.length, 9);
  assert.equal(r.last.how, "whole");
  assert.match(r.last.why, /^the count does not add up/);

  // after the proof: the look answers the set its proof proved, and the next look fetches the one that landed
  await put(api1, { handle: HANDLES[9], marks: [MARKS[0]] });
  parked = await parkedLook(IS_PROOF);
  const proved = await truth();
  await put(api1, { handle: HANDLES[10], marks: [MARKS[1]] });
  r = await parked.go();
  assert.deepEqual(r.got.rows, proved, "the look did not answer the set its proof proved");
  assert.equal(r.last.how, "grown");
  const next = await bothAgree("the look after");
  assert.equal(next.b.got.rows.length, 11);
  assert.equal(next.b.last.how, "grown");
  assert.equal(fetched(next.b.asked), 1);
});

test("the proof's head: rows gone and a late commit cancel in count and sum while a row lands after the fetch, and only the head says so", async () => {
  await fresh();
  const a = await put(api1, { handle: HANDLES[0], marks: [MARKS[0]] });
  const b = await put(api1, { handle: HANDLES[1], marks: [MARKS[1]] });
  await api2.query("BEGIN");
  const late = await put(api2, { handle: HANDLES[2], marks: [MARKS[2]] });                     // held open
  const kept = [];
  for (let k = 3; k < 7; k++) kept.push(await put(api1, { handle: HANDLES[k], marks: [MARKS[k]] }));
  await bothAgree("six kept, one lower id open");
  const fetchedRow = await put(api1, { handle: HANDLES[7], marks: [MARKS[7]] });
  const parked = await parkedLook(IS_NEW_ROWS);                                                 // the one new row is fetched; the proof is not yet asked
  await api2.query("COMMIT");                                                                   // the late commit appears ...
  const gone = [kept[1], kept[3]];
  assert.equal(await deleteAsOwner(gone), 2);                                                   // ... two kept rows go ...
  const landed = await put(api1, { handle: HANDLES[8], marks: [MARKS[8]] });                    // ... and a newer row lands
  assert.equal(gone[0] + gone[1], late + landed, "the fixture: what went and what came add up to the same ids' sum, and the count is kept + fetched");
  const r = await parked.go();
  assert.deepEqual(r.got.rows.map((x) => x.seq), [a, b, late, kept[0], kept[2], fetchedRow, landed]);
  assert.deepEqual(r.got.rows, await truth());
  assert.equal(r.last.how, "whole");
  assert.match(r.last.why, /^the head is not the new rows' head/);
});

// ── what growing cannot see, and the bound on it ────────────────────────────

test("a kept row rewritten in place: the grown set serves the old row for at most the bound's growths, then reads whole; any whole read starts the count again", async () => {
  const BOUND = 3;
  try {
    seams(null, BOUND);
    await fresh();
    const ids = [];
    for (let k = 0; k < 6; k++) ids.push(await put(api1, { handle: HANDLES[k], marks: [MARKS[k]] }));
    const first = await bothAgree("six passages kept");
    const was = first.b.got.rows[2].payload;
    const now = { ...was, lines: [was.lines[0].replace(MARKS[2], MARKS[8])], summary: "rewritten behind the trigger" };
    assert.notDeepEqual(now, was);
    assert.equal(await rewriteAsOwner(ids[2], now), 1);

    // THE BOUNDED WRONG ANSWER, stated: for BOUND changed looks the grown set still holds the old row. The whole path
    // re-reads at each passage and serves the new one (the control that the rewrite is really in the record).
    for (let i = 1; i <= BOUND; i++) {
      await put(api1, { handle: HANDLES[6], marks: [MARKS[i]] });
      const a = await look("whole"), b = await look("grown");
      assert.deepEqual(a.got.rows, await truth());
      assert.deepEqual(a.got.rows[2].payload, now);
      assert.equal(b.last.how, "grown", `growth ${i} of ${BOUND}`);
      assert.deepEqual(b.got.rows[2].payload, was, "the grown set read a kept row again (then this bound has nothing to bound)");
    }
    await put(api1, { handle: HANDLES[7], marks: [MARKS[0]] });
    let r = await bothAgree(`the changed look after ${BOUND} growths`);
    assert.equal(r.b.last.how, "whole", "the rewritten row is still served after the bound");
    assert.match(r.b.last.why, new RegExp(`^the kept rows have been grown ${BOUND} times in a row`));
    assert.deepEqual(r.b.got.rows[2].payload, now);

    // the count starts again on a whole read: by the bound's own ...
    for (let i = 1; i <= BOUND - 1; i++) {
      await put(api1, { handle: HANDLES[8], marks: [MARKS[i]] });
      assert.equal((await bothAgree(`after the bound's whole read, growth ${i}`)).b.last.how, "grown");
    }
    // ... and by any other: a late commit's fallback, taken one growth short of the bound
    await api2.query("BEGIN");
    await put(api2, { handle: HANDLES[9], marks: [MARKS[0]] });
    await put(api1, { handle: HANDLES[10], marks: [MARKS[1]] });
    assert.equal((await bothAgree(`growth ${BOUND}, over an open lower id`)).b.last.how, "grown");
    await api2.query("COMMIT");
    r = await bothAgree("the lower id commits");
    assert.match(r.b.last.why, /^a late commit/);
    for (let i = 1; i <= BOUND; i++) {
      await put(api1, { handle: HANDLES[11], marks: [MARKS[i]] });
      assert.equal((await bothAgree(`after the fallback's whole read, growth ${i}`)).b.last.how, "grown", "a whole read for another reason did not start the count again");
    }
    await put(api1, { handle: HANDLES[0], marks: [MARKS[5]] });
    r = await bothAgree("and the bound again");
    assert.match(r.b.last.why, new RegExp(`^the kept rows have been grown ${BOUND} times in a row`));
  } finally { seams(); for (const m of Object.values(INSTANCES)) m.__forgetPassages(); }
});

test("the collision: rows gone and late commits that cancel in count, head and sum pass the proof, and are served for at most the bound's growths", async () => {
  // Built by the review. Kept 1..6 and 9; then 6 and 9 go, 7 and 8 commit late and 10 lands: the count is kept + 1, the
  // head is 10, and the ids' sum is kept + 10. Nothing in count, head and sum can tell, so the bound is what ends it.
  const BOUND = 2;
  try {
    seams(null, BOUND);
    await fresh();
    const ids = [];
    for (let k = 0; k < 6; k++) ids.push(await put(api1, { handle: HANDLES[k], marks: [MARKS[k]] }));
    await api2.query("BEGIN");
    const lateA = await put(api2, { handle: HANDLES[6], marks: [MARKS[6]] });
    await api3.query("BEGIN");
    const lateB = await put(api3, { handle: HANDLES[7], marks: [MARKS[7]] });
    const top = await put(api1, { handle: HANDLES[8], marks: [MARKS[8]] });
    await bothAgree("kept, with two lower ids open");
    await api2.query("COMMIT");
    await api3.query("COMMIT");
    assert.equal(await deleteAsOwner([ids[5], top]), 2);
    const landed = await put(api1, { handle: HANDLES[9], marks: [MARKS[0]] });
    assert.equal(ids[5] + top, lateA + lateB, "the fixture: the ids that went and the ids that came late have one sum");
    const right = [...ids.slice(0, 5), lateA, lateB, landed], wrong = [...ids, top, landed];

    let a = await look("whole"), b = await look("grown");
    assert.deepEqual(a.got.rows, await truth());
    assert.deepEqual(a.got.rows.map((x) => x.seq), right);
    assert.equal(b.last.how, "grown", "the proof told the collision apart (then this bound has nothing to bound)");
    assert.deepEqual(b.got.rows.map((x) => x.seq), wrong, "growth 1: the wrong set, as stated");
    const more = [];
    for (let i = 2; i <= BOUND; i++) {
      more.push(await put(api1, { handle: HANDLES[10], marks: [MARKS[i]] }));
      b = await look("grown");
      assert.equal(b.last.how, "grown");
      assert.deepEqual(b.got.rows.map((x) => x.seq), [...wrong, ...more], `growth ${i}: still the wrong set`);
    }
    more.push(await put(api1, { handle: HANDLES[11], marks: [MARKS[3]] }));
    const r = await bothAgree(`the changed look after ${BOUND} growths`);
    assert.deepEqual(r.b.got.rows.map((x) => x.seq), [...right, ...more], "the collision is still served after the bound");
    assert.equal(r.b.last.how, "whole");
    assert.match(r.b.last.why, new RegExp(`^the kept rows have been grown ${BOUND} times in a row`));
  } finally { seams(); for (const m of Object.values(INSTANCES)) m.__forgetPassages(); }
});

test("a record that cannot say which store it is: nothing is grown, and every moved mark is a whole re-read, as before", async () => {
  await fresh();
  refuse = /pg_postmaster_start_time/;
  try {
    for (let k = 0; k < 3; k++) await put(api1, { handle: HANDLES[k], marks: [MARKS[k]] });
    await bothAgree("three passages kept");
    await put(api1, { handle: HANDLES[3], marks: [MARKS[3]] });
    const r = await bothAgree("one more");
    assert.equal(r.b.last.how, "whole");
    assert.equal(fetched(r.b.asked), 4);
  } finally { refuse = null; }
});

test("the table rebuilt under the same ids (a restore): the kept rows are another table's, and none of them is served", async () => {
  await fresh();
  for (let k = 0; k < 5; k++) await put(api1, { handle: HANDLES[k], marks: [MARKS[k]] });
  const old = await bothAgree("five passages kept");
  // The record is emptied and refilled: ids 1..7 again, every row a different passage. Past the kept head are exactly
  // two rows, the count is the kept five plus two, and the ids add up. Only the store's own identity has changed.
  await owner.query("TRUNCATE acts RESTART IDENTITY CASCADE");
  for (let k = 0; k < 7; k++) await put(api1, { handle: HANDLES[11 - k], act: k % 2 ? "exit" : "enter", marks: [MARKS[8 - k]] });
  const r = await bothAgree("after the rebuild");
  assert.deepEqual(r.b.got.rows.map((x) => x.seq), [1, 2, 3, 4, 5, 6, 7]);
  assert.notDeepEqual(r.b.got.rows.slice(0, 5), old.b.got.rows, "the control: the rebuilt table's first five rows are not the old five");
  assert.equal(r.b.last.how, "whole");
  assert.match(r.b.last.why, /^another store at the same address/);
});

test("the server restarted (a reconnect): the kept set is not grown across it", async () => {
  await fresh();
  for (let k = 0; k < 4; k++) await put(api1, { handle: HANDLES[k], marks: [MARKS[k]] });
  await bothAgree("four passages kept");
  await closeAll();
  await store.pause();
  await store.resume();
  await connectAll();
  await put(api1, { handle: HANDLES[4], marks: [MARKS[4]] });
  const r = await bothAgree("one passage after the restart");
  assert.equal(r.b.got.rows.length, 5);
  assert.equal(r.b.last.how, "whole", "the same rows are there, and the read does not take that on trust");
  assert.match(r.b.last.why, /^another store at the same address/);
  await put(api1, { handle: HANDLES[5], marks: [MARKS[5]] });
  assert.equal((await bothAgree("and one more")).b.last.how, "grown", "after one whole read on the new server, the set grows again");
});

// ── what sits downstream of the rows (POS-2207: the served answer and the kept parse are newer than the reviewed branch) ──

const FROZEN_TEXT = "# the frozen era (invented)\n\n- 2026-08-01T00:00:00.000Z · inv-r00 · enters inv-h0/hall · at 100.0000 · word neutral\n- 2026-08-01T00:10:00.000Z · inv-r00 · exits inv-h0/hall · at 100.0100\n";

test("the frozen era rewritten under a grown set: the next look is derived from the new file, on both paths", async () => {
  await fresh();
  try {
    for (let k = 0; k < 4; k++) await put(api1, { handle: HANDLES[k], marks: [MARKS[k]] });
    await bothAgree("four passages kept");
    await put(api1, { handle: HANDLES[4], marks: [MARKS[4]] });
    assert.equal((await bothAgree("one passage grown")).b.last.how, "grown");
    const added = "- 2026-08-02T00:00:00.000Z · inv-r09 · enters inv-h2/hall · at 101.0000 · word welcomed";
    writeFileSync(join(REPO, whole.LEDGER_FROZEN), `${FROZEN_TEXT}${added}\n`);
    const r = await bothAgree("the frozen file rewritten, no new passage");
    assert.equal(r.b.last.how, "kept", "the rows are the kept ones: only the frozen input moved");
    assert.ok(r.derived.served.ledger.includes(added), "the served ledger is not derived from the rewritten frozen file");
    assert.equal(r.derived.served.derived.frozen_acts, 3);
    assert.ok(r.derived.inside.some(([h]) => h === "inv-r09"), "the frozen era's new entry is not in the occupancy folded from it");
  } finally { writeFileSync(join(REPO, whole.LEDGER_FROZEN), FROZEN_TEXT); }
});

test("a rename adopted under a grown set: every path hands the passages back under the name the resident holds now", async () => {
  await fresh();
  const OLD = HANDLES[2], NOW = "inv-renamed";
  try {
    for (let k = 0; k < 4; k++) await put(api1, { handle: HANDLES[k], marks: [MARKS[k]] });   // OLD enters MARKS[2]
    await bothAgree("four passages kept");
    await put(api1, { handle: HANDLES[4], marks: [MARKS[4]] });
    assert.equal((await bothAgree("one passage grown")).b.last.how, "grown");
    adoptLensFrom({ [OLD]: { renamed_to: NOW } });
    const r = await bothAgree("the rename adopted, no new passage");
    assert.equal(r.b.last.how, "kept");
    const handles = new Set(r.derived.named.map((a) => a.handle));
    assert.ok(handles.has(NOW) && !handles.has(OLD), `the parse is not read through the lens: ${[...handles].join(", ")}`);
    // the room entered under the old name is left under the new one, and that exit reaches the grown set
    await put(api1, { handle: NOW, act: "exit", marks: [MARKS[2]] });
    await put(api1, { handle: NOW, marks: [MARKS[5]] });
    const g = await bothAgree("an exit and an entry under the new name, grown");
    assert.equal(g.b.last.how, "grown");
    assert.deepEqual(g.derived.inside.find(([h]) => h === NOW)?.[1], [MARKS[5]], "one stack behind both names: the room entered under the old name is left under the new one");
    assert.equal(g.derived.inside.find(([h]) => h === OLD), undefined, "the old name still stands somewhere");
  } finally { __forgetLens(); }
});

test("a record that cannot be read: the answer says so on both paths, nothing is kept from it, and the next look is whole and right", async () => {
  await fresh();
  for (let k = 0; k < 3; k++) await put(api1, { handle: HANDLES[k], marks: [MARKS[k]] });
  await bothAgree("three passages kept");
  await put(api1, { handle: HANDLES[3], marks: [MARKS[3]] });
  refuse = /^SELECT id, at, crossing, actor, action, payload FROM acts/;
  try {
    for (const name of ["whole", "grown"]) {
      const a = await look(name);
      assert.deepEqual(a.got.rows, [], `${name}: an unread record handed back rows`);
      assert.match(a.got.unread ?? "", /could not be read/, `${name}: the unread record is not named`);
      const served = await INSTANCES[name].servedEnterExitLedger(REPO, { env: ENV });
      assert.equal(served.derived.incomplete, true, `${name}: the served answer does not say it is incomplete`);
    }
  } finally { refuse = null; }
  const r = await bothAgree("the record answers again");
  assert.equal(r.b.got.rows.length, 4);
  assert.equal(r.derived.served.derived.incomplete, undefined);
});
