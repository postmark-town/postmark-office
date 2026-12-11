// crossing-in-process.test.mjs — an enter or exit written in the office's own
// process is the child's write, field for field (src/crossing-pen.mjs, POS-1523).
//
// `WORLD_CROSSING_IN_PROCESS=1` moves the pen for an enter or exit out of the
// child under the town lock (src/crossing-exec.mjs) and into the office's own
// process. The flag is meant to change WHERE the row is written and nothing in
// it, so this file is a differential: the same payloads go down both roads,
// through the door's own `crossingDeps().record`, each road onto a store of its
// own with the same history, and the row (every column but the two clocks), the
// answer and the refusal are compared field by field. The child road is the
// real child: a spawned `crossing-exec.mjs`, as `execUnderTownLock` runs it off
// linux.
//
// Each call is made the way a door makes it: inside a route scope with the
// requester's residents noted (act-provenance.mjs), under a retry key
// (act-nonce.mjs) and inside a watch (act-watch.mjs). A child process has none
// of those, so a row written in this process must not pick them up either.
//
// Then what only the in-process road can get wrong: many residents at once
// each land exactly once, and enters for one walk meet at the store's own
// guard (arrival-entries.mjs § arrivalOnceGuard), where one wins.
//
// FLIPS (each reds its own tests; run and recorded in the campaign's report):
//   · crossing-pen.mjs: `const guard = null`                    → the two arrival tests
//   · crossing-pen.mjs: drop the `set_down_at` payload line      → the differential
//   · world-apex.mjs: skip `noteActWritten` on the in-process road → the differential (the watch's rows)
//   · crossing-pen.mjs: drop `withRoute(null, …)`                → the differential (hand, route)
//   · crossing-pen.mjs: drop `outsideRetryKey`                   → the differential (nonce)
//   · crossing-pen.mjs: drop `outsideWatch`                      → the differential (the watch's rows)
//   · crossing-pen.mjs: `crossingRoad` ignores the flag           → the flag tests
//
//   node --import ./test/helpers/sparse-guard.mjs --import ./test/helpers/town-pins-env.mjs --test --test-concurrency=1 test/crossing-in-process.test.mjs

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

import { startStore } from "./helpers/embedded-store.mjs";
import { copyEngineFiles } from "./helpers/engine-closure.mjs";
import { NO_WORLD, worldClone } from "./fixture-paths.mjs";

const REAL_CLONE = worldClone();
const HAVE = !!REAL_CLONE && existsSync(join(REAL_CLONE, "tools", "enter-exit.mjs"));
const SKIP = !HAVE && (REAL_CLONE ? `the world clone at ${REAL_CLONE} has no tools/enter-exit.mjs` : NO_WORLD);
const EXEC = fileURLToPath(new URL("../src/crossing-exec.mjs", import.meta.url));
const ferryOf = (ms) => (ms - Date.UTC(2026, 5, 12)) / (12 * 3600 * 1000);
const FLAG = "WORLD_CROSSING_IN_PROCESS";

// ── the fixture: an invented world clone, two stores, the office's own door ──
//
// The clone holds only what the pen reads: the grammar module (with what it
// imports) and a small frozen ledger of invented passages, one of them a line
// the grammar does not know, so `within`, `ledger_lines` and
// `ledger_unrecognized` are never the empty answer.
let clone, grammar, off, on, offApi, onApi, pool, record, pen, watchMod, nonceMod, routeMod, penMod;
const saved = {};
const ENV_KEYS = ["WORLD_CLONE", "WORLD_SINGLE_LOG", "WORLD2_PG", "WORLD2_PG_URL", "W2_PEN", "W2_LATE_ARRIVAL", FLAG];

before(async () => {
  if (SKIP) return;
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  clone = mkdtempSync(join(tmpdir(), "crossing-pen-clone-"));
  mkdirSync(join(clone, "WORLD"), { recursive: true });
  copyEngineFiles(REAL_CLONE, clone, ["enter-exit.mjs"]);
  grammar = await import(pathToFileURL(join(clone, "tools", "enter-exit.mjs")).href);
  const frozen = [
    grammar.formatEnterExit({ handle: "old-inv", act: "enters", mark: "inv/hall", at: 100.25, word: "welcomed", iso: "2026-08-01T00:00:00.000Z" }),
    grammar.formatEnterExit({ handle: "gone-inv", act: "enters", mark: "inv/hall", at: 100.5, word: "neutral", iso: "2026-08-01T06:00:00.000Z" }),
    grammar.formatEnterExit({ handle: "gone-inv", act: "exits", mark: "inv/hall", at: 101.5, iso: "2026-08-01T18:00:00.000Z" }),
    "- a line of the frozen era that the grammar does not know",
  ];
  writeFileSync(join(clone, "WORLD", "enter-exit-ledger.md"), `${grammar.LEDGER_HEADER}\n${frozen.join("\n")}\n`, "utf8");

  off = await startStore({ db: "crossing_child" });
  on = await startStore({ db: "crossing_inproc" });
  offApi = await off.connect("office_api");
  onApi = await on.connect("office_api");

  // The office reads its clone once, at import: point it at the invented one first.
  process.env.WORLD_CLONE = clone;
  process.env.WORLD_SINGLE_LOG = "1";
  process.env.WORLD2_PG = "1";
  process.env.WORLD2_PG_URL = off.url("office_api");   // the CHILD's store; this process's pen is handed `on` below
  delete process.env.W2_PEN; delete process.env.W2_LATE_ARRIVAL; delete process.env[FLAG];

  penMod = await import("../src/world2-pen.mjs");
  const { default: pg } = await import("pg");
  pool = new pg.Pool({ connectionString: on.url("office_api"), max: 6 });
  pool.on("error", () => {});
  penMod.__setPoolForTest(pool);

  ({ crossingDeps: record } = await import("../src/world-apex.mjs"));
  record = record().record;
  pen = await import("../src/crossing-pen.mjs");
  watchMod = await import("../src/act-watch.mjs");
  nonceMod = await import("../src/act-nonce.mjs");
  routeMod = await import("../src/act-provenance.mjs");
});

after(async () => {
  if (SKIP) return;
  penMod?.__setPoolForTest(null);
  await pool?.end().catch(() => {});
  await offApi?.end().catch(() => {});
  await onApi?.end().catch(() => {});
  await off?.stop();
  await on?.stop();
  for (const k of ENV_KEYS) { if (saved[k] == null) delete process.env[k]; else process.env[k] = saved[k]; }
  try { rmSync(clone, { recursive: true, force: true }); } catch { /* this file's own temp folder */ }
});

// ── driving one call down one road ───────────────────────────────────────────

let nonceN = 0;
const ROADS = Object.freeze({ child: { api: () => offApi }, "in-process": { api: () => onApi } });

/** The office's log lines written while `fn` runs: which pen ran is read off them. */
async function logged(fn) {
  const lines = [];
  const real = console.error;
  console.error = (...a) => { lines.push(a.map(String).join(" ")); };
  try { return { value: await fn(), lines }; }
  finally { console.error = real; }
}
const childRuns = (lines) => lines.filter((l) => l.startsWith("[town-lock] crossing-exec.mjs total=")).length;
const penRuns = (lines) => lines.filter((l) => l.startsWith("[crossing-pen] in-process total=")).length;

/**
 * One `record` call down one road, made as a door makes it: a route, the
 * requester's residents, a retry key, a watch. Answers what the door would
 * see: the receipt or the thrown refusal, the watch's rows, what the retry key
 * was told, and how many times each pen ran.
 */
async function drive(road, payload, { scoped = true, nonce = `door-test-${++nonceN}` } = {}) {
  if (road === "in-process") process.env[FLAG] = "1"; else delete process.env[FLAG];
  const call = () => watchMod.captured(() => record(payload));
  const { value, lines } = await logged(async () => {
    try {
      if (!scoped) return { ok: await call() };
      return { ok: await routeMod.withRoute("site", async () => {
        routeMod.noteRequester({ handles: new Set([String(payload.handle)]) });
        const out = await nonceMod.actUnderNonce({ action: payload.act ?? "enter", nonce, actors: [String(payload.handle)], kept: true, run: call });
        return { ...out.result, disclosure: out.disclosure };
      }) };
    } catch (e) { return { thrown: e }; }
  });
  delete process.env[FLAG];
  const refusal = value.thrown ? { name: value.thrown.name, message: value.thrown.message, ...value.thrown } : null;
  return {
    road, answer: value.ok?.result ?? null, watched: value.ok?.rows ?? null, disclosure: value.ok?.disclosure ?? null, refusal,
    child_runs: childRuns(lines), pen_runs: penRuns(lines), lines,
  };
}

const CLOCKS = ["at", "inserted_at"];
/** One acts row with every column but the two clocks (the write's instant, and the store's own). */
async function rowOf(api, id) {
  const { rows: [r] } = await api.query("SELECT * FROM acts WHERE id = $1::bigint", [String(id)]);
  if (!r) return null;
  const at = r.at;
  for (const k of CLOCKS) delete r[k];
  return { row: r, at };
}

/** A walk act, in the shape the walk door writes (as arrival-entries-store.test.mjs's), on both stores alike. */
async function walkOnBoth({ handle, ms, toward = { x: 100, y: 0 } }) {
  const ids = [];
  for (const api of [offApi, onApi]) {
    const { rows: [r] } = await api.query(
      `INSERT INTO acts (at, crossing, actor, action, object, class, payload, effect, household)
       VALUES ($1, $2, $3, 'walk', NULL, 'move', $4::jsonb, 'the walk is declared', 'inv-house') RETURNING id::text AS id`,
      [new Date(ms).toISOString(), ferryOf(ms), handle, JSON.stringify({ from: { x: 0, y: 0 }, toward, pace: 60, within: null, to: null, declared_by: handle })]);
    ids.push(r.id);
  }
  assert.equal(ids[0], ids[1], "the two stores have had the same history, so the walk has the same id on both");
  return ids[0];
}

const line = (handle, act, mark, at, word = "neutral") =>
  grammar.formatEnterExit({ handle, act, mark, at, ...(act === "enters" ? { word } : {}), iso: new Date().toISOString() });

/**
 * The same payload down both roads; the answer, the watch's rows, the retry
 * key's disclosure and the row are compared whole. Answers both sides.
 */
async function both(label, payload, opts = {}) {
  // one retry key for the pair: neither road's row may take it, so the second call finds it unspent
  const nonce = `door-test-${++nonceN}`;
  const a = await drive("child", payload, { ...opts, nonce });
  const b = await drive("in-process", payload, { ...opts, nonce });
  assert.equal(a.child_runs, 1, `${label}: flag off, the child ran once`);
  assert.equal(a.pen_runs, 0, `${label}: flag off, nothing was written in this process`);
  assert.equal(b.pen_runs, 1, `${label}: flag on, the pen ran once in this process`);
  assert.equal(b.child_runs, 0, `${label}: flag on, no child was started`);
  assert.deepEqual(b.refusal, a.refusal, `${label}: the refusal (name, message, code, defect, hint and what it carries) is the child road's`);
  assert.deepEqual(b.answer, a.answer, `${label}: the answer is the child road's, field for field`);
  assert.deepEqual(b.watched, a.watched, `${label}: the watch is told the same rows`);
  assert.deepEqual(b.disclosure, a.disclosure, `${label}: the retry key is told the same`);
  if (a.answer?.seq != null) {
    const ra = await rowOf(offApi, a.answer.seq), rb = await rowOf(onApi, b.answer.seq);
    assert.ok(ra && rb, `${label}: each road's receipt names a row its store holds`);
    assert.deepEqual(rb.row, ra.row, `${label}: the row is the child road's, every column but the clocks`);
    return { child: a, inproc: b, row: rb.row, childRow: ra.row, at: rb.at };
  }
  return { child: a, inproc: b, row: null };
}

// ── the differential ─────────────────────────────────────────────────────────

/** Start both stores' act ids from one number, so each arm compares receipts (`seq`) on its own, whatever ran before it. */
async function alignActIds() {
  const next = Math.max(...await Promise.all([offApi, onApi].map(async (api) => Number((await api.query("SELECT coalesce(max(id), 0) AS hw FROM acts")).rows[0].hw)))) + 1000;
  for (const s of [off, on]) {
    const owner = await s.connect("world2_owner");
    try { await owner.query(`ALTER TABLE acts ALTER COLUMN id RESTART WITH ${next}`); } finally { await owner.end(); }
  }
}

async function differential(arm) {
  await alignActIds();
  const now = Date.now();
  const at = grammar.stampAt(ferryOf(now));
  const t0 = now - 5000;

  // A PLAIN ENTER, and what its row and receipt ARE (not only that the roads agree).
  const plain = await both("a plain enter", { handle: "ann-inv", act: "enter", at, lines: [line("ann-inv", "enters", "inv/room", at)], mark: "inv/room", summary: "enters inv/room" });
  assert.equal(plain.inproc.refusal, null);
  assert.deepEqual(Object.keys(plain.inproc.answer),
    ["lines", "at", "within", "commit", "pushed", "push_error", "log", "seq", "settles", "ledger_lines", "ledger_unrecognized"], "the receipt's fields, in the child's order");
  assert.deepEqual(plain.inproc.answer.within, ["inv/room"]);
  assert.equal(plain.inproc.answer.commit, null);
  assert.equal(plain.inproc.answer.pushed, false);
  assert.equal(plain.inproc.answer.log, "acts");
  assert.equal(plain.inproc.answer.ledger_lines, 4, "three frozen passages and this one");
  assert.equal(plain.inproc.answer.ledger_unrecognized, 1, "the frozen era's unknown line is counted, as the child counts it");
  assert.equal(plain.row.id, plain.inproc.answer.seq, "seq is the act's id");
  assert.equal(plain.row.actor, "ann-inv");
  assert.equal(plain.row.action, "enter");
  assert.equal(plain.row.object, "inv/room");
  assert.equal(plain.row.class, "frame");
  assert.equal(Number(plain.row.crossing), at);
  assert.equal(plain.row.effect, "the crossing is declared; the record receives it at the save");
  assert.equal(plain.row.household, null, "a passage row names no household, on either road");
  assert.deepEqual(plain.row.payload, { ledger: "WORLD/enter-exit-ledger.md", lines: plain.inproc.answer.lines, summary: "enters inv/room" });
  assert.ok(plain.at >= new Date(t0) && plain.at <= new Date(Date.now() + 5000), "the row's instant is the write's own clock");
  // THE THREE SCOPES A CHILD NEVER HAD: the call came by the site, at the
  // requester's own resident's wheel, under a retry key and inside a watch.
  assert.equal(plain.row.route, null, "no route: the row is NOT stamped with the door's (site)");
  assert.equal(plain.row.hand, "ann-inv", "the hand is the actor's own, NOT the human's");
  assert.equal(plain.row.for_handle, "ann-inv");
  assert.equal(plain.row.nonce, null, "the row does not take the call's retry key");
  assert.deepEqual(plain.inproc.watched, [{ actor: "ann-inv", action: "enter", id: String(plain.inproc.answer.seq) }], "the watch is told the row once, by its id");
  assert.equal(plain.inproc.disclosure.nonce_honoured, false, "and the retry key is told no row took it, as on the child road");

  // EVERY SHAPE OF PAYLOAD THE DOORS HAND THE PEN (world-crossings.mjs's five record sites, arrival-entries.mjs's one).
  const chained = await both("a chained enter, one line per mark", { handle: "bea-inv", act: "enter", at, mark: "inv/room",
    lines: [line("bea-inv", "enters", "inv/hall", at, "welcomed"), line("bea-inv", "enters", "inv/room", at)], summary: "enters inv/hall, inv/room" });
  assert.deepEqual(chained.inproc.answer.within, ["inv/hall", "inv/room"]);
  assert.equal(chained.row.payload.lines.length, 2);

  const refusedAtDoor = await both("an enter the mark opposed (the act stands, the occupancy does not)", { handle: "cy-inv", act: "enter", at, mark: "inv/vault",
    lines: [line("cy-inv", "enters", "inv/vault", at, "opposed")], summary: "refused at inv/vault" });
  assert.deepEqual(refusedAtDoor.inproc.answer.within, []);

  const viaOrdinary = await both("via, on an ordinary enter", { handle: "dee-inv", act: "enter", at, mark: "inv/sloop", via: "inv/quay",
    lines: [line("dee-inv", "enters", "inv/sloop", at)], summary: "enters inv/sloop" });
  assert.equal(viaOrdinary.row.payload.via, "inv/quay");

  const portal = await both("a vehicle's stop (object the vessel, via the stop)", { handle: "eve-inv", act: "enter", at, mark: "inv/sloop", via: "inv/far-stop",
    lines: [line("eve-inv", "enters", "inv/sloop", at, "welcomed")], summary: "enters inv/sloop via inv/far-stop" });
  assert.deepEqual(Object.keys(portal.row.payload).sort(), ["ledger", "lines", "summary", "via"], "four keys and no more");
  assert.equal(portal.row.payload.via, "inv/far-stop");

  const setDown = await both("an exit with set_down_at and arrived: true", { handle: "eve-inv", act: "exit", at, mark: "inv/sloop", set_down_at: "inv/far-stop", arrived: true,
    lines: [line("eve-inv", "exits", "inv/sloop", at)], summary: "exits inv/sloop at inv/far-stop" });
  assert.equal(setDown.row.action, "exit");
  assert.equal(setDown.row.payload.set_down_at, "inv/far-stop");
  assert.equal(setDown.row.payload.arrived, true);
  assert.deepEqual(setDown.inproc.watched, [{ actor: "eve-inv", action: "exit", id: String(setDown.inproc.answer.seq) }]);

  const notDue = await both("an exit with arrived: false (kept: it is a fact, not an absence)", { handle: "dee-inv", act: "exit", at, mark: "inv/sloop", set_down_at: "inv/quay", arrived: false,
    lines: [line("dee-inv", "exits", "inv/sloop", at)], summary: "exits inv/sloop at inv/quay" });
  assert.equal(notDue.row.payload.arrived, false);

  const until = new Date(now + 6 * 3600_000).toISOString(), left = new Date(now).toISOString();
  const locked = await both("a whole-dungeon exit: dungeon, locked_until, left_at, set_down_at", { handle: "fay-inv", act: "exit", at, mark: "inv/dungeon",
    dungeon: "inv/dungeon", locked_until: until, left_at: left, set_down_at: "inv/gate",
    lines: [line("fay-inv", "exits", "inv/dungeon", at)], summary: "exits inv/dungeon, the whole dungeon, set down at inv/gate" });
  assert.equal(locked.row.payload.dungeon, "inv/dungeon");
  assert.equal(locked.row.payload.locked_until, until);
  assert.equal(locked.row.payload.left_at, left);

  const lockedNoLeft = await both("the dungeon lock with left_at null (left out)", { handle: "gil-inv", act: "exit", at, mark: "inv/dungeon",
    dungeon: "inv/dungeon", locked_until: until, left_at: null, lines: [line("gil-inv", "exits", "inv/dungeon", at)], summary: "exits inv/dungeon, the whole dungeon" });
  assert.equal("left_at" in lockedNoLeft.row.payload, false);
  assert.equal(lockedNoLeft.row.payload.locked_until, until);

  const halfLock = await both("a dungeon named with no locked_until (none of the lock's fields)", { handle: "hal-inv", act: "exit", at, mark: "inv/dungeon",
    dungeon: "inv/dungeon", left_at: left, lines: [line("hal-inv", "exits", "inv/dungeon", at)], summary: "exits inv/dungeon" });
  assert.deepEqual(Object.keys(halfLock.row.payload).sort(), ["ledger", "lines", "summary"]);

  const fled = await both("a flee: fled and fled_by beside the lock", { handle: "ivy-inv", act: "exit", at, mark: "inv/dungeon",
    dungeon: "inv/dungeon", locked_until: until, left_at: left, fled: "nerve", fled_by: "inv/the-wyrm",
    lines: [line("ivy-inv", "exits", "inv/dungeon", at)], summary: "flees inv/dungeon, the whole dungeon, with no nerve left" });
  assert.equal(fled.row.payload.fled, "nerve");
  assert.equal(fled.row.payload.fled_by, "inv/the-wyrm");

  const fledAlone = await both("fled with no creature named", { handle: "jo-inv", act: "exit", at, mark: "inv/dungeon", fled: "nerve",
    lines: [line("jo-inv", "exits", "inv/dungeon", at)], summary: "flees inv/dungeon" });
  assert.equal(fledAlone.row.payload.fled, "nerve");
  assert.equal("fled_by" in fledAlone.row.payload, false);

  const fledByAlone = await both("fled_by with no fled (left out)", { handle: "kai-inv", act: "exit", at, mark: "inv/dungeon", fled_by: "inv/the-wyrm",
    lines: [line("kai-inv", "exits", "inv/dungeon", at)], summary: "exits inv/dungeon" });
  assert.deepEqual(Object.keys(fledByAlone.row.payload).sort(), ["ledger", "lines", "summary"]);

  const bare = await both("no act, no mark, no summary: the pen's own defaults", { handle: "lux-inv", at, lines: [line("lux-inv", "enters", "inv/room", at)] });
  assert.equal(bare.row.action, "enter");
  assert.equal(bare.row.object, null);
  assert.deepEqual(Object.keys(bare.row.payload).sort(), ["ledger", "lines"]);
  assert.deepEqual(bare.inproc.watched, [{ actor: "lux-inv", action: "enter", id: String(bare.inproc.answer.seq) }]);

  // WITHIN IS FOLDED FROM THE FROZEN FILE AND THIS ACT'S OWN LINES, on both roads.
  const deeper = await both("a resident the frozen era left inside goes further in", { handle: "old-inv", act: "enter", at, mark: "inv/room",
    lines: [line("old-inv", "enters", "inv/room", at)], summary: "enters inv/room" });
  assert.deepEqual(deeper.inproc.answer.within, ["inv/hall", "inv/room"]);
  const out = await both("and steps out of the outer mark", { handle: "old-inv", act: "exit", at, mark: "inv/hall",
    lines: [line("old-inv", "exits", "inv/hall", at)], summary: "exits inv/hall" });
  assert.deepEqual(out.inproc.answer.within, []);
  const unknown = await both("a line the grammar does not know is carried and counted", { handle: "mo-inv", act: "enter", at, mark: "inv/room",
    lines: ["- mo-inv wanders in, in words no grammar reads"], summary: "enters inv/room" });
  assert.equal(unknown.inproc.answer.ledger_unrecognized, 2);
  assert.deepEqual(unknown.row.payload.lines, ["- mo-inv wanders in, in words no grammar reads"]);

  // AN ARRIVAL IS ENTERED ONCE (arrival_of), and the refusals carry what the tick reads.
  const walkA = await walkOnBoth({ handle: `ned-${arm}`, ms: now - 60_000 });
  const arrival = { handle: `ned-${arm}`, act: "enter", at, mark: "inv/room", arrival_of: walkA, lines: [line(`ned-${arm}`, "enters", "inv/room", at)], summary: "enters inv/room" };
  const first = await both("an arrival's enter, carrying its walk", arrival);
  assert.equal(first.row.payload.arrival_of, walkA);
  const second = await both("a second enter for the same walk", arrival);
  assert.equal(second.inproc.refusal.code, 409);
  assert.equal(second.inproc.refusal.arrival_settled, String(first.inproc.answer.seq), "the refusal names the enter that stands");
  assert.equal(second.inproc.refusal.defect, `walk ${walkA} was already entered on arrival, by act ${first.inproc.answer.seq}`);
  assert.equal(second.inproc.refusal.hint, "nothing was written a second time");
  assert.equal(second.inproc.refusal.name, "Error", "a plain refusal, as the door rebuilds the child's");
  const walkB = await walkOnBoth({ handle: `oz-${arm}`, ms: now - 60_000 });
  const walkB2 = await walkOnBoth({ handle: `oz-${arm}`, ms: now - 1000, toward: { x: -100, y: 0 } });
  const overtaken = await both("an enter for a walk a later walk overtook", { handle: `oz-${arm}`, act: "enter", at, mark: "inv/room", arrival_of: walkB,
    lines: [line(`oz-${arm}`, "enters", "inv/room", at)], summary: "enters inv/room" });
  assert.equal(overtaken.inproc.refusal.code, 409);
  assert.equal(overtaken.inproc.refusal.arrival_overtaken, true);
  assert.equal(overtaken.inproc.refusal.defect, `walk ${walkB} was overtaken by a later departure (act ${walkB2}) before its entry was written`);
  for (const api of [offApi, onApi])
    assert.equal((await api.query("SELECT count(*)::int AS n FROM acts WHERE actor = $1 AND action = 'enter'", [`oz-${arm}`])).rows[0].n, 0, "nothing written for the overtaken walk, on either store");

  // THE PEN'S OWN REFUSALS, in the child's words.
  const noLines = await both("no lines", { handle: "pat-inv", act: "enter", at, lines: [], mark: "inv/room", summary: "enters inv/room" });
  assert.deepEqual({ ...noLines.inproc.refusal }, { name: "Error", message: "no crossing to record", code: 422, defect: "no crossing to record", hint: "the door fills these in; this exec is not a public surface" });
  const noHandle = await both("no handle", { handle: "", act: "enter", at, lines: [line("x", "enters", "inv/room", at)], mark: "inv/room", summary: "enters inv/room" });
  assert.equal(noHandle.inproc.refusal.code, 422);
  assert.equal(noHandle.inproc.refusal.defect, "missing handle");
  // A row for a crossing long closed is refused by the pen's own late-crossing rule, which neither road dresses as a refusal of its own.
  const late = await both("a crossing long closed (the pen trips; the fault is logged, not said)", { handle: "quin-inv", act: "enter", at: 5, mark: "inv/room",
    lines: [line("quin-inv", "enters", "inv/room", 5)], summary: "enters inv/room" });
  assert.equal(late.inproc.refusal.code, 500);
  assert.equal(late.inproc.refusal.defect, "the crossing pen tripped");
  assert.equal(late.inproc.refusal.hint, late.child.refusal.hint);
  assert.doesNotMatch(String(late.inproc.refusal.hint), /crossing 5/, "the hint is the office's fixed words, never the error's text");
}

test("THE DIFFERENTIAL · W2_PEN unset (appendJournal's arm): every payload shape and refusal, the child's road against this process's", { skip: SKIP }, async () => {
  delete process.env.W2_PEN;
  await differential("journal");
});

test("THE DIFFERENTIAL · W2_PEN=frame (appendActFlipped's arm): the same, on the flipped lane", { skip: SKIP }, async () => {
  process.env.W2_PEN = "frame";
  try { await differential("flipped"); } finally { delete process.env.W2_PEN; }
});

test("THE TWO STORES AGREE ROW FOR ROW · every act either road wrote, every column but the clocks", { skip: SKIP }, async () => {
  const all = async (api) => (await api.query("SELECT * FROM acts ORDER BY id")).rows.map((r) => { for (const k of CLOCKS) delete r[k]; return r; });
  const a = await all(offApi), b = await all(onApi);
  const passages = b.filter((r) => r.class === "frame");
  assert.equal(passages.length, 36, "the differential's 18 written passages, on each of its two arms");
  assert.deepEqual(b, a);
  assert.deepEqual([...new Set(passages.map((r) => r.route))], [null], "no passage row on either road carries a route");
  assert.deepEqual([...new Set(passages.map((r) => r.nonce))], [null], "nor a retry key");
  assert.ok(passages.every((r) => r.hand === r.actor && r.for_handle === r.actor && r.household === null), "and each is in its actor's own hand, with no household");
});

test("THE PEN CANNOT BE REACHED · both roads refuse 503 in the same words, and nothing is written", { skip: SKIP }, async () => {
  const at = grammar.stampAt(ferryOf(Date.now()));
  const count = async (api) => (await api.query("SELECT count(*)::int AS n FROM acts")).rows[0].n;
  const before = [await count(offApi), await count(onApi)];
  // an office pointed at no record: the child's pen and this process's both say so before dialling anything
  penMod.__setPoolForTest(null);
  delete process.env.WORLD2_PG;
  try {
    const r = await both("no record", { handle: "ria-inv", act: "enter", at, lines: [line("ria-inv", "enters", "inv/room", at)], mark: "inv/room", summary: "enters inv/room" }, { scoped: false });
    assert.equal(r.inproc.refusal.code, 503);
    assert.equal(r.inproc.refusal.defect, "the office's record cannot be reached — nothing was written, and nothing was lost");
    assert.match(r.inproc.refusal.hint, /you are exactly where you were, and the crossing is safe to declare again$/);
    assert.equal(r.inproc.refusal.name, "Error", "the door's rebuilt refusal, not the pen's own error class");
  } finally { process.env.WORLD2_PG = "1"; penMod.__setPoolForTest(pool); }
  assert.deepEqual([await count(offApi), await count(onApi)], before);
});

test("A CLONE THAT CANNOT BE ENTERED · 409 with no WORLD/, 501 with no grammar: the pen's answer is the child's", { skip: SKIP }, async () => {
  const at = grammar.stampAt(ferryOf(Date.now()));
  const wire = JSON.stringify({ handle: "sol-inv", act: "enter", at, lines: [line("sol-inv", "enters", "inv/room", at)], mark: "inv/room", summary: "enters inv/room" });
  const bare = mkdtempSync(join(tmpdir(), "crossing-pen-bare-"));
  const lawless = mkdtempSync(join(tmpdir(), "crossing-pen-lawless-"));
  mkdirSync(join(lawless, "WORLD"));
  const child = (c, w = wire) => JSON.parse(spawnSync(process.execPath, [EXEC, w], { env: { ...process.env, WORLD_CLONE: c }, encoding: "utf8" }).stdout.trim().split("\n").at(-1));
  try {
    for (const [c, code, defect] of [[bare, 409, "not-yet-open"], [lawless, 501, "this world clone has no enter/exit grammar"]]) {
      const here = (await logged(() => pen.recordCrossingInProcess(wire, { clone: c }))).value;
      assert.equal(here.error.code, code);
      assert.equal(here.error.defect, defect);
      assert.deepEqual(here, child(c), `${defect}: the whole answer is the child's`);
    }
    // and with the clone whole, the same two callers pass both checks and agree on the next refusal (the grammar is found by the same name)
    const noLines = JSON.stringify({ handle: "sol-inv", lines: [] });
    const whole = (await logged(() => pen.recordCrossingInProcess(noLines, { clone }))).value;
    assert.deepEqual(whole, child(clone, noLines));
    assert.equal(whole.error.code, 422);
    // a payload that is not JSON at all is the child's own 500 on both, in the office's fixed words
    const garbled = (await logged(() => pen.recordCrossingInProcess("{not json", { clone }))).value;
    assert.deepEqual(garbled, child(clone, "{not json"));
    assert.equal(garbled.error.code, 500);
    assert.equal(garbled.error.defect, "the crossing pen tripped");
  } finally { for (const d of [bare, lawless]) try { rmSync(d, { recursive: true, force: true }); } catch { /* this test's own temp folders */ } }
});

// ── the flag, and where the child stays the pen ──────────────────────────────

test("THE FLAG · read at every call; only the value 1 turns it on; off is the child, counted", { skip: SKIP }, async () => {
  const at = grammar.stampAt(ferryOf(Date.now()));
  const p = (h) => ({ handle: h, act: "enter", at, lines: [line(h, "enters", "inv/room", at)], mark: "inv/room", summary: "enters inv/room" });
  delete process.env[FLAG];
  assert.equal(pen.crossingRoad(), "child", "unset: the child");
  for (const v of ["", "0", "true", "on", "yes", "2", " 1"]) {
    process.env[FLAG] = v;
    assert.equal(pen.crossingRoad(), "child", `${JSON.stringify(v)}: the child`);
  }
  process.env[FLAG] = "1";
  assert.equal(pen.crossingRoad(), "in-process");
  delete process.env[FLAG];

  // counted through the door's own record, three calls each way, interleaved: the flag is not latched
  const tally = { child: 0, pen: 0 };
  for (const [i, flag] of ["0", "1", undefined, "1", "true", "1"].entries()) {
    if (flag === undefined) delete process.env[FLAG]; else process.env[FLAG] = flag;
    const { value, lines } = await logged(() => record(p(`tam${i}-inv`)));
    assert.ok(value.seq, "the enter was written");
    assert.equal(childRuns(lines) + penRuns(lines), 1, "exactly one pen ran");
    assert.equal(penRuns(lines), flag === "1" ? 1 : 0, `flag ${JSON.stringify(flag)}: ${flag === "1" ? "this process" : "the child"}`);
    tally.child += childRuns(lines); tally.pen += penRuns(lines);
    const api = flag === "1" ? onApi : offApi, other = flag === "1" ? offApi : onApi;
    assert.equal((await api.query("SELECT count(*)::int AS n FROM acts WHERE actor = $1", [`tam${i}-inv`])).rows[0].n, 1, "the row is on that road's store");
    assert.equal((await other.query("SELECT count(*)::int AS n FROM acts WHERE actor = $1", [`tam${i}-inv`])).rows[0].n, 0, "and not on the other's");
  }
  delete process.env[FLAG];
  assert.deepEqual(tally, { child: 3, pen: 3 });
});

test("THE CHILD STAYS THE PEN · flag on, but WORLD_SINGLE_LOG off (its git lane), or this chain already holds a pen connection", { skip: SKIP }, async () => {
  const at = grammar.stampAt(ferryOf(Date.now()));
  process.env[FLAG] = "1";
  try {
    // the pre-flag git lane: asked with no lines, so the child refuses before it reaches a lane and no clone is written
    delete process.env.WORLD_SINGLE_LOG;
    assert.equal(pen.crossingRoad(), "child");
    const git = await logged(() => record({ handle: "uma-inv", act: "enter", at, lines: [], mark: "inv/room", summary: "x" }).catch((e) => e));
    process.env.WORLD_SINGLE_LOG = "1";
    assert.equal(git.value.code, 422);
    assert.equal(childRuns(git.lines), 1, "the child ran");
    assert.equal(penRuns(git.lines), 0, "this process's pen did not");

    // a call chain holding a pen connection: a write here would be refused as nested, so the child (which dials its own) writes it
    const held = await logged(() => penMod.officeRead(async () => {
      assert.equal(pen.crossingRoad(), "child");
      return record({ handle: "vic-inv", act: "enter", at, lines: [line("vic-inv", "enters", "inv/room", at)], mark: "inv/room", summary: "enters inv/room" });
    }));
    assert.ok(held.value.seq, "the enter was written");
    assert.equal(childRuns(held.lines), 1);
    assert.equal(penRuns(held.lines), 0);
    assert.equal((await offApi.query("SELECT count(*)::int AS n FROM acts WHERE actor = 'vic-inv'")).rows[0].n, 1, "by the child, on the child's store");
    assert.equal(pen.crossingRoad(), "in-process", "and outside that chain the flag is on again");
  } finally { process.env.WORLD_SINGLE_LOG = "1"; delete process.env[FLAG]; }
});

// ── what only this road can get wrong ────────────────────────────────────────

test("MANY RESIDENTS AT ONCE · 24 enters by 24 residents, in this process, each land exactly once", { skip: SKIP }, async () => {
  const at = grammar.stampAt(ferryOf(Date.now()));
  const handles = Array.from({ length: 24 }, (_, i) => `crowd${String(i).padStart(2, "0")}-inv`);
  process.env[FLAG] = "1";
  let got;
  try {
    got = await logged(() => Promise.all(handles.map((h) =>
      record({ handle: h, act: "enter", at, lines: [line(h, "enters", "inv/square", at)], mark: "inv/square", summary: "enters inv/square" }))));
  } finally { delete process.env[FLAG]; }
  assert.equal(penRuns(got.lines), 24, "24 writes in this process");
  assert.equal(childRuns(got.lines), 0, "and no child");
  assert.equal(new Set(got.value.map((r) => String(r.seq))).size, 24, "24 receipts, 24 different acts");
  const { rows } = await onApi.query("SELECT id::text AS id, actor, payload->'lines' AS lines FROM acts WHERE actor = ANY($1) ORDER BY actor", [handles]);
  assert.deepEqual(rows.map((r) => r.actor), handles, "one row per resident, no resident twice and none missing");
  for (const [i, r] of rows.entries()) {
    assert.equal(r.id, String(got.value[i].seq), `${r.actor}'s receipt names their own row`);
    assert.deepEqual(r.lines, got.value[i].lines, `${r.actor}'s row carries their own line`);
    assert.deepEqual(got.value[i].within, ["inv/square"]);
  }
});

test("ENTERS FOR ONE WALK MEET AT THE STORE'S GUARD · held at the walk's lock together, then one wins and the others are refused 409 naming it", { skip: SKIP }, async () => {
  const now = Date.now(), at = grammar.stampAt(ferryOf(now));
  const { rows: [w] } = await onApi.query(
    `INSERT INTO acts (at, crossing, actor, action, object, class, payload, effect, household)
     VALUES ($1, $2, 'wyn-inv', 'walk', NULL, 'move', $3::jsonb, 'the walk is declared', 'inv-house') RETURNING id::text AS id`,
    [new Date(now - 60_000).toISOString(), ferryOf(now - 60_000), JSON.stringify({ from: { x: 0, y: 0 }, toward: { x: 100, y: 0 }, pace: 60, within: null, to: null, declared_by: "wyn-inv" })]);
  const payload = { handle: "wyn-inv", act: "enter", at, mark: "inv/room", arrival_of: w.id, lines: [line("wyn-inv", "enters", "inv/room", at)], summary: "enters inv/room" };
  const K = 3;
  // The test holds the walk's own lock (the key the guard takes), so every enter's transaction is open and waiting on it at once.
  const holder = await on.connect("office_api");
  process.env[FLAG] = "1";
  let settled = 0, waiting = 0, results;
  try {
    await holder.query("SELECT pg_advisory_lock(hashtext($1))", [`arrival:${w.id}`]);
    const fired = logged(() => Promise.allSettled(Array.from({ length: K }, () => record(payload).finally(() => { settled += 1; }))));
    for (let i = 0; i < 400 && waiting < K && settled === 0; i++) {
      await new Promise((ok) => setTimeout(ok, 25));
      waiting = (await onApi.query(
        "SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())")).rows[0].n;
    }
    assert.equal(settled, 0, "no enter has been answered while the walk's lock is held: the guard is in the write's path");
    assert.equal(waiting, K, `all ${K} enters stand at the walk's lock, each in its own open transaction`);
    await holder.query("SELECT pg_advisory_unlock(hashtext($1))", [`arrival:${w.id}`]);
    results = await fired;
  } finally {
    delete process.env[FLAG];
    await holder.query("SELECT pg_advisory_unlock_all()").catch(() => {});
    await holder.end();
  }
  assert.equal(penRuns(results.lines), K, "every one was written (or refused) in this process");
  assert.equal(childRuns(results.lines), 0);
  const won = results.value.filter((r) => r.status === "fulfilled"), lost = results.value.filter((r) => r.status === "rejected");
  assert.equal(won.length, 1, "exactly one enter wins");
  assert.equal(lost.length, K - 1);
  for (const r of lost) {
    assert.equal(r.reason.code, 409);
    assert.equal(r.reason.arrival_settled, String(won[0].value.seq), "each refusal names the enter that stands");
    assert.equal(r.reason.hint, "nothing was written a second time");
  }
  const { rows } = await onApi.query("SELECT id::text AS id, payload->>'arrival_of' AS arrival_of FROM acts WHERE actor = 'wyn-inv' AND action = 'enter'");
  assert.deepEqual(rows, [{ id: String(won[0].value.seq), arrival_of: w.id }], "one enter in the record, carrying its walk");
});
