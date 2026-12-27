// greet-tick.test.mjs — the keeping tick pays the quay greetings once, whatever runs beside it or stops it (CORE-344).
//   node --import ./test/helpers/sparse-guard.mjs --import ./test/helpers/town-pins-env.mjs --test test/greet-tick.test.mjs
//
// THE LAW (CORE-344's list, from the independent review of town #5748): "One town lock across the whole pass, from reading the ledger to the
// commit. Without it, eight claims at once all answered 'paid', and paid lines were lost in five of six runs." and "It pays each greeting
// day once, in one pass, … and the pass lands whole or not at all."
//
// The tick reads the ledger off the lock, on its snapshot of one commit, and lands under the lock only while the town clone is still that
// commit (POS-1166). So what is on trial is the SHIPPED deploy/office-keep.sh, its office root moved into a fixture, around the REAL greeting
// pass, the real minter and the real verifier (helpers/greet-town.mjs), over a real Postgres and a real git town with an origin. The tick's
// other passes are no-ops here; what they do is tick-and-ferry-whole-or-nothing.test.mjs and office-keep-receipt.test.mjs.
//
// Runs where there is a POSIX shell (Git Bash's `sh` on the Windows box). The test of many ticks at once also needs a real `flock`.

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { greetRecord, greetTown, LEDGER } from "./helpers/greet-town.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const OFFICE = fileURLToPath(new URL("..", import.meta.url));
const works = (cmd, ...args) => spawnSync(cmd, args, { stdio: "ignore" }).status === 0;
const SH = works("dash", "-c", "true") ? "dash" : works("sh", "-c", "true") ? "sh" : null;
const skip = SH ? false : "no POSIX shell on this machine";
const noFlock = skip || (works("flock", "--version") ? false : "no flock on this machine (CI runs it)");
const fwd = (p) => p.replace(/\\/g, "/");
const GIT = { GIT_AUTHOR_NAME: "fixture", GIT_AUTHOR_EMAIL: "f@postmark.invalid", GIT_COMMITTER_NAME: "fixture", GIT_COMMITTER_EMAIL: "f@postmark.invalid",
  GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.autocrlf", GIT_CONFIG_VALUE_0: "false" }; // the tick's own clones keep the pins' bytes on Windows too
const g = (...a) => execFileSync("git", a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...GIT } }).trim();

const record = skip ? null : await greetRecord();
after(() => record?.stop());

const NOON = "2026-12-10T15:00:00.000Z";
const at = (min) => new Date(Date.parse(NOON) + min * 60_000).toISOString();
const noop = "process.exit(0);\n";

/** A town with an origin, three houses, and seven greetings of the 10th by `ah` and one by `ch`: six stamps are owed. */
async function fixture({ from } = {}) {
  await record.clear();
  const t = greetTown({ houses: { ah: ["alice", "bob"], ch: ["carol"] }, from });
  await record.registry(t);
  const says = [];
  for (let i = 0; i < 7; i++) says.push(await record.greeted(i % 2 ? "bob" : "alice", "hh:ah", at(i * 2)));
  const hers = await record.greeted("carol", "hh:ch", at(20));
  const root = tempDir("greet-tick-");
  const fx = { t, root, origin: join(root, "town.git"), office: join(root, "office"), bin: join(root, "bin"), owed: [...says.slice(0, 5), hers] };
  g("-C", t.repo, "init", "-q", "-b", "main"); g("-C", t.repo, "add", "-A"); g("-C", t.repo, "commit", "-qm", "founding");
  g("init", "-q", "--bare", "-b", "main", fx.origin);
  g("-C", t.repo, "remote", "add", "origin", fwd(fx.origin)); g("-C", t.repo, "push", "-q", "-u", "origin", "main");
  const put = (p, s, mode) => { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), s, mode ? { mode } : undefined); };
  for (const p of ["deploy/settle-pass.mjs", "tools/standing-drain.mjs", "tools/gangway-drain.mjs", "deploy/welcome-pass.mjs", "deploy/invite-pass.mjs", "tools/bug-stage-plan.mjs", "tools/ballots-backfill.mjs",
    "deploy/event-sparks-pass.mjs", "deploy/hearth-joins.mjs", "deploy/publish-windows.mjs"]) put(`office/${p}`, noop);
  put("office/deploy/registry-file.mjs", `import { copyFileSync } from "node:fs"; copyFileSync(${JSON.stringify(join(root, "registry.json"))}, process.argv[2]);\n`);
  // the receipt's writer syncs its folder, which Windows refuses: here it keeps the steps the tick recorded, one line a run
  put("office/deploy/keep-history.mjs", `import { appendFileSync, readFileSync } from "node:fs";
const of = (f) => process.argv[process.argv.indexOf(f) + 1];
appendFileSync(of("--log"), JSON.stringify(Object.fromEntries(readFileSync(of("--steps"), "utf8").trim().split("\\n").map((l) => l.split("\\t")).map(([id, s]) => [id, s]))) + "\\n");
`);
  put("registry.json", JSON.stringify({ households: t.houses, pins: t.pins }));
  for (const p of ["src/town-tool.mjs", "src/stamp-verify-pinned.mjs", "tools/stamp-verify-owed.mjs"]) put(`office/${p}`, readFileSync(join(OFFICE, p), "utf8"));
  // the real pass, on the fixture's clock. GREET_DIES=<n> kills its process as the nth greeting is asked for; GREET_MEANWHILE=<file> runs
  // that shell script to its end after the pass has read the ledger and paid on its snapshot, before the tick can land.
  put("office/deploy/greet-pass.mjs", `
import { spawnSync } from "node:child_process";
import { main } from ${JSON.stringify(new URL("../deploy/greet-pass.mjs", import.meta.url).href)};
let n = 0;
const spawn = (town, argv) => {
  if (++n === Number(process.env.GREET_DIES)) { process.kill(process.pid, "SIGKILL"); for (;;) ; }
  return spawnSync(process.execPath, argv, { cwd: town, encoding: "utf8" });
};
const code = await main(undefined, { spawn, now: Date.parse("2026-12-11T05:07:00Z") });
if (process.env.GREET_MEANWHILE) {
  const { GREET_MEANWHILE, ...env } = process.env;
  const r = spawnSync(${JSON.stringify(SH)}, [GREET_MEANWHILE], { env, cwd: ${JSON.stringify(fx.office)}, encoding: "utf8" });
  console.error("MEANWHILE " + r.status + "\\n" + r.stderr + "MEANWHILE ends");
}
process.exit(code);
`);
  put("bin/flock", "#!/bin/sh\nexit 0\n", 0o755);
  put("office-keep.sh", readFileSync(join(OFFICE, "deploy", "office-keep.sh"), "utf8").replaceAll("/srv/postmark-office/stamp-key.pem", fwd(t.keyFile)).replaceAll("/srv/postmark-office", fwd(fx.office)));
  fx.script = join(root, "office-keep.sh");
  fx.env = (extra = {}, { flock = false } = {}) => ({ ...process.env, ...GIT, TOWN_PINS_DIR: t.pinDir, PATH: flock ? process.env.PATH : `${fx.bin}${delimiter}${process.env.PATH}`, WORLD2_PG: "1", WORLD2_PG_URL: record.url,
    TOWN_CLONE: fwd(t.repo), WORLD_CLONE: fwd(t.repo), TOWN_LOCK: fwd(join(root, "town.lock")), OFFICE_KEEP_LOG: fwd(join(root, "keep.jsonl")), HOUSEHOLD_KEYS_LOG: fwd(join(root, "hk.jsonl")), BSKY_ENV_FILE: "/nonexistent", STAMP_LINES: "", ...extra });
  fx.tick = (extra) => { const r = spawnSync(SH, [fx.script], { cwd: fx.office, env: fx.env(extra), encoding: "utf8", timeout: 170_000 }); assert.equal(r.status, 0, r.stderr); return r; };
  fx.receipts = () => readFileSync(join(root, "keep.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  fx.landed = () => g("--git-dir", fx.origin, "show", `main:${LEDGER}`).split("\n").filter((l) => l.includes("for: greet:")).map((l) => /\/say-(\d+) /.exec(l)[1]);
  /** What the town's main holds: exactly `says`, green to the real verifier, the clone clean and at main. */
  fx.holds = async (says, why) => {
    assert.deepEqual(fx.landed(), says, why);
    assert.equal(g("-C", t.repo, "status", "--porcelain"), "", why);
    assert.equal(g("-C", t.repo, "rev-parse", "HEAD"), g("--git-dir", fx.origin, "rev-parse", "main"), why);
    const v = await t.verify();
    assert.equal(v.ok, true, v.problems?.join("\n"));
  };
  return fx;
}

test("a tick pays the ended day in one commit; the next tick lands nothing", { skip }, async () => {
  const fx = await fixture();
  const r = fx.tick();
  await fx.holds(fx.owed, r.stderr);
  assert.equal(g("--git-dir", fx.origin, "rev-list", "--count", "main"), "2", "the founding, and one commit for the whole day");
  fx.tick();
  await fx.holds(fx.owed);
  assert.equal(g("--git-dir", fx.origin, "rev-list", "--count", "main"), "2");
  assert.deepEqual(fx.receipts().map((s) => s.greet), ["ok", "ok"]);
});

test("closed, as it ships: the tick is ok and quiet about greetings, and the town's main does not move", { skip }, async () => {
  const fx = await fixture({ from: null });
  const was = g("--git-dir", fx.origin, "rev-parse", "main");
  const r = fx.tick();
  assert.equal(g("--git-dir", fx.origin, "rev-parse", "main"), was);
  assert.equal(fx.receipts()[0].greet, "ok");
  assert.match(r.stdout, /\[greet-pass\] closed/);
  assert.doesNotMatch(r.stderr, /greet-pass|greeting/);
});

test("two ticks at once: one reads the ledger and pays on its snapshot, another lands meanwhile, and the first lands nothing over it", { skip }, async () => {
  const fx = await fixture();
  const r = fx.tick({ GREET_MEANWHILE: fwd(fx.script) });
  assert.match(r.stderr, /MEANWHILE 0/, r.stderr);
  assert.match(r.stderr.split("MEANWHILE ends")[1], /mint catch-up NOT LANDED — the town clone moved since this tick's arrival/, "the overtaken tick says so");
  await fx.holds(fx.owed, r.stderr);
  fx.tick();
  await fx.holds(fx.owed);
});

test("another ledger writer lands in between: a gift is landed while the tick plans, the tick lands nothing over it, and both are on the record in the end", { skip }, async () => {
  const fx = await fixture();
  const sh = join(fx.root, "gift.sh"), q = (s) => `'${fwd(s)}'`;
  writeFileSync(sh, [`'${fwd(process.execPath)}' ${q(join(fx.t.repo, "tools/stamp-mint.mjs"))} --gift carol --amount 2 --slug a-kindness --by keeminlee --date 2026-12-11 --key ${q(fx.t.keyFile)} --repo ${q(fx.t.repo)} &&`,
    `git -C ${q(fx.t.repo)} commit -qam gift && git -C ${q(fx.t.repo)} push -q`].join("\n"));
  const r = fx.tick({ GREET_MEANWHILE: fwd(sh) });
  assert.match(r.stderr, /MEANWHILE 0/, r.stderr);
  await fx.holds([], "the gift landed; the greetings did not");
  fx.tick();
  await fx.holds(fx.owed);
  assert.equal(fx.t.ledger().split("\n").filter((l) => l.includes("gift:a-kindness")).length, 1);
});

// A mail crossing plans off the lock for minutes, and a ledger line landing then can stop its mint (crossing 396, POS-1912). It names its
// snapshot's commit in a file while it does (ferry-crossing.sh § SNAPROOT).
test("a mail crossing is under way when the tick starts: the greetings wait, the step says so, and a later tick pays the day", { skip }, async () => {
  const fx = await fixture();
  const commit = join(fx.t.repo, "..", "crossing-snapshot", "commit");
  mkdirSync(dirname(commit), { recursive: true }); writeFileSync(commit, "x\n");
  try {
    fx.tick();
    await fx.holds([]);
    assert.equal(fx.receipts()[0].greet, "skip");
  } finally { rmSync(dirname(commit), { recursive: true, force: true }); }
  fx.tick();
  await fx.holds(fx.owed);
});

test("a mail crossing takes its snapshot while the tick plans, and moves no head: the greetings do not land under it", { skip }, async () => {
  const fx = await fixture();
  const dir = join(fx.t.repo, "..", "crossing-snapshot"), sh = join(fx.root, "crossing.sh");
  writeFileSync(sh, `mkdir -p '${fwd(dir)}' && echo x > '${fwd(join(dir, "commit"))}'\n`);
  try {
    const r = fx.tick({ GREET_MEANWHILE: fwd(sh) });
    assert.match(r.stderr, /NOT LANDED — it carries greetings and a mail crossing is planning its mint/);
    await fx.holds([]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  fx.tick();
  await fx.holds(fx.owed);
});

test("a greeting that waits for a person never stops the rest: the day's others land, the step is not ok until it is marked handled, and the next tick is ok", { skip }, async () => {
  const fx = await fixture();
  await record.greeted("carol", "hh:ch", at(25), { exact: false });
  const r = fx.tick();
  await fx.holds(fx.owed, r.stderr);
  const refused = join(fx.root, "greet-refused.jsonl"), { say } = JSON.parse(readFileSync(refused, "utf8"));
  fx.tick();
  appendFileSync(refused, `{"handled":"${say}","by":"a person","did":"decided not to pay"}\n`);
  fx.tick();
  assert.deepEqual(fx.receipts().map((s) => [s.greet, s.verify, s.commit, s.push]), [["refused", "ok", "ok", "ok"], ["refused", "ok", "ok", "ok"], ["ok", "ok", "ok", "ok"]]);
  await fx.holds(fx.owed);
});

test("a pass killed part way leaves none of its lines, the rest of the tick goes on, and the next tick pays the whole day once", { skip }, async () => {
  const fx = await fixture();
  const r = fx.tick({ GREET_DIES: "4" });
  assert.match(r.stderr, /greeting pass refused \(non-fatal\)/);
  await fx.holds([], "three lines were on the snapshot when it died");
  assert.equal(fx.receipts()[0].greet, "refused");
  assert.equal(fx.receipts()[0].verify, "ok");
  fx.tick();
  await fx.holds(fx.owed);
});

test("a landing the town's main refuses is unmade, and the next tick pays the whole day once", { skip }, async () => {
  const fx = await fixture();
  writeFileSync(join(fx.origin, "hooks", "pre-receive"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  fx.tick();
  const [head, base] = [g("-C", fx.t.repo, "rev-parse", "HEAD"), g("--git-dir", fx.origin, "rev-parse", "main")];
  assert.equal(head, base);
  assert.deepEqual(fx.landed(), []);
  writeFileSync(join(fx.origin, "hooks", "pre-receive"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  fx.tick();
  await fx.holds(fx.owed);
});

test("with STAMP_LINES=store, as prod runs: the day lands through the store's own transaction, and the store holds the town's lines one for one", { skip }, async () => {
  const fx = await fixture();
  const { writeMintInputs } = await import("../src/mint-inputs.mjs");
  const { syncStampLinesVia, verifyStampLinesVia } = await import("../src/stamp-lines.mjs");
  // the real runners, reached by the path the tick names
  for (const p of ["world2/tools/stamp-mint-run.mjs", "world2/tools/stamp-lines.mjs"]) {
    mkdirSync(dirname(join(fx.office, p)), { recursive: true });
    writeFileSync(join(fx.office, p), `import { spawnSync } from "node:child_process";
const r = spawnSync(process.execPath, [${JSON.stringify(join(OFFICE, p))}, ...process.argv.slice(2)], { stdio: "inherit" });
process.exit(r.status ?? 1);
`);
  }
  const engine = await fx.t.engine();
  await record.c.query("BEGIN"); await writeMintInputs(record.c, fx.t.repo); await syncStampLinesVia(record.c, fx.t.repo, { engine }); await record.c.query("COMMIT");
  const store = { STAMP_LINES: "store", TOWN_PUSH: "1", BOT_NAME: "fixture", BOT_EMAIL: "f@postmark.invalid" };
  const r = fx.tick(store);
  await fx.holds(fx.owed, r.stderr);
  assert.deepEqual((await verifyStampLinesVia(record.c, fx.t.repo, { engine })).problems, []);
  assert.equal((await record.c.query("SELECT count(*)::int AS n FROM stamp_lines WHERE canonical LIKE '%for: greet:%'")).rows[0].n, fx.owed.length);
  fx.tick(store);
  await fx.holds(fx.owed);
});

test("eight ticks at once under the real town lock: every greeting is paid once and no line is lost", { skip: noFlock }, async () => {
  const fx = await fixture();
  const runs = await Promise.all(Array.from({ length: 8 }, () => new Promise((ok) => {
    const p = spawn(SH, [fx.script], { cwd: fx.office, env: fx.env({}, { flock: true }), stdio: ["ignore", "ignore", "pipe"] });
    let err = ""; p.stderr.on("data", (d) => { err += d; }); p.on("exit", (code) => ok({ code, err }));
  })));
  assert.deepEqual(runs.map((r) => r.code), Array(8).fill(0), runs.map((r) => r.err).join("\n---\n"));
  await fx.holds(fx.owed, runs.map((r) => r.err).join("\n---\n"));
  assert.ok(existsSync(join(fx.root, "keep.jsonl")));
});
