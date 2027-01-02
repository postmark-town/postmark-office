// media-own-delete.mjs — a household deletes its own upload that nothing uses (POS-737/c), on the daily
// sweep's own reference set (media-sweep.mjs § referenceSet) and its own storage delete and claim.
//
// ── THE HOUSEHOLD'S OWN DELETE (POS-737/c) ──────────────────────────────────
//
// RULED (Darko, 2026-11-21 21:18 EST, POS-737/c, "Yes, both"), on the call
// "give a household a delete for its own pictures that nothing uses, with a
// receipt. Deletion is permanent; a picture still in use can't be deleted."
// Wright's return (02:21Z): "a door on the household's media that deletes an
// upload nothing references, using the sweep's own reference check. It's
// refused while anything still uses the picture, and it leaves a receipt. The
// bytes leave the household's 200 MB wall at once."
//
// THE SWEEP'S SAFETY, WITHOUT ITS GRACE. One reference set (referenceSet, every
// source, fail closed), one storage delete (deleteObjects) and one conditional
// claim, the sweep's own three. What the grace gives the sweep (a file a door
// has hung since cannot be claimed) the claim keeps here through the same
// clock: `deleteOwnUpload` stamps `unreferenced_since` BEFORE it reads the
// sources (unless a clock already runs) and claims only while that stamp still
// stands. A hanging door clears the clock before it hangs (media.mjs §
// mediaHeldRefusal), so a hang checked after the stamp makes the claim miss and
// nothing is deleted. A stamp of its own that ends in a refusal is taken back.
//
// WHAT IT IS NOT: moderation. A takedown is an operator's, holds in every
// household and refuses the same bytes again; this is a household's own file,
// freed because nothing uses it, and the same bytes uploaded again live again.
// It frees nothing of another household's, never a small copy alone, and never
// on a source it could not read. Its cause is 'household' (110), and its
// `deleted_by` is the resident who asked.

import { asPaper } from "./paperwork.mjs";
import { faultLogged } from "./fault-words.mjs"; // a storage refusal's own words go to the log; the resident reads the office's (POS-578)
import { MEDIA_BASE, MEDIA_HOUSEHOLD_CAUSE, ensureMediaTable, inMediaLane, inTownLane, mediaLedgerHasStates, mediaObjectKeysOf, mediaUrlFor, mediaUrlParts, r2Delete } from "./media.mjs";
import { KEY_WHERE, deleteObjects, fetchTownMain, gitKeys, keyArgs, referenceSet, rowKey, storeReferences, townRefs, townTips } from "./media-sweep.mjs";
import { copyFree } from "./town-saves.mjs"; // POS-2091: no claim while a stopped save may still be writing the town's copy

// ── the household's own delete ──────────────────────────────────────────────

export const HOUSEHOLD_DELETE_REASON = "deleted by its household: nothing in the town used it";
const ROW_COLUMNS = "household, sha, ext, bytes, by_handle, unreferenced_since, deleted_at, deleted_cause, deleted_by, purged_at";
const refusal = (code, defect, hint, extra = {}) => ({ refused: { code, defect, hint, ...extra } });

/** The receipt a row carries: the file, who uploaded it, and how it was freed. Who freed it is named only
 *  when its household did: a takedown's operator and reason stay the operator's receipt (`takedown`). */
const receiptOf = (r, extra = {}) => ({
  url: mediaUrlFor(r.household, r.sha, r.ext), household: r.household, bytes: Number(r.bytes), uploaded_by: r.by_handle,
  cause: r.deleted_cause, ...(r.deleted_cause === MEDIA_HOUSEHOLD_CAUSE ? { deleted_by: r.deleted_by } : {}),
  objects: mediaObjectKeysOf(r), ...extra,
});

/**
 * A household deletes one upload of its own that nothing references (§ THE
 * HOUSEHOLD'S OWN DELETE, above). The caller has judged the key and names the
 * acting resident (`by`); the sources are the sweep's own.
 *
 * Answers one of:
 *   { refused: { code, defect, hint, ...extra } }   nothing was written
 *   { deleted: true, purged, freed_bytes, receipt, storage_failed? }
 *       a fresh claim (freed_bytes is the file's, given back once) or the
 *       finish of one storage had not confirmed (freed_bytes 0)
 *   { already: true, purged: true, freed_bytes: 0, receipt }   freed before
 *
 * `seams` are the tests' (each awaited, a no-op by default): `afterSlow` between the slow half and the fence,
 * `underLock` once the ledger row is held, `beforeCommit` after the claim's statement and before its commit.
 */
export async function deleteOwnUpload({
  odb, household, by, url, worldClone, townClone, replayDir = null, pool, storeSources, extraClones = [], officeFiles = undefined, draftsOf = null,
  now = Date.now(), del = r2Delete, log = console.log, seams = {},
}) {
  const paper = asPaper(odb);
  const p = mediaUrlParts(url);
  if (!p)
    return refusal(422, "the town holds no file at that URL",
      `${String(url ?? "").slice(0, 140)} is not an address the media door mints (${MEDIA_BASE}/media/<household>/<sha256>.<ext>) — household { read: "media" } lists your uploads`);
  if (p.size != null)
    return refusal(422, "that is a small copy, not an upload",
      `name the upload's own URL (without -${p.size}), as household { read: "media" } lists it — its small copies go with it`);
  // THE OWNER, read off the URL the door minted: no other house writes on your wall (the-household-grain)
  if (p.household !== household)
    return refusal(403, "that file is another household's",
      "a household deletes only its own uploads; a picture another household uploaded is theirs to keep or delete");
  ensureMediaTable(paper);
  if (!(await mediaLedgerHasStates(paper)))
    return refusal(503, "the media ledger cannot record a deletion yet", "the store has not taken 080_media_freed.sql; nothing was deleted");
  const read = () => paper.get(`SELECT ${ROW_COLUMNS} FROM media WHERE ${KEY_WHERE}`, p.household, p.sha, p.ext);
  let row = await read();
  if (!row)
    return refusal(404, "your household holds no file at that URL", 'household { read: "media" } lists every upload your household holds');
  if (row.deleted_at != null) return finishClaimed(paper, row, { now, del, log });

  // THE TOKEN: a clock that runs is the claim's condition, as in the sweep. If
  // none runs, this stamps one now, and it is taken back on any refusal.
  const stamped = (await paper.run(
    `UPDATE media SET unreferenced_since = ? WHERE ${KEY_WHERE} AND deleted_at IS NULL AND unreferenced_since IS NULL`, now, ...keyArgs(row))).changes === 1;
  const unstamp = async () => {
    if (stamped) await paper.run(`UPDATE media SET unreferenced_since = NULL WHERE ${KEY_WHERE} AND deleted_at IS NULL AND unreferenced_since = ?`, ...keyArgs(row), now);
  };
  row = await read();
  if (row.deleted_at != null) return finishClaimed(paper, row, { now, del, log }); // the sweep claimed it first
  const token = row.unreferenced_since;
  // POS-737/b: the town's past record counts as in use, and a record is not edited, so that part never goes
  const REMEMBERED = new Set(["world-history", "replay-frames", "replays", "store:acts"]); // the record: kept as it was
  // The words never advise taking a past record down: the record is kept as it was, so what it shows stays.
  const inUse = (holders) => {
    const past = holders.some((h) => REMEMBERED.has(h)), live = holders.some((h) => !REMEMBERED.has(h));
    return refusal(409, "that file is still in use",
      !past ? "it hangs somewhere in the town, so it cannot be deleted: take it down from there first, then ask again. A mark's picture is in use until the change is published at a settlement"
      : !live ? "the town's record (an act, a log of a crossing, or a public replay) names it, and that record is kept as it was, so a picture it names stays and cannot be deleted"
      : "it hangs somewhere in the town, and the town's record (an act, a log of a crossing, or a public replay) names it too. That record is kept as it was, so a picture it names stays and cannot be deleted, whatever is taken down elsewhere",
      { in_use: holders });
  };
  // A FILE THE TOWN HAS MARKED AS IN USE, AND NOTHING ELSE: one sentence, no reason and no advice, since no
  // take-down of the household's could ever free it. Whatever else holds the file too gives the ordinary words.
  const cannotNow = () => refusal(409, "this one can't be removed right now", undefined);
  const inUseBy = (holders, marked) => (!holders.length && marked ? cannotNow() : inUse(holders));
  const hungMeanwhile = () => refusal(409, "that file is still in use",
    "a door hung it while the town was checking, so nothing was deleted: take it down from there first, then ask again");
  // token == null: something cleared the clock between the stamp and this read. Nothing can be claimed now (the
  // claim needs the clock it stamped), and the reads below still run, only to choose the refusal's words.

  const key = rowKey(row);
  const unread = async (failed) => {
    await unstamp();
    log(`[media] delete-media ${household}/${by} ${p.sha.slice(0, 12)}: refused, could not read ${failed.map((s) => `${s.name} (${s.error})`).join("; ")}`);
    return refusal(503, "the town could not check every place this file could hang, so nothing was deleted",
      '"could not look" is never "not used" — try again later; if it repeats, tell the office (a letter to wright works)',
      { unread: failed.map((s) => s.name) });
  };
  const holders = (sources) => sources.filter((s) => s.holds).map((s) => s.name);

  // 1 · THE SLOW HALF, outside any lock: git and files (the world, its history and the frames its replays
  // show, the public replays, the town, the gallery). Seconds; nothing is held while it runs.
  // where the town stood when the slow half read it: the lane below reads again whatever moved since
  const townBefore = townClone ? await townTips(townClone).catch(() => null) : null;
  const slow = await referenceSet({ worldClone, townClone, replayDir, pool, storeSources, extraClones, officeFiles, locate: key, parts: "slow" });
  if (!slow.ok) return unread(slow.sources.filter((s) => s.error));
  if (slow.keys.has(key)) {
    // hung: its clock says so too, exactly as the sweep's own read would
    await paper.run(`UPDATE media SET unreferenced_since = NULL WHERE ${KEY_WHERE} AND deleted_at IS NULL`, ...keyArgs(row));
    return inUse(holders(slow.sources));
  }

  if (seams.afterSlow) await seams.afterSlow();

  // 2 · THE FENCE (§ claimUnderLock): the file's ledger row held FOR UPDATE, the store read again under it, and
  // the claim only if nothing names the file, in one transaction. Nothing freed is seen before that last read.
  if (paper.onStore && pool) {
    let session = null;
    if (draftsOf) {
      try { session = await draftSession(pool, draftsOf); }
      catch { return unread([{ name: "store:drafts", error: "the household's own drafts could not be opened" }]); }
    }
    // IN THE FILE'S LANE (media.mjs § inMediaLane), which a write outside the store (the profile's town file) holds from
    // its fence until its commit has landed or failed: a commit that landed since the slow read is read here, and one
    // still to come waits for this decision, then finds the file claimed. No session's loss opens this.
    // AND IN THE TOWN CLONE'S LANE (media.mjs § inTownLane), which every live paper write (a bio, a body, a pane) holds
    // from before its file write until its commit: so no text can land between this last town read and the claim.
    const d = await inMediaLane(mediaUrlFor(row.household, row.sha, row.ext), () => inTownLane(townClone, async () => {
      if (seams.inLane) await seams.inLane();
      // AND ONLY ONCE NO SAVE IS STILL WRITING THE TOWN'S COPY (POS-2091, town-saves.mjs § copyFree). A save stopped
      // without an answer lets its door go while what it started may still be running: a git that finishes its commit
      // after this last read would name the file as it is claimed. The gate opens only once every process of such a
      // save is seen to be over and its undo confirmed; a gate that stays shut (one will not end, or the undo cannot
      // be done) claims nothing, as a place that could not be read.
      const gate = copyFree(townClone);
      if (gate && await gate) return { unread: [{ name: "town", error: "a stopped save's processes are not known to be over" }] };
      // AND AGAINST WHAT GITHUB HOLDS, when the office pushes its town (TOWN_PUSH=1; with no push there is no remote): a
      // push GitHub took, its answer lost, can be missing from both the checkout and the tracking ref (media-sweep.mjs §
      // fetchTownMain). Fetched here, after the gate and before the read below, so an unchanged checkout is never taken
      // for an unchanged town. A fetch that fails claims nothing, as a place that could not be read.
      if (townClone && process.env.TOWN_PUSH === "1") {
        try { await fetchTownMain(townClone); }
        catch { return { unread: [{ name: "town", error: "what the town's GitHub holds could not be read" }] }; }
      }
      const moved = await townMovedHolds(townClone, townBefore, key);
      if (moved) return moved;
      return claimUnderLock(pool, { row, token, key, by, now, storeSources, session, seams, historyAt: slow.historyAt });
    }));
    if (d.townHolds) {
      await paper.run(`UPDATE media SET unreferenced_since = NULL WHERE ${KEY_WHERE} AND deleted_at IS NULL`, ...keyArgs(row));
      return inUse(["town"]);
    }
    if (d.claimedBy) return finishClaimed(paper, d.claimedBy, { now, del, log }); // another hand freed it meanwhile
    // hung meanwhile: what the fenced read found chooses the words, so a record that named it (an act) never reads
    // as something to take down; with nothing found (a door still writing), the hang's own words
    if (d.hung) return holders(d.inUse ?? []).length ? inUse(holders(d.inUse)) : d.marked ? cannotNow() : hungMeanwhile();
    if (d.unread) return unread(d.unread);
    if (d.inUse) return inUseBy([...holders(slow.sources), ...holders(d.inUse)], d.marked);
    if (d.noCause) {
      await unstamp();
      return refusal(503, "the store cannot record a household's delete yet", "the store has not taken 110_media_deleted_by_household.sql; nothing was deleted");
    }
  } else {
    // THE FILE LEDGER (an office with no store, a development copy): one process holds the file, so there is no
    // second writer to fence against; the store half is read as it stands and the claim rides the token.
    const fast = await storeReferences(pool, { storeSources, locate: key, historyAt: slow.historyAt });
    if (!fast.ok) return unread(fast.sources.filter((s) => s.error));
    if (fast.keys.has(key)) {
      await paper.run(`UPDATE media SET unreferenced_since = NULL WHERE ${KEY_WHERE} AND deleted_at IS NULL`, ...keyArgs(row));
      return inUseBy(holders(fast.sources), fast.marked);
    }
    const claimed = await paper.run(
      `UPDATE media SET deleted_at = ?, deleted_cause = ?, deleted_by = ?, deleted_reason = ? WHERE ${KEY_WHERE} AND deleted_at IS NULL AND unreferenced_since = ?`,
      now, MEDIA_HOUSEHOLD_CAUSE, by, HOUSEHOLD_DELETE_REASON, ...keyArgs(row), token);
    if (claimed.changes !== 1) {
      const now2 = await read();
      if (now2?.deleted_at != null) return finishClaimed(paper, now2, { now, del, log });
      await unstamp();
      return hungMeanwhile();
    }
  }

  // FROM THE CLAIM ON its bytes are off the wall and no door can hang it.
  const receipt = receiptOf({ ...row, deleted_by: by, deleted_cause: MEDIA_HOUSEHOLD_CAUSE }, { at: new Date(now).toISOString() });
  try { await deleteObjects(row, del); }
  catch (e) {
    return { deleted: true, purged: false, freed_bytes: Number(row.bytes), receipt,
      storage_failed: faultLogged(`delete-media ${household}/${by} ${p.sha.slice(0, 12)}: claimed, storage refused`, e) };
  }
  await paper.run(`UPDATE media SET purged_at = ? WHERE ${KEY_WHERE} AND deleted_at IS NOT NULL AND purged_at IS NULL`, now, ...keyArgs(row));
  log(`[media] delete-media ${household}/${by} ${p.sha.slice(0, 12)}.${p.ext} ${row.bytes}B freed`);
  return { deleted: true, purged: true, freed_bytes: Number(row.bytes), receipt };
}

/** A row already claimed: freed before (nothing to do), or owed storage's DELETE, which is retried here. */
async function finishClaimed(paper, row, { now, del, log }) {
  const receipt = receiptOf(row, { at: new Date(Number(row.deleted_at)).toISOString() });
  if (row.purged_at != null) return { already: true, purged: true, freed_bytes: 0, receipt };
  try { await deleteObjects(row, del); }
  catch (e) {
    return { deleted: true, purged: false, freed_bytes: 0, receipt,
      storage_failed: faultLogged(`delete-media retry ${row.household} ${String(row.sha).slice(0, 12)}: storage refused again`, e) };
  }
  await paper.run(`UPDATE media SET purged_at = ? WHERE ${KEY_WHERE} AND deleted_at IS NOT NULL AND purged_at IS NULL`, now, ...keyArgs(row));
  return { deleted: true, purged: true, freed_bytes: 0, retried: true, receipt };
}

/**
 * The acting household's session for reading its own drafts: its key's houses and every spelling of them, as
 * world2-claims.mjs § withKeyHousehold resolves them for the claims doors. Throws when the registry can't say.
 */
async function draftSession(pool, key) {
  const { keyHouseholdOf } = await import("./world2-claims.mjs");
  const { sessionKeysVia, sessionKeyString } = await import("./household-deriver.mjs");
  const { household, households = [] } = await keyHouseholdOf(pool, key);
  if (!household) throw new Error("this key is in no house, so it has no drafts to read");
  const keys = [];
  for (const h of [household, ...households]) for (const k of await sessionKeysVia(pool, h)) if (!keys.includes(k)) keys.push(k);
  return { household, keys: sessionKeyString(keys) ?? "" };
}

/**
 * THE FENCE, in one transaction on one client (the store holds the ledger and every fast source alike):
 *
 *   1. the file's ledger row, FOR UPDATE. A door that hangs the file, a put-forward, a mark on the in-use list
 *      and the sweep's claim all write that row, so whichever comes second waits for the first to commit;
 *   2. the row as it stands once held: claimed by another hand, or its clock no longer the token this delete
 *      stamped (a hang cleared it), and nothing is claimed;
 *   3. the store's sources read again, each statement taking its snapshot NOW, after the wait (READ COMMITTED),
 *      never an earlier one: public claims, the household's own drafts, standing marks and the rest, the
 *      in-use list, and the settlement's record of what it printed (a printout recorded since the slow half
 *      read the history is history it never saw: unread, media-sweep.mjs § printedAt);
 *   4. the claim, only if none of them names the file; then COMMIT.
 *
 * A refusal rolls everything back (a found reference commits only the clock it clears, as the sweep's read
 * would). No claim is ever committed and then taken back, so no retry that purges a committed claim can act
 * on one this delete would have refused.
 */
/**
 * The town read again, in the lane, when its refs moved since the slow half read it (a commit landed meanwhile):
 * { townHolds } when it now names the file, { unread } when it cannot be read, null when nothing moved or it names
 * nothing. The town alone: the lane's other writer is the profile's town file.
 */
async function townMovedHolds(townClone, before, key) {
  if (!townClone) return null;
  try {
    if (before && (await townTips(townClone)) === before) return null;
    return (await gitKeys(townClone, await townRefs(townClone))).has(key) ? { townHolds: true } : null;
  } catch {
    return { unread: [{ name: "town", error: "the town could not be read again after it moved" }] };
  }
}

async function claimUnderLock(pool, { row, token, key, by, now, storeSources, session, seams = {}, historyAt = undefined }) {
  const client = await pool.connect();
  let discard = false;
  const lost = () => { discard = true; };
  client.on("error", lost); // a store that goes away mid-transaction carries its failure to the next statement (paperwork.mjs § tx)
  try {
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    if (session) {
      await client.query("SELECT set_config('app.household', $1, true)", [session.household]);
      await client.query("SELECT set_config('app.household_keys', $1, true)", [session.keys]);
    }
    const held = (await client.query(
      "SELECT deleted_at, deleted_cause, deleted_by, purged_at, unreferenced_since FROM office_media WHERE household = $1 AND sha = $2 FOR UPDATE",
      [row.household, row.sha])).rows[0];
    const done = async (answer) => { await client.query("ROLLBACK"); return answer; };
    if (!held) return done({ hung: true });
    if (held.deleted_at != null) return done({ claimedBy: { ...row, ...held } });
    if (held.unreferenced_since == null || Number(held.unreferenced_since) !== Number(token)) {
      // hung meanwhile: nothing is claimed. The store is still read, under the same lock, only to choose the words
      // (a file the town has marked as in use, and nothing else, reads one sentence); a read that fails chooses nothing.
      // a read that fails is unread, as anywhere else: never a hang, never advice
      const fast = await storeReferences(client, { storeSources, drafts: !!session, locate: key, historyAt }).catch(() => null);
      if (!fast) return done({ unread: [{ name: "store", error: "the store could not be read" }] });
      if (!fast.ok) return done({ unread: fast.sources.filter((s) => s.error) });
      return done({ hung: true, inUse: fast.sources, marked: fast.marked });
    }
    if (seams.underLock) await seams.underLock();
    const fast = await storeReferences(client, { storeSources, drafts: !!session, locate: key, historyAt });
    if (!fast.ok) return done({ unread: fast.sources.filter((s) => s.error) });
    if (fast.keys.has(key)) {
      await client.query("UPDATE office_media SET unreferenced_since = NULL WHERE household = $1 AND sha = $2 AND deleted_at IS NULL", [row.household, row.sha]);
      await client.query("COMMIT");
      return { inUse: fast.sources, marked: fast.marked };
    }
    try {
      await client.query(
        `UPDATE office_media SET deleted_at = $1, deleted_cause = $2, deleted_by = $3, deleted_reason = $4
          WHERE household = $5 AND sha = $6 AND deleted_at IS NULL AND unreferenced_since = $7`,
        [now, MEDIA_HOUSEHOLD_CAUSE, by, HOUSEHOLD_DELETE_REASON, row.household, row.sha, token]);
    } catch (e) {
      if (e?.code === "23514") return done({ noCause: true }); // the store's check on the cause, before 110: nothing was claimed
      throw e;
    }
    if (seams.beforeCommit) await seams.beforeCommit();
    await client.query("COMMIT");
    return { claimed: true };
  } catch (e) {
    try { await client.query("ROLLBACK"); } catch { discard = true; }
    throw e;
  } finally {
    client.removeListener("error", lost);
    client.release(discard ? true : undefined);
  }
}
