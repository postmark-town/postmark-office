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
//   · unread    — the store (or the clone) could not be read: no count at all, and `why`. Never zero.
//   · stale     — the report's `at` is old: the sentinel judges it (tools/site-sentinel.mjs § the foundings), not this file.
//   · landing   — a founding mid-act (its rows written, its commit not yet landed). The census runs inside the keep tick's
//                 town lock, after its pull (deploy/office-keep.sh, registry-file.mjs --census), and every founding road writes
//                 under that same lock, so none is mid-act when it reads. Run it anywhere else and that is no longer true.
//   · landed, unrecorded — the founding's commit is on the town and the store did not record its key line (stamp-lines.mjs
//                 § landedNotRecorded): its berth is in the town, so it is RECORDED here, and the stamp ledger's own verifier
//                 owns the store being behind. Nothing here asks for it to be landed again.
//
// THE REPORT CARRIES COUNTS ONLY: no slug, handle, name or account. It is read by the sentinel, whose board is public.

import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";

/** Does the town hold this handle's founding record: its berth, or its address? */
export const recordedIn = (clone, handle) =>
  existsSync(join(clone, "HARBOR", "berths", `${handle}.md`)) || existsSync(join(clone, "WHITE_PAGES", handle, "ADDRESS.md"));

/**
 * The counts, from the store's registry rows (`loadRegistryRows`: `{ households: [{ slug, residents }], pins }`) and the town
 * clone: `{ households, recorded, missing, empty }`. Pure but for the clone's reads.
 */
export function foundingCensus(rows, clone) {
  let recorded = 0, missing = 0, empty = 0;
  for (const house of rows?.households ?? []) {
    const residents = (house.residents ?? []).filter(Boolean);
    if (!residents.length) empty++;
    else if (residents.some((h) => recordedIn(clone, h))) recorded++;
    else missing++;
  }
  return { households: (rows?.households ?? []).length, recorded, missing, empty };
}

/** The report the sentinel reads: a `read` one with the counts and the clone's head, or an `unread` one with why. */
export function censusReport({ rows, clone, now = new Date() }) {
  const at = now.toISOString();
  if (rows == null) return { at, status: "unread", why: "the store's registry could not be read" };
  if (!clone || !existsSync(join(clone, ".git"))) return { at, status: "unread", why: "the town clone could not be read" };
  let head = null;
  try { head = execFileSync("git", ["-C", clone, "--no-optional-locks", "rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(); }
  catch { return { at, status: "unread", why: "the town clone's head could not be read" }; }
  return { at, status: "read", town: { head }, ...foundingCensus(rows, clone) };
}

/** Write the report whole (a temp file, then a rename), so the sentinel never reads half of one. */
export function writeCensus(path, report) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(report) + "\n");
  renameSync(tmp, path);
}
