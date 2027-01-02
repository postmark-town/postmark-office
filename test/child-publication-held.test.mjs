// child-publication-held.test.mjs — A LOCKED CHILD'S PUBLIC TEXT AGAINST A HOUSEHOLD'S DELETE (POS-737).
//
//   node --test test/child-publication-held.test.mjs   (the tree's own Postgres; CI starts its own)
//
// A founding prints the founder's full address into the town clone from a child process under town.lock (declare-exec,
// join-bind-exec), and the town source counts an address anywhere in the town's tree. An exclusive locked child takes
// the office's turn on its town clone in its parent, before it spawns, until it exits (town-lock.mjs §
// execUnderTownLock); a household's delete makes its last town read and its claim in the same turn. So:
//   · A FOUNDING FIRST, between the delete's slow read and its decision: found, and the file is kept;
//   · A FOUNDING THAT COMES WHILE THE DELETE HOLDS THE ROW: it waits for the claim, then prints, still quoting the
//     address; as the claim commits, no town text names the file (without the turn it would: the harm);
//   · THE TURN'S WAIT IS BOUNDED like flock's, in flock's busy shape;
//   · THE DAILY SWEEP, ALREADY PLANNED (another process: no lane, a plan read once, claims by the clock): the child's
//     picture has its clock cleared before it prints, so the sweep's claim misses;
//   · AN AVATAR FOUND AGAIN, ITS SESSION LOST AFTER ITS COMMIT, AGAINST THAT SWEEP: its clock was cleared durably first;
//   · A CHANGED TOKEN AND A READ THAT FAILS stay unread (503), never a hang with advice.
// The child is synthetic (helpers/address-print-exec.mjs) but runs the office's own wrapper and a real flock on a
// temporary lock file. Invented houses and files; storage is a stub.

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { tempDir } from "./helpers/temp-dir.mjs";
import { startStore } from "./helpers/embedded-store.mjs";
import { NOW, world, town, replays, PNG, put } from "./helpers/media-fixtures.mjs";

const store = await startStore({ db: "child_publication_held_test" });
after(() => store.stop());
const ENV = { OFFICE_PAPERWORK_STORE: "1", WORLD2_PG: "1", WORLD2_PG_URL: store.url("office_api") };
Object.assign(process.env, ENV, { TOWN_LOCK: join(tempDir("child-lock-"), "town.lock") });

const pg = (await import("pg")).default;
const { uploadMedia, mediaQuota, useMediaLedger, ownTransaction, __townLaneDepthForTest } = await import("../src/media.mjs");
const { runSweep } = await import("../src/media-sweep.mjs");
const { updateProfileAvatar } = await import("../src/edit.mjs");
const { deleteOwnUpload } = await import("../src/media-own-delete.mjs");
const { paperOnPool, paperworkPoolTypes } = await import("../src/paperwork.mjs");
const { execUnderTownLock, lockTimedOut } = await import("../src/town-lock.mjs");
const { inLane, inLaneWithin } = await import("../src/media-lanes.mjs");

const pools = [];
const fresh = () => { const p = new pg.Pool({ connectionString: store.url("office_api"), max: 3, types: paperworkPoolTypes(pg) }); p.on("error", () => {}); pools.push(p); return p; };
after(async () => { for (const p of pools) await p.end().catch(() => {}); });
const owner = await store.connect("world2_owner");
after(() => owner.end());

const keyOf = (h) => ({ household: h, handles: new Set([h]) });
for (const [i, h] of ["pam", "quil", "rus", "sol", "tam", "sam"].entries())
  await owner.query("INSERT INTO households (slug, ord, name, residents, since, declared_by) VALUES ($1, $2, $1, ARRAY[$1], '2026-08-01', $1)", [h, i]);

const EXEC = fileURLToPath(new URL("./helpers/address-print-exec.mjs", import.meta.url));
const upload = (h) => uploadMedia({}, keyOf(h), paperOnPool(fresh()), { put, bytes: PNG });
const stored = async (h) => ({ ledger: (await owner.query("SELECT deleted_at FROM office_media WHERE household = $1", [h])).rows[0], used: (await mediaQuota(paperOnPool(fresh()), h)).used });
const deleting = (h, url, { townClone, seams = {}, del = async () => {} }) => deleteOwnUpload({
  odb: paperOnPool(fresh()), household: h, by: h, url, pool: fresh(), draftsOf: keyOf(h),
  worldClone: world(), townClone, replayDir: replays(), now: NOW, log: () => {}, del, seams });
/** A founding's public card, printed by a locked child through the office's own wrapper, naming `url` in its address. */
const found = (clone, url) => execUnderTownLock(EXEC, JSON.stringify({ handle: "sam", full_address: `The Lamp House, 1 Quay Row (its sign: ${url})` }), { ...process.env, TOWN_CLONE: clone });
const addressOf = (clone) => { const f = join(clone, "WHITE_PAGES", "sam", "ADDRESS.md"); return existsSync(f) ? readFileSync(f, "utf8") : ""; };
const until = async (cond, what) => { for (const by = Date.now() + 20_000; !(await cond());) { if (Date.now() > by) throw new Error(`never: ${what}`); await new Promise((ok) => setTimeout(ok, 10)); } };

test("A FOUNDING FIRST: its locked child prints the address between the delete's slow read and its decision; the delete finds it and frees nothing", async () => {
  const up = await upload("pam"), clone = town(), before = await stored("pam"), asked = [];
  const r = await deleting("pam", up.url, { townClone: clone, del: async (k) => { asked.push(k); }, seams: { afterSlow: () => found(clone, up.url) } });
  assert.deepEqual([r.refused?.code, r.refused?.defect, r.refused?.in_use], [409, "that file is still in use", ["town"]], JSON.stringify(r));
  assert.match(addressOf(clone), new RegExp(up.sha));
  assert.deepEqual([await stored("pam"), asked], [before, []], "nothing claimed, nothing off the wall, storage untouched");
});

test("A FOUNDING THAT COMES WHILE THE DELETE HOLDS THE ROW: its child waits for the claim, then prints, still quoting the address; as the claim commits no town text names the file", async () => {
  const up = await upload("quil"), clone = town();
  let founding = null, atCommit = null;
  const r = await deleting("quil", up.url, { townClone: clone, seams: {
    underLock: async () => {
      founding = found(clone, up.url).then((v) => ({ v }), (e) => ({ e }));
      // queued behind the decision, or (a wrapper without the turn) already printed: the assertion below tells them apart
      await until(() => __townLaneDepthForTest(clone) >= 2 || new RegExp(up.sha).test(addressOf(clone)), "the founding came to the town");
    },
    beforeCommit: () => { atCommit = addressOf(clone); },
  } });
  assert.deepEqual([r.deleted, r.purged], [true, true], JSON.stringify(r));
  assert.doesNotMatch(atCommit ?? "", new RegExp(up.sha), "as the claim commits, no town text names the file");
  const { v, e } = await founding;
  assert.equal(e, undefined, `the founding is never refused: ${e?.message ?? e}`);
  assert.ok(JSON.parse(v.trim().split("\n").at(-1)).commit, "it prints");
  assert.match(addressOf(clone), new RegExp(up.sha), "after the claim, quoting the address");
});

test("THE TURN'S WAIT IS BOUNDED, in flock's busy shape: a caller that gives up never runs, and the order behind it holds", async () => {
  const k = "town:/bounded-turn-test";
  let release;
  const held = inLane(k, () => new Promise((ok) => { release = ok; }));
  const ran = [];
  const gaveUp = inLaneWithin(k, 50, () => { ran.push("gave-up"); });
  const next = inLane(k, () => { ran.push("next"); });
  await assert.rejects(gaveUp, (e) => lockTimedOut(e), "the busy shape every caller already answers LOCK_BUSY for");
  release(); await held; await next;
  assert.deepEqual(ran, ["next"], "the one that gave up never ran; the one behind it did");
});

// ── the daily sweep: another process, with a plan read once, claiming by the clock ─────────────────────────────────
const DAY = 24 * 60 * 60 * 1000;
const oldClock = (h) => owner.query("UPDATE office_media SET unreferenced_since = 1 WHERE household = $1", [h]); // unused since long ago: due
const sweeping = (clone, seams) => runSweep({ odb: paperOnPool(fresh()), worldClone: world(), townClone: clone, replayDir: replays(), pool: fresh(),
  apply: true, now: NOW + 40 * DAY, del: async () => {}, officeFiles: [], seams });
const ledgerOf = async (h) => (await owner.query("SELECT deleted_at FROM office_media WHERE household = $1", [h])).rows[0];
const endSession = async (pid) => {
  const { rows: [r] } = await fresh().query("SELECT pg_terminate_backend($1) AS ended", [pid]);
  assert.equal(r.ended, true, "the session was ended");
  await until(async () => !(await owner.query("SELECT 1 FROM pg_stat_activity WHERE pid = $1", [pid])).rows.length, "the session is gone");
};

test("THE DAILY SWEEP, ALREADY PLANNED: a founding's child prints the address after the sweep read its plan; the picture's clock was cleared first, so the claim misses and nothing is freed", async () => {
  useMediaLedger(paperOnPool(fresh())); // the ledger the office registers: the wrapper's touch asks it
  const up = await upload("rus"), clone = town();
  await oldClock("rus");
  let due = null;
  const r = await sweeping(clone, { afterPlan: async () => {
    due = (await owner.query("SELECT 1 FROM office_media WHERE household = 'rus' AND deleted_at IS NULL")).rows.length;
    await found(clone, up.url);
  } });
  assert.equal(due, 1, "the plan found the file live, unused and due");
  assert.ok(r.due?.rows?.some((x) => x.url.includes(up.sha)), `it was on the plan: ${JSON.stringify(r.due)}`);
  assert.equal(r.freed?.rows?.some((x) => JSON.stringify(x).includes(up.sha)) ?? false, false, JSON.stringify(r.freed));
  assert.equal((await ledgerOf("rus")).deleted_at, null, "not claimed: the clock it planned on was gone");
  assert.match(addressOf(clone), new RegExp(up.sha));
});

test("AN AVATAR FOUND AGAIN, ITS SESSION LOST AFTER ITS TOWN COMMIT, AGAINST AN ALREADY-PLANNED SWEEP: its old clock was cleared durably first, so the sweep frees nothing", async () => {
  useMediaLedger(paperOnPool(fresh()));
  const up = await upload("sol"), clone = town();
  await oldClock("sol");
  let planned, go;
  const at = new Promise((ok) => { planned = ok; }), onward = new Promise((ok) => { go = ok; });
  const sweep = sweeping(clone, { afterPlan: async () => { planned(); await onward; } });
  await at;
  // the fence's transaction: the town file commits, then the store ends the session before the transaction ends, and
  // the planned sweep makes its claims in that moment (its reset rolled back, the recovery not yet run)
  const transaction = (fn) => ownTransaction(ENV)(async (client) => {
    const pid = (await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
    const out = await fn(client);
    await endSession(pid);
    go(); await sweep;
    return out;
  });
  const answer = await updateProfileAvatar({ handle: "sol", image: PNG.toString("base64") }, keyOf("sol"), null, clone, paperOnPool(fresh()), { upload: uploadMedia, transaction });
  const r = await sweep;
  assert.equal(answer?.already, true, "the upload was found again");
  assert.equal(r.freed?.rows?.some((x) => JSON.stringify(x).includes(up.sha)) ?? false, false, JSON.stringify(r.freed));
  assert.equal((await ledgerOf("sol")).deleted_at, null, "the published avatar's file is kept");
  const f = join(clone, "WHITE_PAGES", "sol", "PROFILE.md");
  assert.match(existsSync(f) ? readFileSync(f, "utf8") : "", new RegExp(up.sha));
});

test("A CHANGED TOKEN AND A READ THAT FAILS: the delete's fenced read could not read the store, so it is unread (503) in the public words, never a hang with advice to take anything down", async () => {
  const up = await upload("tam"), clone = town(), before = await stored("tam"), asked = [];
  try {
    const r = await deleting("tam", up.url, { townClone: clone, del: async (k) => { asked.push(k); }, seams: { afterSlow: async () => {
      await owner.query("UPDATE office_media SET unreferenced_since = NULL WHERE household = 'tam'"); // the token changes (a hang)
      await owner.query("REVOKE SELECT ON posts FROM office_api");                                    // and a store source cannot be read
    } } });
    assert.equal(r.refused?.code, 503, JSON.stringify(r));
    assert.ok(r.refused.unread?.includes("store:posts"), JSON.stringify(r.refused));
    assert.doesNotMatch(JSON.stringify(r), /take it down|hangs somewhere/);
    assert.deepEqual([await stored("tam"), asked], [{ ...before, ledger: { deleted_at: null } }, []]);
  } finally { await owner.query("GRANT SELECT ON posts TO office_api"); }
});
