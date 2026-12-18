// world-pin-reaches.test.mjs — every reach of marks-fold and consent next to the store is held by the World pins (POS-1078).
//
//   node --import ./test/helpers/sparse-guard.mjs --import ./test/helpers/town-pins-env.mjs --import ./test/helpers/world-pins-env.mjs --test test/world-pin-reaches.test.mjs
//
// LAW (POS-994 /b, Darko 2026-11-15, extended to the World's marks-fold and consent by POS-1078 /a, 2026-11-16, "Only the
// store ones"; and /c, 2026-11-30, "Pin it, and the World waits"): "Every place the office runs town code next to a key or
// the store, it runs a reviewed, pinned copy, and a mismatch stops that part by name." Under the at rule (src/world-tool.mjs):
// a commit inside the pins' history runs its own code; a later one runs the pinned copy if its closure is byte-equal; one whose
// closure differs stops by name. Never a changed result.
//
// THE FIXTURE. A World with its own history (the suite clone's own tools/, skeleton and creature law): c0 (the ground) → OLD (an
// older engine: marks-fold one byte different from the pin) → P (the pins' commit: the clone's tools exactly) → C (after P,
// the closure untouched) → then one byte added, after P, to marks-fold.mjs, to geometry.mjs (in both modules' closure) and to
// consent.mjs, each committed and blessed. The office's pins in every child are THIS World's at P (WORLD_PINS_DIR).
// Each state stands main and a new settlement tag at its commit, and test/helpers/world-pin-probe.mjs drives every reach
// once in its own child: row 1 (the blessing, main, the clone's HEAD) and row 2 (the settlement's law_sha, the store's law head).
//
// THE THREE BRANCHES, at every reach: OLD and P run (branch 1: their own code), C runs (branch 2: the pinned copy), and each
// one-byte state stops naming that file (branch 3). The fail-closed reaches (the parcel room's money gate, the creature law)
// answer "off" and log the stop by name. The reaches before POS-1078 loaded the World's own copy and ran on: every branch-3
// row is red on that code (the flip in POS-1078's PR); a pins-only rule (no at rule) reds the OLD rows instead.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";
import { materializeAtRef } from "../src/world-branches.mjs";
import { collectWorld, worldManifest } from "../tools/world-pins.mjs";
import { startStore } from "./helpers/embedded-store.mjs";
import { settlementRig } from "./helpers/settlement-seed.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CLONE = join(ROOT, "world-clone");
const PROBE = join(ROOT, "test", "helpers", "world-pin-probe.mjs");
const LAW = '"a mismatch stops that part by name" (POS-994 /b; POS-1078 /a /c: marks-fold and consent)';
const HAVE = existsSync(join(CLONE, ".git"));

const ENV = { ...process.env, GIT_AUTHOR_NAME: "fixture", GIT_AUTHOR_EMAIL: "fixture@invalid", GIT_COMMITTER_NAME: "fixture", GIT_COMMITTER_EMAIL: "fixture@invalid" };
const git = (dir, args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", env: ENV, stdio: ["ignore", "pipe", "pipe"] }).trim();

// The reaches, by what they load. marks-fold's closure holds consent and geometry, so its reaches stop on all three changes;
// the two that load consent alone run on a marks-fold change (outside consent's closure: a discriminating row).
// printoutVerbs, backfill and verify: Truey's F2/F3 on #1281 (the printout's World verbs, the backfill's proof engine, and the
// snapshot's --verify as the operator runs it, against a store seeded at each state's law).
const MARKS_FOLD = ["storeFold", "forecast", "parcelDial", "sparkPlace", "hydrate", "leave", "settlementFold", "limits", "framer", "printoutVerbs", "backfill", "verify"];
const CONSENT = ["stance", "firstCover"];
const FAIL_CLOSED = ["parcelLaw", "creatures"];   // answer "off" and log the stop by name
const ALL = [...MARKS_FOLD, ...CONSENT, ...FAIL_CLOSED];
const FILES = ["tools/marks-fold.mjs", "tools/geometry.mjs", "tools/consent.mjs"];

const states = {};
before(async () => {
  if (!HAVE) return;
  const base = tempDir("world-pin-reaches-");
  const world = join(base, "world"), pins = join(base, "pins");
  mkdirSync(world, { recursive: true });
  git(world, ["init", "-q", "-b", "main"]);
  git(world, ["config", "core.autocrlf", "false"]);
  const put = (p, bytes) => { mkdirSync(dirname(join(world, p)), { recursive: true }); writeFileSync(join(world, p), bytes); };
  const commit = (m) => { git(world, ["add", "-A"]); git(world, ["commit", "-q", "-m", m]); return git(world, ["rev-parse", "HEAD"]); };
  // c0: the ground (a first commit over WORLD/marks: the hydrate's history gate wants two)
  for (const p of ["WORLD/skeleton.json", "WORLD/marks/let-there-be-light/mark.md"]) put(p, execFileSync("git", ["-C", CLONE, "show", `HEAD:${p}`]));
  commit("the ground");
  // OLD: the clone's own tools, read from git (the suite clone is sparse), with marks-fold one byte different, and the creature law
  const tools = materializeAtRef(CLONE, "HEAD", "tools");
  cpSync(join(tools, "tools"), join(world, "tools"), { recursive: true });
  const lawDir = String(readFileSync(join(world, "tools", "creatures.mjs"), "utf8").match(/CREATURE_LAW_DIR = "([^"]+)"/)?.[1] ?? "");
  assert.ok(lawDir, "the clone's creatures.mjs names its law folder");
  cpSync(join(materializeAtRef(CLONE, "HEAD", lawDir), lawDir), join(world, lawDir), { recursive: true });
  const pristine = Object.fromEntries(FILES.map((p) => [p, readFileSync(join(world, p))]));
  const oneByte = (file) => { for (const p of FILES) writeFileSync(join(world, p), p === file ? Buffer.concat([pristine[p], Buffer.from(" ")]) : pristine[p]); };
  oneByte("tools/marks-fold.mjs");
  const OLD = commit("an older engine");
  // P: the pins' commit; the office's pins are this World's at P
  oneByte(null);
  const P = commit("the pins' commit");
  const files = collectWorld((p) => execFileSync("git", ["-C", world, "show", `${P}:${p}`]));
  for (const [p, { bytes }] of files) { mkdirSync(dirname(join(pins, p)), { recursive: true }); writeFileSync(join(pins, p), bytes); }
  writeFileSync(join(pins, "PINS.json"), JSON.stringify(worldManifest(files, { worldCommit: P, readAt: "2026-11-30T00:00:00Z" })));

  // THE SNAPSHOT'S --verify (world2/tools/world-snapshot.mjs), as the operator runs it: a store seeded with S10/S11 at the state's
  // law (test/helpers/settlement-seed.mjs, world-settlement.test.mjs's rig), the verify a child over this World
  const store = await startStore({ db: "world_pin_reaches" });
  after(() => store.stop?.());
  const rig = store.skip ? null : settlementRig(store);
  const verify = async (sha) => {
    if (!rig) return { outcome: "skipped", why: String(store.skip) };
    await rig.seed({ lawSha: sha });
    const r = spawnSync(process.execPath, [join(ROOT, "world2", "tools", "world-snapshot.mjs"), "--verify", "--window", "501", "--world-repo", world],
      { cwd: ROOT, encoding: "utf8", timeout: 300000, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WORLD2_PG_URL: store.url("office_api"), WORLD_PINS_DIR: pins } });
    const out = `${r.stdout}\n${r.stderr}`;
    const said = out.match(/\[world-tool\] the World's (\S+?)(?=:\s| is not the copy)/)?.[1];
    // past the engine line: the verify prints the derived World's line only after lawEngineAt answered
    return said ? { outcome: `stop:${said}`, logged: said } : { outcome: "ran", status: r.status, derived: /world: derived from the snapshot's sources/.test(out), tail: out.trim().slice(-200) };
  };

  let n = 0;
  const probe = async (label, sha, { afterTag = null } = {}) => {
    git(world, ["checkout", "-q", "-f", "-B", "main", sha]);   // main and the working tree at the state's commit
    n += 1; git(world, ["tag", "-a", `settlement/S${n}`, "-m", `S${n}`, sha]);   // and the newest blessing
    if (afterTag) afterTag(`settlement/S${n}`);
    const r = spawnSync(process.execPath, [PROBE, world], { cwd: ROOT, encoding: "utf8", env: { ...process.env, WORLD_CLONE: world, WORLD_PINS_DIR: pins }, timeout: 400000 });
    const last = String(r.stdout).trim().split("\n").pop();
    try { states[label] = { sha, ...JSON.parse(last) }; } catch { states[label] = { probeFailed: `${r.status} ${String(r.stderr).slice(-600)}` }; }
    git(world, ["checkout", "-q", "-f", "-B", "main", sha]);   // a leave that ran parked the World on its draft branch
    states[label].verify = await verify(sha);
  };
  await probe("OLD", OLD);
  await probe("P", P);
  git(world, ["checkout", "-q", "-f", "-B", "main", P]);
  put("WORLD/notes.md", "after the pin, the closure untouched\n");
  await probe("C", commit("after the pin"));
  for (const file of FILES) {
    git(world, ["checkout", "-q", "-f", "main"]);
    oneByte(file);
    await probe(file, commit(`one byte in ${file}`));
  }
  // THE TAG REPLACE (Truey's R1 on #1281): a later, differing X blessed by an annotated settlement tag, and a replace ref on that
  // TAG OBJECT naming the pin-equal P instead, so that `blessed()` (which peels through refs/replace) answers P for a blessing of X.
  git(world, ["checkout", "-q", "-f", "main"]);
  oneByte("tools/marks-fold.mjs");
  const X = commit("a later, differing engine, blessed");
  await probe("TAG", X, { afterTag: (tag) => {
    const tagObj = git(world, ["rev-parse", tag]);
    const forged = execFileSync("git", ["-C", world, "mktag"], { encoding: "utf8", env: ENV,
      input: `object ${P}\ntype commit\ntag ${tag.split("/").pop()}\ntagger fixture <fixture@invalid> 1764460800 +0000\n\nthe same tag, naming P\n` }).trim();
    git(world, ["replace", tagObj, forged]);
    states.TAG_PRECONDITION = {
      tag, real: git(world, ["-c", "core.useReplaceRefs=false", "rev-parse", `${tag}^{commit}`]),
      throughReplace: git(world, ["for-each-ref", "--format=%(*objectname)", `refs/tags/${tag}`]), X, P,
    };
  } });
});

const skipUnless = (t) => { if (!HAVE) { t.skip("no World clone beside the office"); return true; } return false; };
const ran = (s, r) => s[r]?.outcome === "ran" && s[r]?.logged === undefined;

test("the probe ran every state (and what each reach answered, for the record)", (t) => {
  if (skipUnless(t)) return;
  for (const [label, st] of Object.entries(states)) t.diagnostic(`${label}: ${JSON.stringify(st)}`);
  for (const label of ["OLD", "P", "C", ...FILES, "TAG"]) assert.ok(states[label] && !states[label].probeFailed, `${label}: ${states[label]?.probeFailed}`);
});

for (const [label, branch] of [["OLD", "branch 1: an OLDER engine inside the pins' history runs its own code, though it differs from the pin"], ["P", "branch 1: the pins' own commit runs its own code"], ["C", "branch 2: a later commit, closure byte-equal, runs the pinned copy"]]) {
  test(`AT RULE ${branch}: every reach runs as before, none logs a stop`, (t) => {
    if (skipUnless(t)) return;
    const s = states[label];
    for (const r of ALL) if (s[r]?.outcome !== "skipped") assert.ok(ran(s, r), `${r} at ${label}: ${JSON.stringify(s[r])}`);
    if (s.verify.outcome !== "skipped") assert.equal(s.verify.derived, true, `the verify went past the engine and derived the World: ${JSON.stringify(s.verify)}`);
    assert.equal(s.printoutVerbs.verbs, "function", "the printout got the World's own verbs");
    assert.equal(s.parcelLaw.live, true, "the money gate is live (the arm a stop turns off)");
    assert.ok(s.creatures.afforded > 0, `the creature law reads its afforded actions (${s.creatures.afforded})`);
    assert.equal(s.stance.order, "function", "the stance read gets consent's firstCoverOrder");
    assert.equal(s.firstCover.order, "function", "the served marks' label gets it too");
    assert.ok(s.forecast.marks > 0, "the forecast folded the fixture's marks");
    assert.equal(s.parcelDial.dial, 25, "the parcel dial is the engine's PARCEL_EXTENT_M");
    assert.equal(s.hydrate.gate, null, "the hydrate passed its world-tools gate");
    assert.equal(s.leave.status, 0, "the leave door answered");
    assert.equal(s.wroteUnderPins, false, "nothing was written under the pins");
  });
}

for (const file of FILES) {
  for (const reach of MARKS_FOLD) {
    test(`AT RULE branch 3 (FALSIFIER): one byte in the World's ${file}, after the pin, stops ${reach}, naming ${file}`, (t) => {
      if (skipUnless(t)) return;
      if (states[file][reach]?.outcome === "skipped") return t.skip(`no store here: ${states[file][reach].why}`);
      assert.equal(states[file][reach]?.outcome, `stop:${file}`, `${LAW}: ${reach} answered ${JSON.stringify(states[file][reach])}`);
    });
  }
  for (const reach of FAIL_CLOSED) {
    test(`AT RULE branch 3 (FALSIFIER): one byte in the World's ${file} turns ${reach} off and logs the stop naming ${file}`, (t) => {
      if (skipUnless(t)) return;
      const s = states[file];
      assert.equal(s[reach]?.logged, file, `${LAW}: ${reach} answered ${JSON.stringify(s[reach])}`);
      if (reach === "parcelLaw") assert.equal(s.parcelLaw.live, false, "no room is sold on an unreviewed engine");
      if (reach === "creatures") assert.equal(s.creatures.afforded, null, "every afforded action refused (fail closed)");
    });
  }
  for (const reach of CONSENT) {
    const outside = file === "tools/marks-fold.mjs";
    test(`AT RULE branch 3 (FALSIFIER): ${reach} (consent) ${outside ? "RUNS on a marks-fold change, outside consent's closure" : `stops on ${file}`}`, (t) => {
      if (skipUnless(t)) return;
      const s = states[file];
      if (outside) assert.ok(ran(s, reach), `consent does not import marks-fold: ${JSON.stringify(s[reach])}`);
      else assert.equal(s[reach]?.outcome, `stop:${file}`, `${LAW}: ${reach} answered ${JSON.stringify(s[reach])}`);
    });
  }
  test(`nothing is written under the pins when ${file} differs`, (t) => {
    if (skipUnless(t)) return;
    assert.equal(states[file].wroteUnderPins, false);
  });
}

// ── TRUEY'S R1 ON #1281: A REPLACE REF ON THE BLESSING'S TAG OBJECT ─────────────────────────────────────────────────────────────
// LAW (POS-1078 /c): "a later commit runs the pinned copy when its closure is byte-equal, and stops by name when not". The reaches
// that hand the at rule `blessed().sha` (which peels through refs/replace) must not take a pin-equal P for a blessing of a later,
// differing X: they hold the blessing to its own ref's commit, read with replacements off, and stop naming the blessing.
const BLESSED_REACHES = ["storeFold", "stance", "parcelDial", "sparkPlace", "hydrate"];

test("R1 precondition: the replace ref on the blessing's TAG object is live (through refs/replace it peels to P; the tag itself names X)", (t) => {
  if (skipUnless(t)) return;
  const pre = states.TAG_PRECONDITION;
  assert.equal(pre.real, pre.X, "with replacements off, the tag names X");
  assert.equal(pre.throughReplace, pre.P, "through refs/replace (what blessed() reads), it names P, the pins' commit");
});

for (const reach of BLESSED_REACHES) {
  test(`R1 (FALSIFIER): a replace ref on the blessing's TAG object stops ${reach}, naming the blessing, never running P as it`, (t) => {
    if (skipUnless(t)) return;
    const s = states.TAG;
    assert.equal(s[reach]?.outcome, `stop:refs/tags/${states.TAG_PRECONDITION.tag}`, `${LAW}: ${reach} answered ${JSON.stringify(s[reach])}`);
  });
}

test("R1 (FALSIFIER): a replace ref on the blessing's TAG object turns the money gate off (no room sold on a blessing it cannot hold) and logs the blessing", (t) => {
  if (skipUnless(t)) return;
  const s = states.TAG;
  assert.equal(s.parcelLaw?.live, false, JSON.stringify(s.parcelLaw));
  assert.equal(s.parcelLaw?.logged, `refs/tags/${states.TAG_PRECONDITION.tag}`, JSON.stringify(s.parcelLaw));
});
