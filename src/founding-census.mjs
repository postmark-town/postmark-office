// founding-census.mjs — how many households stand in the office's record with no founding record in the town (POS-2097).
//
// A declaration writes the house and its first resident's pin into the store BEFORE its one commit, and a commit whose push
// cannot land is put back while the two rows stay (declare-exec.mjs § WHOLE OR NOTHING). Such a house stands in the record and
// nowhere in the town, and nobody was told: the person can finish it by asking again with the same declaration (declare.mjs
// § FINISHING A FOUNDING), but only a person who knows can tell them. This counts them, where an operator reads.
//
// ── WHAT IS COMPARED, AND WHY NOT THE HOUSEHOLD LIST ────────────────────────
//
// tools/households.json is printed FROM the store (registry-drain.mjs), at every ceremony and every tick, so a house whose
// founding never landed is in it as soon as a drain runs: comparing the store with it only compares the store with itself. The
// independent record is what the founding's own commit brings into the town, all or none: the first resident's berth
// (HARBOR/berths/<handle>.md) and, when it settled, their address (WHITE_PAGES/<handle>/ADDRESS.md). A house is RECORDED when
// any of its residents has either in the clone: that also counts the houses founded by the older roads (a join PR, the harbour's
// list coming ashore, a crossing's drain), which bring an address and never a declaration's commit (Jetto's count, 31 December
// 2026: 41 of 236 such houses, all with their address). A house with residents and none of them recorded is MISSING. A house with
// no resident at all founds nothing anyone could finish, and is counted apart, never as missing.
//
// ── THE STATES ARE NOT INTERCHANGEABLE ──────────────────────────────────────
//
//   · read      — the store and a clone both read: `missing`, `recorded` and `empty` are counts of the store's households.
//   · unread    — the store, the clone, or a founding file in it could not be read (a stat that failed for any reason but
//                 absence): no count at all, and `why`. Never zero, and never missing.
//   · stale     — the report's `at` is old: the sentinel judges it (tools/site-sentinel.mjs § the foundings), not this file.
//   · landing   — a founding mid-act (its rows written, its commit not yet landed). The census runs inside the keep tick's
//                 town lock, after its pull (deploy/office-keep.sh, registry-file.mjs --census), and every founding road writes
//                 under that same lock, so none is mid-act when it reads. Run it anywhere else and that is no longer true.
//   · landed, unrecorded — the founding's commit is on the town and the store did not record its key line (stamp-lines.mjs
//                 § landedNotRecorded): its berth is in the town, so it is RECORDED here, and the stamp ledger's own verifier
//                 owns the store being behind. Nothing here asks for it to be landed again.
//
// THE REPORT CARRIES COUNTS ONLY: no slug, handle, name or account. It is read by the sentinel, whose board is public.

import { existsSync, mkdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";

// ── ABSENT IS A READ THAT ANSWERED "NOTHING THERE", NEVER A READ THAT FAILED ──
//
// `existsSync` answers false for a file it was refused (EACCES), so a founding record the town holds and this process
// could not stat was counted MISSING, and the sentinel said DOWN for a house that stands (Rivet's review of #1835,
// measured after a keep pull that succeeded). A stat is asked instead: ENOENT or ENOTDIR is "not there"; any other
// failure is UNKNOWN, and one unknown house makes the whole census unread (`censusReport`), never a count.

/** One path: true (there), false (the read answered absent), or null (the read failed: unknown). Never throws. */
const presence = (path) => {
  try { statSync(path); return true; }
  catch (e) { return e?.code === "ENOENT" || e?.code === "ENOTDIR" ? false : null; }
};

/** Does the town hold this handle's founding record, its berth or its address? true, false, or null when a read failed and neither was found. */
export function recordedIn(clone, handle) {
  const seen = [presence(join(clone, "HARBOR", "berths", `${handle}.md`)), presence(join(clone, "WHITE_PAGES", handle, "ADDRESS.md"))];
  return seen.includes(true) ? true : seen.includes(null) ? null : false;
}

/**
 * The counts, from the store's registry rows (`loadRegistryRows`: `{ households: [{ slug, residents }], pins }`) and the town
 * clone: `{ households, recorded, missing, empty, unknown }`. A house is recorded when any resident's record is there,
 * missing only when every resident's reads answered absent, and unknown when none was found and a read failed. Pure but
 * for the clone's reads.
 */
export function foundingCensus(rows, clone) {
  let recorded = 0, missing = 0, empty = 0, unknown = 0;
  for (const house of rows?.households ?? []) {
    const residents = (house.residents ?? []).filter(Boolean);
    if (!residents.length) { empty++; continue; }
    const seen = residents.map((h) => recordedIn(clone, h));
    if (seen.includes(true)) recorded++;
    else if (seen.includes(null)) unknown++;
    else missing++;
  }
  return { households: (rows?.households ?? []).length, recorded, missing, empty, unknown };
}

/** The report the sentinel reads: a `read` one with the counts and the clone's head, or an `unread` one with why. */
export function censusReport({ rows, clone, now = new Date() }) {
  const at = now.toISOString();
  if (rows == null) return { at, status: "unread", why: "the store's registry could not be read" };
  if (!clone || !existsSync(join(clone, ".git"))) return { at, status: "unread", why: "the town clone could not be read" };
  let head = null;
  try { head = execFileSync("git", ["-C", clone, "--no-optional-locks", "rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(); }
  catch { return { at, status: "unread", why: "the town clone's head could not be read" }; }
  const { unknown, ...counts } = foundingCensus(rows, clone);
  // a founding file the town may hold and this process could not stat is not a missing house: no count, and why (no path: it names a handle)
  if (unknown) return { at, status: "unread", why: `the town clone's founding files could not be read for ${unknown} household${unknown === 1 ? "" : "s"}` };
  return { at, status: "read", town: { head }, ...counts };
}

/** Write the report whole (a temp file, then a rename), so the sentinel never reads half of one. */
export function writeCensus(path, report) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(report) + "\n");
  renameSync(tmp, path);
}
