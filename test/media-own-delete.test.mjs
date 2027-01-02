// media-own-delete.test.mjs — POS-737/c: a household deletes its own upload that nothing uses, on the daily
// sweep's own reference set (history and public replays count as in use), at once, with a receipt. These run
// on the file ledger (one process, the token's claim); the store's fence, with the ledger row held while the
// store is read again, is test/media-own-delete-store.test.mjs. Storage is a stub throughout.
//
//   node --test test/media-own-delete.test.mjs

import test from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  NOW, sha, url, ledger, row, repo, crossing, sources, LEDGER, stubDel, HISTORY,
  HUNG_MARK, HUNG_DRAFT, HUNG_FACE, OLD, LOOSE, GONE, PNG, KEY, put,
} from "./helpers/media-fixtures.mjs";

const { MEDIA_BASE, mediaHeldRefusal, mediaQuota, mediaLedgerRows, uploadMedia } = await import("../src/media.mjs");
const { referenceSet, runSweep, DAY_MS } = await import("../src/media-sweep.mjs");
const { deleteOwnUpload, HOUSEHOLD_DELETE_REASON } = await import("../src/media-own-delete.mjs");

// LAW (Darko, 2026-11-21 21:18 EST, POS-737/c, "Yes, both"): "give a household a
// delete for its own pictures that nothing uses, with a receipt. Deletion is
// permanent; a picture still in use can't be deleted." Wright's return (02:21Z):
// "using the sweep's own reference check. It's refused while anything still uses
// the picture, and it leaves a receipt. The bytes leave the household's 200 MB
// wall at once."

/** The sweep's own sources over the fixture town; the store is left out (no pool here). */
const srcs = (over = {}) => ({ ...sources(), pool: null, officeFiles: [], ...over });
const own = (db, household, u, over = {}) => deleteOwnUpload({ odb: db, household, by: household, url: u, ...srcs(), now: NOW, log: () => {}, ...over });
const live = (db, household, s) => { const r = row(db, household, s); return [r.deleted_at, r.purged_at]; };
const untouched = (db) => db.prepare("SELECT count(*) AS n FROM media WHERE deleted_at IS NOT NULL OR unreferenced_since IS NOT NULL").get().n;

test("POS-737/c: an own upload nothing uses is deleted AT ONCE, no grace: claimed, original and copies deleted, purged, its bytes off the wall once, with a receipt", async () => {
  const db = new DatabaseSync(":memory:");
  const up = await uploadMedia({}, KEY("eve", "eve"), db, { put, bytes: PNG });
  assert.equal(row(db, "eve", up.sha).unreferenced_since, null, "precondition: no clock runs, so the sweep would wait 30 days");
  assert.equal((await mediaQuota(db, "eve")).used, PNG.length);
  const { keys, del } = stubDel();
  const r = await own(db, "eve", up.url, { del });
  assert.equal(r.refused, undefined, JSON.stringify(r.refused));
  assert.deepEqual([r.deleted, r.purged, r.freed_bytes], [true, true, PNG.length]);
  assert.deepEqual(keys, [`media/eve/${up.sha}.png`, `media/eve/${up.sha}-96.png`, `media/eve/${up.sha}-256.png`], "the original first, then its copies");
  const after = row(db, "eve", up.sha);
  assert.deepEqual([after.deleted_cause, after.deleted_by, after.deleted_reason, after.deleted_at, after.purged_at],
    ["household", "eve", HOUSEHOLD_DELETE_REASON, NOW, NOW]);
  assert.deepEqual(r.receipt, { url: up.url, household: "eve", bytes: PNG.length, uploaded_by: "eve", cause: "household", deleted_by: "eve",
    objects: keys, at: new Date(NOW).toISOString() });
  assert.equal((await mediaQuota(db, "eve")).used, 0, "LAW: \"The bytes leave the household's 200 MB wall at once.\"");
  assert.deepEqual(await mediaLedgerRows(db, "eve"), [], "and the household's media read no longer lists it");
  const held = await mediaHeldRefusal(up.url, { odb: db });
  assert.deepEqual([held.code, held.defect], [422, "the town no longer holds that file"]);
  assert.match(held.hint, /^its household deleted it — upload it first/, "a door that would hang it is told why, and not the sweep's 30 days");
  // ONCE: the same ask again frees nothing more and touches no storage
  const again = await own(db, "eve", up.url, { del });
  assert.deepEqual([again.already, again.freed_bytes, again.receipt.cause], [true, 0, "household"]);
  assert.equal(keys.length, 3, "no second DELETE");
  assert.equal((await mediaQuota(db, "eve")).used, 0);
});

test("POS-737/c: IN USE is refused, on every source the sweep reads: a published mark, a draft only (the media read's blind spot), the town; nothing deleted, nothing freed", async () => {
  // LAW: "a picture still in use can't be deleted."
  for (const [household, s, file, where] of [
    ["alta", sha("a"), HUNG_MARK, ["world", "replay-frames", "drafts"]], // a draft branch carries main's marks, and the frame shows it
    ["bree", sha("b"), HUNG_DRAFT, ["drafts"]],
    ["cole", sha("c"), HUNG_FACE, ["town"]],                              // hung by its -96 copy's URL, which names the original
  ]) {
    const db = LEDGER(), { keys, del } = stubDel();
    const r = await own(db, household, file, { del });
    assert.deepEqual([r.refused?.code, r.refused?.defect], [409, "that file is still in use"], `${household}: ${JSON.stringify(r)}`);
    assert.deepEqual(r.refused.in_use, where, `${household}: the core names where (the door speaks it in public words)`);
    assert.deepEqual(keys, [], `${household}: storage untouched`);
    assert.deepEqual(live(db, household, s), [null, null], `${household}: not claimed`);
    assert.equal(row(db, household, s).unreferenced_since, null, `${household}: and no clock left running on a hung file`);
    assert.equal((await mediaQuota(db, household)).used, 1000, `${household}: the wall is untouched`);
  }
});

test("POS-737/b: the household's own delete refuses a file named ONLY in a World log, ONLY in a replayed frame, or ONLY in a public replay, and frees nothing", async () => {
  for (const [h, file, where] of HISTORY) {
    const db = LEDGER(), { keys, del } = stubDel();
    const r = await own(db, h, file, { del });
    assert.deepEqual([r.refused?.code, r.refused?.defect], [409, "that file is still in use"], `${h}: ${JSON.stringify(r)}`);
    assert.deepEqual(r.refused.in_use, [where], `${h}: it names the history source that holds it`);
    assert.match(r.refused.hint, /the town's record \(an act, a log of a crossing, or a public replay\) names it.* a picture it names stays and cannot be deleted/, `${h}: and says that history stays`);
    assert.doesNotMatch(r.refused.hint, /take it down/, `${h}: and never advises taking a past record down`);
    assert.deepEqual(keys, [], `${h}: storage untouched`);
    assert.equal(untouched(db), 0, `${h}: not claimed, and no clock left running`);
    assert.equal((await mediaQuota(db, h)).used, 1000, `${h}: no quota released`);
  }
  // the control: the same door frees a file the history does not name
  const db = LEDGER(), { keys, del } = stubDel();
  const ok = await own(db, "fay", GONE, { del });
  assert.deepEqual([ok.deleted, ok.purged, ok.freed_bytes], [true, true, 2000], JSON.stringify(ok));
  assert.equal(keys.length, 3);
  assert.equal((await mediaQuota(db, "fay")).used, 0, "one release of its bytes");
});

test("POS-737/c: another household's file, a small copy's URL, an address the door never mints and a file the household never held are refused; nothing is touched", async () => {
  const db = LEDGER(), { keys, del } = stubDel();
  // fay's GONE is named nowhere: only the OWNER rule stands between eve and deleting it
  const foreign = await own(db, "eve", GONE, { del });
  assert.deepEqual([foreign.refused?.code, foreign.refused?.defect], [403, "that file is another household's"]);
  assert.deepEqual(live(db, "fay", sha("f")), [null, null]);
  assert.match((await own(db, "eve", url("eve", sha("e"), "jpg", 256), { del })).refused.defect, /small copy, not an upload/);
  assert.equal((await own(db, "eve", `${MEDIA_BASE}/m/abc.png`, { del })).refused.code, 422);
  assert.deepEqual([(await own(db, "eve", url("eve", sha("f"), "jpg"), { del })).refused.code], [404]);
  assert.deepEqual(keys, []);
  assert.equal(untouched(db), 0);
});

test("POS-737/c: FAIL CLOSED — a source that cannot be read refuses, names it, and takes back only its own clock; a history that is not whole, an unbound or broken replay directory and no store at all refuse too", async () => {
  const db = ledger([{ household: "eve", sha: sha("e"), ext: "jpg" }, { household: "dane", sha: sha("d"), since: NOW - 5 * DAY_MS }]);
  const { keys, del } = stubDel();
  const missing = join(tmpdir(), "no-such-town-xyz");
  for (const [h, file, clock] of [["eve", LOOSE, null], ["dane", OLD, NOW - 5 * DAY_MS]]) {
    const r = await own(db, h, file, { del, townClone: missing });
    assert.deepEqual([r.refused?.code, r.refused?.unread], [503, ["town"]], JSON.stringify(r));
    assert.match(r.refused.hint, /"could not look" is never "not used"/);
    assert.deepEqual(live(db, h, h === "eve" ? sha("e") : sha("d")), [null, null]);
    assert.equal(row(db, h, h === "eve" ? sha("e") : sha("d")).unreferenced_since, clock, `${h}: the clock is as it was`);
  }
  for (const [why, over, unread] of [
    ["a log short of its count", { worldClone: repo({ "WORLD/marks/alta/m/mark.md": `image: ${HUNG_MARK}`, "STATE/log/1.jsonl": "{}\n", "STATE/log/1.meta.json": JSON.stringify({ event_count: 2 }) }) }, ["world-history", "replay-frames"]],
    ["words still owed", { worldClone: repo({ "WORLD/marks/alta/m/mark.md": `image: ${HUNG_MARK}`, ...crossing(1, [{}], { words_left_out: true, as_of_world: "0".repeat(40) }) }) }, ["world-history", "replay-frames"]],
    ["unbound replays", { replayDir: undefined }, ["replays"]],
    ["a replay cut short", { replayDir: (await import("./helpers/media-fixtures.mjs")).replays({ "index.json": '{"crossings":[{"n":1}]}', "1.json": "{" }) }, ["replays"]],
  ]) {
    const r = await own(db, "eve", LOOSE, { del, ...over });
    assert.deepEqual([r.refused?.code, r.refused?.unread], [503, unread], `${why}: ${JSON.stringify(r)}`);
    assert.equal(row(db, "eve", sha("e")).unreferenced_since, null, `${why}: its stamp taken back`);
  }
  // no store at all is a source that cannot be read, too
  const noPool = await own(db, "eve", LOOSE, { del, storeSources: undefined });
  assert.equal(noPool.refused?.code, 503);
  assert.ok(noPool.refused.unread.includes("store:posts"));
  assert.deepEqual(keys, []);
});

test("POS-737/c: STORAGE that refuses leaves the file claimed and off the wall (once); the same ask finishes it; a re-upload waits for that, then lives again", async () => {
  const db = new DatabaseSync(":memory:");
  const up = await uploadMedia({}, KEY("eve", "eve"), db, { put, bytes: PNG });
  const failed = await own(db, "eve", up.url, { del: async () => { throw new Error("storage answered 503 to DELETE x"); } });
  assert.deepEqual([failed.deleted, failed.purged, failed.freed_bytes], [true, false, PNG.length]);
  const { FAULT_LOGGED } = await import("../src/fault-words.mjs");
  assert.equal(failed.storage_failed, FAULT_LOGGED, "the resident reads the office's sentence; storage's own words go to the log (POS-578)");
  assert.doesNotMatch(failed.storage_failed, /503|DELETE/);
  assert.equal((await mediaQuota(db, "eve")).used, 0, "its bytes left the wall at the claim");
  await assert.rejects(uploadMedia({}, KEY("eve", "eve"), db, { put, bytes: PNG }),
    (e) => e.code === 409 && /your household deleted it and storage has not confirmed yet/.test(e.hint));
  const { keys, del } = stubDel();
  const done = await own(db, "eve", up.url, { del, now: NOW + 1 });
  assert.deepEqual([done.deleted, done.purged, done.retried, done.freed_bytes], [true, true, true, 0], "finished, and nothing freed twice");
  assert.equal(keys.length, 3);
  assert.equal(row(db, "eve", up.sha).purged_at, NOW + 1);
  assert.equal((await mediaQuota(db, "eve")).used, 0);
  // NOT MODERATION: the same bytes come back, in this household and in any other
  const back = await uploadMedia({}, KEY("eve", "eve"), db, { put, bytes: PNG });
  assert.equal(back.url, up.url);
  assert.notEqual(back.already, true);
  assert.equal((await mediaQuota(db, "eve")).used, PNG.length);
  assert.ok((await uploadMedia({}, KEY("frank", "frank"), db, { put, bytes: PNG })).url, "no other household is refused the bytes");
});

test("POS-737/c: A HANG DURING THE CHECK keeps the file — the claim needs the clock the door stamped, and a hanging door clears it", async () => {
  const db = new DatabaseSync(":memory:");
  const up = await uploadMedia({}, KEY("eve", "eve"), db, { put, bytes: PNG });
  // A store source whose read is the moment another door hangs the file: it runs
  // the hanging doors' own check (media.mjs § mediaHeldRefusal), then answers no rows.
  let hung = 0;
  const pool = { query: async (sql) => {
    if (/pg_class/.test(sql)) return { rows: [{ rls: false, can: true, policy: false }] };
    if (/office_media_in_use/.test(sql)) return { rows: [] };
    if (/world_snapshots/.test(sql)) return { rows: [] }; // the settlement has printed nothing (media-sweep.mjs § printedAt)
    assert.equal(await mediaHeldRefusal(up.url, { odb: db }), null, "the hanging door's check passes: the file is live");
    hung += 1;
    return { rows: [] };
  } };
  const { keys, del } = stubDel();
  const r = await own(db, "eve", up.url, { del, pool, storeSources: [{ table: "posts" }] });
  assert.equal(hung, 1, "precondition: the hang ran inside the check");
  assert.deepEqual([r.refused?.code, r.refused?.defect], [409, "that file is still in use"], JSON.stringify(r));
  assert.match(r.refused.hint, /a door hung it while the town was checking/);
  assert.deepEqual(keys, []);
  assert.deepEqual(live(db, "eve", up.sha), [null, null]);
  assert.equal((await mediaQuota(db, "eve")).used, PNG.length);
  // the control: the same check with no hang inside it frees the file
  const ok = await own(db, "eve", up.url, { del, pool: { query: async (sql) => ({ rows: /pg_class/.test(sql) ? [{ rls: false, can: true, policy: false }] : [] }) }, storeSources: [{ table: "posts" }] });
  assert.equal(ok.deleted, true, JSON.stringify(ok));
});

test("POS-737/c: a household's claim storage refused is retried by a sweep that applies, which keeps its cause", async () => {
  const db = LEDGER();
  await own(db, "eve", LOOSE, { del: async () => { throw new Error("storage answered 500"); } });
  const { keys, del } = stubDel();
  const r = await runSweep({ odb: db, ...sources(), now: NOW + DAY_MS, apply: true, del });
  assert.equal(r.freed.rows.find((x) => x.url === LOOSE)?.retried, true);
  assert.equal(keys.filter((k) => k.startsWith("media/eve/")).length, 3);
  assert.equal(row(db, "eve", sha("e")).deleted_cause, "household", "the sweep finishes it and keeps its cause");
});

test("POS-737 FIX: the core keeps the raw source name and path for the operator's log, and a hold by history alone is told apart from one with a live holder", async () => {
  const db = LEDGER(), lines = [], gone = join(tmpdir(), "no-such-extra-xyz");
  const r = await own(db, "eve", LOOSE, { extraClones: [gone], log: (l) => lines.push(l) });
  assert.deepEqual([r.refused?.code, r.refused?.unread], [503, [`extra:${gone}`]], "the answer's core carries the raw name (household-media.mjs maps it to public words)");
  assert.ok(lines.some((l) => l.includes(`extra:${gone}`)), "the operator's log names the raw source and path");
  // history only, then a live holder beside it
  const hist = await own(db, "dane", OLD);
  assert.doesNotMatch(hist.refused.hint, /take it down/);
  const mixedWorld = repo({ "WORLD/marks/dane/m/mark.md": `image: ${OLD}` }, { then: [(c) => crossing(1, [{ say: OLD }], { as_of_world: c })] });
  const mixed = await own(db, "dane", OLD, { worldClone: mixedWorld });
  assert.ok(mixed.refused.in_use.includes("world") && mixed.refused.in_use.includes("world-history"), JSON.stringify(mixed));
  assert.match(mixed.refused.hint, /whatever is taken down elsewhere/);
});

test("the slow half is read once, outside any claim: a delete reads git and files with `parts: \"slow\"`, then the store", async () => {
  const seen = [];
  const src = srcs();
  const r = await referenceSet({ ...src, parts: "slow" });
  for (const s of r.sources) seen.push(s.name);
  assert.ok(!seen.some((n) => n.startsWith("store:")), JSON.stringify(seen));
  assert.ok(seen.includes("world-history") && seen.includes("replay-frames") && seen.includes("replays"));
});
