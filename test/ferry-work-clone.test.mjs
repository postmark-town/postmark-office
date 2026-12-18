// ferry-work-clone.test.mjs — the crossing's working clone, made where the unit makes it (POS-1529).
//
// LAW (POS-1320, the crossing's own header, deploy/ferry-crossing.sh): "OFF THE LOCK (the plan): a working clone of exactly that
// commit, in SNAP, never the shared clone."
// POS-1529's ask (Jetto, 11 December 2026): "make the working clone without hard links, with a falsifier that would have caught
// it (the clone made across a mount boundary …)".
//
// Why the suite missed it: the unit runs with PrivateTmp=yes, so SNAP (`mktemp -d /tmp/postmark-ferry.XXXXXX`) is on another mount
// than the town clone under /srv/postmark-office. A hard link cannot cross a mount (link(2): EXDEV, even onto the same filesystem
// mounted twice), and an explicit `git clone --local` dies there instead of copying. Every other test of the crossing makes its
// scratch and its town clone under one tmpdir, one mount, where the hard link works. So each case here lifts work_at() whole from
// the shipped script and runs it with its scratch across a boundary, beside a control that shows the boundary refuses a hard link:
//   1. another filesystem (/dev/shm beside tmpdir), as clone-sparse.test.mjs measures CI's runners to have;
//   2. the same filesystem bind-mounted elsewhere, inside an unprivileged user and mount namespace: PrivateTmp's own shape. A
//      machine that refuses such namespaces skips it by name;
//   3. one filesystem, every machine with a shell: the clone copies every object and stands alone, so nothing the town clone does
//      while the plan runs off the lock (a landing, a repack, a gc) can take an object from under it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { removeTempDirSync, tempDir } from "./helpers/temp-dir.mjs";

const OFFICE = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(OFFICE, "deploy", "ferry-crossing.sh");

const works = (shell) => spawnSync(shell, ["-c", "true"], { stdio: "ignore" }).status === 0;
const SH = works("dash") ? "dash" : works("sh") ? "sh" : null;
const skip = SH ? false : "no POSIX shell on this machine";
const fwd = (p) => p.replace(/\\/g, "/");

const git = (cwd, ...args) => execFileSync("git", ["-c", "core.autocrlf=false", "-c", "user.name=ferry-test", "-c", "user.email=ferry-test@example.invalid", "-C", cwd, ...args],
  { encoding: "utf8", windowsHide: true }).trim();

/** work_at, lifted whole from the shipped crossing: its `work_at() {` line to the first line that is only `}`. */
function liftedWorkAt() {
  const text = readFileSync(SCRIPT, "utf8").replace(/\r\n/g, "\n");
  const m = text.match(/^work_at\(\) \{\n[\s\S]*?\n\}\n/m);
  assert.ok(m, "deploy/ferry-crossing.sh has no work_at() { … } block to lift");
  assert.match(m[0], /\bgit clone\b/, "the lifted work_at makes no clone");
  // the plan's clone is still made by this function, so running it is running the crossing's own line
  assert.match(text, /^\s*work_at "\$base_head" \|\|/m, "the crossing no longer makes its plan's clone with work_at");
  return m[0];
}

/** A town clone of its own: a first commit (the one the snapshot names), packed, then a second, loose, beside the pack. */
function townRepo() {
  const root = tempDir("postmark-ferry-town-");
  const dir = join(root, "town");
  mkdirSync(join(dir, "WHITE_PAGES"), { recursive: true });
  git(root, "init", "-q", "-b", "main", "town");
  writeFileSync(join(dir, "WHITE_PAGES", "stamp-ledger.md"), "# the ledger\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "one");
  const first = git(dir, "rev-parse", "HEAD");
  git(dir, "gc", "-q");
  writeFileSync(join(dir, "WHITE_PAGES", "stamp-ledger.md"), "# the ledger\nline two\n");
  git(dir, "commit", "-qam", "two");
  return { root, dir, first };
}

/** The env work_at reads, as the crossing sets it: TOWN_CLONE from the unit, SNAP its scratch, WORK the plan's clone in it. */
const crossingEnv = ({ town, snap }) => ({ ...process.env, TOWN_CLONE: fwd(town), SNAP: fwd(snap), WORK: `${fwd(snap)}/work` });

/** Run the lifted work_at for `sha`, as the crossing calls it. */
const runWorkAt = (fn, where, sha) => spawnSync(SH, ["-c", `${fn}work_at "$1"`, "work_at", sha], { env: crossingEnv(where), encoding: "utf8", windowsHide: true, timeout: 60000 });

function assertMadeAt(work, sha) {
  assert.equal(git(work, "rev-parse", "HEAD"), sha, "the working clone is not at the commit the snapshot names");
  assert.equal(git(work, "symbolic-ref", "--short", "HEAD"), "main");
}

// ── 1. another filesystem ───────────────────────────────────────────────────
const SHM = "/dev/shm";
const otherFilesystem = (() => { try { return statSync(SHM).dev !== statSync(tmpdir()).dev; } catch { return false; } })();

test("POS-1529: across a mount boundary (another filesystem) the crossing's working clone is made, where a hard-linking clone dies",
  { skip: skip || (otherFilesystem ? false : `no second filesystem (${SHM}) beside ${tmpdir()}`) }, () => {
    const fn = liftedWorkAt();
    const town = townRepo();
    const snap = mkdtempSync(join(SHM, "postmark-ferry-"));
    try {
      // the control: the boundary is real. The clone the crossing shipped with dies here, with the box's own words
      const control = spawnSync("git", ["clone", "--local", "--no-checkout", "--quiet", town.dir, join(snap, "control")], { encoding: "utf8" });
      assert.notEqual(control.status, 0, "a hard-linking clone crossed this boundary: it asks nothing");
      assert.match(control.stderr, /Invalid cross-device link/);
      const r = runWorkAt(fn, { town: town.dir, snap }, town.first);
      assert.equal(r.status, 0, `POS-1529: "make the working clone without hard links": work_at refused across the boundary: ${r.stderr}`);
      assertMadeAt(join(snap, "work"), town.first);
    } finally { removeTempDirSync(snap); }
  });

// ── 2. PrivateTmp's own shape: the same filesystem, bind-mounted ─────────────
const userNamespaces = process.platform === "linux" && spawnSync("unshare", ["-Urm", "true"], { stdio: "ignore" }).status === 0;

test("POS-1529: across a bind mount of the same filesystem (PrivateTmp's shape) the crossing's working clone is made, where a hard-linking clone dies",
  { skip: skip || (userNamespaces ? false : "this machine refuses an unprivileged user and mount namespace (unshare -Urm)") }, (t) => {
    const fn = liftedWorkAt();
    const town = townRepo();
    const scratch = tempDir("postmark-ferry-bind-");
    const priv = join(scratch, "private");   // the unit's /tmp, as systemd makes it: a folder on the same filesystem…
    const mnt = join(scratch, "tmp");        // …bound over another path, so it is another mount
    mkdirSync(priv); mkdirSync(mnt);
    const err = join(scratch, "control.err");
    const inside = [
      `mount --bind "$PRIV" "$SNAP" || { echo BIND-REFUSED; exit 0; }`,
      `if git clone --local --no-checkout --quiet "$TOWN_CLONE" "$SNAP/control" 2>"$ERRF"; then echo CONTROL=0; else echo CONTROL=1; fi`,
      `${fn}work_at "$1"; echo "WORK=$?"`,
    ].join("\n");
    const r = spawnSync("unshare", ["-Urm", SH, "-c", inside, "inside", town.first],
      { env: { ...crossingEnv({ town: town.dir, snap: mnt }), PRIV: priv, ERRF: err }, encoding: "utf8", timeout: 60000 });
    if (r.stdout.includes("BIND-REFUSED")) { t.skip("the namespace refused a bind mount"); return; }
    // the control: inside the namespace the bound path is another mount, and a hard link refuses it
    assert.match(r.stdout, /^CONTROL=1$/m, `a hard-linking clone crossed the bind mount: it asks nothing (${r.stdout}${r.stderr})`);
    assert.match(readFileSync(err, "utf8"), /Invalid cross-device link/);
    assert.match(r.stdout, /^WORK=0$/m, `POS-1529: "make the working clone without hard links": work_at refused across the bind mount: ${r.stderr}`);
    // what work_at wrote through the bind is in the bound folder itself
    assertMadeAt(join(priv, "work"), town.first);
  });

// ── 3. one filesystem: a copy that stands alone ──────────────────────────────
function filesUnder(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? filesUnder(join(dir, e.name)) : [join(dir, e.name)]);
}

test("POS-1529: the crossing's working clone copies every object (none hard-linked to the town clone's), borrows no store, and still reads its commit with the town clone's objects gone",
  { skip }, () => {
    const fn = liftedWorkAt();
    const town = townRepo();
    const snap = tempDir("postmark-ferry-");
    const r = runWorkAt(fn, { town: town.dir, snap }, town.first);
    assert.equal(r.status, 0, `work_at refused: ${r.stderr}`);
    const work = join(snap, "work");
    assertMadeAt(work, town.first);
    assert.equal(existsSync(join(work, ".git", "objects", "info", "alternates")), false, "the working clone borrows the town clone's object store (alternates)");
    const objects = filesUnder(join(work, ".git", "objects"));
    assert.ok(objects.some((f) => f.endsWith(".pack")) && objects.length > 2, `the fixture's pack and loose objects did not reach the working clone: ${objects.length} files`);
    assert.deepEqual(objects.filter((f) => statSync(f).nlink > 1).map((f) => f.slice(work.length)), [],
      `POS-1529: "make the working clone without hard links": these objects are hard-linked to the town clone's`);
    // the town clone's objects go (a repack, a gc, a clone moved): the plan's clone still holds its whole commit
    renameSync(town.dir, `${town.dir}.gone`);
    assert.equal(git(work, "cat-file", "-t", town.first), "commit");
    assert.equal(spawnSync("git", ["-C", work, "rev-list", "--objects", town.first], { stdio: "ignore" }).status, 0,
      "the working clone cannot read its own commit's objects once the town clone's are gone");
  });
