// settlement-suite-red-escalates.test.mjs — THE WIRING, not the module.
//
//   node --test test/settlement-suite-red-escalates.test.mjs
//
// ── WHY THIS EXISTS BESIDE test/settlement-escalate.test.mjs ────────────────
//
// That file proves the escalator: given a receipt it composes the right issue,
// gates the wrong receipt, caps its own list. It proves nothing at all about
// whether `deploy/settlement-auto.sh` ever CALLS it. Measured, on the reviewer's
// flip of PR #55: delete a call site and every other suite stays GREEN. So this
// runs THE REAL SCRIPT, with THE REAL ESCALATOR, a whole crossing in a bottle
// (test/helpers/settlement-bottle.mjs, `realEscalate`), driven to each of its
// exits, asserting what each one said and whether it escalated.
//
// ── REPORT ONLY (POS-1025/c, Darko 2026-11-13) ──────────────────────────────
//
// Founder-ruled 2026-09-16: "a failed settlement should be a crisis", so the
// crossing refused only for harm, and the suite ran after the push as a checker.
// Since the printout, what publishes is decided inside the settlement and
// sealed, so after the seal BOTH only raise alarms: harm named over the printed
// tree, a gate that could not gate, and a world with no gate are each a
// `harm-warning` over a town that published; a red suite is a `suite-warning`.
// The control publishes green and escalates nothing.
//
// ── AND IT CANNOT REACH GITHUB ────────────────────────────────────────────
//
// The observable is the escalator's ISSUE-WANTED line, which it prints when it
// finds no credential. `SETTLEMENT_ESCALATE_CRED` points at a path that is never
// created, so the no-credential path is taken on EVERY box.

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { getPriority as osPriority } from "node:os";
import { SH_OK, bottle, cross } from "./helpers/settlement-bottle.mjs";

const skip = !SH_OK && "no POSIX sh";
const REDS = ["not ok 12 - the-town/pledges names a mark canon does not carry", "not ok 40 - a household line the register has no row for"];

function crossing(opts) {
  const b = bottle({ realEscalate: true, ...opts });
  const run = cross(b, { SETTLEMENT_ESCALATE_CRED: join(b.root, "no-such-credentials") });
  return { ...run, b, escalationLines: run.res.stderr.match(/\[settlement-escalate\][^\n]*/g) ?? [] };
}
/** The whole observable, in one place: did the call site fire, and for which classes. */
const escalatedAs = (run) => [...run.res.stderr.matchAll(/ISSUE-WANTED title: settlement (?:refusal|warning): (\S+)/g)].map((m) => m[1]);

test("THE WIRING · HARM NAMED over the printout is REPORTED: the town publishes, exits 0, and `harm-warning` carries the gate's own rows", { skip }, () => {
  const run = crossing({ harm: true, suiteRed: false });
  assert.equal(run.res.status, 0, `harm holds nothing after the seal: ${run.res.stderr.slice(-800)}`);
  assert.match(run.res.stderr, /HARM NAMED, OR THE GATE COULD NOT GATE — reported/, "the bottle never reached the harm arm");
  assert.equal(run.receipt?.status, "published");
  assert.equal(run.receipt?.harm?.ok, false, "the receipt carries the gate's report");
  assert.deepEqual(run.receipt?.harm?.checks?.find((c) => c.name === "moved")?.rows, ["alpha/one: moved with no act"]);
  assert.deepEqual(escalatedAs(run), ["harm-warning"], "harm reached the exit with no escalation — a crisis that reaches nobody");
  assert.match(run.res.stderr, /alpha\/one: moved with no act/, "the issue names the mark — the whole reason a person can act on it");
  assert.match(run.res.stderr, /THE TOWN IS PUBLISHED, AND THE HARM GATE NAMED HARM OVER IT/);
});

test("THE WIRING · a gate that COULD NOT GATE is reported and escalated — never read as a pass", { skip }, () => {
  const run = crossing({ harm: "crash", suiteRed: false });
  assert.equal(run.res.status, 0, run.res.stderr.slice(-800));
  assert.equal(run.receipt?.status, "published");
  assert.deepEqual(run.receipt?.harm, { ok: false, ran: false, could_not_gate: "harm-gate: could not gate — no WORLD/world-state.json — the fold did not run" });
  assert.deepEqual(escalatedAs(run), ["harm-warning"]);
  assert.match(run.res.stderr, /It said: harm-gate: could not gate/);
});

test("THE WIRING · a world with NO harm gate at its sha is reported and escalated, not published silently ungated", { skip }, () => {
  const run = crossing({ harm: "absent", suiteRed: false });
  assert.equal(run.res.status, 0, run.res.stderr.slice(-800));
  assert.match(run.res.stderr, /no tools\/harm-gate\.mjs at this world sha/);
  assert.equal(run.receipt?.harm?.ran, false);
  assert.match(run.receipt?.harm?.could_not_gate ?? "", /carries no tools\/harm-gate\.mjs/);
  assert.deepEqual(escalatedAs(run), ["harm-warning"]);
});

test("THE WIRING · a RED suite after the push is a WARNING: the town publishes, exits 0, `suite.red` on the receipt, `suite-warning` escalated with the reds", { skip }, () => {
  const run = crossing({ suiteRed: true, suiteReds: REDS });
  assert.equal(run.res.status, 0, `a red checker holds nothing: ${run.res.stderr.slice(-800)}`);
  assert.match(run.res.stderr, /SUITE WARNING/, "the bottle never reached the checker's red arm");
  assert.equal(run.receipt?.status, "published");
  assert.equal(run.receipt?.suite?.red, true);
  assert.deepEqual(run.receipt?.suite?.reds, REDS, "the receipt carries the reds themselves, not a count");
  assert.deepEqual(escalatedAs(run), ["suite-warning"]);
  assert.match(run.res.stderr, /not ok 12 - the-town\/pledges names a mark canon does not carry/);
  assert.match(run.res.stderr, /THE TOWN IS PUBLISHED/, "the issue must say the town published");
  assert.equal(existsSync(join(run.b.office, "settlement-last-suite.log")), true, "the red log is copied where the deploy docs say to look");
});

// ── POS-1098: THE CHECKER RUNS IN THE BACKGROUND, AND ONLY THE CHECKER ─────
//
// The suite and what it starts run at Nice 19 and best-effort IO priority 7 (the settlement shadow's values); the
// publication side keeps the unit's priority. The world's checker and its harm gate are replaced by probes that write
// their own `nice` and `ionice -p` to a log: the suite's probe is npm's grandchild, so it reads what the suite's
// descendants inherit, and the gate is a command on the publication side. The suite's probe goes red, so the warning
// path is the one measured: lowered, it still runs after the push, still warns and still escalates.
const ioniceSkip = skip || (spawnSync("ionice", ["-p", String(process.pid)], { encoding: "utf8" }).status !== 0 && "no ionice here");
const priorityOf = (pid) => `${osPriority(pid)}|${spawnSync("ionice", ["-p", String(pid)], { encoding: "utf8" }).stdout.trim()}`;

test("POS-1098 · the post-push suite and its descendants run at Nice 19, IO best-effort 7; the harm gate keeps the run's priority; a red still warns and escalates", { skip: ioniceSkip }, () => {
  const b = bottle({ realEscalate: true, suiteRed: true });
  const prio = join(b.root, "priority.log");
  const work = join(b.root, "probe-seed");
  const gw = (...a) => execFileSync("git", ["-C", work, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  execFileSync("git", ["clone", "-q", b.origin, work], { stdio: "ignore" });
  const probe = `"$(nice)|$(ionice -p $$)"`;
  writeFileSync(join(work, "package.json"), JSON.stringify({ name: "world-fixture", scripts: {
    "test:candle": `sh -c 'echo "suite|"${probe} >> "$PRIORITY_LOG"; echo "not ok 1 - a probe red"; exit 1'`,
  } }));
  writeFileSync(join(work, "tools", "harm-gate.mjs"), `import { appendFileSync } from "node:fs";\nimport { getPriority } from "node:os";\nimport { execFileSync } from "node:child_process";\n`
    + `appendFileSync(process.env.PRIORITY_LOG, "gate|" + getPriority() + "|" + execFileSync("ionice", ["-p", String(process.pid)], { encoding: "utf8" }).trim() + "\\n");\n`
    + `process.stdout.write(JSON.stringify({ ok: true, checks: [] }) + "\\n");\n`);
  gw("add", "-A");
  gw("-c", "user.name=fixture", "-c", "user.email=fixture@test.invalid", "commit", "-qm", "priority probes");
  gw("push", "-q", "origin", "main");

  const run = cross(b, { SETTLEMENT_ESCALATE_CRED: join(b.root, "no-such-credentials"), PRIORITY_LOG: prio });
  assert.equal(run.res.status, 0, `a red checker holds nothing: ${run.res.stderr.slice(-800)}`);
  const lines = existsSync(prio) ? readFileSync(prio, "utf8").trim().split("\n") : [];
  const suite = lines.filter((l) => l.startsWith("suite|")), gate = lines.filter((l) => l.startsWith("gate|"));
  assert.equal(suite.length, 1, `the suite ran once after the push: ${lines.join(" / ")}`);
  assert.equal(suite[0], "suite|19|best-effort: prio 7", "the checker and its descendants run at Nice 19, best-effort IO priority 7");
  assert.ok(gate.length >= 1, `the harm gate ran: ${lines.join(" / ")}`);
  for (const l of gate) assert.equal(l, `gate|${priorityOf(process.pid)}`, "a publication-side command keeps the run's own priority; only the checker is lowered");
  // lowered, the checker's red is still the warning it was: published, on the receipt, escalated
  assert.match(run.res.stderr, /SUITE WARNING/);
  assert.equal(run.receipt?.status, "published");
  assert.equal(run.receipt?.suite?.red, true);
  assert.deepEqual(run.receipt?.suite?.reds, ["not ok 1 - a probe red"]);
  assert.deepEqual(escalatedAs({ res: run.res }), ["suite-warning"]);
  // `nice -n` is an increment, clamped at 19: a runner already reniced (run-heavy starts at 10) reads 19 from any increment
  // of 9 or more, so the probe alone cannot tell 19 from a weaker one there. The command itself is pinned too.
  const suiteLine = readFileSync(join(b.office, "deploy", "settlement-auto.sh"), "utf8").split("\n").find((l) => l.includes("npm run test:candle"));
  assert.match(suiteLine ?? "", /\bionice -c 2 -n 7 nice -n 19 npm run test:candle\b/, `the checker's priority command moved: ${suiteLine}`);
});

test("THE CONTROL · no harm and a GREEN suite publishes, exits 0, and escalates nothing", { skip }, () => {
  // Without this, the assertions above are satisfied by a script that escalates
  // on every crossing — which would bury the queue exactly as filing a fresh
  // issue per crossing would.
  const run = crossing({ suiteRed: false });
  assert.equal(run.res.status, 0, run.res.stderr.slice(-800));
  assert.match(run.res.stderr, /harm gate: NO HARM/);
  assert.doesNotMatch(run.res.stderr, /SUITE WARNING|HARM NAMED/);
  assert.equal(run.receipt?.status, "published");
  assert.equal(run.receipt?.harm?.ok, true, "`ok: true` is the receipt that the gate RAN");
  assert.equal(run.receipt?.suite?.red, false, "and `red: false` that the checker ran");
  assert.deepEqual(run.escalationLines, [], "a clean crossing escalated anyway — an alarm that always fires is an alarm nobody reads");
});
