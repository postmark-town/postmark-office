// town-tool.mjs — THE OFFICE RUNS ONLY THE TOWN CODE IT PINNED (POS-994 /a /b).
//
// Ruled by Darko, 2026-11-15 18:03 EST (POS-994): every place the office runs
// town code next to a key or the store, it runs a reviewed copy pinned in the
// office, and if the town's copy differs, that step stops and says so. Mint
// changes ride an office pin.
//
// ── WHAT A PIN IS ───────────────────────────────────────────────────────────
// `src/town-pins/` holds byte-exact copies of the town modules the office
// reaches (stamp-mint, ballot, witness-chain, …) plus every file they import
// by a relative path, read at ONE town commit by `tools/town-pins.mjs --write`.
// `src/town-pins/PINS.json` names that commit and each file's git blob sha and
// closure. The copies keep the town's layout (`tools/x.mjs`,
// `PROJECTS/the-town-seal/seal.mjs`), so their relative imports resolve among
// the pinned copies, never into a clone.
//
// ── WHAT THE LOADER DOES ────────────────────────────────────────────────────
// `townTool(clone, "stamp-mint.mjs")` hashes the clone's copy of the module AND
// of its whole closure (git blob sha of the working file) against the pins.
// Every one equal: it returns the PINNED path, and that is what runs or loads.
// Any one different or missing: it throws `TownPinMismatch` naming the file,
// both blobs and the pin's town commit. Each caller already turns a thrown
// load into its own named refusal: that is "the step stops and says so".
//
// Why a copy and not "hash the clone's file, then load the clone's file": the
// office's servers import stamp-mint while the ferry's `git pull` can change
// the clone under them. A hash-then-load races; a pinned copy cannot change
// between the check and the load.
//
// ── THE CLONE MUST BE NAMED, ALWAYS ─────────────────────────────────────────
// The town's modules default their repo to their own folder's parent
// (`DEFAULT_REPO = resolve(dirname(import.meta.url), '..')`). A pinned copy's
// parent is `src/town-pins`, which holds no ledger, no roll and no rooms, and
// some read verbs answer an empty town there without failing. So a child
// process gets its argv only from `townToolArgv`, which always names the clone
// (`--repo <clone>`); the town's library functions take the repo as an argument
// and only their CLI entries fall back to the default. test/town-tool.test.mjs
// holds both: the unnamed run answers an empty town (why the argv is built
// here), and no office file spawns a pinned path any other way.
//
// ── A TOWN CHANGE TO A PINNED FILE ──────────────────────────────────────────
// Rides with its office pin PR in the same train (`tools/town-pins.mjs --write
// --ref <the train's town head>`), reviewed as office code. Until the pin moves,
// a clone at the new town code stops each pinned step by name.

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

export const PIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), "town-pins");
const VERIFY_RUNNER = join(dirname(fileURLToPath(import.meta.url)), "stamp-verify-pinned.mjs");

// The office suite reads a town clone pinned by test/clone-pins.json, which is
// not the commit these pins were read at, so its helper writes pins for THAT
// clone (test/helpers/town-pins-env.mjs) and names them here. Nothing on the box
// sets it; a root inside the clone is refused below, so it can never point the
// loader back at the code it checks.
const pinRoot = () => process.env.TOWN_PINS_DIR || PIN_ROOT;

// `from "./x.mjs"`, `import("./x.mjs")`, `import "./x.mjs"`: a relative specifier only.
const RELATIVE = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g;
/** The repo-relative paths `text` (the file at `path`) imports by a relative specifier. */
export const relativeImports = (path, text) =>
  [...text.matchAll(RELATIVE)].map((m) => posix.normalize(posix.join(posix.dirname(path), m[1])));

/** git's blob id for these bytes (what `git hash-object` prints). */
export function gitBlobSha(buf) {
  return createHash("sha1").update(`blob ${buf.length}\0`).update(buf).digest("hex");
}

export class TownPinMismatch extends Error {
  constructor({ file, pinned, found, townCommit, clone }) {
    super(`the town's ${file} is not the copy the office pinned ` +
      `(pinned ${pinned.slice(0, 12)} from town ${String(townCommit).slice(0, 12)}; ` +
      `${found ? `the clone at ${clone} holds ${found.slice(0, 12)}` : `the clone at ${clone} has no such file`}): ` +
      `this step stops. A town change to pinned code rides an office pin PR (tools/town-pins.mjs).`);
    this.name = "TownPinMismatch";
    this.code = "TOWN_PIN_MISMATCH";
    Object.assign(this, { file, pinned, found, townCommit, clone });
  }
}

export class TownToolUnpinned extends Error {
  constructor(file, root) {
    super(`${file} is not pinned in ${root}/PINS.json: the office runs no town code it has not pinned (POS-994)`);
    this.name = "TownToolUnpinned";
    this.code = "TOWN_TOOL_UNPINNED";
    this.file = file;
  }
}

const pinsCache = new Map();
/**
 * The pin manifest at `root`, read once per process. A pin folder never changes
 * under a running office: prod's is carried with the release, and the dev office
 * is restarted by its freshen after every re-pin (deploy/postmark-dev-freshen.service).
 */
export function readPins(root = pinRoot()) {
  if (!pinsCache.has(root)) pinsCache.set(root, JSON.parse(readFileSync(join(root, "PINS.json"), "utf8")));
  return pinsCache.get(root);
}

// A clone file's blob, cached on (size, mtime) so a server's repeated loads do
// not re-hash 150 KB each time; any write to the file changes one of the two.
// The world's loader (src/world-tool.mjs, POS-1078) hashes its clone through this too.
const blobCache = new Map();
export function cloneBlob(path) {
  if (!existsSync(path)) return null;
  const st = statSync(path);
  const key = `${st.size}:${st.mtimeMs}`;
  const hit = blobCache.get(path);
  if (hit && hit.key === key) return hit.blob;
  const blob = gitBlobSha(readFileSync(path));
  blobCache.set(path, { key, blob });
  return blob;
}

/**
 * The pinned path of the town's `tools/<name>`, after the clone's copy of it and
 * of its whole closure are found equal to the pins. Throws TownPinMismatch or
 * TownToolUnpinned; never returns a path into the clone.
 */
export function townTool(clone, name, { root = pinRoot() } = {}) {
  if (!clone) throw new Error(`townTool(${name}): no town clone was named`);
  const inside = relative(resolve(clone), resolve(root));
  if (!inside.startsWith("..") && !isAbsolute(inside)) {
    throw new Error(`townTool(${name}): the pins (${root}) are inside the clone (${clone}); the office never checks town code against the town's own folder`);
  }
  const pins = readPins(root);
  const rel = name.includes("/") ? name : `tools/${name}`;
  const entry = pins.files[rel];
  if (!entry) throw new TownToolUnpinned(rel, root);
  for (const file of [rel, ...entry.closure]) {
    const pinned = pins.files[file]?.blob;
    if (!pinned) throw new TownToolUnpinned(file, root);
    const found = cloneBlob(join(clone, file));
    if (found !== pinned) throw new TownPinMismatch({ file, pinned, found, townCommit: pins.town_commit, clone });
  }
  return join(root, rel);
}

/**
 * The PINNED tools/ folder, for a child script that imports town modules by
 * folder (the ledger pen's signer, the house-key checks, the first-idea sweep),
 * after every one of `names` and its closure is checked against the clone as
 * townTool checks it. The child is handed the clone as its repo, explicitly.
 */
export function pinnedToolsDir(clone, names, opts) {
  let dir = null;
  for (const n of names) dir = dirname(townTool(clone, n, opts));
  return dir;
}

/** Did the pin stop this (a mismatch, or a module the office never pinned)? A caller answers it by name, never as "the town has no such module". */
export const isPinStop = (e) => e?.code === "TOWN_PIN_MISMATCH" || e?.code === "TOWN_TOOL_UNPINNED";

// What a resident reads when the pin stops a door (the defect is
// `town-pin-mismatch`): the office's own words. What differs, the file, both
// blobs and the clone's path on the box, goes to the office's log, never into an
// answer (POS-568's rule, fault-words.mjs).
export const PIN_STOP_HINT = "the office runs only town code it has reviewed, and the town's copy of the code this act needs is not the copy the office reviewed, so nothing was written. What differs is in the office's log; the office's next release carries the review.";
/** Logs the pin stop's own words and hands back PIN_STOP_HINT for the answer. */
export function pinStopHint(e) {
  console.error(`[town-tool] ${e?.message ?? e}`);
  return PIN_STOP_HINT;
}

/** `import()` of the pinned module, checked as townTool checks it. */
export async function importTownTool(clone, name, opts) {
  return import(pathToFileURL(townTool(clone, name, opts)).href);
}

// ── A TOWN CHECKOUT AT A PAST POSITION (Wright, POS-994, 2026-11-16 08:5x EST) ─
// The checkout must be quiescent and symlink-free: nothing writes it while it is
// read (the settlement's checkout at town_sha, householdsAt's scratch copy), and the
// At path refuses a symlinked module (node would import it by its real path).
// A snapshot's replay reads the town AT its ledger position (world-snapshot.mjs §
// householdsAt, parcel-room.mjs § houseFactsAt). Today's pin would stop every
// replay of a window whose engine has since changed. So a checkout's OWN engine
// may load, but only when its commit is already inside what the office reviewed:
// the snapshot's sha is the pin's town commit or one of its ancestors
// (`git merge-base --is-ancestor <sha> <pin commit>`, exit 0). And the files that
// load must be that commit's: the module and its relative-import closure, read
// from the checkout, are held to git's blobs at <sha>, so a checkout edited by
// hand never runs. Anything else, a sha after the pin (exit 1) or one git cannot
// place at all (exit 128: the repo lacks the pin commit or the sha), goes through
// the pins as usual: equal loads the pinned copy, different stops by name. An
// unknown answer is never "allowed".
//
// ── A SEALED SETTLEMENT BESIDE THE PIN (POS-1186) ─────────────────────────────
// A settlement is sealed on town MAIN, and the pin is the town TRAIN's tip. Once
// the train branches, residents' commits on main are neither the pin's ancestors
// nor its descendants: they stand BESIDE it. Their tools are still the code main
// had at the commit both share (their merge-base), which IS inside the review,
// but the ancestry test above says exit 1, so the pins answered, and a settlement
// sealed there before its train shipped (S185, S186: town e7bd9a13, world-stake
// 4283db25 against the pin's 72a1c9a6) was refused on every read, for good.
// So, for the replay of a SEALED settlement only (`sealedReplay`, which the
// served read runs in), a checkout beside the pin loads the merge-base's engine
// when every file the closure walk finds is byte-equal to its copy at the
// merge-base with the pin: the same bytes a checkout AT that merge-base loads by
// the rule above. A file that differs from the merge-base goes through the pins
// as usual. A commit past the pin (the merge-base is the pin itself) is
// unchanged, and nothing outside a sealed replay (the ingests, the sweep, the
// clearing) is widened: they keep the rule above, word for word.
//
// WHAT LOADS IS A COPY, NEVER THE CHECKOUT (the review of #1420, F1). The walk is
// a text regex (`relativeImports`), and node loads more than it sees: a template
// literal or computed `import()`, `import/**/(...)`, `from/**/"..."`, a
// `createRequire`, a sibling read and evaluated. Run from the checkout, any of
// them would reach the commit's OWN unwalked file, unreviewed. So the walked
// files are written from the merge-base's blobs into a folder of their own
// (`reviewedCopy`), the way the pins are a copy, and the module is imported from
// there: a load the walk did not see finds no file and fails, closed. The ledger
// and the households are still read at the sealed commit, because every function
// the office calls is handed the checkout as its repo.
const SEALED_REPLAY = new AsyncLocalStorage();
/** Run `fn` as the replay of a sealed settlement (POS-1186): the loader may take a checkout beside the pin, as above. */
export const sealedReplay = (fn) => SEALED_REPLAY.run(true, fn);
/** Is the caller inside `sealedReplay`? */
export const inSealedReplay = () => SEALED_REPLAY.getStore() === true;

/** The commit `sha` and the pin's commit both descend from (`git merge-base`), or null when git cannot say. */
function mergeBaseWithPin(gitRepo, sha, { root = pinRoot() } = {}) {
  const pin = readPins(root).town_commit;
  const r = spawnSync("git", ["-C", gitRepo, "merge-base", String(sha), pin], { encoding: "utf8", env: { ...process.env, GIT_NO_REPLACE_OBJECTS: "1" } });
  const base = r.status === 0 ? r.stdout.trim() : "";
  if (!/^[0-9a-f]{40}$/.test(base)) return null;
  // inside the review is checked, not assumed from git's definition (the review of #1420, F2)
  const inReview = spawnSync("git", ["-C", gitRepo, "merge-base", "--is-ancestor", base, pin], { stdio: "ignore", env: { ...process.env, GIT_NO_REPLACE_OBJECTS: "1" } });
  return inReview.status === 0 ? { base, pin } : null;
}

const REGULAR = new Set(["100644", "100755"]);
// Beside the office's leased town clones (world-settlement.mjs § TOWN_ROOT), never inside a checkout: no
// relative specifier from a copy reaches a checkout's files without naming that checkout's own path.
const REVIEWED_ROOT = join(tmpdir(), "postmark-town-reviewed");
/**
 * The walked files, exactly, as git holds them at `commit` (each one's blob is
 * `blobs.get(path)`), in a folder of their own named by its contents (POS-1186;
 * the review of #1420, F1). Written once through a temporary folder and a
 * rename, and read back on every load: a file that differs, a file beyond the
 * walked set, or a link refuses by name, so nothing but those bytes can ever be
 * imported from it.
 */
function reviewedCopy(gitRepo, commit, blobs, copyRoot = REVIEWED_ROOT) {
  const env = { ...process.env, GIT_NO_REPLACE_OBJECTS: "1" };
  const paths = [...blobs.keys()].sort();
  const key = createHash("sha256").update(paths.map((p) => `${p}\0${blobs.get(p)}\n`).join("")).digest("hex").slice(0, 32);
  const dir = join(copyRoot, key);
  mkdirSync(copyRoot, { recursive: true });
  const refuse = (file, found) => new TownPinMismatch({ file, pinned: blobs.get(file) ?? "(not in the walked closure)", found, townCommit: commit, clone: dir });
  if (!existsSync(dir)) {
    // each file as a regular file of `commit`'s own tree (a link's blob is its target's NAME, never code to run)
    const listed = spawnSync("git", ["-C", gitRepo, "ls-tree", "-z", commit, "--", ...paths], { encoding: "utf8", env });
    const entries = new Map((listed.status === 0 ? listed.stdout.split("\0").filter(Boolean) : [])
      .map((l) => { const [meta, p] = l.split("\t"); const [mode, , blob] = meta.split(" "); return [p, { mode, blob }]; }));
    for (const p of paths) {
      const e = entries.get(p);
      if (!e || !REGULAR.has(e.mode) || e.blob !== blobs.get(p)) throw refuse(p, e ? `${e.mode} ${e.blob}` : null);
    }
    const tmp = `${dir}.tmp-${process.pid}-${Date.now()}`;
    try {
      for (const p of paths) {
        const bytes = execFileSync("git", ["-C", gitRepo, "cat-file", "blob", blobs.get(p)], { env, maxBuffer: 64 * 1024 * 1024 });
        mkdirSync(dirname(join(tmp, p)), { recursive: true });
        writeFileSync(join(tmp, p), bytes);
      }
      try { renameSync(tmp, dir); } catch (e) { if (!existsSync(dir)) throw e; }   // another worker got there first: its copy is read back below
    } finally {
      if (existsSync(tmp)) rmSync(tmp, { recursive: true, force: true });
    }
  }
  // read back, every time: exactly the walked files, regular, each its blob
  const there = new Set();
  for (const d of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (d.isDirectory()) continue;
    const p = relative(dir, join(d.parentPath ?? d.path, d.name)).split(sep).join("/");
    if (!d.isFile()) throw refuse(p, "not a regular file");
    if (!blobs.has(p)) throw refuse(p, gitBlobSha(readFileSync(join(dir, p))));
    const found = gitBlobSha(readFileSync(join(dir, p)));
    if (found !== blobs.get(p)) throw refuse(p, found);
    there.add(p);
  }
  for (const p of paths) if (!there.has(p)) throw refuse(p, null);
  return dir;
}

/** The `git merge-base --is-ancestor` exit for sha → the pin's commit: 0 inside the review, 1 after it, 128 git could not tell. */
export function ancestorOfPin(gitRepo, sha, { root = pinRoot() } = {}) {
  const pin = readPins(root).town_commit;
  // refs/replace never answers for the town's history here (Truey's review of #1065)
  const r = spawnSync("git", ["-C", gitRepo, "merge-base", "--is-ancestor", String(sha), pin], { stdio: "ignore", env: { ...process.env, GIT_NO_REPLACE_OBJECTS: "1" } });
  return r.status ?? 128;
}

/** Each file's blob at <sha> in gitRepo, or null when that path is not there. */
function blobAt(gitRepo, sha, path) {
  const r = spawnSync("git", ["-C", gitRepo, "rev-parse", "--verify", "-q", `${sha}:${path}`], { encoding: "utf8", env: { ...process.env, GIT_NO_REPLACE_OBJECTS: "1" } });
  return r.status === 0 ? r.stdout.trim() : null;
}

/**
 * `import()` of the town's `tools/<name>` from a checkout at a past ledger
 * position. `repoAtSha` holds the files that load (the checkout, or a scratch
 * copy of its tools/), `sha` is the commit they are, `gitRepo` the repository
 * that can answer for it (default: repoAtSha). Inside the pin's history and
 * byte-equal to git at <sha>: the checkout's own module. Otherwise: the pins,
 * checked against `repoAtSha` as importTownTool checks a clone.
 */
export async function importTownToolAt(repoAtSha, sha, name, { gitRepo = repoAtSha, root = pinRoot(), copyRoot = REVIEWED_ROOT } = {}) {
  if (!sha) throw new Error(`importTownToolAt(${name}): no sha was named for the checkout at ${repoAtSha}`);
  const inside = ancestorOfPin(gitRepo, sha, { root });
  // Inside the review: the commit itself (exit 0), or, for a sealed replay beside the pin, its merge-base with the pin (POS-1186).
  let reviewedAt = inside === 0 ? sha : null;
  if (reviewedAt == null && inside === 1 && inSealedReplay()) {
    const mb = mergeBaseWithPin(gitRepo, sha, { root });
    if (mb && mb.base !== mb.pin) reviewedAt = mb.base;   // the pin itself as merge-base: past the pin, unchanged
  }
  if (reviewedAt == null) return importTownTool(repoAtSha, name, { root });
  let besideTheReview = false;
  const rel = name.includes("/") ? name : `tools/${name}`;
  const seen = new Set();
  const walk = (p) => {
    if (seen.has(p)) return;
    seen.add(p);
    const at = join(repoAtSha, p);
    // node imports by REAL path, so a symlinked module's own imports would resolve
    // outside the folder checked here: a symlink in the closure is refused by name.
    if (existsSync(at) && lstatSync(at).isSymbolicLink()) {
      throw new TownPinMismatch({ file: p, pinned: blobAt(gitRepo, sha, p) ?? "(absent at that commit)", found: "a symlink", townCommit: sha, clone: repoAtSha });
    }
    const want = blobAt(gitRepo, sha, p);
    const found = existsSync(at) ? gitBlobSha(readFileSync(at)) : null;
    if (!want || found !== want) {
      throw new TownPinMismatch({ file: p, pinned: want ?? "(absent at that commit)", found, townCommit: sha, clone: repoAtSha });
    }
    if (reviewedAt !== sha && blobAt(gitRepo, reviewedAt, p) !== want) besideTheReview = true;
    for (const d of relativeImports(p, readFileSync(at, "utf8"))) walk(d);
  };
  walk(rel);
  // A file changed since the merge-base is not inside the review: the pins answer, as for any commit past them.
  if (besideTheReview) return importTownTool(repoAtSha, name, { root });
  // Beside the pin, the merge-base's own bytes load, from a copy holding exactly the walked files, never the checkout (F1).
  if (reviewedAt !== sha) {
    const blobs = new Map([...seen].map((p) => [p, blobAt(gitRepo, reviewedAt, p)]));
    return import(pathToFileURL(join(reviewedCopy(gitRepo, reviewedAt, blobs, copyRoot), rel)).href);
  }
  return import(pathToFileURL(join(repoAtSha, rel)).href);
}

/**
 * importTownToolAt for a checkout at whatever commit it stands on (its HEAD):
 * the ingests read the town where its clone stands, today's or a past one. A
 * folder git cannot name a commit for is checked against the pins as a clone.
 */
export async function importTownToolAtHead(repo, name, opts = {}) {
  const r = spawnSync("git", ["-C", repo, "rev-parse", "--verify", "-q", "HEAD"], { encoding: "utf8" });
  const sha = r.status === 0 ? r.stdout.trim() : null;
  return sha ? importTownToolAt(repo, sha, name, opts) : importTownTool(repo, name, opts);
}

// The town CLIs whose repo, unnamed, is their own folder's parent. Run from the
// pins, unnamed means `src/town-pins`, and three of their read verbs do NOT
// fail there (`stamp-mint --derive`/`--balances`, `world-stake --escrow` exit 0
// on an empty town: measured on town 2470d732). So the argv is never left to
// the caller's memory: `townToolArgv` always names the clone.
export const REPO_DEFAULTING = new Set([
  "stamp-mint.mjs", "stamp-verify.mjs", "ballot.mjs", "world-stake.mjs",
  "quest-progress.mjs", "epoch-close.mjs", "household-keys.mjs",
]);

/**
 * `[pinned path, ...args]` for a child `node` process, checked as townTool
 * checks it. For a CLI in REPO_DEFAULTING, `--repo <clone>` is appended when
 * absent, and a `--repo` naming anything but the clone is refused: the pin
 * vouches for the code, the clone is the only town it may read.
 */
// THE TWO VERBS THAT NEVER READ THE CLONE (Truey's review of #1065, finding 3). The
// witness owes a crossing's outcome even when the town's code is not the pinned
// copy (Darko's POS-907: "Quiet and refused crossings get records too"), so these
// two run from the pinned copy WITHOUT the clone check: they write only the owed
// queue (--owed), never the clone. Nothing else may skip the check, and the
// pinned copy must still exist (test/town-tool.test.mjs runs them with no clone).
export const CLONE_FREE_VERBS = Object.freeze({ "witness-chain.mjs": Object.freeze(["owe-open", "owe-incomplete"]) });

/**
 * `[pinned path, ...args]` for a child `node` process, checked as townTool
 * checks it. For a CLI in REPO_DEFAULTING, `--repo <clone>` is appended when
 * absent, and a `--repo` naming anything but the clone is refused.
 * `{ verifyClone: false }` is allowed only for CLONE_FREE_VERBS, by name and verb.
 */
export function townToolArgv(clone, name, args = [], opts = {}) {
  const { verifyClone = true, ...rest } = opts ?? {};
  let path;
  if (verifyClone) path = townTool(clone, name, rest);
  else {
    if (!(CLONE_FREE_VERBS[name] ?? []).includes(args[0])) {
      throw new Error(`townToolArgv(${name} ${args[0] ?? ""}): only ${Object.entries(CLONE_FREE_VERBS).map(([n, v]) => `${n} ${v.join("/")}`).join(", ")} may run without the clone check`);
    }
    const root = rest.root ?? pinRoot();
    const rel = `tools/${name}`;
    if (!readPins(root).files[rel]) throw new TownToolUnpinned(rel, root);
    path = join(root, rel);
  }
  const at = args.indexOf("--repo");
  if (at !== -1 && args[at + 1] !== clone) {
    throw new Error(`townToolArgv(${name}): --repo ${args[at + 1]} is not the clone the pin was checked against (${clone})`);
  }
  const named = at === -1 && REPO_DEFAULTING.has(name) ? [...args, "--repo", clone] : [...args];
  // The verifier runs with the PINNED public key, the trust root (Wright, POS-994,
  // 2026-11-16): the town's CLI reads the clone's key, so the office's runner calls
  // the pinned verifier's library with the pinned key instead (src/stamp-verify-pinned.mjs).
  if (name === "stamp-verify.mjs") return [VERIFY_RUNNER, "--pinned", dirname(path), ...named];
  return [path, ...named];
}

// THE HOLDER IS THE DOOR'S CALLER, NOT THE DOOR (POS-1035, Rivet 2026-11-17). An
// owed entry is held by the process that will decide it: witness-chain's owe-open
// defaults its holder to its own parent (process.ppid), and a publisher that finds
// the holder gone publishes the entry as incomplete. Through this door that parent
// is the door, which exits at once, so the unit's shell (the ferry's `sh -c`) would
// not be the holder. So the door names its own caller: `--pid <the door's parent>`
// is added when the caller named none. A library caller (townToolArgv, then a spawn)
// is itself the child's parent, the right holder, so only the door does this.
export const HOLDER_DEFAULTING = Object.freeze({ "witness-chain.mjs": Object.freeze(["owe-open"]) });

/** `args` with `--pid <callerPid>` added for a HOLDER_DEFAULTING verb that names no `--pid`. Pure. */
export function holderArgs(name, args, callerPid) {
  if (!(HOLDER_DEFAULTING[name] ?? []).includes(args[0]) || args.includes("--pid")) return [...args];
  return [...args, "--pid", String(callerPid)];
}

// ── THE SHELL'S DOOR ────────────────────────────────────────────────────────
//   node src/town-tool.mjs run <name> --clone <town clone> [--stop-file <f>] -- <args…>
// Runs the pinned copy as townToolArgv builds it, stdio passed through, and
// exits with its exit. A PIN STOP (the clone's copy differs, or the module is not
// pinned) exits 3 with the named sentence on stderr and runs nothing, and writes
// the stopped file's path to --stop-file when one is named, so a unit can owe
// "town-pin-mismatch: <file>". Anything else the door refuses (no pins to read,
// no clone, a foreign --repo, a bad call) exits 2: a broken deploy never reads as
// "the town changed" (Truey's review of #1065, finding 5). The two clone-free
// witness verbs run without the clone check (CLONE_FREE_VERBS).
async function main(argv) {
  const [verb, name] = argv;
  const dd = argv.indexOf("--");
  const head = dd === -1 ? argv : argv.slice(0, dd);
  const ci = head.indexOf("--clone"), si = head.indexOf("--stop-file");
  if (verb !== "run" || !name || ci === -1 || !head[ci + 1] || dd === -1 || (si !== -1 && !head[si + 1])) {
    console.error("usage: town-tool.mjs run <name> --clone <town clone> [--stop-file <f>] -- <args…>");
    return 2;
  }
  const args = holderArgs(name, argv.slice(dd + 1), process.ppid);
  const cloneFree = (CLONE_FREE_VERBS[name] ?? []).includes(args[0]);
  let child;
  try { child = townToolArgv(head[ci + 1], name, args, { verifyClone: !cloneFree }); }
  catch (e) {
    console.error(`[town-tool] ${e.message}`);
    if (!isPinStop(e)) return 2;
    if (si !== -1) { const { writeFileSync } = await import("node:fs"); writeFileSync(head[si + 1], `${e.file ?? name}\n`); }
    return 3;
  }
  const { spawnSync } = await import("node:child_process");
  const r = spawnSync(process.execPath, child, { stdio: "inherit" });
  return r.status ?? 1;
}

// The junction lesson (test/cli-guard.test.mjs): compare real paths, so the entry fires through a link too.
const isMain = (() => {
  if (!process.argv[1]) return false;
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { return resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url)); }
})();
if (isMain) process.exit(await main(process.argv.slice(2)));
