#!/usr/bin/env node
// ferry-snapshot.mjs — the crossing's read-only verify input, cut from one commit of the town clone (POS-1320).
//
//   node /srv/postmark-office/tools/ferry-snapshot.mjs --clone <town clone> --commit <sha> --dest <dir>/tree
//
// Wright's settlement on POS-1320 (2026-12-08 03:25Z), on POS-994's sandbox: "may the keyless crossing sandbox take a bounded,
// read-only snapshot as its input, so the ferry's verifies run with the town's lock released? Yes … A direct runner outside the
// sandbox is not approved." Its five conditions, and where each is kept:
//
//   1. "The snapshot is made by the Office's own script while it holds the lock, from the committed record only, and it names the
//      commit it was taken at." deploy/ferry-crossing.sh runs this under town.lock; the bytes come from `git archive <commit>`
//      (the commit's tree, never the working tree), and <dest>/../commit names the commit.
//   2. "Inside the sandbox it is read-only." The snapshot profile, deploy/postmark-town-verify-snapshot@.service, binds <dest>
//      read-only IN PLACE OF the clone, which it does not bind at all (#1363 F1); its other lines are postmark-town-tool@'s.
//   3. "The smallest input that lets both verifies run, and nothing else from the clone." INPUT below: the paths the pinned
//      stamp-verify reads, measured (POS-1320: the verifier's every read on the town clone, traced), and its pinned closure, which
//      the sandbox's pin check hashes before it runs anything. The room folders under WHITE_PAGES come as EMPTY directories but
//      for their ADDRESS.md: the verifier lists the folder to find the rooms, and reads each room's ADDRESS.md.
//   4. The landing rule is the crossing's (deploy/ferry-crossing.sh): land only on the commit this names.
//   5. The sandbox's tests (test/town-tool-sandbox.test.mjs, test/ferry-snapshot.test.mjs).
//
// What the crossing then lays over it, before each verify, is the candidate it verifies: the plan's ledger, the one verify input a
// mint or a ballot changes (a ballot's receipt is mail, which the verifier does not read). Nothing else is ever copied in.
//
// A selected path the commit holds as anything but a regular file (a symlink, mode 120000) refuses the whole cut, before anything
// is unpacked (#1363): nothing in the snapshot, nor the ledger the crossing lays over it, can point outside it.
//
// Exit 0 with the snapshot made and named, 1 refused (nothing left at <dest>), 2 bad arguments.

import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readPins } from "../src/town-tool.mjs";

/** The files the pinned verifier reads, by exact path, when the commit holds them. */
export const INPUT_FILES = Object.freeze([
  "WHITE_PAGES/stamp-ledger.md",
  "WHITE_PAGES/mail-ledger.md",
  "tools/github-ids.json",
  "tools/households.json",
  "ECONOMY-DIALS.json",
]);
/** And by pattern: the ballots, the pots, and each room's ADDRESS.md. */
export const INPUT_PATTERNS = Object.freeze([
  /^WHITE_PAGES\/ballot-[^/]+\.json$/,
  /^WHITE_PAGES\/pot-[^/]+\.json$/,
  /^WHITE_PAGES\/[^/]+\/ADDRESS\.md$/,
]);
/** The verifier and its closure as the office pinned them: the sandbox hashes these against the pins before it runs the verifier. */
export const verifierClosure = (pins = readPins()) => {
  const entry = pins.files["tools/stamp-verify.mjs"];
  if (!entry) throw new Error("the office's pins carry no tools/stamp-verify.mjs");
  return ["tools/stamp-verify.mjs", ...entry.closure];
};

/** The snapshot's paths among `tracked` (a commit's files): exactly INPUT and the closure, and nothing else. */
export function inputPaths(tracked, closure) {
  const keep = new Set([...INPUT_FILES, ...closure]);
  return tracked.filter((p) => keep.has(p) || INPUT_PATTERNS.some((re) => re.test(p))).sort();
}

const git = (clone, args, opts = {}) => execFileSync("git", ["-C", clone, ...args], { maxBuffer: 1 << 28, ...opts });

/**
 * Cut the snapshot of `commit` into `dest` (replaced whole), and name the commit in `<dirname(dest)>/commit`.
 * Answers `{ commit, files, rooms }`. Throws with nothing left at `dest` or in the name.
 */
export function makeSnapshot({ clone, commit, dest, pins = readPins() }) {
  const sha = git(clone, ["rev-parse", "--verify", `${commit}^{commit}`], { encoding: "utf8" }).trim();
  const name = join(dirname(dest), "commit");
  rmSync(dest, { recursive: true, force: true });
  rmSync(name, { force: true });
  try {
    // `<mode> <type> <object>\t<path>`: the mode is how the commit holds each path
    const entries = new Map(git(clone, ["ls-tree", "-r", "-z", sha], { encoding: "utf8" }).split("\0").filter(Boolean)
      .map((e) => { const tab = e.indexOf("\t"); return [e.slice(tab + 1), e.slice(0, e.indexOf(" "))]; }));
    const paths = inputPaths([...entries.keys()], verifierClosure(pins));
    for (const p of verifierClosure(pins)) if (!paths.includes(p)) throw new Error(`the commit holds no ${p}: the pinned verifier could not run`);
    // ONLY REGULAR FILES (#1363): a selected path the commit holds as a symlink (120000) or anything but a file is refused here,
    // before anything is unpacked, so neither the unpack nor the crossing's overlay of the plan's ledger can follow one
    const odd = paths.filter((p) => !["100644", "100755"].includes(entries.get(p)));
    if (odd.length) throw new Error(`the commit holds ${odd.slice(0, 5).map((p) => `${p} (mode ${entries.get(p)})`).join(", ")} as no regular file: no snapshot is cut from it`);
    mkdirSync(dest, { recursive: true });
    // the commit's own bytes, never the working tree's: git archive reads the tree of <sha>
    const tar = git(clone, ["archive", "--format=tar", sha, "--", ...paths]);
    const x = spawnSync("tar", ["-x", "-f", "-", "-C", dest], { input: tar, maxBuffer: 1 << 20 });
    if (x.status !== 0) throw new Error(`tar could not unpack the snapshot: ${String(x.stderr).trim()}`);
    // the rooms the verifier lists: every folder the commit holds under WHITE_PAGES, empty but for its ADDRESS.md
    const rooms = git(clone, ["ls-tree", "-d", "-z", "--name-only", sha, "WHITE_PAGES/"], { encoding: "utf8" }).split("\0").filter(Boolean);
    for (const r of rooms) mkdirSync(join(dest, r), { recursive: true });
    writeFileSync(name, `${sha}\n`);
    return { commit: sha, files: paths.length, rooms: rooms.length };
  } catch (e) {
    rmSync(dest, { recursive: true, force: true });
    rmSync(name, { force: true });
    throw e;
  }
}

function arg(name) { const i = process.argv.indexOf(`--${name}`); return i === -1 ? null : process.argv[i + 1] ?? null; }

const isMain = (() => {
  if (!process.argv[1]) return false;
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { return pathToFileURL(process.argv[1]).href === import.meta.url; }
})();
if (isMain) {
  const clone = arg("clone"), commit = arg("commit"), dest = arg("dest");
  if (!clone || !commit || !dest) { console.error("usage: ferry-snapshot.mjs --clone <town clone> --commit <sha> --dest <dir>/tree"); process.exit(2); }
  try {
    const s = makeSnapshot({ clone: resolve(clone), commit, dest: resolve(dest) });
    console.error(`[ferry-snapshot] ${s.files} file(s) and ${s.rooms} room folder(s) of ${s.commit}, read-only for the sandbox's verify`);
  } catch (e) { console.error(`[ferry-snapshot] refused, nothing made: ${e?.message ?? e}`); process.exit(1); }
}
