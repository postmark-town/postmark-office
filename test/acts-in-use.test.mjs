// acts-in-use.test.mjs — THE TOWN'S PUBLIC ACTS ARE IN USE (POS-737/b).
//
//   node --test test/acts-in-use.test.mjs   (the tree's own Postgres; CI starts its own)
//
// The acts are the record the history is written from, and an act names a picture before any log or replay shows it.
// So both deletion callers read every public act, fresh, in the fast half (under the delete's row lock), and the pen's
// act writer takes each named file's ledger row in the act's own transaction (media.mjs § touchHeldIn):
//   · AN ACT ALONE keeps a file: refused in the record's words (never "take it down"); the sweep keeps it too;
//   · AN ACT COMMITTED BEFORE THE CLAIM is in the claim's read: whether it lands between the slow read and the lock,
//     or holds the row first and the delete waits for it;
//   · AN ACT THAT COMES DURING THE CLAIM waits for the claim to commit, so it is after the deletion, never before it.
// Nothing refuses an act: an address in speech is anyone's to write. Invented houses and files; storage is a stub.

import test, { after } from "node:test";
import assert from "node:assert/strict";

import { startStore } from "./helpers/embedded-store.mjs";
import { NOW, world, town, replays, PNG, put } from "./helpers/media-fixtures.mjs";

const store = await startStore({ db: "acts_in_use_test" });
after(() => store.stop());
Object.assign(process.env, { OFFICE_PAPERWORK_STORE: "1" });

const pg = (await import("pg")).default;
const { uploadMedia, mediaQuota } = await import("../src/media.mjs");
const { deleteOwnUpload } = await import("../src/media-own-delete.mjs");
const { referenceSet } = await import("../src/media-sweep.mjs");
const { insertAct } = await import("../src/world2-pen.mjs");
const { deleteMediaAtOffice, IN_USE_WORDS } = await import("../src/household-media.mjs");
const { paperOnPool, paperworkPoolTypes } = await import("../src/paperwork.mjs");

const pools = [], clients = [];
const fresh = () => { const p = new pg.Pool({ connectionString: store.url("office_api"), max: 3, types: paperworkPoolTypes(pg) }); p.on("error", () => {}); pools.push(p); return p; };
after(async () => { for (const c of clients) await c.end().catch(() => {}); for (const p of pools) await p.end().catch(() => {}); });
const owner = await store.connect("world2_owner");
after(() => owner.end());
const writer = async () => { const c = new pg.Client({ connectionString: store.url("office_api") }); await c.connect(); c.on("error", () => {}); clients.push(c); return c; };

const keyOf = (h) => ({ household: h, handles: new Set([h]) });
for (const [i, h] of ["ada", "bo", "cy", "di", "sam"].entries())
  await owner.query("INSERT INTO households (slug, ord, name, residents, since, declared_by) VALUES ($1, $2, $1, ARRAY[$1], '2026-08-01', $1)", [h, i]);

const upload = (h) => uploadMedia({}, keyOf(h), paperOnPool(fresh()), { put, bytes: PNG });
const stored = async (h) => ({ ledger: (await owner.query("SELECT deleted_at FROM office_media WHERE household = $1", [h])).rows[0], used: (await mediaQuota(paperOnPool(fresh()), h)).used });
const deleting = (h, url, { seams = {}, del = async () => {} } = {}) => deleteOwnUpload({
  odb: paperOnPool(fresh()), household: h, by: h, url, pool: fresh(), draftsOf: keyOf(h),
  worldClone: world(), townClone: town(), replayDir: replays(), now: NOW, log: () => {}, del, seams });
/** A resident's spoken line quoting an address, written by the pen's own act writer on `c`, in a transaction it opened. */
const sayAct = (c, url) => insertAct(c, { written_at: new Date().toISOString(), crossing: null, actor: "sam", action: "say", object: "sam",
  class: "voice", payload: JSON.stringify({ text: `look: ${url}` }) });
const lockWaits = async () => Number((await owner.query("SELECT count(*) AS n FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid WHERE NOT l.granted AND a.datname = current_database()")).rows[0].n);
const until = async (cond, what) => { for (const by = Date.now() + 20_000; !(await cond());) { if (Date.now() > by) throw new Error(`never: ${what}`); await new Promise((ok) => setTimeout(ok, 10)); } };
const RECORD = /the town's record \(an act, a log of a crossing, or a public replay\) names it/;

test("AN ACT ALONE keeps a file: refused in the record's words, never advice to take it down; the household reads the record's kind; the sweep keeps it", async () => {
  const up = await upload("ada");
  const before = await stored("ada");
  const c = await writer();
  await c.query("BEGIN"); await sayAct(c, up.url); await c.query("COMMIT");
  const asked = [];
  const r = await deleting("ada", up.url, { del: async (k) => { asked.push(k); } });
  assert.deepEqual([r.refused?.code, r.refused?.defect, r.refused?.in_use], [409, "that file is still in use", ["store:acts"]], JSON.stringify(r));
  assert.match(r.refused.hint, RECORD);
  assert.doesNotMatch(r.refused.hint, /take it down/);
  const door = await deleteMediaAtOffice({ url: up.url }, keyOf("ada"), { odb: paperOnPool(fresh()),
    sources: { worldClone: world(), townClone: town(), replayDir: replays(), pool: fresh(), draftsOf: keyOf("ada") }, del: async () => {} });
  assert.deepEqual([door.code, door.in_use], [409, [IN_USE_WORDS.past]]);
  const set = await referenceSet({ worldClone: world(), townClone: town(), replayDir: replays(), pool: fresh(), officeFiles: [] });
  assert.equal(set.keys.has(`ada/${up.sha}.png`), true, "the sweep keeps it too");
  assert.deepEqual([await stored("ada"), asked], [before, []], "nothing claimed, nothing off the wall, storage untouched");
});

test("AN ACT COMMITTED BETWEEN THE DELETE'S SLOW READ AND ITS LOCK is in the claim's read; nothing freed", async () => {
  const up = await upload("bo");
  const before = await stored("bo");
  const asked = [];
  const r = await deleting("bo", up.url, { del: async (k) => { asked.push(k); }, seams: { afterSlow: async () => {
    const c = await writer(); await c.query("BEGIN"); await sayAct(c, up.url); await c.query("COMMIT");
  } } });
  assert.deepEqual([r.refused?.code, r.refused?.defect], [409, "that file is still in use"], JSON.stringify(r));
  assert.match(r.refused.hint, RECORD, "the record's words, even though the act's commit also cleared the delete's token");
  assert.deepEqual([await stored("bo"), asked], [before, []]);
});

test("AN ACT THAT HOLDS THE ROW FIRST: the delete waits on it, and reads it once it commits; nothing freed", async () => {
  const up = await upload("cy");
  const before = await stored("cy");
  const c = await writer();
  await c.query("BEGIN"); await sayAct(c, up.url); // the act's transaction holds the file's row, not yet committed
  const asked = [];
  const r = deleting("cy", up.url, { del: async (k) => { asked.push(k); } });
  await until(async () => (await lockWaits()) >= 1, "the delete waits on the act's row");
  await c.query("COMMIT");
  const done = await r;
  assert.deepEqual([done.refused?.code, done.refused?.defect], [409, "that file is still in use"], JSON.stringify(done));
  assert.deepEqual([await stored("cy"), asked], [before, []]);
});

test("AN ACT THAT COMES DURING THE CLAIM waits for the claim to commit: the file is freed first, and the act, never refused, is after it", async () => {
  const up = await upload("di");
  let actDone = null, waited = false;
  const r = await deleting("di", up.url, { seams: { beforeCommit: async () => {
    const c = await writer();
    await c.query("BEGIN");
    actDone = sayAct(c, up.url).then(() => c.query("COMMIT")).then(() => "committed");
    // the act's writer takes the file's row, which the delete holds: it waits, and cannot commit before the claim
    await until(async () => (await lockWaits()) >= 1 || actDone === "committed", "the act's writer came to the row");
    waited = (await lockWaits()) >= 1;
  } } });
  assert.deepEqual([r.deleted, r.purged], [true, true], JSON.stringify(r));
  assert.equal(waited, true, "the act waited on the delete's row: it could not commit before the deletion claim");
  assert.equal(await actDone, "committed", "and was written, after: an address is anyone's to say");
  const { rows: [act] } = await owner.query("SELECT inserted_at FROM acts WHERE payload::text LIKE $1", [`%${up.sha}%`]);
  const { rows: [led] } = await owner.query("SELECT deleted_at FROM office_media WHERE household = 'di'");
  assert.ok(act && led.deleted_at, "both stand: the deletion, and the act after it");
});
