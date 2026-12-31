// own-session.mjs — RUN A PROGRAM SO THAT IT CAN BE STOPPED WITH EVERYTHING IT STARTED (POS-2091; Rivet's read of 31 December 2026).
//
// Stopping a node process that waits on `git` leaves the git running, and "it will have ended by now" is no proof that it has: a local `git commit`
// has no time limit. So the program is started as the leader of a session of its own (setsid), and stopping it ends every process of that session.
// A process group would not do: git-net.mjs's `timeout` makes itself a group of its own, on purpose. It stays in the session, and so do git, its
// hooks and `git-remote-https`.
//
// THE PROOF IS THE KERNEL'S LIST (/proc/<pid>/stat, the session field): the session is over when no process in it is left. A session's number cannot
// be given to another while any process is in it. Once it is empty the number may be used again, by a leader: so a leader that is alive after ours
// has exited is somebody else's, and is left alone.
//
// Linux, where the office runs. Elsewhere (a developer's machine) the process tree or group is ended before its parent, and there is no list to ask.
// Under systemd the whole unit's processes end with the office, these sessions too (KillMode is the default, control-group).

import { execFileSync, spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

const TERM_MS = 5_000;  // git removes its lock files on a TERM
const KILL_MS = 5_000;  // after a KILL only a process stuck in the kernel is still there
const LOOK_MS = 100;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exited = (child) => child.exitCode !== null || child.signalCode !== null;

/** The processes still running in the session `child` was started to lead; zombies, which can write nothing, are not counted. */
export function inSession(child) {
  if (process.platform !== "linux" || !child.pid) return [];
  const pids = readdirSync("/proc").filter((p) => /^\d+$/.test(p)).filter((p) => {
    let stat;
    try { stat = readFileSync(`/proc/${p}/stat`, "latin1"); } catch { return false; } // ended while we looked
    const [state, , , session] = stat.slice(stat.lastIndexOf(")") + 2).split(" ");   // the name before it may hold anything, a ")" too
    return state !== "Z" && state !== "X" && Number(session) === child.pid;
  }).map(Number);
  return exited(child) && pids.includes(child.pid) ? [] : pids;
}

/** End every process of the session: TERM, then KILL. Answers the ones that are still there after both: none, unless one is stuck in the kernel. */
export async function endSession(child, { termMs = TERM_MS, killMs = KILL_MS } = {}) {
  if (process.platform === "win32") {
    if (!exited(child)) try { execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch { /* it had ended */ }
    return [];
  }
  if (process.platform !== "linux") { try { process.kill(-child.pid, "SIGKILL"); } catch { /* it had ended */ } return []; }
  for (const [signal, ms] of [["SIGTERM", termMs], ["SIGKILL", killMs]]) {
    for (const until = Date.now() + ms; ;) {
      const left = inSession(child);
      if (!left.length) return [];
      // asked at every look: a process of the session may have started another since the last
      for (const pid of left) try { process.kill(pid, signal); } catch { /* it had ended */ }
      if (Date.now() >= until) break;
      await sleep(LOOK_MS);
    }
  }
  return inSession(child);
}

/**
 * Run `file` with `args` in a session of its own. `input` goes to its stdin. Past `limitMs`, or when `stop` (an AbortSignal) says so, its whole
 * session is ended. Always answers: `{ child, code, signal, stopped, error, stdout, stderr }`; `error` only when it could not be started. `child` is
 * what `endSession` takes, for a program that ended by itself, or was killed by others, and may have left something running.
 */
export function runApart(file, args, { input, env, limitMs, stop } = {}) {
  return new Promise((done) => {
    const child = spawn(file, args, { env, detached: process.platform !== "win32", windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "", stderr = "", stopped = false, over = false, timer = null;
    const finish = (error = null) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      stop?.removeEventListener("abort", halt);
      done({ child, code: child.exitCode, signal: child.signalCode, stopped, error, stdout, stderr });
    };
    // answered when the session is over, or after both signals even if it is not: whoever waits is never held by a process nobody can end
    const halt = () => {
      if (stopped || over) return;
      stopped = true;
      endSession(child).then(() => { child.stdout.destroy(); child.stderr.destroy(); finish(); });
    };
    child.stdout.setEncoding("utf8").on("data", (s) => { stdout += s; });
    child.stderr.setEncoding("utf8").on("data", (s) => { stderr += s; });
    child.on("error", finish);
    child.on("close", () => { if (!stopped) finish(); }); // stopped, its end is not the end of what it started: `halt` answers
    child.stdin.on("error", () => {}); // a program that ended before it read is answered above
    child.stdin.end(input);
    if (limitMs) timer = setTimeout(halt, limitMs);
    if (stop?.aborted) halt(); else stop?.addEventListener("abort", halt, { once: true });
  });
}
