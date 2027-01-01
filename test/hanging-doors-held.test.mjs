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
const { uploadMedia, useMediaLedger, ownTransaction } = await import("../src/media.mjs");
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
const FILES = ["ash", "bay", "cob", "dun", "elm", "fen", "gum", "hob"]; // a file's own household, one per case
for (const [i, h] of [...FILES, "sam", "errant"].entries())
  await owner.query("INSERT INTO households (slug, ord, name, residents, since, declared_by) VALUES ($1, $2, $1, ARRAY[$1], '2026-08-01', $1)", [h, i]);
await owner.query("INSERT INTO households (slug, ord, name, residents, since, declared_by) VALUES ('starforge', 20, 'Starforge', ARRAY['wright'], '2026-08-01', 'wright')");
acts.__setPoolForTest(fresh(2));
pen.__setPoolForTest(fresh(3));
useMediaLedger(paperOnPool(fresh())); // the doors' first check asks the ledger the office registers

const upload = (h) => uploadMedia({}, keyOf(h), paperOnPool(fresh()), { put, bytes: PNG });
const ledgerOf = async (h) => (await owner.query("SELECT deleted_at, deleted_cause FROM office_media WHERE household = $1", [h])).rows[0];
const deleting = (h, url, { townClone = town(), seams = {} } = {}) => deleteOwnUpload({
  odb: paperOnPool(fresh()), household: h, by: h, url, pool: fresh(), draftsOf: keyOf(h),
  worldClone: world(), townClone, replayDir: replays(), now: NOW, log: () => {}, del: async () => {}, seams });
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
  // the seam holds the door where a busy store would: after its first check, before its transaction opens
  const transaction = async (fn) => { waiting(); await gate; return ownTransaction(ENV)(fn); };
  const door = updateProfileAtDoor({ handle: "sam", image: up.url }, keyOf("sam"), null, clone, null, { transaction }).then((value) => ({ value }), (error) => ({ error }));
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
