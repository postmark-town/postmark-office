// town-saves.mjs — A HOUSEHOLD'S SAVE RUNS IN A PROCESS OF ITS OWN, ONE AT A TIME (POS-2091).
//
// A saved page (the address card, a home, a profile, a window, a profile picture) and the registry's printout after a setting is
// kept are each a pull, a commit, a push and a fetch of the town's copy. They ran on the office's own thread, so while GitHub was
// slow one household's save kept every reader and speaker waiting. They now run in a child (town-save-exec.mjs), the way the acts
// under the town lock already do (town-lock.mjs).
//
// ONE QUEUE, IN THE ORDER THEY CAME. The thread used to line these saves up by itself: nothing else could begin while one ran. The
// queue below keeps that. It takes no town lock, as these saves never did, so a save beside a crossing behaves as it always has.
//
// AND THE OFFICE STARTS NO OTHER WRITER OF THE TOWN'S COPY IN THE MIDDLE OF ONE. The held thread kept that too, by accident: a
// stake or a gift could not be spawned until the save was over. Begun in the middle, its commit would sit on top of the save's, and
// a save whose push fails unmakes every commit GitHub does not hold (write.mjs § restore), the other act's with its own. So
// town-lock.mjs § execUnderTownLock asks `copyFree()` before it starts such an act.
//
// A SAVE THAT IS STOPPED LEAVES NOTHING IN THE WAY, OR NOBODY WRITES. A save's process that ends without an answer (stopped at SAVE_LIMIT_MS, or
// killed) ran none of its own undo, and what it left in the town's copy would be written over, or carried to GitHub, by the next writer. So:
//   · everything it started is ended first, and seen to be over (own-session.mjs). Only then is the pen's undo run for it, by itself (§ tend);
//   · until the undo is CONFIRMED the gate is shut. Every save, and every act that writes the town's copy (town-lock.mjs § execUnderTownLock), first has
//     the undo tried once more. If it still cannot be done, they are refused in the words a changed copy always had (clone-fresh.mjs: 503, "the
//     office's town copy needs tending; nothing was written"). Reads, says, letters and the acts on the World's copy go on;
//   · THE MARK IN THE COPY (.git/save-owed) IS THE GATE, and holds all that the undo needs: what the copy was, the save's own commits, and the sessions that
//     must be over first. So the gate is the same for a restarted office, for the other processes that write the copy (the receipts' watchers come through
//     town-lock.mjs too), for every writer that freshens the copy before it writes, and for the site sentinel, whose town_clone probe calls it DOWN after its
//     five minutes' grace. It is read afresh at every question, and taken away by the undo itself, under the town lock (town-save-exec.mjs).
// It opens by itself at the first writer after the cause is gone. A person tends the copy; or the next mail crossing does, which puts changed files
// back to the copy's own HEAD and pushes the commits GitHub lacks (deploy/ferry-crossing.sh), so that none of them is unlanded any more.
// WHAT ITS HOUSEHOLD IS TOLD depends on how far it came (§ runSave). Before its commit, nothing of it can be in the town, and it is the failure it always was.
// From its commit on, GitHub may have taken it: that is the answer for a push whose landing could not be learned (unconfirmed.mjs, POS-2046), never "try again".
// WHOEVER TENDS IT BY HAND commits what they changed, or takes it away again: the gate opens over an edit of theirs and leaves it alone, and the next save is then
// refused for it, as over any changed copy.

import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { serialize } from "node:v8";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { needsTendingError, SAVE_OWED } from "./clone-fresh.mjs";
import { endSession, runApart } from "./own-session.mjs";
import { pokeRefresh } from "./refresh-poke.mjs";
import { lockArgv } from "./town-lock.mjs";
import { unconfirmedError } from "./unconfirmed.mjs";
import { penTransaction } from "./write.mjs";

const EXEC = join(dirname(fileURLToPath(import.meta.url)), "town-save-exec.mjs");

// A save that never ends must not hold the queue for good. Every call it makes to GitHub is bounded (git-net.mjs, 30 s): a pull and
// three tries of a push and a fetch are 210 s at the very most. Past five minutes it is not waiting on GitHub, and it is stopped.
export const SAVE_LIMIT_MS = 300_000;
// The undo waits 30 s for the town lock at most, and never on GitHub: past two minutes it is stuck, and is stopped like a save.
const TEND_LIMIT_MS = 120_000;

let tail = Promise.resolve();
let waiting = 0;
let unmarked = null;      // the undo of a stopped save whose mark could not be written: known to this process alone
let ending = endSession;  // what ends a session; a test's own when it has one

const markOf = (clone) => join(clone, ".git", SAVE_OWED);
/** The undo this copy still waits for, or null: { recorded, before, committed, sessions, made }, or { unread } when its mark says nothing readable (shut all the same: a person tends it). */
function stillOwed(clone) {
  if (unmarked && unmarked.clone === clone) return unmarked;
  if (!clone || !existsSync(markOf(clone))) return null;
  try {
    const owed = JSON.parse(readFileSync(markOf(clone), "utf8"));
    if (!owed?.recorded || !Array.isArray(owed.before) || !Array.isArray(owed.committed) || !Array.isArray(owed.sessions)) throw new Error("it is not whole");
    return owed;
  } catch (e) { return existsSync(markOf(clone)) ? { unread: String(e.message) } : null; } // gone meanwhile: another process has tended it
}
/** Write the mark whole or not at all. */
function mark(clone, owed) {
  writeFileSync(`${markOf(clone)}.new`, JSON.stringify(owed));
  renameSync(`${markOf(clone)}.new`, markOf(clone));
}

/**
 * When the town's copy is free for a writer that is not a save. Null: now. Else a promise, settled when the saves asked for before it are over and no
 * undo is owed: with null, or with the refusal the writer is to answer because the gate is still shut.
 */
export function copyFree(clone) {
  if (!waiting && !stillOwed(clone)) return null;
  return tail.then(async () => (stillOwed(clone) && !(await tend(clone)) ? needsTendingError([`.git/${SAVE_OWED}`]) : null));
}

/**
 * Run one save in its turn, in a process of its own. `save` is what town-save-exec.mjs is handed: `{ door, args, key }` for a page,
 * `{ print, env }` for the registry's printout. Answers what the save answered, and throws what it threw, with every field it carried.
 * `limitMs`, `stop` (an AbortSignal) and `end` are for a test.
 */
export function townSave(clone, save, { limitMs = SAVE_LIMIT_MS, stop, end = endSession } = {}) {
  const asked = performance.now();
  waiting++;
  let shutHere = false;
  const turn = tail.then(async () => {
    if (stillOwed(clone) && !(await tend(clone))) throw needsTendingError([`.git/${SAVE_OWED}`]);
    return runSave(clone, save, { asked, limitMs, stop, end, shutting: () => { shutHere = true; } });
  });
  // the household is answered at once; the next save waits until the copy has been tended, or is known not to be
  tail = turn.then(() => {}, async () => { if (shutHere) await tend(clone); }).finally(() => { waiting--; });
  return turn;
}

const lines = (stdout) => stdout.split("\n").flatMap((l) => { try { return l.trim() ? [JSON.parse(l)] : []; } catch { return []; } });

async function runSave(clone, save, { asked, limitMs, stop, end, shutting }) {
  const began = performance.now();
  // on stdin, not argv: a pane is up to 150 KB, over Linux's bound on one argument
  const r = await runApart(process.execPath, [EXEC], {
    input: serialize({ clone, ...save }), env: { ...process.env, ...(clone ? { TOWN_CLONE: clone } : {}) }, limitMs, stop,
  });
  if (r.stderr.trim()) console.error(r.stderr.trimEnd());
  const bad = r.error?.code ?? r.signal ?? (r.stopped ? "stopped" : r.code || null);
  console.error(`[town-save] ${save.door ?? "registry"} waited=${Math.round(began - asked)}ms ran=${Math.round(performance.now() - began)}ms${bad ? ` exit=${bad}` : ""}`);
  const told = lines(r.stdout), said = told.at(-1);
  for (const { poke } of told) if (poke) pokeRefresh(poke); // a commit of it landed, whatever became of the rest
  if (said?.threw) throw Object.assign(new Error(said.threw.message), said.threw.fields);
  if (said && "answer" in said) return said.answer;
  const was = told.find((x) => x.began)?.began;
  const committed = told.flatMap((x) => ("committing" in x ? [x.committing] : []));
  if (!was) await end(r.session); // there was no copy to change
  else {
    ending = end;
    shut(clone, { ...was, committed, sessions: [r.session] });
    shutting();
  }
  const why = "a save's own process ended without an answer";
  throw committed.length && process.env.TOWN_PUSH === "1" ? unconfirmedError(why) : new Error(why);
}

/** Shut the gate: mark the copy. */
function shut(clone, owed) {
  try { mark(clone, owed); unmarked = null; }
  catch (e) {
    unmarked = { ...owed, clone };
    console.error(`[town-save] the town's copy could not be marked (${e.message}): it is shut in this process, and no other would know`);
  }
}

const tending = new Map();
/** The undo a stopped save did not run: true once it is confirmed and the gate is open. One at a time, whoever asks here; the town lock holds the other processes apart. */
function tend(clone) {
  if (!tending.has(clone)) tending.set(clone, undo(clone).finally(() => tending.delete(clone)));
  return tending.get(clone);
}
async function undo(clone) {
  const stays = (why) => { console.error(`[town-save] THE GATE IS SHUT: a stopped save's changes may still be in the town's copy, and nobody writes it until it is brought back: ${why}`); return false; };
  const owed = stillOwed(clone);
  if (!owed) return true;
  if (owed.unread) return stays(`its mark cannot be read (${owed.unread})`);
  const left = [];
  for (const session of owed.sessions) left.push(...await ending(session));
  if (left.length) return stays(`it left processes that will not end (${left.join(", ")})`);
  // under the town lock, unlike a save: it unmakes what nobody finished, so nobody may be writing
  const [file, args] = lockArgv(EXEC, JSON.stringify(owed === unmarked ? owed : { clone, marked: true }));
  const r = await runApart(file, args, { env: { ...process.env, TOWN_CLONE: clone }, limitMs: TEND_LIMIT_MS });
  if (r.code !== 0) {
    // an undo that was itself cut off: what will not end of it must be over before the next one, too
    const now = (r.stopped || r.signal) && (await endSession(r.session)).length ? stillOwed(clone) : null;
    if (now && !now.unread) shut(clone, { ...now, sessions: [...now.sessions, r.session] });
    return stays(r.stderr.trim() || r.error?.message || (r.stopped ? "the undo itself did not end" : "the town lock was busy"));
  }
  unmarked = null;
  console.error("[town-save] a save was stopped, and the town's copy is back as it was before it");
  return true;
}

/**
 * The registry's printout after a household's setting is kept, whole or not at all. A test's own `drain` runs here, in this process.
 */
export function printRegistry({ clone, env = process.env, note, drain = null }) {
  if (drain) return penTransaction(clone, () => drain({ clone, env, note }));
  return townSave(clone, { print: { note }, env: { ...env } });
}
