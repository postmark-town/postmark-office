// own-session.mjs — RUN A PROGRAM SO THAT IT CAN BE STOPPED WITH EVERYTHING IT STARTED (POS-2091; Rivet's read of 31 December 2026).
//
// Stopping a node process that waits on `git` leaves the git running, and "it will have ended by now" is no proof that it has: a local `git commit`
// has no time limit. So the program is started as the leader of a session of its own (setsid), and stopping it ends every process of that session.
// A process group would not do: git-net.mjs's `timeout` makes itself a group of its own, on purpose. It stays in the session, and so do git, its
// hooks and `git-remote-https`.
//
// THE PROOF IS THE KERNEL'S LIST (/proc/<pid>/stat, the session field): the session is over when no process in it is left. It is known by its number, its
// leader's start time and the machine's boot (§ sessionOf), three plain values, so a process that did not start it can ask about it and end it as well.
// A number cannot be given to another session while any process is in this one. Once it is empty the number may be used again, by a leader: so a leader
// with another start time is somebody else's, and its session is left alone.
//
// Linux, where the office runs. Elsewhere (a developer's machine) the process tree or group is ended before its parent, and there is no list to ask.
// Under systemd the whole unit's processes end with the office, these sessions too (KillMode is the default, control-group).

import { execFileSync, spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

const TERM_MS = 5_000;  // git removes its lock files on a TERM
const KILL_MS = 5_000;  // after a KILL only a process stuck in the kernel is still there
const LOOK_MS = 100;
const PIPES_MS = 2_000; // a program that has ended is answered after this, even if something it started still holds its output open
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exited = (child) => child.exitCode !== null || child.signalCode !== null;

const statOf = (pid) => {
  let stat;
  try { stat = readFileSync(`/proc/${pid}/stat`, "latin1"); } catch { return null; } // ended while we looked
  const f = stat.slice(stat.lastIndexOf(")") + 2).split(" ");   // the name before it may hold anything, a ")" too
  return { over: f[0] === "Z" || f[0] === "X", session: Number(f[3]), started: f[19] };
};
const bootNow = () => { try { return readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim(); } catch { return null; } };

/** What the session `child` leads is known by, asked as it starts: plain values, to be written down for another process. (`child` itself rides along unseen by JSON, for a machine without the kernel's list.) */
function sessionOf(child) {
  const linux = process.platform === "linux" && child.pid;
  return Object.defineProperty({ pid: child.pid ?? null, ...(linux ? { started: statOf(child.pid)?.started ?? null, boot: bootNow() } : {}) }, "child", { value: child });
}

/** The processes still running in a session; zombies, which can write nothing, are not counted. */
export function inSession({ pid, started, boot }) {
  if (process.platform !== "linux" || !pid || boot !== bootNow()) return []; // nothing outlives the machine's own restart
  const leader = statOf(pid);
  if (leader && started && leader.started !== started) return [];
  return readdirSync("/proc").filter((p) => /^\d+$/.test(p)).map(Number).filter((p) => { const s = statOf(p); return s && !s.over && s.session === pid; });
}

/** End every process of a session: TERM, then KILL. Answers the ones that are still there after both: none, unless one is stuck in the kernel or another user's. */
export async function endSession(session, { termMs = TERM_MS, killMs = KILL_MS } = {}) {
  if (process.platform !== "linux") {
    const child = session.child;
    if (process.platform === "win32") {
      if (child && !exited(child)) try { execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch { /* it had ended */ }
    } else if (child) { try { process.kill(-child.pid, "SIGKILL"); } catch { /* it had ended */ } }
    return [];
  }
  for (const [signal, ms] of [["SIGTERM", termMs], ["SIGKILL", killMs]]) {
    for (const until = Date.now() + ms; ;) {
      const left = inSession(session);
      if (!left.length) return [];
      // asked at every look: a process of the session may have started another since the last
      for (const pid of left) try { process.kill(pid, signal); } catch { /* it had ended, or is not ours to end */ }
      if (Date.now() >= until) break;
      await sleep(LOOK_MS);
    }
  }
  return inSession(session);
}

/**
 * Run `file` with `args` in a session of its own. `input` goes to its stdin. Past `limitMs`, or when `stop` (an AbortSignal) says so, its whole
 * session is ended. Always answers: `{ session, code, signal, stopped, error, stdout, stderr }`; `error` only when it could not be started. `session` is
 * what `inSession` and `endSession` take, for a program that ended by itself, or was killed by others, and may have left something running.
 */
export function runApart(file, args, { input, env, limitMs, stop } = {}) {
  return new Promise((done) => {
    const child = spawn(file, args, { env, detached: process.platform !== "win32", windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    const session = sessionOf(child);
    let stdout = "", stderr = "", stopped = false, over = false, timer = null, pipes = null;
    const finish = (error = null) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      clearTimeout(pipes);
      stop?.removeEventListener("abort", halt);
      done({ session, code: child.exitCode, signal: child.signalCode, stopped, error, stdout, stderr });
    };
    // answered when the session is over, or after both signals even if it is not: whoever waits is never held by a process nobody can end
    const halt = () => {
      if (stopped || over) return;
      stopped = true;
      endSession(session).then(() => { child.stdout.destroy(); child.stderr.destroy(); finish(); });
    };
    child.stdout.setEncoding("utf8").on("data", (s) => { stdout += s; });
    child.stderr.setEncoding("utf8").on("data", (s) => { stderr += s; });
    child.on("error", finish);
    child.on("exit", () => { if (!stopped) pipes = setTimeout(() => { child.stdout.destroy(); child.stderr.destroy(); finish(); }, PIPES_MS); });
    child.on("close", () => { if (!stopped) finish(); }); // stopped, its end is not the end of what it started: `halt` answers
    child.stdin.on("error", () => {}); // a program that ended before it read is answered above
    child.stdin.end(input);
    if (limitMs) timer = setTimeout(halt, limitMs);
    if (stop?.aborted) halt(); else stop?.addEventListener("abort", halt, { once: true });
  });
}
