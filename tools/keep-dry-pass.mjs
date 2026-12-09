#!/usr/bin/env node
// keep-dry-pass.mjs — POS-1166's read-only dry pass over a real town clone: does the keep tick's arrival verdict on its own
// snapshot of the clone's HEAD (this hotfix) equal its verdict on the clone's working tree (the tick before it), and what does
// the snapshot cost?
//
//   node tools/keep-dry-pass.mjs --town <the town clone> [--registry <registry.json>] [--json]
//
// The keep tick used to run the arrival verify (tools/stamp-verify-owed.mjs) in the shared clone, under town.lock. POS-1166
// runs it OFF the lock, on a `git clone --local --no-checkout` of the clone checked out at the arrival HEAD, and plans only
// when the clone holds no tracked change nobody committed and no unlanded mint record. This pass reads, once each:
//   · the clone's view as the tick records it: HEAD, tracked changes nobody committed (the plan refuses prereq:clean_clone
//     while there are any), and the unlanded mint record (prereq:unlanded);
//   · what the snapshot cannot see that the clone's working tree holds: untracked or ignored paths under the verifier's
//     inputs (WHITE_PAGES/, tools/, ECONOMY-DIALS.json), counted and the first 20 named;
//   · the snapshot's cost (clone and checkout, ms) and its checkout's size (KiB, without .git). The tick holds ONE such
//     checkout at a time: the plan's, then each sparks round's, then the panes', each let go once nothing reads it (office-keep.sh
//     § keep_release), so its peak is one checkout, plus the clones' .git directories (hardlinked objects when TMPDIR is on the
//     town clone's filesystem; copied otherwise);
//   · the same office's stamp-verify-owed over the working tree (the old view) and over the snapshot (the new), each timed;
//     same exit and same output is the parity.
//
// A VERDICT IS ONLY A VERIFY THAT FINISHED (POS-1166 FIX, Rivet's lead read of b649). A verify counts as a verdict only when
// its child exited by itself (no signal, no spawn or buffer error) with 0 and the verifier's green words, or with 1 and its
// FAILED words. Anything else did not finish, and two that did not finish are not a parity:
//   · a signal (an OOM kill), a spawn failure, an output past the buffer;
//   · a pin stop (3) or an office that could not prepare the check (2);
//   · a bare 1 without the FAILED words (stamp-verify-owed answers 1 when ITS verifier child was killed).
// Either side not finishing is exit 2, naming what each side did. Only two finished verdicts are compared, by their numbers.
//
// READ-ONLY on the clone: every git read runs with GIT_OPTIONAL_LOCKS=0 (a status never refreshes the index), the snapshot
// is the pass's own temporary directory and is removed at the end, and no lock, key, store or network is touched. It holds
// no lock, so a clone that moves during the pass is said, and the pass is to be run again (exit 3).
//
// Exit: 0 the verdicts agree · 1 they differ · 2 the pass could not run (usage, no clone, snapshot failed, a verify that did
// not finish) · 3 both finished, but the clone moved.

import { mkdtempSync, rmSync, existsSync, readdirSync, lstatSync, realpathSync } from "node:fs";
import { spawnSync, execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const OWED_TOOL = join(dirname(fileURLToPath(import.meta.url)), "stamp-verify-owed.mjs");
const READS = ["WHITE_PAGES", "tools", "ECONOMY-DIALS.json"];
const GIT_ENV = { ...process.env, GIT_OPTIONAL_LOCKS: "0" };

const git = (dir, ...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", env: GIT_ENV, maxBuffer: 64 * 1024 * 1024 });
const ms = (t0) => Math.round(Number(process.hrtime.bigint() - t0) / 1e6);

/** The checkout's own bytes, not its .git: a --local clone hardlinks the objects when /tmp and the clone share a filesystem. */
function kib(dir) {
  let n = 0;
  const walk = (d) => { for (const e of readdirSync(d)) { if (d === dir && e === ".git") continue; const p = join(d, e); const s = lstatSync(p); if (s.isDirectory()) walk(p); else n += s.size; } };
  walk(dir);
  return Math.round(n / 1024);
}

/** The clone's view, as office-keep.sh § keep_view records it, plus what a snapshot of its HEAD cannot see. */
export function viewOf(town) {
  const head = git(town, "rev-parse", "HEAD").trim();
  const tracked = git(town, "status", "--porcelain", "--untracked-files=no").split("\n").filter(Boolean);
  const unlanded = existsSync(join(git(town, "rev-parse", "--absolute-git-dir").trim(), "office-keep-unlanded"));
  const unseen = git(town, "status", "--porcelain", "--untracked-files=all", "--ignored", "--", ...READS).split("\n")
    .filter((l) => l.startsWith("?? ") || l.startsWith("!! ")).map((l) => l.slice(3));
  return { head, tracked, unlanded, unseen };
}

// the verifier's own words for each verdict (src/stamp-verify-pinned.mjs § main; tools/stamp-verify-owed.mjs's owed green)
const GREEN_WORDS = /stamp-ledger verifies|\[stamp-verify-owed\] behind the mail and nothing else/;
const RED_WORDS = /stamp-ledger verification FAILED/;

/** One verify, run to its end or not: its exit, signal and error kept, and why it is not a verdict when it is not one. */
function verify(repo, registry) {
  const t0 = process.hrtime.bigint();
  const r = spawnSync(process.execPath, [OWED_TOOL, "--repo", repo, ...(registry ? ["--registry", registry] : [])],
    { cwd: repo, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  return { rc: r.status, signal: r.signal ?? null, error: r.error ? String(r.error.code ?? r.error.message) : null, ms: ms(t0), out, incomplete: unfinished(r, out) };
}

/** Why a verify is not a verdict, or null when it is one. */
function unfinished(r, out) {
  if (r.error) return `the verify did not run to its end: ${r.error.code ?? r.error.message}`;
  if (r.signal) return `the verify was killed by ${r.signal}`;
  if (!Number.isInteger(r.status)) return "the verify left no exit status";
  if (r.status === 0) return GREEN_WORDS.test(out) ? null : "exit 0 without the verifier's green words";
  if (r.status === 1) return RED_WORDS.test(out) ? null : "exit 1 without the verifier's FAILED words (its own verifier did not finish)";
  if (r.status === 3) return "exit 3: a pin stop (the town's verifier is not the office's pinned copy), not a verdict";
  if (r.status === 2) return "exit 2: the office could not prepare the check, not a verdict";
  return `exit ${r.status}: not a verdict`;
}

/** The whole pass. Returns the report; the caller prints it and exits with `report.exit`. */
export function dryPass({ town, registry = null }) {
  const before = viewOf(town);
  const dir = mkdtempSync(join(tmpdir(), "pos1166-dry-"));
  try {
    const t0 = process.hrtime.bigint();
    const snap = join(dir, "work");
    try {
      execFileSync("git", ["clone", "--local", "--no-checkout", "--quiet", town, snap], { env: GIT_ENV, stdio: ["ignore", "ignore", "pipe"] });
      execFileSync("git", ["-C", snap, "checkout", "--quiet", "-B", "main", before.head], { env: GIT_ENV, stdio: ["ignore", "ignore", "pipe"] });
    } catch (e) {
      return { exit: 2, error: `the snapshot could not be made: ${String(e.stderr ?? e.message).trim().slice(0, 300)}` };
    }
    const snapshotMs = ms(t0);
    const snapshotKiB = kib(snap);
    const old = verify(town, registry);
    const now = verify(snap, registry);
    const after = viewOf(town);
    const moved = after.head !== before.head || after.tracked.join("\n") !== before.tracked.join("\n");
    const finished = !old.incomplete && !now.incomplete;
    // only two finished verdicts are compared, by their numbers; otherwise there is no verdict to call the same or different
    const sameVerdict = finished ? old.rc === now.rc : null;
    // the outputs name the repo they read; the parity is of everything else
    const sameOutput = old.out.replaceAll(town, "<town>") === now.out.replaceAll(snap, "<town>");
    const side = (v) => ({ rc: v.rc, ms: v.ms, ...(v.signal ? { signal: v.signal } : {}), ...(v.error ? { error: v.error } : {}), ...(v.incomplete ? { incomplete: v.incomplete } : {}) });
    return {
      exit: !finished ? 2 : moved ? 3 : sameVerdict ? 0 : 1,
      ...(finished ? {} : { error: `no verdict to compare: ${[old.incomplete && `the working tree's ${old.incomplete}`, now.incomplete && `the snapshot's ${now.incomplete}`].filter(Boolean).join("; ")}` }),
      head: before.head,
      plan: before.unlanded ? "refused prereq:unlanded" : before.tracked.length ? "refused prereq:clean_clone" : "runs",
      tracked_changes: before.tracked.length, tracked_paths: before.tracked.slice(0, 20),
      unlanded: before.unlanded,
      unseen_by_snapshot: before.unseen.length, unseen_paths: before.unseen.slice(0, 20),
      snapshot_ms: snapshotMs, checkout_kib: snapshotKiB,
      old_view: side(old), snapshot_view: side(now),
      same_verdict: sameVerdict, same_output: sameOutput,
      moved,
      // the verifier's own words whenever they matter: anything not two finished greens, or two outputs that differ
      ...(sameOutput && finished && old.rc === 0 && now.rc === 0 ? {} : { old_output: old.out.slice(-2000), snapshot_output: now.out.slice(-2000) }),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  const a = process.argv.slice(2);
  const arg = (n) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : null; };
  const town = arg("--town");
  if (!town || !existsSync(join(town, ".git"))) {
    console.error("usage: node tools/keep-dry-pass.mjs --town <the town clone> [--registry <registry.json>] [--json]  (read-only; see its header)");
    process.exit(2);
  }
  const r = dryPass({ town: resolve(town), registry: arg("--registry") });
  if (a.includes("--json") || r.head == null) console.log(JSON.stringify(r, null, 2));
  else {
    console.log(`head ${r.head} · the plan ${r.plan} · ${r.tracked_changes} tracked change(s) nobody committed · unlanded record: ${r.unlanded ? "yes" : "no"}`);
    console.log(`unseen by the snapshot (untracked or ignored under ${READS.join(", ")}): ${r.unseen_by_snapshot}${r.unseen_paths.length ? ` — ${r.unseen_paths.join(", ")}` : ""}`);
    console.log(`snapshot: ${r.snapshot_ms} ms; its checkout ${r.checkout_kib} KiB (without .git)`);
    const said = (v) => `exit ${v.rc}${v.signal ? ` (${v.signal})` : ""}${v.error ? ` (${v.error})` : ""}, ${v.ms} ms`;
    console.log(`verify, the working tree (before POS-1166): ${said(r.old_view)} · the snapshot (POS-1166, off the lock): ${said(r.snapshot_view)}`);
    console.log(r.exit === 2 ? `NO VERDICT — ${r.error}` : r.moved ? "MOVED — the clone changed during the pass; run it again"
      : r.same_verdict ? `SAME VERDICT${r.same_output ? ", same output" : ", output differs (below)"}` : "DIFFERENT VERDICT (below)");
    if (r.old_output != null) console.log(`--- the working tree ---\n${r.old_output}\n--- the snapshot ---\n${r.snapshot_output}`);
  }
  process.exit(r.exit);
}
