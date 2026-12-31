// own-session.test.mjs — a program is stopped with everything it started, and that is seen, not supposed (src/own-session.mjs, POS-2091).

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { endSession, inSession, runApart } from "../src/own-session.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const LINUX = process.platform === "linux" ? {} : { skip: "the kernel's list is Linux's, where the office runs" };
const alive = (pid) => { try { process.kill(pid, 0); return readFileSync(`/proc/${pid}/stat`, "latin1").split(") ").at(-1)[0] !== "Z"; } catch { return false; } };
const pids = async (file, n) => { for (let i = 0; i < 100; i++) { const got = existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map(Number) : []; if (got.length >= n) return got; await new Promise((r) => setTimeout(r, 100)); } throw new Error("they never began"); };

// as the office's saves are: node held in execFileSync, by a shell, that has a child in a process group of its own (git-net.mjs's timeout) and one that is deaf to a TERM
// (each shell is a file of its own: written inside another's quotes, `$$` is the outer shell's number)
function tree(dir, file) {
  const write = (name, body) => { writeFileSync(join(dir, name), body); return join(dir, name); };
  const group = write("group.sh", `echo $$ >> "${file}"\nexec sleep 50\n`);
  const deaf = write("deaf.sh", `trap "" TERM\necho $$ >> "${file}"\ni=0\nwhile [ -d "${dir}" ] && [ $i -lt 100 ]; do sleep 0.5; i=$((i+1)); done\n`);
  const shell = write("shell.sh", `echo $$ >> "${file}"\n/usr/bin/timeout 50 sh "${group}" &\nsh "${deaf}" &\nsleep 50\n`);
  return write("tree.mjs", `import { execFileSync } from "node:child_process";\nexecFileSync("/bin/sh", [${JSON.stringify(shell)}]);\n`);
}
const groupOf = (pid) => Number(readFileSync(`/proc/${pid}/stat`, "latin1").split(") ").at(-1).split(" ")[2]);

test("a stop ends the node process, what it waited on, a process group of its own, and one that does not listen", LINUX, async () => {
  const dir = tempDir("own-session-"), file = join(dir, "pids"), exec = tree(dir, file);
  const stop = new AbortController();
  const run = runApart(process.execPath, [exec], { env: process.env, stop: stop.signal });
  const began = await pids(file, 3);
  assert.equal(new Set(began).size, 3);
  assert.ok(began.every(alive), "the premise: they run");
  assert.equal(new Set(began.map(groupOf)).size, 2, "and one is in a process group of its own");
  stop.abort();
  const r = await run;
  assert.equal(r.stopped, true);
  assert.deepEqual(began.filter(alive), []);
  assert.deepEqual(inSession(r.session), []);
});

test("the limit stops it too; and what a program leaves running after it was killed by others is found and ended", LINUX, async () => {
  const dir = tempDir("own-session-"), exec = tree(dir, join(dir, "one"));
  const limited = await runApart(process.execPath, [exec], { env: process.env, limitMs: 1500 });
  assert.equal(limited.stopped, true);
  assert.deepEqual((await pids(join(dir, "one"), 3)).filter(alive), []);
  assert.deepEqual(inSession(limited.session), []);
  writeFileSync(exec, `import { spawn } from "node:child_process";\nimport { writeFileSync } from "node:fs";\nconst c = spawn("sleep", ["50"], { stdio: "ignore" });\nwriteFileSync(${JSON.stringify(join(dir, "two"))}, String(c.pid) + "\\n");\nprocess.kill(process.pid, "SIGKILL");\n`);
  const killed = await runApart(process.execPath, [exec], { env: process.env });
  const [left] = await pids(join(dir, "two"), 1);
  assert.deepEqual([killed.signal, killed.stopped, inSession(killed.session)], ["SIGKILL", false, [left]]);
  assert.deepEqual(await endSession(killed.session), []);
  assert.equal(alive(left), false);
});

test("a session written down is known to another process, and is never taken for another that got its number", LINUX, async () => {
  const dir = tempDir("own-session-"), file = join(dir, "pids"), exec = tree(dir, file), stop = new AbortController();
  const run = runApart(process.execPath, [exec], { env: process.env, stop: stop.signal });
  const began = await pids(file, 3);
  const [, , , session, ...rest] = readFileSync(`/proc/${began[0]}/stat`, "latin1").split(") ").at(-1).split(" "), pid = Number(session);
  const started = readFileSync(`/proc/${pid}/stat`, "latin1").split(") ").at(-1).split(" ")[19], boot = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
  assert.ok(rest.length > 10);
  assert.equal(inSession({ pid, started, boot }).length >= 4, true, "the leader and the three");
  assert.deepEqual(inSession({ pid, started: String(Number(started) - 1), boot }), [], "the number, another leader");
  assert.deepEqual(await endSession({ pid, started: String(Number(started) - 1), boot }), []);
  assert.deepEqual(inSession({ pid, started, boot: "another boot" }), [], "before the machine was started again");
  assert.ok(began.every(alive), "and neither question touched it");
  assert.deepEqual(await endSession(JSON.parse(JSON.stringify({ pid, started, boot }))), [], "the plain values end it");
  assert.deepEqual(began.filter(alive), []);
  stop.abort();
  await run;
});

test("a program that has ended is answered even while something it left running holds its output open, and that is found", LINUX, async () => {
  // the sleep keeps the shell's own stdout: waiting for that to close would be waiting for the sleep
  const r = await runApart("/bin/sh", ["-c", "echo said; sleep 50 & exit 4"], { env: process.env });
  assert.deepEqual([r.stdout, r.code, r.stopped], ["said\n", 4, false]);
  assert.equal(inSession(r.session).length, 1, "answered while it still runs");
  assert.deepEqual(await endSession(r.session), []);
});

test("what it says, its input and its exit code come back; and a program that cannot be started is an answer", async () => {
  const echo = await runApart(process.execPath, ["-e", "process.stdin.pipe(process.stdout); process.stderr.write('x'); process.exitCode = 3"], { env: process.env, input: "held" });
  assert.deepEqual([echo.stdout, echo.stderr, echo.code, echo.stopped, echo.error], ["held", "x", 3, false, null]);
  assert.equal((await runApart("no-such-program-here", [], { env: process.env })).error.code, "ENOENT");
});
