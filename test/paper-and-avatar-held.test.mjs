// paper-and-avatar-held.test.mjs — A TEXT IN THE TOWN, AND AN AVATAR FOUND AGAIN, AGAINST A HOUSEHOLD'S DELETE (POS-737).
//
//   node --test test/paper-and-avatar-held.test.mjs   (the tree's own Postgres; CI starts its own)
//
// The town source counts a media address anywhere in the town's tree, so a profile's bio naming one is a use. A live
// paper write takes the town clone's lane from before its file write's snapshot until its commit, and clears the
// clock of a file its text names (town-updates.mjs § paperDoor; media.mjs § inTownLane, § touchHeld); a household's
// delete makes its last town read and its claim in the same lane (media-own-delete.mjs). So:
//   · A BIO FIRST: committed after the delete's slow read, before its decision: the delete finds it, frees nothing;
//   · A BIO DURING THE DECISION: it waits for the claim, then lands, still quoting the address (any text may);
//   · A BIO HELD AT ITS CLOCK TOUCH, INSIDE THE LANE: the delete's decision waits for it, then finds it.
// The avatar door mints or finds again its upload, then writes the town file in the file's lane under the held
// fence (edit.mjs § updateProfileAvatar): an upload found again ('already') is fenced like a fresh one, both orders.
// Invented houses and files; storage is a stub.

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { startStore } from "./helpers/embedded-store.mjs";
import { NOW, world, town, replays, PNG, put } from "./helpers/media-fixtures.mjs";

const store = await startStore({ db: "paper_and_avatar_held_test" });
after(() => store.stop());
// the box's paper door: the town log on (TOWN_SINGLE_LOG=1), so each edit also writes its journal row to the store
const ENV = { OFFICE_PAPERWORK_STORE: "1", WORLD2_PG: "1", WORLD2_PG_URL: store.url("office_api"), TOWN_SINGLE_LOG: "1" };
Object.assign(process.env, ENV);

const pg = (await import("pg")).default;
const { uploadMedia, useMediaLedger, mediaQuota, __laneDepthForTest, __townLaneDepthForTest } = await import("../src/media.mjs");
const { deleteOwnUpload } = await import("../src/media-own-delete.mjs");
const { paperOnPool, paperworkPoolTypes } = await import("../src/paperwork.mjs");
const acts = await import("../src/world2-acts.mjs");
const { updateProfileAtDoor, updateProfileAvatar } = await import("../src/edit.mjs");

const pools = [];
const fresh = (max = 3) => { const p = new pg.Pool({ connectionString: store.url("office_api"), max, types: paperworkPoolTypes(pg) }); p.on("error", () => {}); pools.push(p); return p; };
after(async () => { acts.__setPoolForTest(null); for (const p of pools) await p.end().catch(() => {}); });
const owner = await store.connect("world2_owner");
after(() => owner.end());

const keyOf = (h) => ({ household: h, handles: new Set([h]) });
for (const [i, h] of ["lee", "may", "nia", "kay", "oz", "sam"].entries())
  await owner.query("INSERT INTO households (slug, ord, name, residents, since, declared_by) VALUES ($1, $2, $1, ARRAY[$1], '2026-08-01', $1)", [h, i]);
acts.__setPoolForTest(fresh(2));
const LEDGER = paperOnPool(fresh());
useMediaLedger(LEDGER);

const upload = (h) => uploadMedia({}, keyOf(h), paperOnPool(fresh()), { put, bytes: PNG });
const stored = async (h) => ({ ledger: (await owner.query("SELECT deleted_at FROM office_media WHERE household = $1", [h])).rows[0], used: (await mediaQuota(paperOnPool(fresh()), h)).used });
const deleting = (h, url, { townClone, seams = {}, del = async () => {} }) => deleteOwnUpload({
  odb: paperOnPool(fresh()), household: h, by: h, url, pool: fresh(), draftsOf: keyOf(h),
  worldClone: world(), townClone, replayDir: replays(), now: NOW, log: () => {}, del, seams });
const profileOf = (clone, who = "sam") => { const f = join(clone, "WHITE_PAGES", who, "PROFILE.md"); return existsSync(f) ? readFileSync(f, "utf8") : ""; };
const clean = (clone) => execFileSync("git", ["-C", clone, "status", "--porcelain"], { encoding: "utf8" }).trim();
const bio = (clone, url) => updateProfileAtDoor({ handle: "sam", bio: `the lamp I painted: ${url}` }, keyOf("sam"), null, clone, paperOnPool(fresh()));
const until = async (cond, what) => { for (const by = Date.now() + 20_000; !(await cond());) { if (Date.now() > by) throw new Error(`never: ${what}`); await new Promise((ok) => setTimeout(ok, 10)); } };
const FREED = "the town no longer holds that file";

test("A BIO FIRST: committed after the delete's slow read, before its decision; the delete finds it and frees nothing", async () => {
  const up = await upload("lee"), clone = town(), before = await stored("lee"), asked = [];
  const r = await deleting("lee", up.url, { townClone: clone, del: async (k) => { asked.push(k); }, seams: { afterSlow: () => bio(clone, up.url) } });
  assert.deepEqual([r.refused?.code, r.refused?.defect], [409, "that file is still in use"], JSON.stringify(r));
  assert.match(profileOf(clone), new RegExp(up.sha));
  assert.deepEqual([await stored("lee"), asked], [before, []], "nothing claimed, nothing off the wall, storage untouched");
});

test("A BIO DURING THE DECISION: it waits in the town's lane while the delete claims, then lands, still quoting the address", async () => {
  const up = await upload("may"), clone = town();
  let late = null, atCommit = null;
  const r = await deleting("may", up.url, { townClone: clone, seams: {
    inLane: async () => {
      late = bio(clone, up.url).then((v) => ({ v }), (e) => ({ e }));
      // queued behind the decision, or (a door without the lane) already landed: the assertion below tells them apart
      await until(() => __townLaneDepthForTest(clone) >= 2 || new RegExp(up.sha).test(profileOf(clone)), "the bio came to the town");
    },
    beforeCommit: () => { atCommit = profileOf(clone); },
  } });
  assert.deepEqual([r.deleted, r.purged], [true, true], JSON.stringify(r));
  assert.doesNotMatch(atCommit ?? "", new RegExp(up.sha), "as the claim commits, no town text names the file");
  const { v, e } = await late;
  assert.equal(e, undefined, `the bio is never refused: ${e?.defect ?? e}`);
  assert.ok(v, "it lands");
  assert.match(profileOf(clone), new RegExp(up.sha), "after the claim, quoting the address");
});

test("A BIO HELD AT ITS CLOCK TOUCH, INSIDE THE TOWN'S LANE: the delete reads the town, then its decision waits for the bio, and finds it", async () => {
  const up = await upload("nia"), clone = town(), before = await stored("nia"), asked = [];
  const tiny = fresh(1);
  useMediaLedger(paperOnPool(tiny)); // the ledger the bio's touch asks, its one connection held
  const hold = await tiny.connect();
  let released = false;
  try {
    const late = bio(clone, up.url).then((v) => ({ v }), (e) => ({ e }));
    await until(() => tiny.waitingCount >= 1, "the bio waits at its touch (inside the lane, on the box's door)");
    const settled = { done: false };
    const deletion = deleting("nia", up.url, { townClone: clone, del: async (k) => { asked.push(k); } }).finally(() => { settled.done = true; });
    await until(() => settled.done || __townLaneDepthForTest(clone) >= 2, "the delete came to the town's lane");
    hold.release(); released = true;
    const r = await deletion;
    await late;
    assert.deepEqual([r.refused?.code, r.refused?.defect], [409, "that file is still in use"], JSON.stringify(r));
    assert.match(profileOf(clone), new RegExp(up.sha));
    assert.deepEqual([await stored("nia"), asked], [before, []], "nothing claimed, nothing off the wall, storage untouched");
  } finally { if (!released) hold.release(); useMediaLedger(LEDGER); }
});

test("A BIO WHOSE PICTURE'S CLOCK CANNOT BE CLEARED IS NOT WRITTEN: the ledger does not answer, so nothing is published; a bio naming no picture is written as ever", async () => {
  const up = await upload("lee"), clone = town();
  const dead = fresh(1); await dead.end();
  useMediaLedger(paperOnPool(dead)); // a ledger that does not answer
  try {
    await assert.rejects(bio(clone, up.url), (e) => e?.code === 503 && /could not record that this text names a picture/.test(e.defect));
    assert.doesNotMatch(profileOf(clone), new RegExp(up.sha), "nothing published");
    const plain = await updateProfileAtDoor({ handle: "sam", bio: "the lamp I painted" }, keyOf("sam"), null, clone, paperOnPool(fresh()));
    assert.ok(plain, "a text naming no picture needs no clock");
    assert.match(profileOf(clone), /the lamp I painted/);
  } finally { useMediaLedger(LEDGER); }
});

// ── the avatar, its upload found again ('already': the same bytes, the same household) ─────────────────────────────
const avatar = (clone) => updateProfileAvatar({ handle: "kay", image: PNG.toString("base64") }, keyOf("kay"), null, clone, paperOnPool(fresh()), { upload: uploadMedia });

const lockWaits = async () => Number((await owner.query("SELECT count(*) AS n FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid WHERE NOT l.granted AND a.datname = current_database()")).rows[0].n);

test("THE AVATAR FOUND AGAIN, the delete first: it comes as the claim is about to commit, waits on the claimed row, then is refused and commits nothing", async () => {
  const up = await upload("kay"), clone = town();
  let late = null, settled = false;
  // the delete has claimed (its row held, not yet committed): the avatar's held check, a hang's, waits on that row
  const r = await deleting("kay", up.url, { townClone: clone, seams: { beforeCommit: async () => {
    late = avatar(clone).then((v) => ({ v }), (e) => ({ e })).finally(() => { settled = true; });
    await until(async () => settled || (await lockWaits()) >= 1, "the avatar waits on the claimed row");
  } } });
  assert.deepEqual([r.deleted, r.purged], [true, true], JSON.stringify(r));
  const { v, e } = await late;
  assert.equal(e?.defect, FREED, JSON.stringify(v ?? e));
  assert.doesNotMatch(profileOf(clone, "kay"), new RegExp(up.sha), "the town file never names a freed picture");
  assert.equal(clean(clone), "", "and the clone is left as it was");
});

test("THE AVATAR FOUND AGAIN, the avatar first: committed between the delete's slow read and its decision; the delete frees nothing", async () => {
  const up = await upload("oz"), clone = town(), before = await stored("oz"), asked = [];
  // the same bytes, oz's own: the avatar door finds that upload again
  const found = () => updateProfileAvatar({ handle: "oz", image: PNG.toString("base64") }, keyOf("oz"), null, clone, paperOnPool(fresh()), { upload: uploadMedia });
  let answer = null;
  const r = await deleting("oz", up.url, { townClone: clone, del: async (k) => { asked.push(k); }, seams: { afterSlow: async () => { answer = await found(); } } });
  assert.equal(answer?.already, true, "the upload was found again, not minted");
  assert.deepEqual([r.refused?.code, r.refused?.defect], [409, "that file is still in use"], JSON.stringify(r));
  assert.match(profileOf(clone, "oz"), new RegExp(up.sha));
  assert.deepEqual([await stored("oz"), asked], [before, []], "nothing claimed, nothing off the wall, storage untouched");
});
