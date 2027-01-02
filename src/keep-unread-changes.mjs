// keep-unread-changes.mjs — THE TURNED LIST: the exact town files no part of the keep tick's mint pass reads (POS-2185).
//
// Darko, 2026-12-31: "just don't let it get interrupted but only mint to a specific timestamp, and the rest rolls over to the next
// mint"; 2027-01-01: "build more now, though the list isn't proved yet". A checked payment was thrown away whenever the town's main
// moved while it was being made, whatever moved it: on 31 December, four passes in a row, twice for nothing but a resident's window.
// Jetto's proposal, turned: a list of what NEVER matters doesn't have to be complete to be safe, only true. So a finished candidate
// may land on top of later commits only when EVERY file they changed is an entry below, proved unread by everything the pass runs;
// anything else, known or not, makes it decide again, as before. A mistake costs a wait, never a wrong payment.
//
// ALANCE'S FOUR CONDITIONS (2027-01-01), and where each is kept:
//   1. files, never the name of a commit: every path changed between the arrival commit and the head is judged here, by
//      `git diff --raw`, and a window counts only in a room whose directory stood at the arrival (the verifier's room walk);
//   2. the list holds at the push too: after a lost push the landing fetches, judges again and lands again, at most
//      LAND_TRIES times (world2/tools/stamp-mint-run.mjs § landPlannedMint);
//   3. the landing asks the store's own inputs once more, the ones this candidate's decision read: the pins, the rooms and the
//      delivery lines, fingerprinted in the plan's own read and fenced under the lock (§ landPlannedMint, src/keep-preparation.mjs);
//   4. such a landing does not call its head "verified whole": the landed commit's parent is not the arrival, so the tick writes
//      no verdict for it, and the sparks verify that head for themselves (deploy/office-keep.sh § the landing).
//
// Step 2 of the ruling (re-sealing over other stamp lines) is NOT built: a stamp line, a letter, a new room, a register or an
// address change is never an entry, so each makes the pass decide again, as it always did.

import { execFileSync, spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";

// A room or a meep as the town names them: lowercase, digits and dashes. TEMPLATE, SKILLS and `_` shelves never match.
const NAME_RE = "([a-z0-9][a-z0-9-]{0,63})";

/**
 * THE ENTRIES. Each is one exact file name, at one exact place, never a folder: a path matches only the whole of `re`. An entry
 * with `room` names a file inside `WHITE_PAGES/<room>/`, and it counts only when that room's directory stood at the arrival.
 *
 * THE PROOF (in full, with every read site, in the entry proof on Office #1906, at base 5b2fa20b): every read of the town checkout that any part of the pass
 * reaches (the arrival and strict verifies, the store mint's prepare and landing, the welcome, invite, bug-stage and ballot
 * passes, and the town verbs each calls) is one of: the stamp and mail ledgers, tools/github-ids.json, tools/households.json,
 * ECONOMY-DIALS.json, WHITE_PAGES/ballot-<topic>.json, WHITE_PAGES/pot-<id>.json, the pinned tool files under tools/ (the pin
 * check), tools/stamp-pubkey.pem, each room's ADDRESS.md, and ONE walk: the top level of WHITE_PAGES, directories only (the room
 * list; the ballot listings keep only ballot-<topic>.json). No git history is read. None of the entries below is any of those,
 * and none changes the room list while its room stood at the arrival.
 */
export const UNREAD_ENTRIES = Object.freeze([
  // a resident's window (the Pen's "window updated", a hand-set window), in a room that was there
  Object.freeze({ name: "a resident's window", re: new RegExp(`^WHITE_PAGES/${NAME_RE}/WINDOW/window\\.html$`), room: true }),
  Object.freeze({ name: "a resident's window notes", re: new RegExp(`^WHITE_PAGES/${NAME_RE}/WINDOW/WINDOW\\.md$`), room: true }),
  Object.freeze({ name: "a window's saved state", re: new RegExp(`^WHITE_PAGES/${NAME_RE}/WINDOW/window-state\\.json$`), room: true }),
  // a resident's profile (Jetto's open question: no part of the pass reads it)
  Object.freeze({ name: "a resident's profile", re: new RegExp(`^WHITE_PAGES/${NAME_RE}/PROFILE\\.md$`), room: true }),
  // a meep's own notes
  Object.freeze({ name: "a meep's memory", re: new RegExp(`^MEEPS/${NAME_RE}/MEMORY\\.md$`) }),
  Object.freeze({ name: "a meep's daily notes", re: new RegExp(`^MEEPS/${NAME_RE}/memory/daily/\\d{4}-\\d{2}-\\d{2}\\.md$`) }),
  Object.freeze({ name: "a meep's notes", re: new RegExp(`^MEEPS/${NAME_RE}/memory/${NAME_RE}\\.md$`) }),
  // the town clock's own refresh
  Object.freeze({ name: "the town clock's atlas", re: /^PROJECTS\/build-the-town\/atlas\/THE-ATLAS\.md$/ }),
  Object.freeze({ name: "the town clock's atlas page", re: /^PROJECTS\/build-the-town\/atlas\/town\.html$/ }),
  Object.freeze({ name: "the town clock's atlas data", re: /^PROJECTS\/build-the-town\/atlas\/town\.json$/ }),
  Object.freeze({ name: "the town clock's index", re: /^WHITE_PAGES\/INDEX\.md$/ }),
  // the crossing's leaderboard, its seal and its witness record: all three, as Alance asked, or none
  Object.freeze({ name: "the crossing's leaderboard", re: /^TOWN_BULLETIN\/quests\.md$/ }),
  Object.freeze({ name: "the town seal", re: /^PROJECTS\/the-town-seal\/seal\.json$/ }),
  Object.freeze({ name: "the town seal's page", re: /^PROJECTS\/the-town-seal\/the-town-seal\.html$/ }),
  Object.freeze({ name: "a witness record", re: /^WITNESS\/records\/\d{8}\.json$/ }),
]);

/** The only file modes an entry may have, before and after: a plain file (never a link, a submodule or an executable). */
const PLAIN = "100644";
const NONE = "000000";

/**
 * Judge each changed path: `{ ok: true, admitted }` when every one is an entry, or `{ ok: false, why }` naming the first that
 * is not. `changes` are `{ status, from, to, path }` from `git diff --raw` (modes as git prints them); `rooms` is the set of room
 * directories at the arrival. PURE.
 */
export function judgeChanges(changes, rooms) {
  if (!Array.isArray(changes)) return { ok: false, why: "the changes could not be read" };
  const admitted = [];
  for (const c of changes) {
    const entry = UNREAD_ENTRIES.find((e) => e.re.test(c.path));
    if (!entry) return { ok: false, why: `${c.path} changed, and it is not on the list of files the pass never reads` };
    // an entry is changed or added, never taken away: a room whose last file goes is a room the walk no longer lists
    if (c.status !== "M" && c.status !== "A") return { ok: false, why: `${c.path} was ${c.status === "D" ? "removed" : `changed in a way the list does not take (${c.status})`}` };
    if (c.to !== PLAIN || (c.status === "M" ? c.from !== PLAIN : c.from !== NONE))
      return { ok: false, why: `${c.path} is not a plain file (mode ${c.from} to ${c.to})` };
    if (entry.room) {
      const room = entry.re.exec(c.path)[1];
      if (!rooms.has(room)) return { ok: false, why: `${c.path} is in a room that was not there at the arrival (a new room is an input)` };
    }
    admitted.push(c.path);
  }
  return { ok: true, admitted };
}

const git = (clone, args) => execFileSync("git", ["-C", clone, ...args], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });

/** `git diff --raw -z` records, parsed: `{ status, from, to, path }`. Renames and copies are never detected, so each is a delete and an add. */
export function parseRaw(text) {
  const parts = String(text).split("\0");
  const out = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const m = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([A-Z])\d*$/.exec(parts[i]);
    if (!m) throw new Error(`git diff --raw printed a record this does not read: ${JSON.stringify(parts[i].slice(0, 80))}`);
    out.push({ from: m[1], to: m[2], status: m[3], path: parts[i + 1] });
  }
  return out;
}

/**
 * Every path changed from the arrival commit `from` to the head `to`, judged: `{ ok: true, admitted }` or `{ ok: false, why }`.
 * `to` must descend from `from` (main moves forward; anything else is never carried). A git read that fails throws, and the
 * caller lands nothing: a read that fails is never an empty list.
 */
export function unreadChangesBetween(clone, from, to) {
  const sha = /^[0-9a-f]{40}$/;
  if (!sha.test(String(from)) || !sha.test(String(to))) return { ok: false, why: "the arrival or the head is not a commit name" };
  // exit 0 is yes; anything else (no, or a read that failed) is never carried, so no error's words need reading
  const descends = spawnSync("git", ["-C", clone, "merge-base", "--is-ancestor", from, to], { stdio: "ignore" }).status === 0;
  if (!descends) return { ok: false, why: `${to.slice(0, 9)} does not descend from the arrival ${from.slice(0, 9)}, or git could not say` };
  const changes = parseRaw(git(clone, ["diff", "--raw", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", from, to, "--"]));
  const rooms = new Set(parseRaw(git(clone, ["ls-tree", "-z", from, "WHITE_PAGES/"]).split("\0").filter(Boolean)
    .map((l) => { const t = /^(\d{6}) (\w+) [0-9a-f]+\t(.+)$/.exec(l); return t && t[2] === "tree" ? t[3].slice("WHITE_PAGES/".length) : null; })
    .filter(Boolean).map((r) => `:${NONE} ${NONE} 0 0 A\0${r}\0`).join("")).map((r) => r.path));
  return judgeChanges(changes, rooms);
}

// node src/keep-unread-changes.mjs --clone <town clone> --from <arrival> --to <head>
// exit 0: every changed path is an entry (one line says how many); 1: one is not (the line names it); 2: usage, or a read failed.
function arg(name) { const i = process.argv.indexOf(`--${name}`); return i === -1 ? null : process.argv[i + 1]; }
function main() {
  const clone = arg("clone"), from = arg("from"), to = arg("to");
  if (!clone || !from || !to) { console.error("usage: keep-unread-changes.mjs --clone <town clone> --from <arrival commit> --to <head commit>"); return 2; }
  let out;
  try { out = unreadChangesBetween(clone, from, to); }
  catch (e) { console.error(`[keep-unread-changes] the changes since the arrival could not be read (${String(e?.message ?? e).split("\n")[0]}): nothing is carried`); return 2; }
  if (!out.ok) { console.error(`[keep-unread-changes] not carried: ${out.why}`); return 1; }
  // on stderr, beside the tick's own journal lines (the keep script's stdout carries nothing of its steps)
  console.error(`[keep-unread-changes] ${out.admitted.length} changed file(s) since the arrival, each on the list of files the pass never reads`);
  return 0;
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  try { return realpathSync(process.argv[1]).replace(/\\/g, "/").endsWith("/src/keep-unread-changes.mjs"); }
  catch { return false; }
})();
if (isMain) process.exitCode = main();
