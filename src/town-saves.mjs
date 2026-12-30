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
// town-lock.mjs § execUnderTownLock waits for `savesAhead()` before it starts such an act.
//
// A SAVE THAT IS STOPPED LEAVES NOTHING IN THE WAY. A save's process that ends without an answer (stopped at SAVE_LIMIT_MS, or
// killed) ran none of its own undo, and a change left in the town's copy refuses every household's save after it. So the pen's undo
// is run for it (§ tend), in a process of its own, before the next save or act begins. If it cannot be, the log says so, it is tried
// again before the next save, and the site sentinel's town_clone probe reports a copy that stays changed or off the town's main.

import { execFile } from "node:child_process";
import { serialize } from "node:v8";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { KILL_AFTER_SEC, netWaitSec } from "./git-net.mjs";
import { lockArgv } from "./town-lock.mjs";
import { penTransaction } from "./write.mjs";

const EXEC = join(dirname(fileURLToPath(import.meta.url)), "town-save-exec.mjs");

// A save that never ends must not hold the queue for good. Every call it makes to GitHub is bounded (git-net.mjs, 30 s): a pull and
// three tries of a push and a fetch are 210 s at the very most. Past five minutes it is not waiting on GitHub, and it is stopped.
export const SAVE_LIMIT_MS = 300_000;

let tail = Promise.resolve();
let waiting = 0;
let owed = null; // what the copy was before a stopped save, until it has been brought back there

/** The saves already asked for, as a promise that settles when the last of them has; null when there are none. */
export const savesAhead = () => (waiting ? tail : null);

/**
 * Run one save in its turn, in a process of its own. `save` is what town-save-exec.mjs is handed: `{ door, args, key }` for a page,
 * `{ print, env }` for the registry's printout. Answers what the save answered, and throws what it threw, with every field it carried.
 * `limitMs`, `stop` (an AbortSignal) and `settled` are for a test.
 */
export function townSave(clone, save, { limitMs = SAVE_LIMIT_MS, stop, settled = gitSettled } = {}) {
  const asked = performance.now();
  waiting++;
  const turn = tail.then(async () => {
    if (owed) await tend();
    return runSave(clone, save, { asked, limitMs, stop });
  });
  // the household is answered at once; the next save waits until the copy is as it was
  tail = turn.then(() => {}, async () => { if (owed) { await settled(); await tend(); } }).finally(() => { waiting--; });
  return turn;
}

const lastLine = (stdout) => { try { return JSON.parse(stdout.trim().split("\n").at(-1)); } catch { return null; } };

function runSave(clone, save, { asked, limitMs, stop }) {
  const began = performance.now();
  return new Promise((res, rej) => {
    const child = execFile(process.execPath, [EXEC], {
      encoding: "utf8", env: { ...process.env, ...(clone ? { TOWN_CLONE: clone } : {}) }, timeout: limitMs, signal: stop, maxBuffer: 16 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      if (String(stderr ?? "").trim()) console.error(String(stderr).trimEnd());
      console.error(`[town-save] ${save.door ?? "registry"} waited=${Math.round(began - asked)}ms ran=${Math.round(performance.now() - began)}ms${error ? ` exit=${error.code ?? error.signal}` : ""}`);
      const said = lastLine(stdout);
      if (said?.threw) return rej(Object.assign(new Error(said.threw.message), said.threw.fields));
      if (said && "answer" in said) return res(said.answer);
      if (said?.began) owed ??= { clone, ...said.began };
      rej(new Error("a save's own process ended without an answer"));
    });
    child.stdin.on("error", () => {}); // a child that ended before it read is answered above
    // on stdin, not argv: a pane is up to 150 KB, over Linux's bound on one argument
    child.stdin.end(serialize({ clone, ...save }));
  });
}

// A stopped process leaves the one git call it was waiting on running. That call ends by itself, at the network bound at the latest.
const gitSettled = () => new Promise((r) => setTimeout(r, (netWaitSec() + KILL_AFTER_SEC) * 1000));

/** The undo a stopped save did not run. Under the town lock, unlike a save: it unmakes what nobody finished, so nobody may be writing. */
function tend() {
  const [file, args] = lockArgv(EXEC, JSON.stringify(owed));
  return new Promise((done) => execFile(file, args, { encoding: "utf8", env: { ...process.env, TOWN_CLONE: owed.clone } }, (error, _stdout, stderr) => {
    if (error) console.error(`[town-save] a stopped save's changes are STILL in the town's copy, and saves may be refused until it is brought back: ${String(stderr).trim() || "the town lock was busy"}`);
    else { owed = null; console.error("[town-save] a save was stopped, and the town's copy is back as it was before it"); }
    done();
  }));
}

/**
 * The registry's printout after a household's setting is kept, whole or not at all. A test's own `drain` runs here, in this process.
 */
export function printRegistry({ clone, env = process.env, note, drain = null }) {
  if (drain) return penTransaction(clone, () => drain({ clone, env, note }));
  return townSave(clone, { print: { note }, env: { ...env } });
}
