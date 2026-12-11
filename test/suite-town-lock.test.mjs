// suite-town-lock.test.mjs — EVERY SUITE FILE RUNS ON A TOWN LOCK OF ITS OWN (POS-1468).
//
// LAW (POS-1468, as filed): "find why that test meets a busy pen … Make it deterministic." Done when: "the test passes
// under its shard's real concurrency, with a control that shows the fix holds (it fails before the fix when the pen is
// held, and passes after)."
//
// THE CAUSE, MEASURED. A census of every flock in CI run 48674692068 (POS-1468's PR): a shard runs four files at once in
// ONE checkout; 45 files took a flock, and 30 of them took the checkout's one town.lock (src/town-lock.mjs §
// townLockPath, with TOWN_LOCK unset).
// dev-rehearsal-local holds it exclusively for 30 to 42 s at a time (its stamp-mint and stamp-verify jobs, under flock
// -w 300), so a sibling's write that asked during one of those holds waited out flock -w 30 and came back LOCK_BUSY: "the
// office pen is busy — other writes hold the town lock" (wld74-reader-boundary and world-journal, 9 December).
//
// THE CURE IS THE SHARD'S. .github/scripts/suite-shard.mjs runs every file with a TOWN_LOCK of its own
// (suite-lib.mjs § fileTownLock), so no file has to remember to name one. The office's own lock is untouched.
//
//   1 (any platform)       fileTownLock gives every suite file its own lock, and none is the checkout's.
//   2 (in a CI shard only) this very file runs on the lock its shard named for it: the wiring, read where it runs.
//   3 (linux, with flock)  while one file holds its lock, another file's write goes through; and the control, the two
//                          files on ONE lock (the shape before the fix), is refused in production's own words.

import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { fileTownLock, listTestFiles } from "../.github/scripts/suite-lib.mjs";
import { LOCK_BUSY, townLockPath, useFlock, withTownLockHeld } from "../src/town-lock.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const THIS_FILE = "test/suite-town-lock.test.mjs";

/** Run `fn` with TOWN_LOCK set to `value` (undefined: unset), putting back what was there on every path out. */
function withTownLockEnv(value, fn) {
  const had = Object.hasOwn(process.env, "TOWN_LOCK");
  const was = process.env.TOWN_LOCK;
  if (value === undefined) delete process.env.TOWN_LOCK; else process.env.TOWN_LOCK = value;
  const restore = () => { if (had) process.env.TOWN_LOCK = was; else delete process.env.TOWN_LOCK; };
  let r;
  try { r = fn(); } catch (e) { restore(); throw e; }
  if (r && typeof r.then === "function") return r.finally(restore);
  restore();
  return r;
}

// The lock every file shared before the fix: the office's own default, read from the office, not retyped.
const CHECKOUT_LOCK = withTownLockEnv(undefined, () => townLockPath());

test("1 · every suite file gets a town lock of its own from fileTownLock, and none is the checkout's town.lock", () => {
  assert.equal(CHECKOUT_LOCK, join(ROOT, "town.lock"), "the office's default (TOWN_LOCK unset) is the checkout's town.lock");
  const dir = join(tmpdir(), "office-suite-locks-x");
  const files = listTestFiles(ROOT);
  assert.ok(files.length > 100 && files.includes(THIS_FILE), `the suite's files are listed (${files.length}), this one among them`);
  const locks = files.map((f) => fileTownLock(dir, f));
  assert.equal(new Set(locks).size, files.length,
    `POS-1468: "Make it deterministic": ${files.length} files, ${new Set(locks).size} distinct locks; two files sharing one is the contention`);
  for (const l of locks) {
    assert.equal(dirname(l), dir, `${l} lives in the shard's own lock folder`);
    assert.notEqual(l, CHECKOUT_LOCK, "no file runs on the checkout's town.lock");
    assert.match(basename(l), /\.town\.lock$/, "it is still named as a town lock (letter-amend.test.mjs reads the held lock's name)");
  }
  // the same file asks again (its one flaky retry): the same lock; a Windows-separated path names the same file
  assert.equal(fileTownLock(dir, "test/wld74-reader-boundary.test.mjs"), fileTownLock(dir, "test/wld74-reader-boundary.test.mjs"));
  assert.equal(fileTownLock(dir, "test\\wld74-reader-boundary.test.mjs"), fileTownLock(dir, "test/wld74-reader-boundary.test.mjs"));
});

// suite-shard.mjs names each file's sparse-misses file <out>/sparse/<file>.txt; sparse-guard's own root name is
// <tmp>/sparse-misses-<pid>.txt. Only the first shape means this process is a file the shard ran.
const IN_SHARD = /[\\/]sparse[\\/][^\\/]+\.txt$/.test(process.env.POSTMARK_SPARSE_MISSES ?? "");

test("2 · in a CI shard, this file runs on the lock the shard named for it, not the checkout's",
  { skip: IN_SHARD ? false : "runs only under .github/scripts/suite-shard.mjs (CI), which is what names a file's lock" }, () => {
    const lock = process.env.TOWN_LOCK;
    assert.ok(lock, "the shard set TOWN_LOCK for this file");
    assert.equal(townLockPath(), lock, "the office's pen reads it");
    assert.equal(lock, fileTownLock(dirname(lock), THIS_FILE), "it is fileTownLock's name for THIS file");
    assert.notEqual(lock, CHECKOUT_LOCK, `POS-1468: not the checkout's town.lock (${CHECKOUT_LOCK}), which every sibling shared`);
  });

// ── 3 · the pen, held ───────────────────────────────────────────────────────

const FLOCK = useFlock();

/** Another file's long hold: an exclusive flock on `lock`, held until the returned release() (dev-rehearsal's crossing jobs). */
async function holdLock(lock) {
  const child = spawn("/usr/bin/flock", ["-x", lock, "cat"], { stdio: ["pipe", "ignore", "ignore"] });
  const release = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const gone = once(child, "exit");
    child.stdin.end();
    await gone;
  };
  const held = () => spawnSync("/usr/bin/flock", ["-n", lock, "true"]).status === 1;
  for (let i = 0; i < 200 && !held(); i++) await sleep(25);
  if (!held()) { await release(); throw new Error(`the holder never took ${lock}`); }
  return { release, held };
}

/** This file's write through the office's own held-lock section, on `lock`, with a short wait: what it wrote, or its refusal's words. */
const writeOn = (lock) => withTownLockEnv(lock, () =>
  withTownLockHeld(async () => "written", { shared: false, waitSec: 2 }).catch((e) => e.defect ?? e.message));

test("3 · while a sibling file holds ITS lock, this file's write goes through; the control, both on ONE lock, is refused as LOCK_BUSY",
  { skip: FLOCK ? false : "needs /usr/bin/flock (linux): off linux the office takes no lock at all (src/town-lock.mjs § useFlock)" }, async () => {
    const dir = tempDir("pos1468-locks-");
    const rehearsal = fileTownLock(dir, "test/dev-rehearsal-local.test.mjs");
    const reader = fileTownLock(dir, "test/wld74-reader-boundary.test.mjs");

    // after the fix: each file on its own lock
    const h = await holdLock(rehearsal);
    try {
      assert.equal(await writeOn(reader), "written",
        `POS-1468: "it fails before the fix when the pen is held, and passes after": the sibling holds ${basename(rehearsal)}, this file writes on ${basename(reader)}`);
      assert.ok(h.held(), "the sibling still held its lock all through the write");

      // the control, before the fix: the two files on ONE lock, as both were on the checkout's town.lock
      assert.equal(await writeOn(rehearsal), LOCK_BUSY.defect,
        `POS-1468: the same write, on the lock the sibling holds, is refused in production's words: "${LOCK_BUSY.defect}"`);
    } finally { await h.release(); }

    // and once the sibling lets go, the shared lock is free again: the refusal above was the hold, nothing else
    assert.equal(await writeOn(rehearsal), "written", "with no holder, the same lock takes the write");
  });
