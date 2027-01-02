// media-sweep.mjs — the daily sweep that frees media nothing hangs any more
// (POS-737), and the operator's takedown beside it.
//
// THE RULING (Darko, 2026-10-21 08:26 EDT, "737 agreed"): a daily office sweep
// deletes an upload that no current surface references (marks, profiles, home
// pictures, posts, events) after a 30-day grace, with its -96/-256 copies. The
// ledger row moves to a deleted state and its bytes leave the household's wall.
// It runs report-only first. An operator takedown verb (immediate, with a
// receipt) ships with it.
//
// RULED (Darko, 2026-11-25 08:34 EST, POS-737/b, "1 as rec"): history counts as
// in use. "Before freeing anything, the sweep must also read the World's logs
// (STATE/log/*) and the public replays (/world-engine/replay/*.json)." So there
// is no replay gap: a file the world's record or a public replay still shows is
// in use, for the sweep and for the household's own delete alike, since both
// read this one reference set.
//
// WHY A SWEEP AND NOT A HOOK. The bytes are content-addressed per household, so
// one file can hang on a mark, a face, a house picture and a bug post at once,
// and a fresh upload hangs on nothing yet. A withdrawal cannot tell by itself
// whether the bytes are still in use. The sweep asks every place at once.
//
// ── WHAT "REFERENCED" MEANS: THE SOURCES ────────────────────────────────────
//
// The live reference set is the union of the sources below. A URL found in any
// of them keeps its file, and a URL to a -96 or -256 copy keeps its original.
//
//   world     the world clone's tree at the blessed ref AND at main (main can
//             carry a candidate ahead of the blessing), every path but
//             STATE/log/ (which is its own source, next)
//   world-history  STATE/log/ at those same two refs: the world's record, every
//             crossing's emissions and journal (POS-737/b). The directory must
//             exist at each ref: a ref without it is unreadable, never empty.
//   replays   the public replays, `<dir>/*.json`, `dir` being the operator's
//             binding (MEDIA_SWEEP_REPLAY_DIR: the site's served
//             world-engine/replay directory). Resolved once at the start of a
//             run, so a refresh that swaps the webroot mid-run cannot split the
//             read. Not configured, missing, unreadable or holding no replay
//             file is unreadable (POS-737/b).
//   drafts    every draft/<household> ref in the world clone, the same paths
//             (STATE/log/ stays out: a draft's log is main's, which world-history
//             has read)
//   town      the town clone's tree at HEAD and origin/main: letters,
//             PROFILE.md, WINDOW, HOME, households.json, MEEPS, everything.
//             A household's delete fetches origin/main from GitHub again
//             before its last read, when the office pushes (§ fetchTownMain);
//             the daily sweep reads the refs as they stand, behind the clock.
//             `git grep` on the commit, so a sparse checkout cannot hide a file
//   extra     any further clone the operator names (MEDIA_SWEEP_EXTRA_CLONES),
//             every branch it holds: work that hangs a picture before it is
//             published anywhere the sources above read. A source that only
//             keeps files, never frees them.
//   store     the store's current-state tables (STORE_SOURCES), each row read
//             as text: standing marks, marks put forward and not yet settled
//             (public claims), posts, responses, the households'
//             home_images and the town index's homes, residents, letters,
//             threads and bulletin. Never a store history table (acts, mark
//             versions, snapshots, the town log): the history the ruling names
//             is the world's STATE/log and the public replays, above.
//
// FAIL CLOSED. Deletion is irreversible, so a source that cannot answer is never
// read as "found nothing": if any source fails, the run writes nothing at all
// and its report names the source (the-town/the-disclosure: "could not look" is
// not "not there"). The same holds for two quieter failures:
//   - a store table under row-level security with no policy for the sweep's
//     role answers zero rows without an error, so it is refused as unreadable;
//   - a source that is expected to hold pictures (the world, the town) and
//     finds none is refused as unreadable, because the likeliest reason for a
//     sudden empty world is a wrong ref, not a town with no pictures.
//
// ── THE CLOCK ───────────────────────────────────────────────────────────────
//
// `unreferenced_since` is stamped the first time a sweep finds a live row
// unhung, and cleared whenever a sweep or a hanging door finds it hung
// (media.mjs § mediaHeldRefusal). A row is due when its clock is older than the
// grace. So nothing is freed until a file has been seen unhung, every day, for
// 30 days: the grace counts from the sweep's first sight, never from a history
// nobody read.
//
// DRY BY DEFAULT. A dry run keeps the clock (stamps and clears, which is
// bookkeeping: without it the grace would never start) and NAMES what it would
// free. It never claims, deletes or purges. A live run needs `apply`.
//
// ── FREEING ONE FILE ────────────────────────────────────────────────────────
//
//   1. CLAIM the row: one conditional UPDATE (live, clock still older than the
//      grace). A door that hung the file since has cleared the clock, and the
//      claim misses. From the claim on, the file is no longer held and its
//      bytes leave the wall.
//   2. DELETE the original and its copies from storage.
//   3. PURGED: stamp `purged_at`. A row claimed but not purged (storage
//      refused) is retried by the next run and named in its report.
//
// A RUN THAT WOULD FREE MORE THAN `maxDelete` FILES FREES NONE and says so.
// A sudden flood of due files is a broken source until a person reads it.

import { execFile } from "node:child_process";
import { readdir, readFile, realpath } from "node:fs/promises";
import { join } from "node:path";

import { asPaper } from "./paperwork.mjs";
import { fetchMainArgs } from "./clone-line.mjs"; // the branch a clone calls GitHub's main
import { gitNet } from "./git-net.mjs"; // a call to GitHub, bounded
import { blessed, freshestMainRef } from "./world-branches.mjs";
import {
  MEDIA_BASE, MEDIA_GRACE_DAYS, ensureMediaTable, mediaLedgerHasStates, mediaObjectKeysOf, mediaUrlFor, mediaUrlParts, r2Delete,
} from "./media.mjs";

export const DAY_MS = 86_400_000;
export const GRACE_MS = MEDIA_GRACE_DAYS * DAY_MS;
export const MAX_DELETE_DEFAULT = 50;
export const SWEEP_HAND = "media-sweep";

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A door-minted media URL, for `git grep -E` and for a JS scan alike: originals and copies. */
export const MEDIA_URL_ERE = `${esc(MEDIA_BASE)}/media/[A-Za-z0-9][A-Za-z0-9._-]*/[0-9a-f]{64}(-[0-9]+)?\\.[a-z0-9]+`;
/**
 * The same address with any run of backslashes before each slash, as a JSON writer that escapes `/` spells it
 * (`https:\/\/…`). The history is JSON lines written by the World's tools; today every picture in it is spelled
 * plainly, but a log is kept as it was written, so the reader takes both spellings rather than trust the writer.
 */
const SLASH_ERE = "(\\\\)*/";
export const MEDIA_URL_ERE_ESCAPED = `${esc(MEDIA_BASE).replace(/\//g, SLASH_ERE)}${SLASH_ERE}media${SLASH_ERE}[A-Za-z0-9][A-Za-z0-9._-]*${SLASH_ERE}[0-9a-f]{64}(-[0-9]+)?\\.[a-z0-9]+`;

/** A row's identity, which a copy's URL shares with its original. */
export const rowKey = ({ household, sha, ext }) => `${household}/${sha}.${ext}`;

/** Every ledger row a text names: the keys of the originals it points at. */
export function keysIn(text, into = new Set()) {
  for (const m of String(text ?? "").matchAll(new RegExp(MEDIA_URL_ERE, "g"))) {
    const p = mediaUrlParts(m[0]);
    if (p) into.add(rowKey(p));
  }
  return into;
}

// ── the git sources ─────────────────────────────────────────────────────────

// ASYNC ON PURPOSE (POS-737 FIX, Rivet's review). The household's delete runs this
// inside the office's own process, on `POST /household`, and `git grep` over the
// world's 37,000 log files takes seconds: a synchronous child freezes every other
// request for that long. So every costly read here (git, the replay files, the
// gallery) is a promise and the event loop keeps turning while it runs. The only
// synchronous git left is world-branches.mjs's `blessed` and `freshestMainRef`,
// the office's own memoized ref reads (a few cheap spawns, answered from memory
// while the refresher runs), kept so the world's refs are chosen exactly as every
// other reader chooses them.
const gitOut = (repo, args, input = null) => new Promise((resolve, reject) => {
  const child = execFile("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, windowsHide: true }, (e, stdout) => {
    if (e) reject(e); else resolve(stdout); // a failed child's error already carries its stderr and its exit status in `code`
  });
  if (input != null) child.stdin.end(input); // the batch readers take their list on stdin
});
/** A `git grep` whose "no line matched" (exit 1) is an empty answer, never a refusal. */
const grepOut = async (repo, args) => {
  try { return await gitOut(repo, args); }
  catch (e) { if (e.code === 1) return ""; throw new Error(`git ${args[0]} in ${repo} failed: ${String(e.stderr || e.message).trim().slice(0, 200)}`); }
};

/**
 * Every media key on the trees of `refs` in `repo`, minus `exclude` paths. One
 * `git grep` over the commits: exit 1 is "no match", anything else is a refusal.
 */
export async function gitKeys(repo, refs, { exclude = [], only = null, escaped = false } = {}) {
  const keys = new Set();
  if (!refs.length) return keys;
  let out;
  try {
    out = await gitOut(repo, ["grep", "-h", "-o", "-I", "-E", escaped ? MEDIA_URL_ERE_ESCAPED : MEDIA_URL_ERE, ...refs, "--", ...(only ?? ["."]), ...exclude.map((p) => `:(exclude)${p}`)]);
  } catch (e) {
    if (e.code === 1) return keys; // no line matched (the child's exit status; a spawn failure's code is a string)
    throw new Error(`git grep in ${repo} failed: ${String(e.stderr || e.message).trim().slice(0, 200)}`);
  }
  // an escaped slash reads as one, as the store's rows and the replays do
  return keysIn(escaped ? out.replace(/\\+\//g, "/") : out, keys);
}

const refsLike = async (repo, pattern) =>
  (await gitOut(repo, ["for-each-ref", "--format=%(refname)", pattern])).split("\n").filter(Boolean);

/** The world's current refs: the blessing and main, deduplicated. */
export async function worldRefs(repo) {
  const b = blessed(repo);
  return [...new Set([b.ref, freshestMainRef(repo)])];
}

/** Every draft ref the world clone holds, local and fetched. */
export const draftRefs = async (repo) => [...new Set([...await refsLike(repo, "refs/heads/draft/"), ...await refsLike(repo, "refs/remotes/origin/draft/")])];

/** The town's current refs: the checkout and, when fetched, origin/main. */
export async function townRefs(repo) {
  const refs = ["HEAD"];
  if ((await refsLike(repo, "refs/remotes/origin/main")).length) refs.push("refs/remotes/origin/main");
  return refs;
}

/**
 * BRING THE TOWN'S origin/main TO GITHUB'S OWN TIP (POS-737, the delete's last read), off the serving thread: the line's
 * own fetch (clone-line.mjs § fetchMainArgs) under the bounded network wait (git-net.mjs § gitNet), asynchronously. A push
 * GitHub took whose answer was lost leaves both HEAD and the tracking ref without it (write.mjs § landCommit answers
 * unconfirmed; an undo reasons from the local ref), so a clean clone is no proof GitHub lacks a text. Throws when the fetch
 * fails, times out, or leaves no origin/main to read: what GitHub holds is then unknown.
 */
export async function fetchTownMain(repo) {
  await new Promise((resolve, reject) => {
    let call;
    try { call = gitNet(["-C", repo, ...fetchMainArgs(repo)], { encoding: "utf8", windowsHide: true }); } catch (e) { return reject(e); }
    execFile(...call, (e) => (e ? reject(e) : resolve()));
  });
  if (!(await refsLike(repo, "refs/remotes/origin/main")).length) throw new Error(`${repo} has no origin/main after its fetch`);
}

/** The commits the town's refs stand at, in order: what moved since a read is what differs (POS-737, the delete's lane). */
export async function townTips(repo) {
  return (await gitOut(repo, ["rev-parse", ...await townRefs(repo)])).trim();
}

export const WORLD_HISTORY = Object.freeze(["STATE/log"]);

/**
 * HOW FAR THE HISTORY REACHES, BY ITS WRITER'S OWN RECORD (POS-737/b). Two
 * writers add to `STATE/log`: the crossing save, which commits into this very
 * clone (postmark-crossing-save.service and the office both take WORLD_CLONE
 * from /etc/postmark-office.env, tools/crossing-save.mjs § CLONE), and the
 * settlement's photograph, which commits a window's journal in a clone of its
 * own (deploy/settlement-auto.sh, SETTLEMENT_CLONE), pushes it with the
 * printout, and then records the printout's commit in the store
 * (`record_printout`, 095: world_snapshots.printout_sha). So the newest recorded
 * printout is a commit this clone must hold for its history to be read at all;
 * a clone that has not fetched it yet reads a history that stops short. Null
 * when nothing has been printed.
 */
const PRINTED_SQL = `SELECT sealed_settlement AS settlement, printout_sha AS sha FROM world_snapshots
  WHERE printout_sha IS NOT NULL ORDER BY sealed_settlement DESC LIMIT 1`;
export async function printedAt(q) {
  const row = (await q.query(PRINTED_SQL)).rows[0];
  return row ? { settlement: row.settlement, sha: row.sha, at: `S${row.settlement}@${row.sha}` } : null;
}
async function holdsPrintout(repo, refs, printed) {
  for (const ref of refs) {
    try { await gitOut(repo, ["merge-base", "--is-ancestor", printed.sha, ref]); return true; } catch { /* not this ref, or not held */ }
  }
  return false;
}

/**
 * THE WORLD'S HISTORY, READ WHOLE (POS-737/b): every media key in `STATE/log/`
 * at `refs`, and the World commit each saved crossing was read at
 * (`as_of_world`, § frameKeys). The box writes the history (tools/crossing-save.mjs,
 * src/world-drain.mjs, world2/tools/state-log-write.mjs): a crossing's `N.jsonl`
 * and a journal window's `N[.f].journal.jsonl`, each with a `.meta.json` beside
 * it that counts its lines (`event_count`). It is only ever added to.
 *
 * "Is it there" is not "is it whole". A directory that exists can still hold
 * half a log (a clone cut short, a sparse tree), so at each ref every log must
 * have its meta, every meta its log, and every log exactly the lines its meta
 * counts. A crossing saved before its spoken words came in (`words_left_out`)
 * holds blanks where a spoken picture would stand, so it is unread until the
 * words are put in. Every meta must name the World commit its crossing was
 * read at (`as_of_world`, 40 hex): absent, null or anything else, the frame its
 * replay shows cannot be found. Any of these is a refusal, never a history
 * with no picture.
 * An amend line carries its mark's new version only; the old one stands on the
 * mark's earlier lines here, and in the frames.
 */
export async function historyRead(repo, refs, paths = WORLD_HISTORY) {
  const asOf = new Set();
  for (const ref of refs) {
    const names = (await gitOut(repo, ["ls-tree", "-r", "--name-only", ref, "--", ...paths])).split("\n").filter(Boolean);
    if (!names.length) throw new Error(`${repo} holds no ${paths.join(", ")} at ${ref}, so the world's history cannot be read`);
    const have = new Set(names);
    const strip = (line) => line.slice(ref.length + 1); // `git grep` names each hit `<ref>:<path>:…`
    const lines = new Map();
    for (const l of (await grepOut(repo, ["grep", "-c", "-e", "", ref, "--", ...paths.map((p) => `${p}/*.jsonl`)])).split("\n").filter(Boolean)) {
      const m = /^(.*):(\d+)$/.exec(strip(l));
      if (m) lines.set(m[1], Number(m[2]));
    }
    const metas = new Map();
    // Each fact as written, whatever its value: a pin that is there but not a commit (null, short, a word) is read
    // as not pinned, never skipped, so it cannot pass for a meta that names its commit.
    const FACT = /^(.*\.meta\.json):"(event_count|words_left_out|as_of_world)": *(.*)$/;
    for (const l of (await grepOut(repo, ["grep", "-o", "-E", '"(event_count|words_left_out|as_of_world)": *("[^"]*"|[^,}[:space:]]+)', ref, "--",
      ...paths.map((p) => `${p}/*.meta.json`)])).split("\n").filter(Boolean)) {
      const m = FACT.exec(strip(l));
      if (!m) continue;
      const f = metas.get(m[1]) ?? {};
      const v = m[3].trim();
      f[m[2]] = m[2] === "as_of_world" ? (/^"([0-9a-f]{40})"$/.exec(v)?.[1] ?? null)
        : m[2] === "event_count" ? (/^\d+$/.test(v) ? Number(v) : null)
        : v === "true";
      metas.set(m[1], f);
    }
    for (const name of names) {
      if (name.endsWith(".meta.json")) {
        const log = name.replace(/\.meta\.json$/, ".jsonl");
        if (!have.has(log) && (metas.get(name)?.event_count ?? 0) !== 0) throw new Error(`${name} counts lines of a log that is not there at ${ref}: the history is not whole`);
        // THE FRAME'S PIN (POS-737/b): the replay page draws this crossing at `as_of_world`; a meta that names no
        // commit there (absent, null, not 40 hex) leaves a frame this read cannot find, so the history is unread
        const pin = metas.get(name)?.as_of_world;
        if (!pin) throw new Error(`${name} names no World commit it was read at (as_of_world) at ${ref}, so the frame its replay shows cannot be read`);
        asOf.add(pin);
        continue;
      }
      if (!name.endsWith(".jsonl")) continue;
      const meta = name.replace(/\.jsonl$/, ".meta.json");
      const counted = metas.get(meta)?.event_count;
      if (!have.has(meta) || counted == null) throw new Error(`${name} has no meta counting its lines at ${ref}: the history is not whole`);
      if ((lines.get(name) ?? 0) !== counted) throw new Error(`${name} holds ${lines.get(name) ?? 0} lines where its meta counts ${counted} at ${ref}: the history is not whole`);
      if (metas.get(meta).words_left_out === true) throw new Error(`${name} still waits for its spoken words at ${ref}, so what it shows is not yet read`);
    }
  }
  return { keys: await gitKeys(repo, refs, { only: paths, escaped: true }), asOf };
}

/**
 * THE FRAMES THE PUBLIC REPLAYS SHOW (POS-737/b). A replay page draws each
 * saved crossing's marks, pictures and all, from the World's own
 * `WORLD/world-state.json` at the commit that crossing was read at
 * (`as_of_world` in its meta; the site's town/pages/replay and world views).
 * Those pictures are in neither `STATE/log` nor the replay files, so the frames
 * are a source of their own. Every commit the history names must be in the
 * clone, or the frames are unread. A commit that holds no world-state at that
 * path gives the page nothing to show, so it names no picture.
 *
 * A past commit never changes, so each world-state blob's keys are kept once
 * read (by blob id, so a later run reads only the frames that are new).
 */
export const FRAME_FILE = "WORLD/world-state.json";
const frameKeysOf = new Map(); // blob id → its keys: content-addressed, so never stale
export async function frameKeys(repo, commits) {
  const list = [...commits].sort();
  const keys = new Set();
  if (!list.length) return { keys, frames: 0 };
  const checks = (await gitOut(repo, ["cat-file", "--batch-check"], `${list.map((c) => `${c}^{commit}`).join("\n")}\n`)).split("\n").filter(Boolean);
  const gone = checks.filter((l) => !/ commit \d+$/.test(l));
  if (gone.length) throw new Error(`${gone.length} commit(s) the history names are not in ${repo} (first: ${gone[0].split(" ")[0].slice(0, 12)}), so the frames cannot be read`);
  const blobs = (await gitOut(repo, ["cat-file", "--batch-check"], `${list.map((c) => `${c}:${FRAME_FILE}`).join("\n")}\n`)).split("\n").filter(Boolean);
  const blobOf = new Map();
  list.forEach((c, i) => { const m = /^([0-9a-f]{40,64}) blob \d+$/.exec(blobs[i] ?? ""); if (m) blobOf.set(c, m[1]); });
  // one commit per blob not yet read, in one grep: each hit is named `<commit>:<path>:<url>`
  const unread = new Map();
  for (const [c, b] of blobOf) if (!frameKeysOf.has(b) && !unread.has(b)) unread.set(b, c);
  if (unread.size) {
    const byCommit = new Map([...unread].map(([b, c]) => [c, new Set()]));
    const out = await grepOut(repo, ["grep", "-o", "-I", "-E", MEDIA_URL_ERE_ESCAPED, ...byCommit.keys(), "--", FRAME_FILE]);
    for (const l of out.split("\n").filter(Boolean)) {
      const c = l.slice(0, l.indexOf(":"));
      if (byCommit.has(c)) keysIn(l.slice(c.length + FRAME_FILE.length + 2).replace(/\\+\//g, "/"), byCommit.get(c));
    }
    for (const [b, c] of unread) frameKeysOf.set(b, byCommit.get(c));
  }
  for (const b of new Set(blobOf.values())) for (const k of frameKeysOf.get(b)) keys.add(k);
  return { keys, frames: blobOf.size };
}

/**
 * Every media key in the public replays: `<n>.json` in `root`, an already
 * resolved directory, for every crossing its `index.json` lists (the site's
 * town/scripts/replay-record.mjs writes both). A missing or malformed index, a
 * crossing it lists with no file, and any file that cannot be read whole are
 * refusals, never a history with no picture.
 */
export async function replayKeys(root) {
  let index;
  try { index = JSON.parse(await readFile(join(root, "index.json"), "utf8")); }
  catch (e) { throw new Error(`${root} holds no readable replay index (index.json: ${String(e?.message ?? e).slice(0, 120)}), so the public replays cannot be read`); }
  const listed = Array.isArray(index?.crossings) ? index.crossings.map((c) => c?.n) : null;
  if (!listed || listed.some((n) => !Number.isInteger(Number(n)))) throw new Error(`${root}/index.json does not list its crossings, so the public replays cannot be read`);
  const files = (await readdir(root)).filter((f) => f.endsWith(".json") && f !== "index.json").sort();
  if (!files.length) throw new Error(`${root} holds no replay file (*.json), so the public replays cannot be read`);
  const held = new Set(files);
  const missing = listed.filter((n) => !held.has(`${Number(n)}.json`));
  if (missing.length) throw new Error(`the replay index lists ${missing.length} crossing(s) with no file (first: ${missing[0]}), so the public replays cannot be read`);
  const keys = new Set();
  for (const f of files) {
    // PARSED, NOT SCANNED: a replay that is not whole JSON (cut short mid-write, or not a replay at all) is a file
    // this read could not take in, never one that names no picture. Parsed, every spelling JSON allows (an escaped
    // or a unicode-escaped slash) reads as the address it is, wherever in the nesting it stands: keys and values alike.
    let doc;
    try { doc = JSON.parse(await readFile(join(root, f), "utf8")); }
    catch (e) { throw new Error(`the public replay ${f} could not be read whole (${String(e?.message ?? e).slice(0, 120)})`); }
    for (const s of stringsIn(doc)) keysIn(s, keys);
  }
  return { keys, files: files.length };
}

/** Every string in a parsed JSON value, object keys included, depth first. */
function* stringsIn(v) {
  if (typeof v === "string") yield v;
  else if (Array.isArray(v)) for (const x of v) yield* stringsIn(x);
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { yield k; yield* stringsIn(x); }
}

// ── the store sources ───────────────────────────────────────────────────────

/** The office's own file that hangs media (WLD-83's likeness gallery). */
export const OFFICE_GALLERY = new URL("./likeness-gallery.json", import.meta.url);

/** The store's current-state tables a media URL can hang in, read whole as text. */
export const STORE_SOURCES = Object.freeze([
  { table: "marks", where: "status = 'standing'", why: "standing marks (a retired mark's picture is still held by the world's log and the public replays, the history sources above)" },
  // A mark put forward lives only here until its settlement locks it (then `marks`), and any household may hang any
  // held picture. EVERY PUBLIC ROW, not only the open ones (POS-737/b): an amend superseded in its own window is
  // 'retracted' at once, and its picture is named by that window's acts, which the history shows once the settlement
  // writes them down; until then this row is where that use stands. Every status but a private draft (and 108's
  // set_aside) is public under claims_read, so the read sees every such row; those two are never asked for here.
  { table: "claims", where: "status NOT IN ('draft', 'set_aside')", why: "every mark put forward that the record keeps, settled or not" },
  { table: "posts", why: "posts: bug reveals, events, notices" },
  { table: "responses", why: "answers to posts" },
  { table: "households", why: "home pictures (home_images)" },
  { table: "town_homes", why: "the town index's homes" },
  { table: "town_residents", why: "the town index's residents: profiles and faces" },
  { table: "town_letters", why: "letters" },
  { table: "town_threads", why: "letter threads" },
  { table: "town_bulletin", why: "the bulletin" },
  // WLD-83: every six-panel sheet made of a resident (the household's own, the town's seeds), kept whole
  { table: "depictions", why: "the six-panel sheets (WLD-83)" },
  // THE PUBLIC ACTS, EVERY ONE (POS-737/b): the record the history is written from (state-log-from-store.mjs renders a
  // window's acts; the crossing save its voices), so an act names a picture before any log or replay shows it, and
  // whether or not one ever does. Read whole, never from a newest crossing or id: a late or backfilled act is as much
  // the record. No row of it is private (no row security; a private draft's act waits inside its claim row, which
  // stays unread). Its writers take a named file's row with the act (media.mjs § touchHeldIn).
  { table: "acts", why: "the town's public acts, every one: the record itself" },
]);

/**
 * Every office door that HANGS a media URL (POS-738's check), and the sources
 * this sweep reads that hang back. A door added with no source here would hang
 * pictures the sweep cannot see, and free them under it:
 * test/media-sweep.test.mjs reds on any caller of the check not named here.
 */
export const HANGING_DOORS = Object.freeze({
  "world.mjs": { door: "a mark's image (leave-mark, amend, post)", sources: ["world", "drafts", "store:claims", "store:marks"] },
  "edit.mjs": { door: "the profile picture, the house picture and the resident's sheet", sources: ["town", "store:town_residents", "store:households", "store:town_homes", "store:depictions"] },
  "events-store.mjs": { door: "a bug reveal's candidates", sources: ["store:posts"] },
});

/** Refuses (throws) a table the sweep's role could read as empty without an error. */
async function readableOrThrow(pool, table) {
  const r = (await pool.query(
    `SELECT c.relrowsecurity AS rls,
            has_table_privilege(current_user, c.oid, 'SELECT') AS can,
            EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname
                     AND p.cmd IN ('SELECT', 'ALL') AND (p.roles && ARRAY[current_user::name, 'public'::name])) AS policy
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = $1`, [table])).rows[0];
  if (!r) throw new Error(`the store has no table ${table}`);
  if (!r.can) throw new Error(`the sweep's role cannot read ${table}`);
  if (r.rls && !r.policy) throw new Error(`${table} is under row-level security with no policy for the sweep's role, so it would read as empty`);
}

/** Every media key in one store table's rows. */
export async function storeKeys(pool, { table, where = null }) {
  await readableOrThrow(pool, table);
  // The host alone narrows the scan: a path test here would miss an escaped slash.
  const like = `%${MEDIA_BASE.replace(/^https?:\/\//, "")}%`;
  const { rows } = await pool.query(
    // The alias is the whole row only while no column shares its name (a column
    // wins), so it is one no table of the town's would choose.
    `SELECT media_sweep_row::text AS r FROM ${table} media_sweep_row WHERE ${where ? `(${where}) AND ` : ""}media_sweep_row::text LIKE $1`, [like]);
  const keys = new Set();
  // A row as text doubles every backslash (the record's own quoting), so an
  // escaped slash arrives as one or more backslashes before it.
  for (const { r } of rows) keysIn(r.replace(/\\+\//g, "/"), keys);
  return keys;
}

/**
 * Every media key in the acting household's own drafts, read through `q`: a
 * client inside a transaction that has declared whose household acts (the
 * claims doors' own shape: world2-claims.mjs § withHousehold sets
 * `app.household_keys`). A draft is private (007/108's claims_read), so a read
 * that declared no household sees none, silently; that is refused here rather
 * than read as a household with no drafts. Another household's draft is never
 * readable, and never asked for. The daily sweep has no household and does not
 * read drafts; its grace covers them.
 */
export async function draftKeysIn(q) {
  await readableOrThrow(q, "claims");
  const { rows: [{ keys: declared }] } = await q.query("SELECT current_setting('app.household_keys', true) AS keys");
  if (!String(declared ?? "").trim()) throw new Error("no household is declared on this read, so its drafts would read as none");
  const like = `%${MEDIA_BASE.replace(/^https?:\/\//, "")}%`;
  const { rows } = await q.query(
    `SELECT media_sweep_row::text AS r FROM claims media_sweep_row WHERE status = 'draft' AND media_sweep_row::text LIKE $1`, [like]);
  const keys = new Set();
  for (const { r } of rows) keysIn(r.replace(/\\+\//g, "/"), keys);
  return keys;
}

/**
 * THE IN-USE LIST (migration 110): uploads the town has marked as in use, each
 * by its own identity (household, sha). A file on it counts as used, for the
 * sweep and the household's own delete alike. It is normally empty, and empty
 * read whole is an answer; a list that is not there (a store before 110), that
 * this role may not read, or that row security could filter is unread, never
 * empty. Marking a file takes that file's ledger row and clears its clock in
 * the same transaction (110's trigger), so a claim that began before the mark
 * misses, whichever deletion made it.
 */
export const IN_USE_TABLE = "office_media_in_use";
export async function inUseKeys(q) {
  const r = (await q.query(
    `SELECT c.relrowsecurity AS rls, has_table_privilege(current_user, c.oid, 'SELECT') AS can
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = $1`, [IN_USE_TABLE])).rows[0];
  if (!r || !r.can || r.rls) throw new Error("the media ledger could not be read whole");
  const { rows } = await q.query(
    `SELECT u.household, u.sha, m.ext FROM ${IN_USE_TABLE} u JOIN office_media m ON m.household = u.household AND m.sha = u.sha`);
  return new Set(rows.map(rowKey));
}

// ── the reference set ───────────────────────────────────────────────────────

/** One source's reader, adding what it finds to `keys` and its line to `sources` (or its failure). */
const sourceTaker = (keys, sources, locate) => async (name, expectSome, fn) => {
  try {
    if (!fn) throw new Error("not configured");
    const { found, ...extra } = await fn();
    if (expectSome && found.size === 0) throw new Error("found no picture at all, which a real town never answers: a wrong ref or an empty clone");
    for (const k of found) keys.add(k);
    sources.push({ name, found: found.size, ...(locate != null && found.has(locate) ? { holds: true } : {}), ...extra });
  } catch (e) {
    sources.push({ name, error: String(e?.message ?? e).slice(0, 300) });
  }
};

/**
 * The union of every source, or the sources that failed. `ok` is false when
 * any one failed; the keys are then not to be trusted for a deletion.
 * `locate`, a row's key, marks each source that names it with `holds: true`
 * (the household's own delete says where a file is in use); the set itself
 * does not change.
 *
 * TWO HALVES (POS-737). The SLOW half is git and files: the world, its
 * history and the frames its replays show, the draft refs, the town, the
 * gallery, any extra clone, the public replays. It takes seconds and is read
 * outside any lock. The FAST half is the store (§ storeReferences), one
 * statement per table, which the household's own delete reads again inside
 * its own transaction while it holds the file's ledger row, so it decides on
 * what the store holds at that moment. `parts`: "slow", "fast", or both (the
 * sweep's read).
 */
export async function referenceSet({ worldClone, townClone, replayDir = null, pool, storeSources = STORE_SOURCES, extraClones = [], officeFiles = [OFFICE_GALLERY], locate = null, parts = "all" }) {
  const keys = new Set();
  const sources = [];
  const take = sourceTaker(keys, sources, locate);
  // The replays' directory is resolved ONCE, here, before any source is read: the
  // site's webroot is a symlink the refresh swaps, and a run reads one release of it.
  let replayRoot = null, replayWhy = null;
  let historyAt; // the settlement's newest printout the history was read against (§ printedAt); undefined when not read
  if (parts !== "fast") try { replayRoot = replayDir ? await realpath(replayDir) : null; } catch (e) { replayWhy = e; }
  if (parts !== "fast") {
    await take("world", true, worldClone && (async () => {
      const refs = await worldRefs(worldClone);
      return { found: await gitKeys(worldClone, refs, { exclude: WORLD_HISTORY }), refs };
    }));
    // POS-737/b: the world's own record counts as in use, read whole, and so do the frames it names
    let asOf = null;
    await take("world-history", false, worldClone && (async () => {
      const refs = await worldRefs(worldClone);
      // read as far as the settlement says it printed, or not at all (§ printedAt); the fast half asks again
      if (pool) {
        const printed = await printedAt(pool);
        if (printed && !(await holdsPrintout(worldClone, refs, printed)))
          throw new Error(`the world clone does not hold S${printed.settlement}'s printout (${printed.sha.slice(0, 12)}), which the settlement has recorded: its history stops short until the clone is fetched`);
        historyAt = printed?.at ?? null;
      }
      const h = await historyRead(worldClone, refs);
      asOf = h.asOf;
      return { found: h.keys, refs };
    }));
    await take("replay-frames", false, worldClone && (async () => {
      if (!asOf) throw new Error("the world's history could not be read, so the frames it names were not read");
      const { keys: found, frames } = await frameKeys(worldClone, asOf);
      return { found, frames };
    }));
    await take("drafts", false, worldClone && (async () => {
      const refs = await draftRefs(worldClone);
      return { found: await gitKeys(worldClone, refs, { exclude: WORLD_HISTORY }), refs: refs.length };
    }));
    await take("town", true, townClone && (async () => {
      const refs = await townRefs(townClone);
      return { found: await gitKeys(townClone, refs), refs };
    }));
    // WLD-83: the office's own likeness gallery (src/likeness-gallery.json) hangs
    // pictures no town or store source names; they are kept like any hung picture.
    for (const file of officeFiles)
      await take(`office:${String(file).split(/[\\/]/).pop()}`, false, async () => ({ found: keysIn(await readFile(file, "utf8")) }));
    for (const clone of extraClones)
      await take(`extra:${clone}`, false, async () => {
        const refs = [...new Set([...await refsLike(clone, "refs/heads/"), ...await refsLike(clone, "refs/remotes/")])].filter((r) => !r.endsWith("/HEAD"));
        return { found: await gitKeys(clone, refs), refs: refs.length };
      });
  }
  if (parts !== "slow") {
    const fast = await storeReferences(pool, { storeSources, locate, historyAt });
    for (const k of fast.keys) keys.add(k);
    sources.push(...fast.sources);
  }
  // POS-737/b: the public replays, read from the directory resolved at the top. Last, so every other
  // source has run and the one read that a webroot swap could split is the one the top pinned.
  if (parts !== "fast") await take("replays", false, async () => {
    if (replayWhy) throw replayWhy;
    if (!replayRoot) throw new Error("not configured: the public replays' directory is MEDIA_SWEEP_REPLAY_DIR, and nothing is freed without it");
    const { keys: found, files } = await replayKeys(replayRoot);
    return { found, files };
  });
  return { keys, sources, ok: sources.every((s) => !s.error), historyAt };
}

/**
 * THE FAST HALF: the store's current tables (STORE_SOURCES), read through `q`,
 * a pool or a client inside a transaction; `drafts`, the acting household's
 * own drafts (§ draftKeysIn, whose household `q`'s transaction has declared);
 * and the in-use list (§ inUseKeys). The list stands or falls with the store
 * read: it is folded into the keys and never named on its own (no line, no
 * count, no holder), and a list that could not be read refuses the whole read.
 */
export async function storeReferences(q, { storeSources = STORE_SOURCES, drafts = false, locate = null, historyAt = undefined } = {}) {
  const keys = new Set();
  const sources = [];
  const take = sourceTaker(keys, sources, locate);
  // THE HISTORY DID NOT MOVE WHILE IT WAS READ (POS-737/b): a printout the settlement recorded after the slow half
  // checked (`historyAt`, the newest it found) is history that read never saw, so it is unread. Asked here, fresh
  // (under the delete's row lock, after the wait), by the same read as the check.
  if (q && historyAt !== undefined) {
    try {
      const now = await printedAt(q);
      if ((now?.at ?? null) !== historyAt)
        sources.push({ name: "world-history", error: `the settlement recorded S${now?.settlement}'s printout while the history was read, so what was read stops short` });
    } catch { sources.push({ name: "world-history", error: "the settlement's record of what it printed could not be read" }); }
  }
  for (const src of storeSources)
    await take(`store:${src.table}`, false, q && (async () => ({ found: await storeKeys(q, src) })));
  if (drafts) await take("store:drafts", false, q && (async () => ({ found: await draftKeysIn(q) })));
  let marked = false;
  if (q) {
    try { for (const k of await inUseKeys(q)) { keys.add(k); if (k === locate) marked = true; } }
    catch { sources.push({ name: "ledger", error: "the media ledger could not be read whole" }); }
  }
  // `marked` answers one caller's one question (the household's delete, which asks after its own file by
  // `locate`): is that file on the list? It is never a source, a count or a field of any report or answer.
  return { keys, sources, ok: sources.every((s) => !s.error), marked };
}

/**
 * The clones every reader of the reference set takes from the office's env
 * (/etc/postmark-office.env, which the sweep's unit and the office both load),
 * so the sweep and the household's own delete read the same places.
 */
export const sweepClonesFrom = (env = process.env) => ({
  worldClone: env.WORLD_CLONE || null,
  townClone: env.TOWN_CLONE || null,
  // the site's served `world-engine/replay` directory (POS-737/b), a path the
  // office's user can read; unset, the replays are an unread source and nothing is freed
  replayDir: env.MEDIA_SWEEP_REPLAY_DIR || null,
  extraClones: String(env.MEDIA_SWEEP_EXTRA_CLONES ?? "").split(",").map((p) => p.trim()).filter(Boolean),
});

// ── the plan ────────────────────────────────────────────────────────────────

/**
 * What one run does to each live row, PURE: clear a clock that a hang answered,
 * stamp a clock for a file found unhung, and name the rows due for freeing.
 */
export function planSweep(rows, keys, { now, graceMs = GRACE_MS }) {
  const plan = { live: 0, hung: 0, clear: [], stamp: [], due: [], waiting: [], unpurged: [] };
  for (const row of rows) {
    if (row.deleted_at != null) {
      if (row.purged_at == null) plan.unpurged.push(row);
      continue;
    }
    plan.live += 1;
    if (keys.has(rowKey(row))) {
      plan.hung += 1;
      if (row.unreferenced_since != null) plan.clear.push(row);
    } else if (row.unreferenced_since == null) {
      plan.stamp.push(row);
    } else if (Number(row.unreferenced_since) <= now - graceMs) {
      plan.due.push(row);
    } else {
      plan.waiting.push(row);
    }
  }
  return plan;
}

export const KEY_WHERE = "household = ? AND sha = ? AND ext = ?";
export const keyArgs = (r) => [r.household, r.sha, r.ext];
const brief = (r) => ({
  url: mediaUrlFor(r.household, r.sha, r.ext), household: r.household, bytes: Number(r.bytes), by: r.by_handle,
  ...(r.unreferenced_since != null ? { unhung_since: new Date(Number(r.unreferenced_since)).toISOString() } : {}),
});
const sumBytes = (rows) => rows.reduce((n, r) => n + Number(r.bytes), 0);

/** Delete one row's objects from storage, original first. Throws naming the key that failed. */
export async function deleteObjects(row, del = r2Delete) {
  for (const key of mediaObjectKeysOf(row)) await del(key);
}

/**
 * One sweep. `apply: false` (the default) keeps the clock and names what it
 * would free; `apply: true` frees what is due. Returns the report, which is
 * also the run's receipt.
 */
export async function runSweep({
  odb, worldClone, townClone, replayDir = null, pool, apply = false, now = Date.now(), graceMs = GRACE_MS,
  maxDelete = MAX_DELETE_DEFAULT, del = r2Delete, storeSources, extraClones = [], officeFiles = undefined, seams = {},
}) {
  const paper = asPaper(odb);
  const report = { at: new Date(now).toISOString(), mode: apply ? "apply" : "dry", grace_days: graceMs / DAY_MS };
  ensureMediaTable(paper);
  if (!(await mediaLedgerHasStates(paper))) {
    return { ...report, refused: "the ledger has no states: the store has not taken 080_media_freed.sql, so nothing can be freed or recorded" };
  }
  const refs = await referenceSet({ worldClone, townClone, replayDir, pool, storeSources, extraClones, officeFiles });
  report.sources = refs.sources;
  if (!refs.ok) {
    return { ...report, refused: `a source could not be read (${refs.sources.filter((s) => s.error).map((s) => s.name).join(", ")}), so nothing was written: "could not look" is never "not hung"` };
  }

  const rows = await paper.all("SELECT household, sha, ext, bytes, by_handle, created, unreferenced_since, deleted_at, purged_at FROM media");
  const plan = planSweep(rows, refs.keys, { now, graceMs });
  report.ledger = { rows: rows.length, live: plan.live, hung: plan.hung, unhung: plan.live - plan.hung };

  // THE CLOCK, dry or live: bookkeeping, never a deletion.
  for (const r of plan.clear)
    await paper.run(`UPDATE media SET unreferenced_since = NULL WHERE ${KEY_WHERE} AND deleted_at IS NULL`, ...keyArgs(r));
  for (const r of plan.stamp)
    await paper.run(`UPDATE media SET unreferenced_since = ? WHERE ${KEY_WHERE} AND deleted_at IS NULL AND unreferenced_since IS NULL`, now, ...keyArgs(r));
  report.clock = { cleared: plan.clear.length, stamped: plan.stamp.length, waiting: plan.waiting.length };

  report.due = { files: plan.due.length, bytes: sumBytes(plan.due), rows: plan.due.map(brief) };
  report.unpurged = plan.unpurged.map(brief);
  if (!apply) return { ...report, would_free: report.due };

  if (plan.due.length > maxDelete) {
    return { ...report, refused: `${plan.due.length} files are due, more than this run's limit of ${maxDelete}: a flood of due files is a broken source until a person reads this report; nothing was freed (raise --max-delete to free them)` };
  }

  const freed = [], failed = [];
  // Claimed-but-unpurged rows from an earlier run first: storage owes them a DELETE.
  for (const r of plan.unpurged) {
    try { await deleteObjects(r, del); await paper.run(`UPDATE media SET purged_at = ? WHERE ${KEY_WHERE} AND deleted_at IS NOT NULL AND purged_at IS NULL`, now, ...keyArgs(r)); freed.push({ ...brief(r), retried: true }); }
    catch (e) { failed.push({ ...brief(r), error: String(e?.message ?? e).slice(0, 200) }); }
  }
  if (seams.afterPlan) await seams.afterPlan(); // the tests' seam: the plan is read, no claim made yet
  for (const r of plan.due) {
    const claimed = await paper.run(
      `UPDATE media SET deleted_at = ?, deleted_cause = 'sweep', deleted_by = ?, deleted_reason = ? WHERE ${KEY_WHERE} AND deleted_at IS NULL AND unreferenced_since IS NOT NULL AND unreferenced_since <= ?`,
      now, SWEEP_HAND, `hung nowhere for ${graceMs / DAY_MS} days`, ...keyArgs(r), now - graceMs);
    if (claimed.changes !== 1) continue; // hung again since the plan was read: kept
    try { await deleteObjects(r, del); await paper.run(`UPDATE media SET purged_at = ? WHERE ${KEY_WHERE} AND deleted_at = ?`, now, ...keyArgs(r), now); freed.push(brief(r)); }
    catch (e) { failed.push({ ...brief(r), error: String(e?.message ?? e).slice(0, 200) }); }
  }
  return { ...report, freed: { files: freed.length, bytes: sumBytes(freed), rows: freed }, ...(failed.length ? { storage_failed: failed } : {}) };
}

// ── the takedown ────────────────────────────────────────────────────────────

/**
 * Take one file down at once (moderation), original and copies, with a receipt.
 * Not judged against any surface: it is an operator's act, and the file may
 * well be hung. `apply: false` names what it would do and touches nothing.
 */
export async function takedown({ odb, url, reason, by, apply = false, now = Date.now(), del = r2Delete }) {
  const paper = asPaper(odb);
  const p = mediaUrlParts(url);
  if (!p) return { refused: `${String(url).slice(0, 140)} is not an address the media door mints (${MEDIA_BASE}/media/<household>/<sha256>.<ext>)` };
  if (!String(reason ?? "").trim()) return { refused: "a takedown names its reason (--reason): it is the receipt" };
  if (!String(by ?? "").trim()) return { refused: "a takedown names the operator who took it (--by)" };
  ensureMediaTable(paper);
  if (!(await mediaLedgerHasStates(paper))) return { refused: "the ledger has no states: the store has not taken 080_media_freed.sql" };
  const row = await paper.get(`SELECT household, sha, ext, bytes, by_handle, deleted_at, deleted_cause, purged_at FROM media WHERE ${KEY_WHERE}`, p.household, p.sha, p.ext);
  if (!row) return { refused: `the ledger holds no file at ${mediaUrlFor(p.household, p.sha, p.ext)}; nothing was taken down` };
  const receipt = { url: mediaUrlFor(row.household, row.sha, row.ext), household: row.household, bytes: Number(row.bytes), uploaded_by: row.by_handle,
    objects: mediaObjectKeysOf(row), reason: String(reason).trim(), by: String(by).trim(), at: new Date(now).toISOString() };
  if (row.deleted_cause === "takedown" && row.purged_at != null) return { already: true, receipt };
  if (!apply) return { dry: true, would: receipt, ...(row.deleted_at != null ? { note: `already freed by the ${row.deleted_cause}; a takedown keeps it down in every household` } : {}) };
  await paper.run(`UPDATE media SET deleted_at = COALESCE(deleted_at, ?), deleted_cause = 'takedown', deleted_by = ?, deleted_reason = ?, unreferenced_since = NULL WHERE ${KEY_WHERE}`,
    now, receipt.by, receipt.reason, ...keyArgs(row));
  try { await deleteObjects(row, del); }
  catch (e) { return { taken_down: true, purged: false, receipt, storage_failed: String(e?.message ?? e).slice(0, 200) }; }
  await paper.run(`UPDATE media SET purged_at = ? WHERE ${KEY_WHERE}`, now, ...keyArgs(row));
  return { taken_down: true, purged: true, receipt };
}
