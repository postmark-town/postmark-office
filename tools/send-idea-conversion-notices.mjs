#!/usr/bin/env node
// send-idea-conversion-notices.mjs — the idea conversion's author notices, sent by the town's own hand (POS-1675, under POS-854). Run by an
// operator, once the conversion's apply has landed, and only on Darko's word.
//
//   node tools/send-idea-conversion-notices.mjs --receipt <apply-receipt.json> --expect <digest> --state <state.json>
//        the DRY RUN (the default): reads the apply receipt and the state, prints what would be sent, writes and sends nothing
//   node tools/send-idea-conversion-notices.mjs --receipt <apply-receipt.json> --expect <digest> --state <state.json> --send
//        sends each author's drafted notice once, recording it in the state file, which is this step's receipt
//
//   env: TOWN_CLONE (the pen's town clone; default ./town-clone), TOWN_SINGLE_LOG and the paper (the office's own switches, read
//   exactly as the earpiece's deliverer reads them: world2/tools/earpiece-deliver.mjs, with its --oauth-db <file>), WORLD2_PG_URL / PG*
//   (the index the pen's recipient check reads).
//
// Darko's go on POS-854 (POS-854/b, 16 December) is on the option "each author gets their notice". Jetto, POS-1675: "a small batch step that
// sends the plan's drafted notices through that road, from the town's own hand on the ordinary crossing … after the apply has landed. It sends
// only the notices of a plan whose digest was applied, each one once, idempotent on a re-run, with a receipt that lists each author and the
// letter id." HELD: nothing is sent before Darko's word on POS-854; this step is readied, not run.
//
// ── WHAT IT SENDS, AND BY WHAT ROAD ─────────────────────────────────────────
//
// Only the notices of an APPLIED plan: the input is the apply's own receipt (tools/convert-idea-marks.mjs, written after a successful apply:
// `digest`, `applied_at`, `posts`, `notices_drafted`, `notices_sent: 0`), never a dry run's plan, and its digest must equal --expect. Each
// drafted notice is sent as written, its `subject` the letter's `title`, to its `to`, with no recipient chosen or left out here. The road is the
// earpiece's: src/earpiece-mail.mjs § penMailPort → send-at-door.mjs § sendAtDoor, as postmark-pen in the-town, the ordinary outbox (or the
// town log, flag-on) that the crossing carries. No sender, transport, grant or postal rule of its own.
//
// ── EACH ONCE: WHAT HOLDS IT, AND WHAT DOES NOT ─────────────────────────────
//
// The state file is written BEFORE each send (the author marked `sending`, with the letter's nonce) and AFTER it (`sent`, with the letter id the
// pen handed back), each write whole (a temporary file, fsync, rename). A re-run:
//   · skips every `sent` author: no second letter;
//   · retries a `failed` one: the pen refused it before writing anything (a bounce from its own fence, or no clone);
//   · finds a `sending` one, a send whose outcome was never recorded (a crash between the letter and its receipt), by the pen's OWN record when
//     it can: with the town log on, the letter's nonce (`pos1675-<digest>-<author>`) is a retry key the log keeps while the letter stands, so
//     the letter it spent is found and recorded with its own id (town-mail.mjs § spentNonce). Otherwise, it is HELD: never sent again, named
//     in the receipt for a person. Flag-off (the box today) the pen keeps no nonce at all, so a `sending` author is always held there.
// A letter id is the pen's one-per-correspondent-per-day guard too (`a letter with this id already exists today`, 409): a send that meets it is
// HELD, never counted as sent. The pass STOPS at its first unclassified error, leaving that author `sending` and the rest unattempted.
//
// ONE RUN OWNS THE STATE (`<state>.lock`, made only if absent) from before it reads the state, and before the pen is opened, until after its
// last save; a second run refuses and sends nothing, and a marker a crash left is a person's to remove. The dry run takes no ownership.
//
// WHAT NO EXISTING MARK CAN TELL APART, and so the run's preconditions: ONE fixed --state path, kept until every author is sent or decided, and
// custody of the apply's receipt. If the state is lost, the pen's own guards answer only while they hold: flag-on, the nonce while the letter
// still stands in the town log (until the crossing drains it) and its id for that town day; flag-off, the id for that day while the outbox file
// stands. After that, on either provider, a notice sent and one never sent look the same. This step does not invent a second record for it.

import { closeSync, existsSync, fsyncSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIGEST_RE = /^[0-9a-f]{16,128}$/;
const HANDLE_RE = /^[a-z0-9][a-z0-9-]*$/;
const arg = (name, argv) => { const i = argv.indexOf(name); return i === -1 ? null : argv[i + 1] ?? null; };

/** The keeper's tick never sends these; an operator does, by hand or in a transient unit of their own (INVOCATION_ID is allowed). */
export function keepersTick(env) {
  return env.OFFICE_KEEP ? "OFFICE_KEEP is set, so this is the keeping tick" : null;
}

/** The retry key of one author's notice: the applied digest's and the author's, so another plan or author is another key. */
export const noticeNonce = (digest, to) => `pos1675-${String(digest).slice(0, 24)}-${to}`;

/**
 * The applied plan's notices, judged: `{ digest, notices }` or `{ refused }`. PURE. A dry run's `--out` plan has no `applied_at` and no
 * `posts`, so it is refused here: only a plan whose digest was applied is sent.
 */
export function appliedNotices(receipt, { expect }) {
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) return { refused: "the receipt is not a JSON object" };
  if (typeof receipt.digest !== "string" || !DIGEST_RE.test(receipt.digest)) return { refused: "the receipt carries no digest" };
  if (typeof receipt.applied_at !== "string" || !Number.isFinite(Date.parse(receipt.applied_at)) || !Array.isArray(receipt.posts))
    return { refused: "this is not an apply's receipt (no applied_at and posts): a dry run's plan is never sent from" };
  if (!Array.isArray(receipt.notices_drafted)) return { refused: "the receipt carries no notices_drafted" };
  if (receipt.notices_sent !== 0) return { refused: `the receipt says notices_sent ${JSON.stringify(receipt.notices_sent)}, not 0: it is not the apply's own unsent receipt` };
  if (receipt.digest !== expect) return { refused: `this receipt's digest is ${receipt.digest}, and --expect is ${expect}: not the plan that was applied and reviewed` };
  const seen = new Set();
  for (const [i, n] of receipt.notices_drafted.entries()) {
    if (!n || typeof n !== "object") return { refused: `notice ${i} is not an object` };
    for (const k of ["to", "subject", "body"]) if (typeof n[k] !== "string" || !n[k].trim()) return { refused: `notice ${i} has no ${k}` };
    if (!HANDLE_RE.test(n.to)) return { refused: `notice ${i} is to ${JSON.stringify(n.to)}, which is not a handle` };
    if (seen.has(n.to)) return { refused: `two notices are to ${n.to}: one per author, as drafted` };
    seen.add(n.to);
  }
  return { digest: receipt.digest, notices: receipt.notices_drafted.map((n) => ({ to: n.to, title: n.subject, body: n.body })) };
}

/** The state file, read: a fresh one for this digest when absent, or `{ refused }` when it belongs to another plan or does not read. */
export function readState(path, { digest, receipt }) {
  if (!existsSync(path)) return { state: { digest, receipt, authors: {} } };
  let s;
  try { s = JSON.parse(readFileSync(path, "utf8")); } catch { return { refused: `${path} does not read as this step's state` }; }
  if (!s || s.digest !== digest || typeof s.authors !== "object" || s.authors === null) return { refused: `${path} is the state of another plan (digest ${s?.digest ?? "none"}), not ${digest}` };
  return { state: s };
}

/** The state written whole: a temporary file, fsync, rename, so a crash leaves the old state or the new and never half of one. */
export function writeState(path, state) {
  const tmp = `${path}.tmp-${process.pid}`;
  const fd = openSync(tmp, "w", 0o600);
  try { writeSync(fd, `${JSON.stringify(state, null, 1)}\n`); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp, path);
  try { const dfd = openSync(dirname(path), "r"); try { fsyncSync(dfd); } finally { closeSync(dfd); } } catch { /* a directory that cannot be fsynced (some filesystems) still has the rename */ }
}

/** A pen refusal that wrote nothing: the fence's own 4xx, other than the one-letter-per-day 409 (which says a letter exists). */
const refusedBeforeWriting = (e) => Number.isInteger(e?.code) && e.code >= 400 && e.code < 500 && e.code !== 409;

/**
 * THE PASS. `port` is the pen's mail port (`({ to, title, body, nonce }) → { ok, letter_id, duplicate?, detail? }`); `spent(nonce)` answers the
 * letter id a nonce already spent, or null (only with a town log); `save(state)` writes the state whole. Answers the receipt.
 */
export async function sendNotices({ digest, notices, state, port, spent = null, save, now = () => new Date().toISOString() }) {
  let stopped = null;
  for (const n of notices) {
    const was = state.authors[n.to];
    if (was?.state === "sent" || was?.state === "held") continue;
    const nonce = noticeNonce(digest, n.to);
    if (was?.state === "sending") {
      // a send whose outcome was never recorded: found by the pen's own record, or held, never sent again
      const id = spent ? await spent(nonce).catch(() => null) : null;
      state.authors[n.to] = id
        ? { ...was, state: "sent", letter_id: id, recovered: true, at: now() }
        : { ...was, state: "held", why: spent
          ? "a send was begun and its outcome never recorded, and the town log holds no letter spending its nonce (it may have sailed): not sent again"
          : "a send was begun and its outcome never recorded, and this office keeps no town log to look it up by its nonce: not sent again", at: now() };
      save(state);
      continue;
    }
    state.authors[n.to] = { state: "sending", nonce, title: n.title, at: now() };
    save(state);
    let r;
    try { r = await port({ to: n.to, title: n.title, body: n.body, nonce }); }
    catch (e) {
      state.authors[n.to] = refusedBeforeWriting(e)
        ? { state: "failed", nonce, title: n.title, why: `the pen refused it, and wrote nothing: ${e.defect ?? e.message}`, at: now() }
        : e?.code === 409
          ? { state: "held", nonce, title: n.title, why: `the pen says ${e.defect ?? e.message}: a letter to this author with this title stands today, so this is not sent again and not counted as sent`, at: now() }
          // anything else (a store or git failure mid-write) cannot be told apart from a letter written: left `sending`, held on the next run
          : { ...state.authors[n.to], interrupted: String(e?.defect ?? e?.message ?? e).slice(0, 300) };
      save(state);
      // THE PASS STOPS AT ITS FIRST UNCLASSIFIED ERROR (POS-1675 FIX, the lead's operability call): a failure the pen does not classify may
      // recur for every author after it (a dirty clone, a git failure), and each would be left `sending` and then held. That author keeps
      // its ambiguous state; the authors after it are not attempted, and stay unsent for the next run once a person has looked.
      if (state.authors[n.to].state === "sending") { stopped = { at: n.to, why: state.authors[n.to].interrupted }; break; }
      continue;
    }
    state.authors[n.to] = r?.ok && r.letter_id
      ? { state: "sent", nonce, title: n.title, letter_id: r.letter_id, ...(r.duplicate ? { duplicate: true } : {}), at: now() }
      : { state: "failed", nonce, title: n.title, why: `the pen wrote nothing: ${r?.detail ?? "it answered no letter id"}`, at: now() };
    save(state);
  }
  return { ...receiptOf(digest, notices, state), ...(stopped ? { stopped } : {}) };
}

/** What the run answers: each author and their letter id, and every author not sent, with why. PURE. */
export function receiptOf(digest, notices, state) {
  const by = (s) => notices.filter((n) => state.authors[n.to]?.state === s).map((n) => ({ to: n.to, ...state.authors[n.to] }));
  const sent = by("sent").map(({ to, letter_id, recovered, duplicate }) => ({ to, letter_id, ...(recovered ? { recovered } : {}), ...(duplicate ? { duplicate } : {}) }));
  return { digest, notices: notices.length, sent, held: by("held"), failed: by("failed"), interrupted: by("sending"),
    unsent: notices.filter((n) => !state.authors[n.to]).map((n) => n.to) };
}

/** The whole run. `pen` is injectable (`{ port, spent }`) so a suite drives the real pen road over its own clone and index, never the live ones. */
export async function main(argv = process.argv.slice(2), { env = process.env, pen = null, log = console.log, err = console.error } = {}) {
  const tick = keepersTick(env);
  if (tick) { err(`send-idea-conversion-notices: refused — ${tick}: the conversion's notices are sent by an operator, never by the tick. Nothing read, nothing sent.`); return 2; }
  const receiptPath = arg("--receipt", argv), expect = arg("--expect", argv), statePath = arg("--state", argv);
  const send = argv.includes("--send");
  if (!receiptPath) { err("send-idea-conversion-notices: --receipt <apply-receipt.json> is required: the receipt tools/convert-idea-marks.mjs wrote after its apply"); return 1; }
  if (!expect || !DIGEST_RE.test(expect)) { err("send-idea-conversion-notices: --expect <digest> is required: the digest of the plan that was applied"); return 1; }
  if (!statePath) { err("send-idea-conversion-notices: --state <file> is required: this step's own receipt, kept between runs"); return 1; }
  if (!existsSync(receiptPath)) { err(`send-idea-conversion-notices: ${receiptPath} does not exist`); return 1; }
  let receipt;
  try { receipt = JSON.parse(readFileSync(receiptPath, "utf8")); } catch { err(`send-idea-conversion-notices: ${receiptPath} is not JSON`); return 1; }
  const judged = appliedNotices(receipt, { expect });
  if (judged.refused) { err(`send-idea-conversion-notices: refused — ${judged.refused}. Nothing sent.`); return 1; }

  if (!send) {
    // the dry run writes nothing, so it takes no ownership: it reads the state as it stands
    const read = readState(statePath, { digest: judged.digest, receipt: resolve(receiptPath) });
    if (read.refused) { err(`send-idea-conversion-notices: refused — ${read.refused}. Nothing sent.`); return 1; }
    log(JSON.stringify({ dry_run: true, would: receiptOf(judged.digest, judged.notices, read.state), note: "nothing written, nothing sent: add --send to send" }, null, 1));
    return 0;
  }
  // ONE SEND RUN AT A TIME PER STATE FILE (POS-1675 FIX, #1510's review): the run owns the state from BEFORE it reads it, and before the pen is
  // opened, until after its last save. The pen's own guards do not serialize two processes (its in-flight nonce map is one process's; its
  // daily id and its transaction are per process), and two runs over one state would each send from an old snapshot and overwrite the other's
  // receipt. A run that finds the state owned refuses, reading nothing and sending nothing. The owner's marker is removed on every way out of
  // this run; one left behind by a crash is a person's to check and remove, never taken over here.
  const owned = takeOwnership(statePath);
  if (owned.refused) { err(`send-idea-conversion-notices: refused — ${owned.refused}. Nothing read, nothing sent.`); return 1; }
  try {
    const read = readState(statePath, { digest: judged.digest, receipt: resolve(receiptPath) });
    if (read.refused) { err(`send-idea-conversion-notices: refused — ${read.refused}. Nothing sent.`); return 1; }
    const road = pen ?? await penRoad(env, argv);
    if (road.refused) { err(`send-idea-conversion-notices: refused — ${road.refused}. Nothing sent.`); return 1; }
    const out = await sendNotices({ digest: judged.digest, notices: judged.notices, state: read.state, port: road.port, spent: road.spent, save: (s) => writeState(statePath, s) });
    log(JSON.stringify(out, null, 1));
    return out.sent.length === out.notices ? 0 : 3;
  } finally { owned.release(); }
}

/** The state's owner's marker, `<state>.lock`, created only if absent (`wx`): `{ release }`, or `{ refused }` naming the marker and its writer. */
export function takeOwnership(statePath) {
  const lock = `${statePath}.lock`;
  let fd;
  try { fd = openSync(lock, "wx", 0o600); }
  catch (e) {
    if (e?.code !== "EEXIST") return { refused: `the state's owner's marker ${lock} could not be made (${e?.code ?? e?.message})` };
    let who = "";
    try { who = readFileSync(lock, "utf8").trim(); } catch { /* unreadable: named by its path alone */ }
    return { refused: `${lock} exists${who ? ` (${who})` : ""}: another send run owns this state, or one stopped without removing its marker. A person checks that no run is going and removes it; this run never takes it over` };
  }
  try { writeSync(fd, `pid ${process.pid}, started ${new Date().toISOString()}\n`); fsyncSync(fd); } finally { closeSync(fd); }
  return { release: () => { try { unlinkSync(lock); } catch { /* already gone: nothing of this run's left */ } } };
}

/** The pen's road, as the earpiece's deliverer opens it (world2/tools/earpiece-deliver.mjs): the store's index, the paper when flag-on, the clone. */
async function penRoad(env, argv) {
  const townClone = env.TOWN_CLONE ?? join(ROOT, "town-clone");
  if (!existsSync(townClone)) return { refused: `the pen's town clone ${townClone} does not exist (TOWN_CLONE)` };
  await (await import("../src/town-index-store.mjs")).refreshStoreProbe({ logins: false });
  const { townLogEnabled } = await import("../src/town-journal.mjs");
  const { openPaper, paperworkStoreOn } = await import("../src/paperwork.mjs");
  const odbPath = resolve(arg("--oauth-db", argv) ?? join(ROOT, "oauth.db"));   // the deliverer's own flag and default
  const odb = townLogEnabled() && (paperworkStoreOn() || existsSync(odbPath))
    ? await openPaper(odbPath, { schema: (await import("../src/oauth.mjs")).oauthSchema }) : null;
  return penRoadOver({ clone: townClone, odb });
}

/** The pen's port over a clone and (flag-on) its paper, and the lookup of a letter by the nonce it spent: the town log's own, or none. */
export async function penRoadOver({ clone, odb = null }) {
  const { penMailPort, PEN_KEY } = await import("../src/earpiece-mail.mjs");
  const { PEN_HANDLE } = await import("../src/earpiece.mjs");
  const { spentNonce } = await import("../src/town-mail.mjs");
  return {
    port: penMailPort({ clone, odb }),
    spent: odb ? async (nonce) => (await spentNonce(odb, PEN_KEY, { from: PEN_HANDLE, nonce }))?.payload?.id ?? null : null,
  };
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { return pathToFileURL(process.argv[1]).href === import.meta.url; }
})();
if (isMain) process.exit(await main());
