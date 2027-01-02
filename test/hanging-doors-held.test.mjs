// hanging-doors-held.test.mjs — EVERY DOOR THAT HANGS A PICTURE HOLDS IT THROUGH ITS WRITE (POS-737).
//
//   node --test test/hanging-doors-held.test.mjs   (the tree's own Postgres; CI starts its own)
//
// A household may delete its own upload that nothing uses, at once (media-own-delete.mjs). Four doors hang a picture
// outside a claim: a house's picture, a resident's sheet, a profile picture and a bug reveal's candidates. Each asks
// the held check first, and again under the file's ledger row, in the one transaction that makes its write (media.mjs
// § hangHeld, § assertMediaHeldIn). Here each door meets the delete in both orders, on a real store, as office_api:
//
//   THE DELETE FIRST: the door's first check has passed, and it waits for its transaction (the one connection its
//   write needs is held); the delete runs whole and frees the file; then the door asks again and is refused in the
//   held check's words, writing nothing. Without the second ask, the door writes a picture the town no longer holds.
//   THE DOOR FIRST: the door writes between the delete's slow read and its row lock; the delete finds the file hung
//   and frees nothing.
//
// Invented houses and files throughout; storage is a stub.

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { startStore } from "./helpers/embedded-store.mjs";
import { NOW, world, town, replays, PNG, put } from "./helpers/media-fixtures.mjs";

const store = await startStore({ db: "hanging_doors_held_test" });
after(() => store.stop());
const ENV = { OFFICE_PAPERWORK_STORE: "1", WORLD2_PG: "1", WORLD2_PG_URL: store.url("office_api") };
Object.assign(process.env, ENV); // the ledger on the store, as on the box

const pg = (await import("pg")).default;
const { uploadMedia, useMediaLedger, ownTransaction, mediaQuota, inMediaLane, __laneDepthForTest } = await import("../src/media.mjs");
const { deleteOwnUpload } = await import("../src/media-own-delete.mjs");
const { paperOnPool, paperworkPoolTypes } = await import("../src/paperwork.mjs");
const acts = await import("../src/world2-acts.mjs");
const pen = await import("../src/world2-pen.mjs");
const { setHomePicture } = await import("../src/home-picture.mjs");
const { keepSheet } = await import("../src/depictions.mjs");
const { updateProfileAtDoor } = await import("../src/edit.mjs");
const { postAtTown, revealAtTown } = await import("../src/events-store.mjs");

const pools = [];
const fresh = (max = 3) => { const p = new pg.Pool({ connectionString: store.url("office_api"), max, types: paperworkPoolTypes(pg) }); p.on("error", () => {}); pools.push(p); return p; };
after(async () => { acts.__setPoolForTest(null); pen.__setPoolForTest(null); for (const p of pools) await p.end().catch(() => {}); });
const owner = await store.connect("world2_owner");
after(() => owner.end());

const keyOf = (h) => ({ household: h, handles: new Set([h]) });
const FILES = ["ash", "bay", "cob", "dun", "elm", "fen", "gum", "hob", "ivy", "jon"]; // a file's own household, one per case
for (const [i, h] of [...FILES, "sam", "errant"].entries())
  await owner.query("INSERT INTO households (slug, ord, name, residents, since, declared_by) VALUES ($1, $2, $1, ARRAY[$1], '2026-08-01', $1)", [h, i]);
await owner.query("INSERT INTO households (slug, ord, name, residents, since, declared_by) VALUES ('starforge', 20, 'Starforge', ARRAY['wright'], '2026-08-01', 'wright')");
acts.__setPoolForTest(fresh(2));
pen.__setPoolForTest(fresh(3));
useMediaLedger(paperOnPool(fresh())); // the doors' first check asks the ledger the office registers

const upload = (h) => uploadMedia({}, keyOf(h), paperOnPool(fresh()), { put, bytes: PNG });
const ledgerOf = async (h) => (await owner.query("SELECT deleted_at, deleted_cause FROM office_media WHERE household = $1", [h])).rows[0];
const deleting = (h, url, { townClone = town(), seams = {}, del = async () => {} } = {}) => deleteOwnUpload({
  odb: paperOnPool(fresh()), household: h, by: h, url, pool: fresh(), draftsOf: keyOf(h),
  worldClone: world(), townClone, replayDir: replays(), now: NOW, log: () => {}, del, seams });
const FREED = "the town no longer holds that file";

/** The door started and held at its transaction (it has passed its first check): `pool`'s one connection is held. */
async function heldAtItsTransaction(pool, run) {
  const hold = await pool.connect();
  let settled = false;
  const door = run().then((value) => ({ value }), (error) => ({ error })).finally(() => { settled = true; });
  // a door that never comes to a transaction (one that writes without asking again) goes on at once: the test then
  // fails on what it wrote, rather than waiting here
  for (const by = Date.now() + 20_000; pool.waitingCount < 1 && !settled;) {
    if (Date.now() > by) { hold.release(); throw new Error("the door never came to its transaction"); }
    await new Promise((ok) => setTimeout(ok, 10));
  }
  return { door, release: () => hold.release() };
}
const freedWhole = (r) => assert.deepEqual([r.deleted, r.purged], [true, true], `the delete ran whole: ${JSON.stringify(r)}`);
const keptHung = async (h, r) => {
  assert.deepEqual([r.refused?.code, r.refused?.defect], [409, "that file is still in use"], JSON.stringify(r));
  assert.equal((await ledgerOf(h)).deleted_at, null, "nothing freed");
};

// ── the house's picture (home-picture.mjs § setHomePicture, on the register's pool) ─────────────────────────────────
const homeImages = async () => (await owner.query("SELECT home_images FROM households WHERE slug = 'sam'")).rows[0].home_images;
const setHome = (url) => setHomePicture({ handle: "sam", url }, keyOf("sam"), { drain: async () => ({ ran: false }) });

test("THE HOUSE'S PICTURE, the delete first: the door waits at its transaction, the file is freed, then the door is refused and keeps nothing", async () => {
  const tiny = fresh(1);
  acts.__setPoolForTest(tiny);
  try {
    const up = await upload("ash");
    const { door, release } = await heldAtItsTransaction(tiny, () => setHome(up.url));
    try { freedWhole(await deleting("ash", up.url)); } finally { release(); }
    const { error } = await door;
    assert.equal(error?.defect, FREED, JSON.stringify(error));
    assert.equal(Object.values(await homeImages()).includes(up.url), false, "no house shows a freed picture");
  } finally { acts.__setPoolForTest(fresh(2)); }
});

test("THE HOUSE'S PICTURE, the door first: kept between the delete's slow read and its lock; the delete frees nothing", async () => {
  const up = await upload("bay");
  const r = await deleting("bay", up.url, { seams: { afterSlow: () => setHome(up.url) } });
  await keptHung("bay", r);
  assert.equal((await homeImages()).sam, up.url);
});

// ── the resident's sheet (depictions.mjs § keepSheet, on the register's pool) ───────────────────────────────────────
const sheets = async () => (await owner.query("SELECT url FROM depictions WHERE subject = 'sam'")).rows.map((r) => r.url);
const keep = (url) => keepSheet({ handle: "sam", url }, keyOf("sam"), { registry: { houseOf: () => "sam" }, namesOf: async () => new Map(), nameAct: async () => {} });

test("THE RESIDENT'S SHEET, the delete first: the door waits at its transaction, the file is freed, then the door is refused and keeps nothing", async () => {
  const tiny = fresh(1);
  acts.__setPoolForTest(tiny);
  try {
    const up = await upload("cob");
    const { door, release } = await heldAtItsTransaction(tiny, () => keep(up.url));
    try { freedWhole(await deleting("cob", up.url)); } finally { release(); }
    const { error } = await door;
    assert.equal(error?.defect, FREED, JSON.stringify(error));
    assert.equal((await sheets()).includes(up.url), false, "no sheet names a freed picture");
  } finally { acts.__setPoolForTest(fresh(2)); }
});

test("THE RESIDENT'S SHEET, the door first: kept between the delete's slow read and its lock; the delete frees nothing", async () => {
  const up = await upload("dun");
  const r = await deleting("dun", up.url, { seams: { afterSlow: () => keep(up.url) } });
  await keptHung("dun", r);
  assert.equal((await sheets()).includes(up.url), true);
});

// ── the profile picture (edit.mjs § updateProfileAtDoor: the town file's commit, on a connection of its own) ────────
const profileOf = (clone) => { const f = join(clone, "WHITE_PAGES", "sam", "PROFILE.md"); return existsSync(f) ? readFileSync(f, "utf8") : ""; };

test("THE PROFILE PICTURE, the delete first: the door waits at its transaction, the file is freed, then the door is refused and commits nothing", async () => {
  const up = await upload("elm");
  const clone = town();
  let open;
  const gate = new Promise((ok) => { open = ok; });
  let waiting;
  const came = new Promise((ok) => { waiting = ok; });
  // the seam holds the door where a busy office would: after its first check, before it comes to the file's lane (the
  // delete's decision takes that lane too, so the door waits outside it)
  const lane = async (text, fn) => { waiting(); await gate; return inMediaLane(text, fn); };
  const door = updateProfileAtDoor({ handle: "sam", image: up.url }, keyOf("sam"), null, clone, null, { lane }).then((value) => ({ value }), (error) => ({ error }));
  await Promise.race([came, door]); // a door that never asks again writes at once, and the test fails on what it wrote
  try { freedWhole(await deleting("elm", up.url, { townClone: clone })); } finally { open(); }
  const { error } = await door;
  assert.equal(error?.defect, FREED, JSON.stringify(error));
  assert.doesNotMatch(profileOf(clone), new RegExp(up.sha), "the town file never names a freed picture");
});

test("THE PROFILE PICTURE, the door first: committed between the delete's slow read and its lock; the delete frees nothing", async () => {
  const up = await upload("fen");
  const clone = town();
  const r = await deleting("fen", up.url, { townClone: clone,
    seams: { afterSlow: () => updateProfileAtDoor({ handle: "sam", image: up.url }, keyOf("sam"), null, clone, null) } });
  await keptHung("fen", r);
  assert.match(profileOf(clone), new RegExp(up.sha));
});

// ── the profile's session lost, before and after its publication, while a delete contends ───────────────────────────
//
// The row a write outside the store holds goes with its session. Here the store ends the profile door's session (as
// pg_terminate_backend does) at each side of its town-file commit, while a household's delete of that file contends.
// The public reference wins both times: the profile names the file, and nothing is claimed, deleted or taken off the
// wall. What holds it is the file's lane (media.mjs § inMediaLane), which no session carries: the delete's decision
// waits there for the write to land, then reads the town that moved.
const until = async (cond, what) => { for (const by = Date.now() + 20_000; !(await cond());) { if (Date.now() > by) throw new Error(`never: ${what}`); await new Promise((ok) => setTimeout(ok, 10)); } };
const lockWaits = async () => Number((await owner.query("SELECT count(*) AS n FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid WHERE NOT l.granted AND a.datname = current_database()")).rows[0].n);
// as the store ends it: from another session of the same role (office_api may end its own role's backends), and seen to end
const endSession = async (pid) => {
  const { rows: [r] } = await fresh(1).query("SELECT pg_terminate_backend($1) AS ended", [pid]);
  assert.equal(r.ended, true, "the door's session was ended");
  await until(async () => !(await owner.query("SELECT 1 FROM pg_stat_activity WHERE pid = $1", [pid])).rows.length, "the door's session is gone");
};
const stored = async (h) => ({ ledger: await ledgerOf(h), used: (await mediaQuota(paperOnPool(fresh()), h)).used });
/** The delete queued behind the door in the file's lane, or already done (which is how a door without one loses). */
const behindOrDone = (url, settled) => until(() => settled.done || __laneDepthForTest(url) >= 2, "the delete came to the file's lane");

test("THE PROFILE'S SESSION LOST AFTER ITS COMMIT LANDED: the delete read the town before, took its token, and contends; the store ends the door's session; the delete finds the profile and frees nothing", async () => {
  const up = await upload("ivy");
  const clone = town();
  const before = await stored("ivy");
  let resume, reached;
  const gate = new Promise((ok) => { resume = ok; }), at = new Promise((ok) => { reached = ok; });
  const settled = { done: false };
  // the seam: the door holds (in its lane, its transaction open) until the delete has read; then fences and commits
  // the town file; then the store ends its session before its transaction ends
  const transaction = (fn) => ownTransaction(ENV)(async (client) => {
    const pid = (await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
    reached(); await gate;
    const out = await fn(client);
    await endSession(pid);
    await behindOrDone(up.url, settled);
    return out;
  });
  const door = updateProfileAtDoor({ handle: "sam", image: up.url }, keyOf("sam"), null, clone, null, { transaction }).then((value) => ({ value }), (error) => ({ error }));
  await at; // the door's first check cleared the clock, durably; the delete now stamps its token over it
  const asked = [];
  const r = await deleting("ivy", up.url, { townClone: clone, del: async (k) => { asked.push(k); }, seams: { afterSlow: () => resume() } }).finally(() => { settled.done = true; });
  await door;
  assert.deepEqual([r.refused?.code, r.refused?.defect], [409, "that file is still in use"], JSON.stringify(r));
  assert.match(profileOf(clone), new RegExp(up.sha), "the public reference stands");
  assert.deepEqual(await stored("ivy"), before, "nothing claimed, nothing off the wall");
  assert.deepEqual(asked, [], "storage untouched");
});

test("THE PROFILE'S SESSION LOST BEFORE ITS COMMIT: the door holds the row, a delete waits on it, the store ends the door's session while its town-file write is still to come; the delete waits for the write and frees nothing", async () => {
  const up = await upload("jon");
  const clone = town();
  const before = await stored("jon");
  let fenced, go;
  const held = new Promise((ok) => { fenced = ok; }), onward = new Promise((ok) => { go = ok; });
  // the seam: once the fence has taken the row (its UPDATE answered), the door stops there, before its town-file write
  const transaction = (fn) => ownTransaction(ENV)(async (client) => {
    const pid = (await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
    const watched = { query: async (...a) => { const r = await client.query(...a); if (/UPDATE office_media/.test(String(a[0]))) { fenced(pid); await onward; } return r; } };
    return fn(watched);
  });
  const door = updateProfileAtDoor({ handle: "sam", image: up.url }, keyOf("sam"), null, clone, null, { transaction }).then((value) => ({ value }), (error) => ({ error }));
  const pid = await held;
  const settled = { done: false };
  const asked = [];
  const deleting_ = deleting("jon", up.url, { townClone: clone, del: async (k) => { asked.push(k); } }).finally(() => { settled.done = true; });
  await until(async () => (await lockWaits()) >= 1, "the delete waits on the door's row"); // its stamp, behind the fence
  await endSession(pid); // the row is free; the door's write is still to come
  await behindOrDone(up.url, settled);
  go(); // the write runs, and lands, with its session gone
  const r = await deleting_;
  await door;
  assert.deepEqual([r.refused?.code, r.refused?.defect], [409, "that file is still in use"], JSON.stringify(r));
  assert.match(profileOf(clone), new RegExp(up.sha), "the public reference stands");
  assert.deepEqual(await stored("jon"), before, "nothing claimed, nothing off the wall");
  assert.deepEqual(asked, [], "storage untouched");
});

// ── a bug reveal's candidates (events-store.mjs § revealAtTown, in the pen's own transaction) ───────────────────────
const WRIGHT = { household: "starforge", handles: new Set(["wright"]) };
const ROLL = new Set(["wright", "errant"]);
async function shippedBug(title) {
  const id = (await postAtTown({ class: "bug", title, body: "It happens twice when it should happen once." }, keyOf("errant"), { now: Date.now(), env: { ...process.env }, roll: ROLL })).post.id;
  await owner.query("UPDATE posts SET state = 'shipped', fields = fields || jsonb_build_object('critter', 'Hinge Nibbler') WHERE id = $1 AND class = 'bug'", [id]);
  return id;
}
const revealOf = async (id) => (await owner.query("SELECT fields->'reveal' AS reveal FROM posts WHERE id = $1 AND class = 'bug'", [id])).rows[0].reveal;
const reveal = (id, url) => revealAtTown({ post: id, candidates: [url] }, WRIGHT, { now: Date.now(), env: { ...process.env } });

test("A BUG REVEAL'S CANDIDATES, the delete first: the door waits at its transaction, the file is freed, then the door is refused and writes nothing", async () => {
  const id = await shippedBug("The latch sticks");
  const tiny = fresh(1);
  pen.__setPoolForTest(tiny);
  try {
    const up = await upload("gum");
    const { door, release } = await heldAtItsTransaction(tiny, () => reveal(id, up.url));
    try { freedWhole(await deleting("gum", up.url)); } finally { release(); }
    const { error } = await door;
    assert.deepEqual([error?.defect, error?.field], [FREED, "candidates"], JSON.stringify(error));
    assert.equal(await revealOf(id), null, "no reveal names a freed picture");
  } finally { pen.__setPoolForTest(fresh(3)); }
});

test("A BUG REVEAL'S CANDIDATES, the door first: revealed between the delete's slow read and its lock; the delete frees nothing", async () => {
  const id = await shippedBug("The hinge sticks");
  const up = await upload("hob");
  const r = await deleting("hob", up.url, { seams: { afterSlow: () => reveal(id, up.url) } });
  await keptHung("hob", r);
  assert.equal((await revealOf(id))?.image, up.url);
});
