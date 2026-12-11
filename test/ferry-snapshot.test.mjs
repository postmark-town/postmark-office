// ferry-snapshot.test.mjs — POS-1320: the crossing's verify input, and the sandbox's snapshot job (Wright's settlement on
// POS-1320, 2026-12-08 03:25Z).
//
//   node --test test/ferry-snapshot.test.mjs
//
// Conditions 1 and 3 ("made … from the committed record only, and it names the commit"; "the smallest input that lets both
// verifies run, and nothing else from the clone") are held on tools/ferry-snapshot.mjs § makeSnapshot, over a town that also
// holds what must never be copied: the mail, the tools the verifier does not run, an env-like file, the working tree's changes.
//
// Condition 5 ("a test proves the verifier cannot read the Office's environment or reach the network when given a snapshot") runs
// the real serve of tools/town-tool-sandbox.mjs on a snapshot. Serve is started with decoy secrets in its own environment, and the
// verifier it runs is a stub (pinned, as the box's is) that reports what it can see and tries a TCP connection to a listener this
// test holds open:
//   · the environment: the verifier sees PATH, HOME and TOWN_TZ, never the decoys serve was started with;
//   · the network: on the box it is the unit's PrivateNetwork=yes, IPAddressDeny=any and RestrictAddressFamilies=AF_UNIX, pinned
//     as text in test/town-tool-sandbox.test.mjs, proved on the box for POS-994, and the same for the snapshot job. Here the same
//     serve runs in a network namespace of its own (unshare -rn, the mechanism PrivateNetwork= uses), and the connection the
//     control run makes is refused. Where unprivileged namespaces are not allowed, that probe skips by name; the control and the
//     environment proof still run.
// And condition 2's client half: the snapshot job may change nothing in the snapshot, and the owed tolerance reads the
// sandbox's answer through the pure classifier, where a pin stop is never a pass.
//
// THE CAN-FAIL FLIPS: add a path to INPUT_FILES, or widen a pattern (the exact-path test goes red); make makeSnapshot read the
// working tree (the committed-only test goes red); have serve pass its own environment to the tool (the environment test goes
// red); let checkRequest serve the clone to verify-snapshot, or the snapshot to a clone job (the request test goes red); drop
// the snapshot's digest check in runTool (the client test goes red).

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";
import { pinnedTown, pinTown } from "./helpers/pinned-town.mjs";
import { DECOY_ENV, startSnapshotSocket, stopToolSockets } from "./helpers/town-tool-socket.mjs";
import { makeSnapshot, verifierClosure } from "../tools/ferry-snapshot.mjs";
import { checkRequest } from "../tools/town-tool-sandbox.mjs";
import { snapshotVerifies } from "../tools/ballot-pass-run.mjs";
import { readPins } from "../src/town-tool.mjs";

const OFFICE = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = join(OFFICE, "tools", "town-tool-sandbox.mjs");
const scratch = tempDir("postmark-ferry-snapshot-");
after(() => { stopToolSockets(); try { rmSync(scratch, { recursive: true, force: true, maxRetries: 5 }); } catch { /* litter */ } });

const GIT_ENV = {
  GIT_AUTHOR_NAME: "fixture", GIT_AUTHOR_EMAIL: "fixture@postmark.invalid",
  GIT_COMMITTER_NAME: "fixture", GIT_COMMITTER_EMAIL: "fixture@postmark.invalid",
};
const git = (repo, ...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", env: { ...process.env, ...GIT_ENV } }).trim();
let seq = 0;
const fresh = (name) => join(scratch, `${name}-${++seq}`);
function write(root, files) {
  for (const [p, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), body);
  }
}
function commitAll(repo, message) {
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", message);
  return git(repo, "rev-parse", "HEAD");
}
/** Every file and folder under `root`, root-relative, folders with a trailing slash. */
function walk(root, rel = "") {
  const out = [];
  for (const name of readdirSync(join(root, rel)).sort()) {
    const p = rel ? `${rel}/${name}` : name;
    if (statSync(join(root, p)).isDirectory()) out.push(`${p}/`, ...walk(root, p));
    else out.push(p);
  }
  return out;
}

// What the verifier reads (measured, POS-1320), and what a town holds that it must never be given.
const INPUTS = {
  "WHITE_PAGES/stamp-ledger.md": "# stamp-ledger\n- committed row\n",
  "WHITE_PAGES/mail-ledger.md": "# mail-ledger\n",
  "WHITE_PAGES/ballot-tree-1.json": "{}\n",
  "WHITE_PAGES/pot-commons.json": "{}\n",
  "WHITE_PAGES/alice/ADDRESS.md": "# alice\n",
  "tools/github-ids.json": "{}\n",
  "tools/households.json": "{}\n",
  "ECONOMY-DIALS.json": "{}\n",
};
const NEVER = {
  "WHITE_PAGES/alice/2026-12-01-to-bob.md": "a letter\n",
  "WHITE_PAGES/bob/2026-12-01-from-alice.md": "a letter\n",
  "WHITE_PAGES/receipts/2026-12-01.json": "{}\n",
  "WHITE_PAGES/stamp-ledger.md.bak": "an old ledger\n",
  "TOWN_BULLETIN/quests.md": "quests\n",
  "PROJECTS/the-town-seal/seal.json": "{}\n",
  "tools/ferry.mjs": "// the town's ferry\n",
  "tools/ballot-other.json": "{}\n",
  "office.env": "GH_TOKEN=decoy-not-a-token\n",
};

/** A git town holding the office's pinned files (the verifier's real closure), INPUTS and NEVER. */
function town() {
  const repo = fresh("town");
  mkdirSync(repo, { recursive: true });
  pinnedTown(repo);
  write(repo, { ...INPUTS, ...NEVER });
  git(repo, "init", "-q");
  commitAll(repo, "town");
  return repo;
}

// ── conditions 1 and 3: the input, exactly ───────────────────────────────────

test("the snapshot is exactly the verifier's inputs and its pinned closure, and nothing else from the clone", () => {
  const repo = town();
  const dest = join(fresh("snap"), "tree");
  const closure = verifierClosure();
  assert.ok(closure.includes("tools/stamp-verify.mjs") && closure.includes("tools/stamp-pubkey.pem"), `the closure: ${closure.join(", ")}`);
  assert.ok(closure.every((p) => p.startsWith("tools/")), "the verifier's closure is town code and its key, nothing of the mail");
  const s = makeSnapshot({ clone: repo, commit: "HEAD", dest });
  const files = walk(dest).filter((p) => !p.endsWith("/"));
  assert.deepEqual(files, [...Object.keys(INPUTS), ...closure].sort(), "the exact paths: the measured inputs and the closure");
  assert.equal(s.files, files.length);
  // the rooms the verifier lists, each empty but for its ADDRESS.md; the receipts are a folder of nothing
  for (const dir of ["WHITE_PAGES/alice/", "WHITE_PAGES/bob/", "WHITE_PAGES/receipts/"]) assert.ok(walk(dest).includes(dir), `${dir} is listed`);
  assert.deepEqual(readdirSync(join(dest, "WHITE_PAGES/alice")), ["ADDRESS.md"]);
  assert.deepEqual(readdirSync(join(dest, "WHITE_PAGES/bob")), []);
  assert.deepEqual(readdirSync(join(dest, "WHITE_PAGES/receipts")), []);
  for (const p of Object.keys(NEVER)) assert.equal(existsSync(join(dest, p)), false, `${p} is not in the snapshot`);
  assert.equal(existsSync(join(dest, ".git")), false, "no git: nothing to run a hook from, nothing of history");
});

test("the snapshot is the NAMED commit's bytes, never the working tree's, and it names that commit", () => {
  const repo = town();
  const first = git(repo, "rev-parse", "HEAD");
  appendFileSync(join(repo, "WHITE_PAGES/stamp-ledger.md"), "- the second commit's row\n");
  const second = commitAll(repo, "a later row");
  // the working tree moves on: an uncommitted row, an untracked pot
  appendFileSync(join(repo, "WHITE_PAGES/stamp-ledger.md"), "- an uncommitted row\n");
  write(repo, { "WHITE_PAGES/pot-untracked.json": "{}\n" });
  const dest = join(fresh("snap"), "tree");
  assert.equal(makeSnapshot({ clone: repo, commit: second, dest }).commit, second);
  assert.equal(readFileSync(join(dest, "WHITE_PAGES/stamp-ledger.md"), "utf8"), git(repo, "show", `${second}:WHITE_PAGES/stamp-ledger.md`) + "\n");
  assert.equal(existsSync(join(dest, "WHITE_PAGES/pot-untracked.json")), false, "nothing untracked");
  assert.equal(readFileSync(join(dirname(dest), "commit"), "utf8"), `${second}\n`, "it names the commit it was taken at");
  // and an older commit is that commit's, not HEAD's
  makeSnapshot({ clone: repo, commit: first, dest });
  assert.doesNotMatch(readFileSync(join(dest, "WHITE_PAGES/stamp-ledger.md"), "utf8"), /second commit/);
  assert.equal(readFileSync(join(dirname(dest), "commit"), "utf8"), `${first}\n`);
});

// #1363: a selected path the commit holds as a SYMLINK is refused before anything is unpacked, so neither the unpack nor the overlay
// of the plan's ledger can write or read through it. Bounded input validation of the snapshot's own paths: a link elsewhere in the
// clone is simply not selected. THE CAN-FAIL FLIP: drop the mode check in makeSnapshot (the decoy is written through, or the cut
// goes on).
test("a committed symlink at a selected path refuses the cut before anything is unpacked; the decoy outside stays untouched", () => {
  for (const at of ["WHITE_PAGES/stamp-ledger.md", "WHITE_PAGES/pot-commons.json", "WHITE_PAGES/alice/ADDRESS.md", "tools/households.json"]) {
    const repo = town();
    const decoy = join(fresh("decoy"), "outside.md");
    write(dirname(decoy), { "outside.md": "the decoy, outside the snapshot\n" });
    rmSync(join(repo, at));
    symlinkSync(decoy, join(repo, at));
    commitAll(repo, `${at} is a link`);
    assert.equal(git(repo, "ls-tree", "HEAD", at).split(" ")[0], "120000", "the commit holds it as a link");
    const dest = join(fresh("snap"), "tree");
    assert.throws(() => makeSnapshot({ clone: repo, commit: "HEAD", dest }), new RegExp(`${at.replace(/[.]/g, "\\.")} \\(mode 120000\\)`), at);
    assert.equal(existsSync(dest), false, `${at}: nothing unpacked`);
    assert.equal(existsSync(join(dirname(dest), "commit")), false, `${at}: and nothing named`);
    assert.equal(readFileSync(decoy, "utf8"), "the decoy, outside the snapshot\n", `${at}: the decoy is untouched`);
  }
  // a link the verifier never reads is not selected: the cut goes on without it
  const repo = town();
  symlinkSync("/etc/passwd", join(repo, "WHITE_PAGES/alice/elsewhere.md"));
  commitAll(repo, "a link in a room");
  const dest = join(fresh("snap"), "tree");
  makeSnapshot({ clone: repo, commit: "HEAD", dest });
  assert.equal(existsSync(join(dest, "WHITE_PAGES/alice/elsewhere.md")), false);
});

test("a commit the pinned verifier could not run from leaves no snapshot and no name", () => {
  const repo = fresh("bare-town");
  mkdirSync(repo, { recursive: true });
  write(repo, INPUTS);
  git(repo, "init", "-q");
  commitAll(repo, "no tools");
  const dest = join(fresh("snap"), "tree");
  assert.throws(() => makeSnapshot({ clone: repo, commit: "HEAD", dest }), /could not run/);
  assert.equal(existsSync(dest), false);
  assert.equal(existsSync(join(dirname(dest), "commit")), false);
});

// ── the request: the snapshot and the clone are not interchangeable ─────────

test("checkRequest serves the snapshot to verify-snapshot alone, and the clone to the clone jobs alone", () => {
  const own = "/srv/postmark-office/town-clone", snap = "/srv/postmark-office/crossing-snapshot/tree";
  assert.deepEqual(checkRequest({ tool: "verify-snapshot", clone: snap }, own, snap), { tool: "verify-snapshot", env: {} });
  assert.deepEqual(checkRequest({ tool: "verify-snapshot", clone: snap, env: { TOWN_TZ: "Europe/London" } }, own, snap).env, { TOWN_TZ: "Europe/London" });
  assert.throws(() => checkRequest({ tool: "verify-snapshot", clone: own }, own, snap), /serves the snapshot at/, "never the live clone");
  assert.throws(() => checkRequest({ tool: "verify-snapshot", clone: "/tmp/elsewhere" }, own, snap), /serves the snapshot at/);
  assert.throws(() => checkRequest({ tool: "verify-snapshot", clone: snap }, own, null), /holds no crossing snapshot/);
  for (const tool of ["ferry", "verify", "quests"]) {
    assert.throws(() => checkRequest({ tool, clone: snap }, own, snap), /serves the clone at/, `${tool} is never served the snapshot`);
  }
  assert.throws(() => checkRequest({ tool: "verify-snapshot", clone: snap, env: { GH_TOKEN: "x" } }, own, snap), /not passed/);
  // #1363 F1, the two profiles: the snapshot profile holds no clone and serves no clone job; the clone profile holds no snapshot
  assert.deepEqual(checkRequest({ tool: "verify-snapshot", clone: snap }, null, snap), { tool: "verify-snapshot", env: {} });
  for (const tool of ["ferry", "verify", "quests"]) {
    for (const clone of [own, snap]) assert.throws(() => checkRequest({ tool, clone }, null, snap), /serves no clone/, `the snapshot profile never runs ${tool}`);
  }
  assert.throws(() => checkRequest({ tool: "verify-snapshot", clone: snap }, own, null), /holds no crossing snapshot/, "the clone profile never runs the snapshot job");
});

// ── condition 5: the verifier, given a snapshot, sees no office env and reaches no network ─

const posix = process.platform === "win32" ? "serve reads its socket by file descriptor, POSIX only" : false;
const userns = spawnSync("unshare", ["-rn", "true"], { stdio: "ignore" }).status === 0;
const nons = posix || (userns ? false : "this host allows no unprivileged network namespace (unshare -rn), so the live network probe cannot run here; the unit's lines are pinned in test/town-tool-sandbox.test.mjs");

// The pinned runner imports the pinned verifier's library; the stub's top level reports and probes first.
const VERIFY_LIB = `export function verifyStampLedger() { return { ok: true, lines: 1, minted: 0, notes: [] }; }\n`;
const PROBE = (port) => `import { connect } from "node:net";
import { existsSync } from "node:fs";
const net = await new Promise((ok) => {
  const s = connect({ host: "127.0.0.1", port: ${port} });
  const done = (v) => { s.destroy(); ok(v); };
  s.on("connect", () => done("connected"));
  s.on("error", (e) => done("refused " + e.code));
  setTimeout(() => done("timeout"), 5000);
});
console.log(JSON.stringify({ argv: process.argv.slice(2), env: Object.keys(process.env).sort(), tz: process.env.TOWN_TZ ?? null, cwd: process.cwd(),
  sees: ["office.env", "WHITE_PAGES/alice/2026-12-01-to-bob.md", ".git"].filter((p) => existsSync(p)), net }));
`;

/** A town whose verifier is the probe, pinned beside it; its snapshot; and the listener the probe dials. */
async function probeTown() {
  const listener = createServer((c) => c.destroy());
  await new Promise((r) => listener.listen(0, "127.0.0.1", r));
  after(() => listener.close());
  const repo = fresh("probe-town");
  mkdirSync(repo, { recursive: true });
  // the runner reads the key pinned with the verifier (src/stamp-verify-pinned.mjs), so the stub town carries one
  write(repo, { ...INPUTS, ...NEVER, "tools/stamp-verify.mjs": PROBE(listener.address().port) + VERIFY_LIB, "tools/stamp-pubkey.pem": "a stub public key\n" });
  git(repo, "init", "-q");
  commitAll(repo, "probe town");
  const pinsDir = pinTown(repo);
  const dest = join(fresh("snap"), "tree");
  makeSnapshot({ clone: repo, commit: "HEAD", dest, pins: readPins(pinsDir) });
  return { repo: realpathSync(repo), snap: realpathSync(dest), pinsDir };
}

/**
 * The real serve, started with the decoys; `wrap` runs it in a namespace. The snapshot profile by default, as
 * postmark-town-verify-snapshot@.service starts it (`serve --snapshot <tree>`, no clone named: #1363 F1); `profile: "clone"` is
 * postmark-town-tool@.service's (`serve --clone <clone>`).
 */
function serveOnce({ repo, snap, pinsDir }, request, { wrap = [], profile = "snapshot" } = {}) {
  return new Promise((resolve, reject) => {
    const argv = [process.execPath, TOOL, "serve", ...(profile === "clone" ? ["--clone", repo] : ["--snapshot", snap])];
    const [cmd, ...args] = [...wrap, ...argv];
    const child = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"], env: { ...DECOY_ENV, TOWN_PINS_DIR: pinsDir } });
    let out = "", err = "";
    child.stdout.on("data", (c) => { out += c; });
    child.stderr.on("data", (c) => { err += c; });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, answer: out ? JSON.parse(out) : null, err }));
    child.stdin.end(JSON.stringify(request));
  });
}
const said = (r) => JSON.parse(Buffer.from(r.answer.out, "base64").toString().split("\n")[0]);

test("given a snapshot, the verifier sees PATH, HOME and TOWN_TZ alone, runs in the snapshot, and sees none of the clone", { skip: posix }, async () => {
  const t = await probeTown();
  const r = await serveOnce(t, { tool: "verify-snapshot", clone: t.snap, env: { TOWN_TZ: "Europe/London" } });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.answer.ok, true);
  const s = said(r);
  assert.deepEqual(s.env, ["HOME", "PATH", "TOWN_TZ"], "no GH_TOKEN, no TOWN_CLONE, no STAMP_KEY, no TOWN_PINS_DIR: not the env serve was started with");
  assert.equal(s.tz, "Europe/London");
  assert.deepEqual(s.argv, ["--pinned", join(t.pinsDir, "tools"), "--repo", t.snap], "the pinned verifier, handed the snapshot and not the clone");
  assert.equal(s.cwd, t.snap);
  assert.deepEqual(s.sees, [], "no env file, no letter, no .git: the snapshot holds none");
  assert.match(Buffer.from(r.answer.out, "base64").toString(), /✓ stamp-ledger verifies/);
  // the clone is never what the snapshot job runs on, and the snapshot profile runs no clone job, on either path
  for (const req of [{ tool: "verify-snapshot", clone: t.repo }, { tool: "verify", clone: t.snap }, { tool: "verify", clone: t.repo }, { tool: "ferry", clone: t.repo }]) {
    const no = await serveOnce(t, req);
    assert.deepEqual([no.code, no.answer.ok, no.answer.stage], [1, false, "sandbox"], JSON.stringify(req));
  }
  // and the clone profile never runs the snapshot job
  const fromClone = await serveOnce(t, { tool: "verify-snapshot", clone: t.snap }, { profile: "clone" });
  assert.deepEqual([fromClone.code, fromClone.answer.stage], [1, "sandbox"]);
  assert.match(fromClone.answer.why, /holds no crossing snapshot/);
});

test("serve is one profile: --clone or --snapshot, never both and never neither, and the snapshot profile with no snapshot refuses by name (#1363 F1)", { skip: posix }, async () => {
  const t = await probeTown();
  for (const argv of [["serve", "--clone", t.repo, "--snapshot", t.snap], ["serve"]]) {
    const r = spawnSync(process.execPath, [TOOL, ...argv], { encoding: "utf8", input: "{}", env: DECOY_ENV });
    assert.equal(r.status, 2, `${argv.join(" ")}: ${r.stderr}`);
  }
  // no crossing in progress: the unit's "-" bind leaves no snapshot, and the job refuses, saying so, before anything runs
  const none = await serveOnce({ ...t, snap: join(fresh("none"), "tree") }, { tool: "verify-snapshot", clone: t.snap });
  assert.deepEqual([none.code, none.answer.stage], [1, "sandbox"]);
  assert.match(none.answer.why, /holds no crossing snapshot/);
});

test("given a snapshot whose verifier is not the pinned copy, serve stops on the pin and runs nothing", { skip: posix }, async () => {
  const t = await probeTown();
  appendFileSync(join(t.snap, "tools/stamp-verify.mjs"), "// changed upstream\n");
  const r = await serveOnce(t, { tool: "verify-snapshot", clone: t.snap });
  assert.deepEqual([r.code, r.answer.ok, r.answer.stage, r.answer.file], [1, false, "pin", "tools/stamp-verify.mjs"]);
});

test("the network probe is live: without a namespace of its own the stand-in's verifier connects (the control)", { skip: posix }, async () => {
  // serve itself denies nothing on the network: on the box that is the unit's PrivateNetwork=, and here the namespace below
  const t = await probeTown();
  const r = await serveOnce(t, { tool: "verify-snapshot", clone: t.snap });
  assert.equal(r.code, 0, r.err);
  assert.equal(said(r).net, "connected", "the probe can see a network when there is one, so its refusal below means something");
});

test("given a snapshot in a network namespace of its own (PrivateNetwork='s mechanism), the verifier reaches nothing", { skip: nons }, async () => {
  const t = await probeTown();
  const r = await serveOnce(t, { tool: "verify-snapshot", clone: t.snap, env: { TOWN_TZ: "Europe/London" } }, { wrap: ["unshare", "-rn"] });
  assert.equal(r.code, 0, r.err);
  const s = said(r);
  assert.match(s.net, /^refused (ENETUNREACH|ECONNREFUSED|EACCES|EPERM)$/, `the connection the control made is refused here: ${s.net}`);
  assert.deepEqual(s.env, ["HOME", "PATH", "TOWN_TZ"], "and the environment is the same scrubbed three");
});

// ── condition 2's client half, and the owed tolerance on the sandbox's answer ─

/** A fake sandbox: on each request it runs `act()` (what a bad tool would do) and answers `answer`. */
async function fakeSandbox(act, answer) {
  const path = join(scratch, `fake-${++seq}.sock`);
  const received = [];
  const server = createServer({ allowHalfOpen: true }, (conn) => {
    let got = "";
    conn.on("data", (c) => { got += c; });
    conn.on("end", () => {
      received.push(JSON.parse(got));
      act?.();
      conn.end(JSON.stringify({ ok: true, exit: 0, out: "", err: "", ...answer }));
    });
  });
  await new Promise((r) => server.listen(path, r));
  return { path, received, close: () => new Promise((r) => server.close(r)) };
}
const b64 = (s) => Buffer.from(s).toString("base64");
/**
 * The client as the crossing runs it (deploy/ferry-crossing.sh § verify_snapshot): the CLI, in its own process, its output
 * piped here. Never in this process: what the verifier says would go to this file's stdout, which is the test runner's own
 * message channel (CI's node read a fake verifier's words there as a broken message, run 47985078000).
 */
function client(snap, socketPath, { owed = false, env = {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [TOOL, "verify-snapshot", "--snapshot", snap, ...(owed ? ["--owed"] : [])],
      { stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH, TOWN_VERIFY_SNAPSHOT_SOCKET: socketPath, ...env } });
    let out = "", err = "";
    child.stdout.on("data", (c) => { out += c; });
    child.stderr.on("data", (c) => { err += c; });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, out, err }));
  });
}
const OWED_LINE ="  - ledger is 2 line(s) behind the derivation — mints owed, run the mint pass (not a tamper)";

test("the client sends the snapshot's realpath and TOWN_TZ alone, and refuses a run that changed the snapshot or left a symlink in it", { skip: posix }, async () => {
  const snap = join(fresh("snap"), "tree");
  write(snap, INPUTS);
  const real = realpathSync(snap);
  const runs = [
    [null, 0, null, "a verify that changes nothing"],
    [() => appendFileSync(join(real, "WHITE_PAGES/stamp-ledger.md"), "- forged\n"), 1, /it changed the snapshot, which it may not/, "a changed ledger"],
    [() => write(real, { "WHITE_PAGES/new.json": "{}" }), 1, /it changed the snapshot, which it may not/, "a new file"],
    [() => symlinkSync("/etc/passwd", join(real, "WHITE_PAGES/alice/link")), 1, /a symlink is now in the snapshot: WHITE_PAGES\/alice\/link/, "a symlink"],
  ];
  for (const [act, code, says, what] of runs) {
    const s = await fakeSandbox(act, {});
    try {
      const r = await client(snap, s.path, { env: { TOWN_TZ: "Europe/London", GH_TOKEN: "x" } });
      assert.equal(r.code, code, `${what}: ${r.err}`);
      if (says) assert.match(r.err, says, what);
      assert.deepEqual(s.received[0], { tool: "verify-snapshot", clone: real, env: { TOWN_TZ: "Europe/London" } });
    } finally { await s.close(); }
  }
});

test("--owed reads the sandbox's answer through the pure classifier: owed alone is green, a tamper is red, a pin stop is never a pass", { skip: posix }, async () => {
  const snap = join(fresh("snap"), "tree");
  write(snap, INPUTS);
  const cases = [
    [{ ok: false, exit: 1, out: b64(`✗ stamp-ledger verification FAILED\n${OWED_LINE}\n`) }, true, 0, "owed alone, with --owed"],
    [{ ok: false, exit: 1, out: b64(`✗ stamp-ledger verification FAILED\n${OWED_LINE}\n`) }, false, 1, "owed alone, without --owed"],
    [{ ok: false, exit: 1, out: b64(`✗ stamp-ledger verification FAILED\n${OWED_LINE}\n  - line 7: signature does not verify\n`) }, true, 1, "owed and a tamper"],
    [{ ok: false, exit: 2, out: b64(`${OWED_LINE}\n`) }, true, 1, "an exit that is not the verifier's refusal"],
    [{ ok: false, stage: "pin", file: "tools/stamp-verify.mjs", why: "town-pin-mismatch: tools/stamp-verify.mjs" }, true, 3, "a pin stop"],
  ];
  for (const [answer, owed, code, what] of cases) {
    const s = await fakeSandbox(null, answer);
    try {
      const r = await client(snap, s.path, { owed });
      assert.equal(r.code, code, `${what}: ${r.err}`);
      assert.equal(/behind the mail and nothing else/.test(r.out), code === 0, `${what}: only owed alone is read as owed`);
    } finally { await s.close(); }
  }
});

// ── #1363: the ballot plan's per-stake verify runs in the snapshot profile too ─
//
// tools/ballot-pass-run.mjs § snapshotVerifies, the verify `--plan --snapshot` gives the plan: the plan's ledger after the stake laid
// over the crossing's snapshot, and the same strict pinned verifier run there by the real serve's snapshot profile (a stand-in of
// its socket here), never in the office's process. Its stub verifier reads the laid-over ledger, so a forged line is red.
// THE CAN-FAIL FLIPS: have snapshotVerifies run the verifier itself (the no-socket case goes green), skip the overlay (the forged
// case goes green), or follow a link (a decoy is written).
const LEDGER_LIB = `import { readFileSync } from "node:fs";
import { join } from "node:path";
export function verifyStampLedger(repo) {
  const t = readFileSync(join(repo, "WHITE_PAGES", "stamp-ledger.md"), "utf8");
  return t.includes("FORGED") ? { ok: false, problems: ["line 3: signature does not verify"] } : { ok: true, lines: t.split("\\n").length - 1, minted: 0, notes: [] };
}
`;
function stakeTown() {
  const repo = fresh("stake-town");
  mkdirSync(repo, { recursive: true });
  write(repo, { ...INPUTS, "tools/stamp-verify.mjs": LEDGER_LIB, "tools/stamp-pubkey.pem": "a stub public key\n" });
  git(repo, "init", "-q");
  commitAll(repo, "stake town");
  const pinsDir = pinTown(repo);
  const snap = join(fresh("snap"), "tree");
  makeSnapshot({ clone: repo, commit: "HEAD", dest: snap, pins: readPins(pinsDir) });
  // the plan's working clone: its ledger is what each stake verifies
  const work = fresh("work");
  write(work, { "WHITE_PAGES/stamp-ledger.md": `${INPUTS["WHITE_PAGES/stamp-ledger.md"]}- a planned stake\n` });
  const sockDir = fresh("sock");
  mkdirSync(sockDir, { recursive: true });
  const socketPath = startSnapshotSocket(join(sockDir, "verify-snapshot.sock"), realpathSync(snap), { pinsDir });
  return { repo, snap: realpathSync(snap), work, socketPath, pinsDir };
}
const LEDGER_AT = (d) => join(d, "WHITE_PAGES", "stamp-ledger.md");

test("the plan's per-stake verify lays the stake's ledger over the snapshot and runs the pinned verifier in the snapshot profile, strictly", { skip: posix }, async () => {
  const t = stakeTown();
  const verify = snapshotVerifies(t.snap, { socketPath: t.socketPath });
  const green = await verify(t.work);
  assert.equal(green.ok, true, green.out);
  assert.match(green.out, /✓ stamp-ledger verifies/);
  assert.equal(readFileSync(LEDGER_AT(t.snap), "utf8"), readFileSync(LEDGER_AT(t.work), "utf8"), "what was verified is the stake's ledger");
  appendFileSync(LEDGER_AT(t.work), "- a FORGED line\n");
  const red = await verify(t.work);
  assert.equal(red.ok, false);
  assert.match(red.out, /signature does not verify/, "held with the verifier's own words, as townVerifies says them");
  // a pin stop is a failed verification, saying why
  appendFileSync(join(t.snap, "tools/stamp-verify.mjs"), "// changed upstream\n");
  const pin = await verify(t.work);
  assert.equal(pin.ok, false);
  assert.match(pin.out, /pin|tools\/stamp-verify\.mjs/);
});

test("the plan's per-stake verify has no direct route: with no snapshot profile answering, it fails, and nothing ran the verifier", { skip: posix }, async () => {
  const t = stakeTown();
  const r = await snapshotVerifies(t.snap, { socketPath: join(fresh("none"), "absent.sock") })(t.work);
  assert.equal(r.ok, false);
  assert.match(r.out, /did not answer at .*absent\.sock.*postmark-town-verify-snapshot\.socket/);
});

test("the plan's per-stake verify never lays a ledger through a link: the decoy outside stays untouched", { skip: posix }, async () => {
  const t = stakeTown();
  const verify = snapshotVerifies(t.snap, { socketPath: t.socketPath });
  const decoy = join(fresh("decoy"), "outside.md");
  write(dirname(decoy), { "outside.md": "the decoy\n" });
  const before = readFileSync(LEDGER_AT(t.snap), "utf8");
  // the stake's ledger a link: nothing is read through it
  const work = fresh("work-link");
  mkdirSync(join(work, "WHITE_PAGES"), { recursive: true });
  symlinkSync(decoy, LEDGER_AT(work));
  const a = await verify(work);
  assert.equal(a.ok, false);
  assert.match(a.out, /is a symlink/);
  assert.equal(readFileSync(LEDGER_AT(t.snap), "utf8"), before, "the snapshot's ledger is as it was");
  // the snapshot's ledger a link: nothing is written through it
  rmSync(LEDGER_AT(t.snap));
  symlinkSync(decoy, LEDGER_AT(t.snap));
  const b = await verify(t.work);
  assert.equal(b.ok, false);
  assert.match(b.out, /is a symlink/);
  assert.equal(readFileSync(decoy, "utf8"), "the decoy\n", "the decoy is untouched");
});
