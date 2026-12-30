// pos-1997-doorstep-calendar.test.mjs — POS-1997: a calendar that cannot be read, or is slow, is said on the doorstep and never holds it.
//
// A REAL OFFICE over the suite's Postgres, asked through its own doors, because the wiring is the claim: until now either doorstep could lose its
// `calendar:` line, or the World's part could wait on the calendar by itself, and nothing went red.
//
//   § 1  FAILING: the record refuses the read. The doorstep says so in one line, and the house's keeps the record's own reason.
//   § 2  HELD: both doorsteps go on without it after ONE wait of about two seconds, however many parts ask, and say so. The World's own read too.
//   § 3  GIVEN UP ON IS OVER: with the record still held, no connection of the office's is left on the calendar, and the next doorstep starts fresh.
//   § 4  IN THE POOL'S LINE: a read whose turn never came is given up on at the same bound, and takes nothing with it.
//
//   § 5  ONE WAIT FOR THE PAGE (POS-2055): the open quests, the calendar and the votes are read in turn and share the two seconds; each that has not come says so.
//   § 6  WHAT NEEDS YOU is under the same wait (POS-2055), and nothing a jammed page left out is marked as seen.
//
// The calendar alone is stopped by its second table, `responses`: a denied SELECT (§ 1), and a lock another session holds (§ 2, § 3).
// The rest are stopped by `posts` (§ 5, § 6).
//
// FLIPS. Take `calendar` out of what mcp.mjs hands the doorstep, or out of what it hands the World's part; stop house-doorstep.mjs passing it on, to either
// part; drop the World's own bound: § 2 counts a second wait, or one as long as the hold. Drop the statement_timeout: § 3 finds the connections still held.
// Wait for the read itself instead of the bound: § 4 waits out the line. Let a late turn go on: § 4 sees what it sends. Any other wait than two seconds: § 2.
//
//   node --test --import ./test/helpers/sparse-guard.mjs --import ./test/helpers/town-pins-env.mjs --import ./test/helpers/world-pins-env.mjs test/pos-1997-doorstep-calendar.test.mjs

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { fixtureTown } from "./fixture.mjs";
import { bootOnFreePort } from "./spawn-office.mjs";
import { WORLD_CLONE } from "../src/world-store.mjs";
import { indexStore, seedRegistry } from "./helpers/office-under-test.mjs";
import { seedStaticKeys } from "./helpers/static-keys.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const skip = !existsSync(join(WORLD_CLONE, "WORLD", "walk-ledger.md")) && `needs the world clone at ${WORLD_CLONE}`;
const KEY = "pos1997-key";
const LINE = "the calendar could not be read just now";
const REASON = "calendar: the calendar lives in the office's record, and the record cannot be read";
const HELD_MS = 40_000; // far past the two seconds a doorstep gives it, so a slow machine is not taken for a wait
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let IX, owner, watcher, proc, base;
before(async () => {
  if (skip) return;
  IX = await indexStore(fixtureTown());
  // one house of two residents, both ashore: the house's doorstep asks the World once for each
  await seedRegistry(IX.store, { schema_version: 1, note: "invented for POS-1997", households: {
    keemin: { name: "Keemin", since: "2026-08-01", declared_by: "wright", accounts: [{ login: "keemin-gh", id: 8201 }], residents: ["wright", "limen"] },
  } }, { wright: { login: "keemin-gh", id: 8201 }, limen: { login: "keemin-gh", id: 8201 } });
  owner = await IX.store.connect("world2_owner");
  watcher = await IX.store.connect("office_api"); // a role sees the state of its own sessions only: asked as anyone else, `busy` below would find nothing whatever was there
  await owner.query(`INSERT INTO posts (id, class, title, body, author, household, place_mark, place_x, place_y, starts, ends, state, fields, revised, posted_act, last_act)
    VALUES ('wright/lantern-walk', 'event', 'The lantern walk', '', 'wright', 'keemin', NULL, 0, 0, now() - interval '1 hour', now() + interval '3 hours', 'announced', '{"doors_open":"2026-12-01T00:00:00.000Z"}', 0, 1, 1)`);
  const tmp = tempDir("pos1997-");
  const { openDynamic } = await import("../src/dynamic-store.mjs");
  openDynamic(join(tmp, "dynamic.db")).close();
  const { openOauthDb } = await import("../src/oauth.mjs");
  openOauthDb(join(tmp, "oauth.db")).close();
  seedStaticKeys(join(tmp, "oauth.db"), `${KEY}=keemin:wright,limen`);
  const booted = await bootOnFreePort((port) => spawn(process.execPath, [
    join(ROOT, "src", "server.mjs"), "--port", String(port), "--oauth-db", join(tmp, "oauth.db"), "--roles-db", join(tmp, "roles.db"),
  ], {
    env: { ...process.env, ...IX.env, WORLD_GRAPH_NONE: "1", WORLD_APEX: "1", OFFICE_READ_WORKERS: "0", WORLD_DYNAMIC_DB: join(tmp, "dynamic.db"), TOWN_CLONE: join(ROOT, "town-clone") },
    stdio: ["ignore", "pipe", "pipe"],
  }), { budgetMs: 30_000 });
  proc = booted.child;
  base = `http://127.0.0.1:${booted.port}`;
});
after(async () => {
  if (proc) { const gone = new Promise((ok) => proc.on("exit", ok)); proc.kill(); await gone; }
  await owner?.end();
  await watcher?.end();
  await IX?.stop();
});

/** One MCP call, timed: `{ ms, answer }`. */
async function ask(name, args = {}) {
  const from = Date.now();
  const res = await fetch(`${base}/mcp`, { method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${KEY}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
  const text = await res.text();
  const answer = JSON.parse(JSON.parse(text).result?.content?.[0]?.text ?? "null");
  assert.ok(answer && !answer.error, text.slice(0, 300));
  return { ms: Date.now() - from, answer };
}
const doorstep = () => ask("doorstep", { handle: "wright" });
const house = () => ask("household", { read: "house", args: { household: "keemin", doorstep: true } });
const world = () => ask("world", { handle: "wright", read_shape: "v2" });
const calendarLines = (rows) => rows.filter((l) => l.from === "town.calendar").map((l) => l.what);

/** Run `fn` while another session holds `table` (the calendar's second one, unless told), let go when `fn` is done, or `HELD_MS` after it was taken. */
async function held(fn, table = "responses") {
  const holder = await IX.store.connect("world2_owner");
  await holder.query("BEGIN");
  await holder.query(`LOCK TABLE ${table} IN ACCESS EXCLUSIVE MODE`);
  let open = true;
  const release = async () => { if (open) { open = false; await holder.query("ROLLBACK"); } };
  const timer = setTimeout(release, HELD_MS);
  try { return await fn(() => open); } finally { clearTimeout(timer); await release(); await holder.end(); }
}
/** The office's own sessions that are in the middle of something. */
const busy = async () => (await watcher.query(
  "SELECT pid, query_start::text AS since, state, left(query, 120) AS query FROM pg_stat_activity WHERE datname = $1 AND usename = 'office_api' AND state <> 'idle' AND pid <> pg_backend_pid()", [IX.store.database])).rows;

/** What of the office's is still going after five seconds of looking (nothing, as soon as nothing is). */
async function stillBusy() {
  let left = await busy();
  for (let i = 0; left.length && i < 50; i++) { await sleep(100); left = await busy(); }
  return left;
}

const readable = async () => {
  const d = await doorstep(), h = await house();
  assert.deepEqual(calendarLines(d.answer.town), ["on now: The lantern walk"]);
  assert.deepEqual(calendarLines(h.answer.doorstep.town.lines), ["on now: The lantern walk"]);
  assert.equal(h.answer.doorstep.town.event.now.id, "wright/lantern-walk");
  return { d, h };
};
const unreadable = ({ d, h }) => {
  assert.deepEqual(calendarLines(d.answer.town), [LINE], "the doorstep says it, once, and names no event");
  assert.deepEqual(calendarLines(h.answer.doorstep.town.lines), [LINE], "and so does the house's");
  assert.deepEqual(h.answer.doorstep.town.event, { unavailable: REASON }, "with the record's own reason");
  assert.deepEqual(h.answer.doorstep.here.residents.map((r) => r.state), ["ready", "ready"], "the World's part comes for each resident");
};

test("§ 1 a calendar that cannot be read is said on both doorsteps, never left looking like a quiet day", { skip }, async () => {
  await readable();
  await owner.query("REVOKE SELECT ON responses FROM office_api");
  try { unreadable({ d: await doorstep(), h: await house() }); }
  finally { await owner.query("GRANT SELECT ON responses TO office_api"); }
  await readable();
});

test("§ 2 a held calendar costs each doorstep ONE wait of about two seconds, and the World's own read the same", { skip }, async (t) => {
  const { PAGE_WAIT_MS } = await import("../src/read-within.mjs");
  assert.equal(PAGE_WAIT_MS, 2_000, "the wait is the two seconds that were approved (POS-1995); the times below are too loose to hold it");
  const usual = { ...(await readable()), w: await world() };
  const now = {};
  for (const [k, name, ask] of [["d", "the doorstep", doorstep], ["h", "the house's doorstep", house], ["w", "the World's read", world]]) {
    // counted as well as timed: a second wait is two seconds, which a busy machine can hide or invent
    const waits = new Set();
    now[k] = await held(async () => {
      let watching = true;
      const watch = (async () => { while (watching) { for (const s of await busy()) if (/FROM responses/.test(s.query)) waits.add(`${s.pid} ${s.since}`); await sleep(100); } })();
      try { return await ask(); } finally { watching = false; await watch; }
    });
    t.diagnostic(`${name}: ${usual[k].ms} ms with the calendar answering, ${now[k].ms} ms with it held`);
    assert.equal(waits.size, 1, `${name} waited on the held calendar ${waits.size} times`);
    assert.ok(now[k].ms < HELD_MS / 2, `${name} took ${now[k].ms} ms with the calendar held, ${usual[k].ms} ms without`);
  }
  unreadable(now);
});

test("§ 3 a read given up on is over: nothing of it is left on the store, and the next doorstep starts fresh", { skip }, async () => {
  await held(async (stillHeld) => {
    const six = await Promise.all(Array.from({ length: 6 }, doorstep)); // as many at once as the pen has connections
    for (const d of six) assert.deepEqual(calendarLines(d.answer.town), [LINE]);
    const left = await stillBusy();
    assert.ok(stillHeld(), "the hold ended first: nothing below is a claim about it");
    assert.deepEqual(left, [], "a connection is still on the calendar, or in a transaction it left open");
  });
  await readable();
});

test("§ 4 a read still in the pool's line is given up on at its bound, and a turn that comes too late asks the calendar nothing", { skip }, async (t) => {
  const { calendarAtOffice } = await import("../src/events-store.mjs");
  const { oneWait } = await import("../src/read-within.mjs");
  const { officeRead } = await import("../src/world2-pen.mjs");
  const env = { ...process.env, ...IX.env };
  const pens = Array.from({ length: 6 }, () => officeRead((c) => c.query("SELECT pg_sleep(4)"), { env })); // every connection the pen has
  for (let i = 0; i < 30 && (await busy()).length < 6; i++) await sleep(100);
  assert.equal((await busy()).length, 6, "the pen is not full: nothing below waits in its line");
  const { default: pg } = await import("pg");
  const sent = [], query = pg.Client.prototype.query; // every statement this process sends from here on
  t.after(() => { pg.Client.prototype.query = query; });
  pg.Client.prototype.query = function (...a) { if (this !== watcher) sent.push(String(a[0]?.text ?? a[0])); return query.apply(this, a); };
  const from = Date.now();
  await assert.rejects(calendarAtOffice({}, { env, wait: oneWait(300) }), (e) => e.code === 503 && /cannot be read/.test(e.defect));
  assert.equal((await busy()).length, 6, `given up on after ${Date.now() - from} ms, once its turn came: the line held it`);
  await Promise.all(pens);
  const closed = () => sent.filter((q) => /^(COMMIT|ROLLBACK)$/.test(q)).length;
  for (let i = 0; i < 50 && closed() < 7; i++) await sleep(100);
  assert.deepEqual([sent.filter((q) => q === "BEGIN READ ONLY").length, closed()], [1, 7], "its turn, after the six, never came: nothing below is a claim about a late one");
  assert.deepEqual(sent.filter((q) => !/^(BEGIN READ ONLY|COMMIT|ROLLBACK)$|'application_name'/.test(q)), [], "the late turn opened, asked nothing and closed");
  assert.deepEqual(await stillBusy(), []);
  assert.equal((await calendarAtOffice({}, { env, wait: oneWait() })).now[0].id, "wright/lantern-walk", "the pen is whole again");
});

// ── § 5 · ONE WAIT FOR THE WHOLE PAGE (POS-2055) ─────────────────────────────
//
// The house's doorstep is asked with NO key here: a keyless reader gets the town's part alone, which is the three reads this holds and nothing else.
const QUESTS = "the open quests could not be read just now", VOTES = "the open votes could not be read just now";
const townOf = async () => {
  const from = Date.now();
  const d = await (await fetch(`${base}/household?read=house&household=keemin&doorstep=true`)).json();
  assert.equal(d.doorstep?.viewer, "town", JSON.stringify(d).slice(0, 300));
  return { ms: Date.now() - from, town: d.doorstep.town };
};
const aQuest = () => owner.query(`INSERT INTO posts (id, class, title, body, author, household, place_x, place_y, state, fields, revised, posted_act, last_act)
    VALUES ('wright/light-the-lamp', 'quest', 'Light the lamp', '', 'wright', 'keemin', 0, 0, 'open', '{"quest":"invented"}', 0, 2, 2) ON CONFLICT DO NOTHING`);
const said = (rows) => rows.filter((l) => l.from !== "town.bulletin").map((l) => l.what);

test("§ 5 a quick store: the page is what it was, and a ballot the office has yet to take in is no failed read", { skip }, async () => {
  await aQuest();
  const { town } = await townOf();
  assert.deepEqual(said(town.lines), ["quest: Light the lamp", "on now: The lantern walk"]);
  assert.match(town.votes.unavailable, /has not taken ballot/, "the pinned town's ballot is not in this store: the read refuses, and today's page says nothing of it");
});

test("§ 5 the three that could not be read are said, each once, on both doorsteps", { skip }, async () => {
  await owner.query("REVOKE SELECT ON posts FROM office_api");
  try {
    const d = await doorstep(), h = await house();
    assert.deepEqual(said(d.answer.town), [QUESTS, LINE, VOTES]);
    assert.deepEqual(said(h.answer.doorstep.town.lines), [QUESTS, LINE, VOTES]);
    for (const k of ["quests", "event", "votes"]) assert.match(h.answer.doorstep.town[k].unavailable, /record cannot be (read|reached)/, `${k} keeps the record's own reason`);
  } finally { await owner.query("GRANT SELECT ON posts TO office_api"); }
  assert.deepEqual(said((await townOf()).town.lines), ["quest: Light the lamp", "on now: The lantern walk"]);
});

test("§ 5 with all three held the page waits once, on one connection, and nothing is left behind it", { skip }, async (t) => {
  const usual = await townOf();
  const waits = new Set();
  let most = 0; // the three reads' statements all begin with the posts' columns
  const now = await held(async () => {
    let watching = true;
    const watch = (async () => { while (watching) { const b = (await busy()).filter((s) => /^SELECT id, class, title/.test(s.query)); most = Math.max(most, b.length); for (const s of b) waits.add(`${s.pid} ${s.since}`); await sleep(50); } })();
    try { return await townOf(); } finally { watching = false; await watch; assert.deepEqual(await stillBusy(), []); }
  }, "posts");
  t.diagnostic(`the town's part: ${usual.ms} ms with the record answering, ${now.ms} ms with it held`);
  assert.deepEqual(said(now.town.lines), [QUESTS, LINE, VOTES]);
  assert.deepEqual([waits.size, most], [1, 1], "the first read used the wait up, and the two after it asked the record nothing");
  assert.ok(now.ms < HELD_MS / 2, `${now.ms} ms`);
  assert.deepEqual(said((await townOf()).town.lines), said(usual.town.lines), "the next page starts fresh");
});

test("§ 5 the wait is shared, and counts only the time spent reading", async () => {
  const { readWithin, oneWait } = await import("../src/read-within.mjs");
  const sent = [];
  let turns = 0;
  const pen = (ms) => (fn) => (turns++, fn)({ query: async (q) => { sent.push(q); if (!/^SET LOCAL/.test(q)) await sleep(ms); return q; } });
  const wait = oneWait(1_000);
  assert.equal(await readWithin(wait, pen(300), (c) => c.query("one")), "one");
  const after = wait.left;
  assert.ok(after > 0 && after <= 710, `${after} ms left of 1000 after a read of 300`);
  await sleep(150);
  assert.equal(wait.left, after, "what the page does between its reads costs the wait nothing");
  const from = Date.now();
  await assert.rejects(readWithin(wait, pen(5_000), (c) => c.query("two")), /did not answer in the time/);
  assert.ok(Date.now() - from < 2_500, "the second read had only what the first left");
  assert.equal(wait.left, 0);
  const asked = [sent.length, turns];
  await assert.rejects(readWithin(wait, pen(0), (c) => c.query("three")), /did not answer in the time/);
  assert.deepEqual([sent.length, turns], asked, "a read with nothing left asks nothing, and takes no connection");
  assert.equal(await readWithin(null, pen(0), (c) => c.query("four")), "four", "and a read with no wait is the plain read");
  assert.equal(sent.at(-1), "four");
  assert.equal(sent.filter((q) => /^SET LOCAL statement_timeout = '\d+ms'$/.test(q)).length, 2, "whole milliseconds, never a 0, which would be no limit at all");
});

// ── § 6 · WHAT NEEDS YOU, UNDER THE SAME WAIT, AND NOTHING LEFT OUT IS LOST (POS-2055) ───────────
//
// Two of a house's needs come from the posts table: its ended events that wait to be written up, and those whose sparks are its host's to choose from.
const NEEDS = 'Some of what needs you could not be read just now; ask again in a minute (household { read: "needs-you" })';
const WAITING = /^1 event of yours ended in sparks — write what happened, their recountings: wright\/supper-spark$/;
const whats = (rows) => rows.map((l) => l.what);
/** Wright's supper ended two days ago in one spark, whose recounting is still the invitation's words. */
async function anEndedSupper() {
  await aQuest();
  if ((await owner.query("SELECT 1 FROM posts WHERE id = 'wright/supper'")).rows.length) return;
  await owner.query("INSERT INTO windows (id, opens_at, closes_at, status) VALUES (990001, now() - interval '1 hour', now() + interval '11 hours', 'open') ON CONFLICT DO NOTHING");
  const geometry = JSON.stringify({ slug: "wright/supper-spark", at: { x: 90000, y: 90000 }, extent: { w: 2, h: 2 } }), data = JSON.stringify({ date: "2026-12-01", recounting: "Come and eat." });
  const { rows: [c] } = await owner.query(`INSERT INTO claims (window_id, class, claimant, household, status, decided_at, body, geometry, bbox, stake, data, slug)
    VALUES (990001, 'spark', 'wright', 'hh:keemin', 'locked', now(), 'Supper.', $1, '(90001,90001),(89999,89999)'::box, 0, $2, 'wright/supper-spark') RETURNING id::text`, [geometry, data]);
  await owner.query(`INSERT INTO marks (id, slug, kind, owner, household, body, geometry, bbox, status, locked_window, data)
    VALUES ($1, 'wright/supper-spark', 'spark', 'wright', 'hh:keemin', 'Supper.', $2, '(90001,90001),(89999,89999)'::box, 'standing', 990001, $3)`, [c.id, geometry, data]);
  await owner.query(`INSERT INTO posts (id, class, title, body, author, household, place_x, place_y, starts, ends, state, fields, revised, posted_act, last_act)
    VALUES ('wright/supper', 'event', 'The supper', 'Come and eat.', 'wright', 'keemin', 0, 0, now() - interval '50 hours', now() - interval '48 hours', 'announced', $1, 0, 3, 3)`,
    [JSON.stringify({ doors_open: "2026-12-01T00:00:00.000Z", stake: { by: "wright" }, completed: { at: new Date(Date.now() - 48 * 3_600_000).toISOString(), sparks: ["wright/supper-spark"] } })]);
}

test("§ 6 with the posts held a resident's own doorstep waits once and says each part that did not come, and so does the house's", { skip }, async (t) => {
  await anEndedSupper();
  const usual = { d: await doorstep(), h: await house() };
  assert.equal(whats(usual.d.answer.you).filter((w) => WAITING.test(w)).length, 1, JSON.stringify(usual.d.answer.you));
  assert.ok(!whats(usual.d.answer.you).includes(NEEDS) && !whats(usual.h.answer.doorstep.you.needs.lines).includes(NEEDS), "a quick store leaves nothing unread");
  for (const [k, name, ask] of [["d", "the doorstep", doorstep], ["h", "the house's doorstep", house]]) {
    const waits = new Set();
    const now = await held(async () => {
      let watching = true;
      const watch = (async () => { while (watching) { for (const s of await busy()) if (/^SELECT (id, class, title|p\.id, p\.title)/.test(s.query)) waits.add(`${s.pid} ${s.since}`); await sleep(50); } })();
      try { return await ask(); } finally { watching = false; await watch; assert.deepEqual(await stillBusy(), []); }
    }, "posts");
    t.diagnostic(`${name}: ${usual[k].ms} ms with the record answering, ${now.ms} ms with the posts held`);
    const page = k === "d" ? { you: now.answer.you, town: now.answer.town } : { you: now.answer.doorstep.you.needs.lines, town: now.answer.doorstep.town.lines };
    assert.deepEqual(said(page.town), [QUESTS, LINE, VOTES], name);
    assert.equal(whats(page.you).filter((w) => w === NEEDS).length, 1, `${name}: ${JSON.stringify(page.you)}`);
    assert.ok(!whats(page.you).some((w) => WAITING.test(w)));
    assert.equal(waits.size, 1, `${name} waited on the held posts ${waits.size} times`);
    assert.ok(now.ms < HELD_MS / 2, `${name}: ${now.ms} ms`);
  }
});

test("§ 6 nothing a jammed doorstep left out is marked as seen: the next one shows all of it, with the jammed one's cursor or without", { skip }, async (t) => {
  // the two places the store keeps what somebody has read or done: a doorstep, jammed or not, writes to neither
  const written = async () => (await owner.query("SELECT (SELECT count(*) FROM letter_opens)::int AS opened, (SELECT count(*) FROM acts)::int AS acts")).rows[0];
  await anEndedSupper();
  const before = await written();
  const first = (await doorstep()).answer;
  const jammed = (await held(doorstep, "posts")).answer;
  const lines = (d) => ["you", "here", "town"].flatMap((k) => whats(d[k] ?? []));
  const left = lines(first).filter((w) => !lines(jammed).includes(w));
  assert.equal(left.length, 3, `the supper, the quest and the lantern walk: ${JSON.stringify(left)}`);
  const since = (await ask("doorstep", { handle: "wright", since: jammed.cursor })).answer;
  for (const w of left) assert.ok(lines(since).includes(w), `since the jammed page: ${w}`);
  const again = (await doorstep()).answer;
  assert.deepEqual(lines(again), lines(first), "and a plain one is the page it was");
  // a page already seen, then a jammed one asked since it, then a quick one asked since that: still all there
  const jammedSince = (await held(() => ask("doorstep", { handle: "wright", since: first.cursor }), "posts")).answer;
  const after = (await ask("doorstep", { handle: "wright", since: jammedSince.cursor })).answer;
  for (const w of left) assert.ok(lines(after).includes(w), `since a jammed page that was itself asked since: ${w}`);
  assert.deepEqual(await written(), before, "no letter opened, no act written");
  const twice = (await held(() => ask("doorstep", { handle: "wright", since: jammed.cursor }), "posts")).answer;
  // the lines that say something could not be read are lines like any other to the cursor, so they are not said twice running
  t.diagnostic(`a second jammed page, asked since the first: ${JSON.stringify({ nothing_new: twice.nothing_new, you: twice.you, town: twice.town })}`);
});
