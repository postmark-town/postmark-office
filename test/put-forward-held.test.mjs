// put-forward-held.test.mjs — A CLAIM GOING PUBLIC ASKS FOR ITS PICTURE AGAIN (POS-737).
//
//   node --test test/put-forward-held.test.mjs
//
// A household may delete its own upload that nothing uses, at once. A claim that goes public with that picture
// (a mark left with a stake, an amend of a pending claim, a set-down's re-filing, a draft put forward by a
// stake) re-asks the held check INSIDE its own transaction, under the picture's ledger row (media.mjs §
// assertMediaHeldIn). So the delete and the put-forward take turns on that row: whichever is second sees the
// first. Nothing printable is ever filed with a picture the town no longer holds.
//
// THE RIG. A real Postgres with the whole schema; the door's own claimTxFromJournal / promoteDraftOnStake as
// office_api; the household's own delete (media-own-delete.mjs) as office_api, with its test seams placing the
// put-forward at an exact point against its fence. Invented houses and files throughout; storage is a stub.

import { test } from "node:test";
import assert from "node:assert/strict";
import { startStore } from "./helpers/embedded-store.mjs";
import { world, town, replays } from "./helpers/media-fixtures.mjs";

process.env.OFFICE_PAPERWORK_STORE = "1"; // the ledger is on the store, as on the box
const store = await startStore({ db: "put_forward_held_test" });
const skip = store.skip ?? false;
const { MEDIA_BASE } = await import("../src/media.mjs");
const { deleteOwnUpload } = await import("../src/media-own-delete.mjs");
const { paperOnPool, paperworkPoolTypes } = await import("../src/paperwork.mjs");
const pg = (await import("pg")).default;

const SHA = (c) => c.repeat(64);
const URL_OF = (c) => `${MEDIA_BASE}/media/wright/${SHA(c)}.png`;
const NOW = Date.UTC(2026, 11, 1);

async function q(sql, args = []) {
  const c = await store.connect("world2_owner");
  try { return (await c.query(sql, args)).rows; } finally { await c.end(); }
}
async function seed() {
  await q("TRUNCATE acts, claims, marks, windows, projection_heads, households, household_pins, office_media CASCADE");
  await q("INSERT INTO windows (id, opens_at, closes_at, status) VALUES (212, now(), now() + interval '12 hours', 'open')");
  await q("INSERT INTO projection_heads (repo, sha, ingested_at) VALUES ('world-law', $1, now()), ('town', $2, now())", ["l".repeat(40), "t".repeat(40)]);
  await q("INSERT INTO households (slug, ord, name, residents, since, declared_by) VALUES ('wright', 0, 'Wright', ARRAY['wright'], '2026-08-01', 'wright')");
  await q("INSERT INTO household_pins (handle, login, gh_id, pinned) VALUES ('wright', 'wright', 201, '2026-08-01')");
}
const upload = (c, { freed = false } = {}) => q(
  `INSERT INTO office_media (household, sha, ext, bytes, by_handle, created, unreferenced_since, deleted_at, deleted_cause, deleted_by, purged_at)
   VALUES ('wright', $1, 'png', 100, 'wright', 0, $2, $3, $4, $5, $3)`,
  [SHA(c), freed ? null : 1, freed ? NOW : null, freed ? "household" : null, freed ? "wright" : null]);
const ledgerOf = async (c) => (await q("SELECT deleted_at, unreferenced_since FROM office_media WHERE sha = $1", [SHA(c)]))[0];
const claimsOf = (slug) => q("SELECT status FROM claims WHERE slug = $1", [slug]);

const leaveMark = (slug, image, { put_forward = true } = {}) => ({
  action: "leave-mark", actor: "wright", object: `wright/${slug}`, class: "mark", crossing: 212, at: new Date().toISOString(),
  payload: JSON.stringify({ slug, by: "wright", kind: "sited", body: "A lamp.", at: { x: 50, y: 50 }, extent: { w: 2, h: 2 }, put_forward, image }),
});

async function withDoor(fn) {
  const mod = await import("../src/world2-claims.mjs");
  const pool = new pg.Pool({ connectionString: store.url("office_api"), max: 4 });
  pool.on("error", () => {});
  mod.__setPoolForTest(pool);
  try { return await fn(mod, pool); } finally { mod.__setPoolForTest(null); await pool.end(); }
}
const file = async (mod, pool, row) => {
  const household = await mod.householdKeyFor(pool, "wright");
  return mod.withHousehold(pool, household, (c) => mod.claimTxFromJournal(c, row, 1, { household }));
};
async function waiting(n, { timeoutMs = 30_000 } = {}) {
  for (const until = Date.now() + timeoutMs; Date.now() < until;) {
    const [r] = await q("SELECT count(*)::int AS n FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid WHERE NOT l.granted AND a.datname = current_database()");
    if (r.n >= n) return;
    await new Promise((ok) => setTimeout(ok, 25));
  }
  throw new Error(`fewer than ${n} lock waits`);
}
const refusedHeld = (e) => e?.mediaHeld === true && e.code === 422 && e.defect === "the town no longer holds that file";

test("a mark left with a stake carries a picture the town holds: it goes public, and its picture's clock is cleared under its row", { skip }, async () => {
  await seed();
  await upload("a");
  await withDoor((mod, pool) => file(mod, pool, leaveMark("a-lamp", URL_OF("a"))));
  assert.deepEqual(await claimsOf("wright/a-lamp"), [{ status: "pending" }]);
  assert.equal((await ledgerOf("a")).unreferenced_since, null, "a put-forward is a reference");
});

test("a mark left with a stake carries a picture its household has deleted: refused in the held check's words, nothing filed; as a draft (unstaked) it is not asked here, and its own put-forward refuses", { skip }, async () => {
  await seed();
  await upload("b", { freed: true });
  await withDoor(async (mod, pool) => {
    await assert.rejects(file(mod, pool, leaveMark("b-lamp", URL_OF("b"))), refusedHeld);
    assert.deepEqual(await claimsOf("wright/b-lamp"), [], "nothing filed");
    // unstaked it is a private draft: the draft is composed (its compose door asks, not this pen), and refused at its put-forward
    await file(mod, pool, leaveMark("b-draft", URL_OF("b"), { put_forward: false }));
    assert.deepEqual(await claimsOf("wright/b-draft"), [{ status: "draft" }]);
    const env = { WORLD2_CANDLE: "1", WORLD2_PG: "1", WORLD2_PG_URL: store.url("office_api"), OFFICE_PAPERWORK_STORE: "1" };
    for (const stamps of [1, 0]) // a stake, and the explicit ✦0 of your own ground: both are the put-forward
      await assert.rejects(mod.promoteDraftOnStake({ actor: "wright", householdName: "wright", slug: "wright/b-draft", stamps }, env), refusedHeld, `stamps ${stamps}`);
    assert.deepEqual(await claimsOf("wright/b-draft"), [{ status: "draft" }], "the draft stays a draft");
  });
});

const deleting = (c, seams) => deleteOwnUpload({
  odb: paperOnPool(new pg.Pool({ connectionString: store.url("office_api"), max: 2, types: paperworkPoolTypes(pg) })),
  household: "wright", by: "wright", url: URL_OF(c), pool: new pg.Pool({ connectionString: store.url("office_api"), max: 3, types: paperworkPoolTypes(pg) }),
  draftsOf: { household: "wright", handles: new Set(["wright"]) },
  worldClone: world(), townClone: town(), replayDir: replays(), now: NOW, log: () => {}, del: async () => {}, seams,
});

test("THE RACE, the delete first: it holds the picture's row; a put-forward comes, waits, and once the claim is committed finds the file freed and refuses; nothing filed", { skip }, async () => {
  await seed();
  await q("UPDATE office_media SET unreferenced_since = NULL"); // (no rows yet)
  await upload("c");
  await q("UPDATE office_media SET unreferenced_since = NULL WHERE sha = $1", [SHA("c")]);
  await withDoor(async (mod, pool) => {
    let putForward = null;
    const r = await deleting("c", { underLock: async () => {
      putForward = file(mod, pool, leaveMark("c-lamp", URL_OF("c"))).then(() => "filed", (e) => e);
      await waiting(1);
    } });
    assert.deepEqual([r.deleted, r.purged], [true, true], JSON.stringify(r));
    assert.ok(refusedHeld(await putForward), `the put-forward refused: ${JSON.stringify(await putForward)}`);
  });
  assert.deepEqual(await claimsOf("wright/c-lamp"), [], "nothing printable was filed with a freed picture");
});

test("THE RACE, the put-forward first: it commits between the delete's slow read and its lock; the delete, once it holds the row, finds the picture hung and refuses; nothing freed", { skip }, async () => {
  await seed();
  await upload("d");
  await q("UPDATE office_media SET unreferenced_since = NULL WHERE sha = $1", [SHA("d")]);
  await withDoor(async (mod, pool) => {
    const r = await deleting("d", { afterSlow: () => file(mod, pool, leaveMark("d-lamp", URL_OF("d"))) });
    assert.deepEqual([r.refused?.code, r.refused?.defect], [409, "that file is still in use"], JSON.stringify(r));
  });
  assert.deepEqual(await claimsOf("wright/d-lamp"), [{ status: "pending" }]);
  assert.equal((await ledgerOf("d")).deleted_at, null, "never claimed");
});

test("the pen passes the picture's refusal through as the door's own answer, never as an unreachable store", { skip }, async () => {
  const pen = await import("../src/world2-pen.mjs");
  const pool = new pg.Pool({ connectionString: store.url("office_api"), max: 2 });
  pool.on("error", () => {});
  pen.__setPoolForTest(pool);
  try {
    const refusal = { error: "bounce", code: 422, defect: "the town no longer holds that file", hint: "x", mediaHeld: true };
    await assert.rejects(pen.penWrite({ actor: "wright", action: "leave-mark" }, { act: false, claimFn: async () => { throw refusal; } }),
      (e) => e === refusal, "the same refusal, not PenUnreachableError");
  } finally { pen.__setPoolForTest(null); await pool.end(); }
});
