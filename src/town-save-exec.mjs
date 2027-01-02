// town-save-exec.mjs — one household's save, in a process of its own (POS-2091; town-saves.mjs starts it, one at a time).
//
// stdin: the save, serialized by node:v8 (`serialize`), so a key's Set of handles and an argument sent as undefined arrive as they were.
//   { clone, door, args, key }   a page: one of edit.mjs § SAVE_DOORS, run exactly as the office ran it itself
//   { clone, print, env }        the registry's printout (tools/registry-drain.mjs), whole or not at all
// stdout: a JSON line { began } (what the copy was, write.mjs § penState), one { committing } with the message of each commit just before it is
// made, one { poke } for each word to the site refresh (refresh-poke.mjs), then one of { answer } or { threw: { message, fields } }. A refusal is an answer, so both exit 0. With neither, the save was stopped.
//
// argv[2], instead of stdin: { clone, marked: true }, to run the pen's undo of a stopped save from the mark in the copy (town-saves.mjs says what it holds), or
// that same content itself when no mark could be written. Exit 0 when the copy is SEEN to be as it was, and the mark is gone; exit 1, with the reason on
// stderr, when it is not.
//
// Env: TOWN_PUSH=1, BOT_NAME/BOT_EMAIL (penCommit's), TOWN_TZ, and the record's WORLD2_PG / WORLD2_PG_URL.

import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { deserialize } from "node:v8";
import { cloneDirt, SAVE_OWED } from "./clone-fresh.mjs";
import { inSession } from "./own-session.mjs";
import { onPoke } from "./refresh-poke.mjs";
import { onPenCommit, penState, penTransaction, penUndo } from "./write.mjs";

const say = (obj) => writeSync(1, `${JSON.stringify(obj)}\n`); // written before the next git call, which holds this process, may begin

async function run({ clone, door, args, key, print, env }) {
  const began = penState(clone);
  if (began) say({ began });
  // every commit of this save carries an id nobody else's has: messages repeat (a household's second profile update reads like its first)
  const id = randomUUID();
  onPenCommit((message) => { const own = `${message}\n\nSave: ${id}`; say({ committing: own }); return own; });
  onPoke((name) => say({ poke: name }));
  if (print) {
    const { drainRegistry } = await import("../tools/registry-drain.mjs");
    return penTransaction(clone, () => drainRegistry({ clone, env, note: print.note }));
  }
  const { SAVE_DOORS } = await import("./edit.mjs");
  return SAVE_DOORS[door](args, key, null, clone);
}

// What the door threw, whole: its message, its stderr when a git call failed, and every field it carries (code, defect, hint, pen, field…),
// so the door's own catch reads the error it always read. A failed call's raw output is left behind.
function thrown(e) {
  const { output: _output, stdout: _stdout, stack: _stack, message: _message, ...fields } = Object(e);
  return { message: String(Object(e).message ?? e), fields };
}

/**
 * The undo of a save that was stopped, run under the town lock. Only its own commits are unmade, known by the messages it gave them, its id in each; a message
 * whose commit GitHub already holds is spent. Any other that GitHub does not hold is somebody else's work, a single one too, and is left for a person: clean files don't say that a copy is as it was. So is what somebody changed
 * after the save was stopped: the first undo writes down which files stood changed by then (`made`), and no later one puts back any other.
 */
function undoStopped({ clone, marked, ...given }) {
  const mark = join(clone, ".git", SAVE_OWED);
  if (marked && !existsSync(mark)) return; // another process has done it, or a person took the mark away, before the lock was ours
  const owed = marked ? JSON.parse(readFileSync(mark, "utf8")) : given;
  const { recorded, before, committed, sessions } = owed;
  // whoever asked has ended them; asked again here, under the lock, since the mark may be of a later save than the one they read
  const running = sessions.flatMap((s) => inSession(s));
  if (running.length) throw new Error(`what the save started is still running (${running.join(", ")})`);
  const git = (...a) => execFileSync("git", ["-C", clone, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  if (cloneDirt(clone).some((p) => p.startsWith(".git/rebase-"))) git("rebase", "--abort");
  if (!owed.made) {
    owed.made = penState(clone).before.filter((p) => !before.includes(p));
    if (marked) { writeFileSync(`${mark}.new`, JSON.stringify(owed)); renameSync(`${mark}.new`, mark); }
  }
  const unlanded = () => (process.env.TOWN_PUSH === "1" ? git("rev-list", "HEAD", "^origin/main", `^${recorded}`).split("\n").filter(Boolean) : []);
  const own = committed.map((m) => execFileSync("git", ["-C", clone, "stripspace"], { input: m, encoding: "utf8" }).trim());
  const isOwn = (sha) => {
    const i = own.indexOf(git("log", "-1", "--format=%B", sha));
    if (i >= 0) own.splice(i, 1);
    return i >= 0;
  };
  if (process.env.TOWN_PUSH === "1") git("rev-list", "origin/main", `^${recorded}`).split("\n").filter(Boolean).forEach(isOwn);
  const standing = unlanded(), others = standing.filter((sha) => !isOwn(sha));
  if (others.length) throw new Error(`${others.length} commit(s) GitHub does not hold, and not this save's, stand on the copy (${others.map((s) => s.slice(0, 10)).join(", ")}): a person tends this`);
  const its = new Set([...owed.made, ...standing.flatMap((sha) => git("show", "--name-only", "--no-renames", "--format=", "-z", sha).split("\0").filter(Boolean))]);
  penUndo(clone, { recorded, before, made: owed.made });
  if (unlanded().length) throw new Error("a commit GitHub does not hold still stands on the copy after the undo");
  const left = cloneDirt(clone).filter((p) => p !== `.git/${SAVE_OWED}` && !before.includes(p) && (its.has(p) || p.startsWith(".git/")));
  if (left.length) throw new Error(`still changed after the undo: ${left.join(", ")}`);
  rmSync(mark, { force: true });
}

if (process.argv[2]) {
  try { undoStopped(JSON.parse(process.argv[2])); }
  catch (e) { console.error(String(e?.stack ?? e)); process.exit(1); }
  process.exit(0);
}
let out;
try { out = { answer: await run(deserialize(readFileSync(0))) }; }
catch (e) { out = { threw: thrown(e) }; }
say(out);
process.exit(0);
