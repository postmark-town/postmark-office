// history-recency.test.mjs — THE HISTORY IS READ ONLY AS FAR AS ITS WRITER SAYS IT REACHES (POS-737/b).
//
//   node --test test/history-recency.test.mjs   (the tree's own Postgres; CI starts its own)
//
// History counts as in use, and a household's own delete has no grace to wait for a clone to catch up. The
// settlement's photograph writes a window's journal in a clone of its own and pushes it, then records the printout's
// commit in the store (record_printout, world_snapshots.printout_sha). So the collector (media-sweep.mjs § printedAt):
//   · BEHIND: refuses a world clone that does not hold the newest recorded printout: its history stops short;
//   · MOVED: refuses when a printout is recorded while the history is read (the delete asks again under its row lock);
//   · BEFORE IT IS WRITTEN: an amend superseded in its own window is 'retracted' at once, and its picture is named by
//     that window's acts until the settlement writes them down; the claim row keeps it in use meanwhile.
// Invented houses and files throughout; storage is a stub.

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

import { startStore } from "./helpers/embedded-store.mjs";
import { NOW, world, town, replays, PNG, put } from "./helpers/media-fixtures.mjs";

const store = await startStore({ db: "history_recency_test" });
after(() => store.stop());
Object.assign(process.env, { OFFICE_PAPERWORK_STORE: "1" });

const pg = (await import("pg")).default;
const { uploadMedia, mediaQuota } = await import("../src/media.mjs");
const { deleteOwnUpload } = await import("../src/media-own-delete.mjs");
const { referenceSet } = await import("../src/media-sweep.mjs");
const { paperOnPool, paperworkPoolTypes } = await import("../src/paperwork.mjs");

const pools = [];
const fresh = () => { const p = new pg.Pool({ connectionString: store.url("office_api"), max: 3, types: paperworkPoolTypes(pg) }); p.on("error", () => {}); pools.push(p); return p; };
after(async () => { for (const p of pools) await p.end().catch(() => {}); });
const owner = await store.connect("world2_owner");
after(() => owner.end());

const keyOf = (h) => ({ household: h, handles: new Set([h]) });
for (const [i, h] of ["ava", "ben", "cid", "dot", "eli", "sam"].entries())
  await owner.query("INSERT INTO households (slug, ord, name, residents, since, declared_by) VALUES ($1, $2, $1, ARRAY[$1], '2026-08-01', $1)", [h, i]);
await owner.query("INSERT INTO windows (id, opens_at, closes_at, status) VALUES (1, now(), now() + interval '12 hours', 'open')");

const upload = (h) => uploadMedia({}, keyOf(h), paperOnPool(fresh()), { put, bytes: PNG });
const ledgerOf = async (h) => (await owner.query("SELECT deleted_at FROM office_media WHERE household = $1", [h])).rows[0];
const printed = (n, sha) => owner.query(
  "INSERT INTO world_snapshots (digest, marks_digest, marks, sealed_settlement, printout_sha, printed_at) VALUES ($1, $2, 0, $3, $4, now())",
  [String(n).repeat(64).slice(0, 64), "b".repeat(64), n, sha]);
const mainOf = (repo) => execFileSync("git", ["-C", repo, "rev-parse", "main"], { encoding: "utf8" }).trim();
const deleting = (h, url, { worldClone = world(), seams = {} } = {}) => deleteOwnUpload({
  odb: paperOnPool(fresh()), household: h, by: h, url, pool: fresh(), draftsOf: keyOf(h),
  worldClone, townClone: town(), replayDir: replays(), now: NOW, log: () => {}, del: async () => {}, seams });
const unreadHistory = async (h, r, unread = ["world-history"]) => {
  assert.deepEqual([r.refused?.code, r.refused?.unread], [503, unread], JSON.stringify(r));
  assert.equal((await ledgerOf(h)).deleted_at, null, "nothing freed");
  assert.equal((await mediaQuota(paperOnPool(fresh()), h)).used, PNG.length, "no quota released");
};

test("BEHIND: a world clone that does not hold the settlement's newest recorded printout reads no history; the delete frees nothing and the sweep's read refuses", async () => {
  await printed(1, "e".repeat(40)); // a printout this clone has not fetched
  const up = await upload("ava");
  try {
    await unreadHistory("ava", await deleting("ava", up.url), ["world-history", "replay-frames"]); // the frames hang on the history
    const set = await referenceSet({ worldClone: world(), townClone: town(), replayDir: replays(), pool: fresh(), officeFiles: [] });
    assert.equal(set.ok, false);
    assert.match(set.sources.find((s) => s.name === "world-history").error, /does not hold S1's printout \(eeeeeeeeeeee\).*stops short/);
  } finally { await owner.query("DELETE FROM world_snapshots"); }
});

test("CAUGHT UP: a clone that holds the newest recorded printout reads its history, and an unused file is freed", async () => {
  const w = world();
  await printed(2, mainOf(w));
  const up = await upload("ben");
  try {
    const r = await deleting("ben", up.url, { worldClone: w });
    assert.deepEqual([r.deleted, r.purged], [true, true], JSON.stringify(r));
  } finally { await owner.query("DELETE FROM world_snapshots"); }
});

test("MOVED: a printout recorded between the delete's history read and its row lock is history that read never saw; the delete frees nothing", async () => {
  const w = world();
  await printed(3, mainOf(w));
  const up = await upload("cid");
  // even a printout this clone holds: the read was checked against S3, and S4 came after it
  try {
    const r = await deleting("cid", up.url, { worldClone: w, seams: { afterSlow: () => printed(4, mainOf(w)) } });
    await unreadHistory("cid", r);
  } finally { await owner.query("DELETE FROM world_snapshots"); }
});

test("BEFORE IT IS WRITTEN: an amend superseded in its own window ('retracted') keeps its picture in use, for the delete and the sweep alike", async () => {
  const up = await upload("dot");
  await owner.query(
    `INSERT INTO claims (window_id, class, claimant, household, status, body, geometry, bbox, stake, data, slug)
     VALUES (1, 'sited', 'sam', 'hh:sam', 'retracted', 'invented', '{}'::jsonb, '((0,0),(1,1))'::box, 1, $1, 'sam/replaced')`,
    [JSON.stringify({ by: "sam", image: up.url })]);
  const r = await deleting("dot", up.url);
  assert.deepEqual([r.refused?.code, r.refused?.defect, r.refused?.in_use], [409, "that file is still in use", ["store:claims"]], JSON.stringify(r));
  const set = await referenceSet({ worldClone: world(), townClone: town(), replayDir: replays(), pool: fresh(), officeFiles: [] });
  assert.equal(set.keys.has(`dot/${up.sha}.png`), true, "the sweep keeps it too");
  // a private draft is still never read (another household's does not reserve the picture, as ruled)
  const eli = await upload("eli");
  await owner.query(
    `INSERT INTO claims (window_id, class, claimant, household, status, body, geometry, bbox, stake, data, slug)
     VALUES (1, 'sited', 'sam', 'hh:sam', 'draft', 'invented', '{}'::jsonb, '((0,0),(1,1))'::box, 0, $1, 'sam/private')`,
    [JSON.stringify({ by: "sam", image: eli.url })]);
  const freed = await deleting("eli", eli.url);
  assert.deepEqual([freed.deleted, freed.purged], [true, true], JSON.stringify(freed));
});
