// runner.mjs — THE NEXT CROSSING, REHEARSED ON A COPY: THE OPEN WINDOW CLEARED FOR REAL, AND ONLY A VERDICT OUT (POS-1462).
//
// THE BLIND SPOT THIS ENDS (POS-1446's description; Jetto on CORE-160, 23 November): the prod shadow's store path runs
// `await-clearing.mjs --rehearse`, which takes the newest CLOSED window, already settled. That replay could still catch
// a carry defect (it did, on 2026-09-25: the duplicate id in a stale drawer, settlement-shadow.sh's header), but its
// window's acts are already in canon (8 December's run: "window 358 — 0 of 42 mark(s) written, 41 already in canon"),
// so it never sees what was filed after the last close: the open window's acts are what it lacks. Rivet's plan, § 1: "select the scratch copy's sole open window N, exclude other writers, and run
// the real world2/tools/clearing-job.mjs for N, committing only there. Its docket, materialized outcomes and sealed
// snapshot then feed the existing fold, local write-down, sweep, harm check and World tests. Production closed-window
// guards stay unchanged. --dry-run cannot supply this chain: it skips ingest and rolls back the clearing."
//
// So nothing here relaxes a guard. After the scratch clearing commits N, N IS the newest closed window, and the
// unchanged `--rehearse` names it; the run checks that it did (`docket-wrong-window` if not). No other writer reaches
// the copy: it lives in a PostgreSQL of the run's own (cluster.mjs), on a socket only the unit's user can open.
//
// THE STAGES (verdict.mjs § STAGES), each a fixed program with a fixed argv, its environment BUILT by bind.mjs:
//   verify-capture  the manifest, the dump's sum, its age, its window, its pins; the town and World commits are here
//   restore         the dump into the scratch database (the box's pg_restore; a test seeds instead)
//   policy          the data policy (policy.mjs), then its readback
//   open-window     exactly one open window, and it is the capture's; the law pin is set
//   clear           world2/tools/clearing-job.mjs --window N --town-repo <town at its pin> --world-repo <World at its pin>
//   docket          world2/tools/await-clearing.mjs --rehearse names N; the sealed snapshot of N is read
//   fold-input      world2/tools/fold-input-cli.mjs, the box's own arguments
//   writedown       src/store-writedown.mjs into the run's own World clone (it pushes nothing; its push URL is dead)
//   sweep           the World's tools/settlement-sweep.mjs --stakes --json, local
//   harm            the World's tools/harm-gate.mjs against the World base, as settlement-auto.sh runs it
//   suite           the World's `npm test`, its scratch inside the run
//   drop            the scratch database and the cluster, ALWAYS, whatever happened above
//
// A FINDING (a stage the next crossing would refuse at) stops the chain and is `would-refuse`. Anything else that stops
// it (an input fault, the machinery, the budget) is `incomplete`. A budget that runs out never skips a check to fit:
// the stage it ran out in is cut off, and the verdict says the evidence is incomplete (Rivet's plan, § 5).
//
// NOTHING IS PUBLISHED. No stage pushes, opens a pen, signs, or reaches the network: the World clone's push URL points
// nowhere, git is given no credential (bind.mjs), and the verdict file is the only output that leaves the run's
// directory (tools/settlement-shadow.mjs run --out). The run's work files (fold input, sweep JSON, logs) stay in the
// run's directory on the Beelink and are removed with it.

import { spawn } from "node:child_process";
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { childEnv } from "./bind.mjs";
import { verifyCapture, MAX_RUN_LAG_MS } from "./manifest.mjs";
import { policyPin, policySql, READBACK_SQL, readbackProblems } from "./policy.mjs";
import { composeVerdict, newRunId, STAGES } from "./verdict.mjs";

/** The proposed batch (Rivet's plan, § 5): one core, 4 GiB, and a wall clock that ends well before the crossing. */
export const DEFAULT_BUDGET = Object.freeze({ cpu_s: 3 * 3600, memory_bytes: 4 * 1024 ** 3, wall_s: 3 * 3600 });

class StageStop extends Error {
  constructor(code, { outcome = "failed", count = null } = {}) { super(code); this.code = code; this.outcome = outcome; this.count = count; }
}

/** The batch's own unit (deploy/settlement-shadow-uat.service): its cgroup holds this runner, every child AND the private PostgreSQL. */
export const UNIT = "settlement-shadow-uat.service";

/** CPU seconds of this process and every child it has waited for (Linux: /proc/self/stat's utime, stime, cutime, cstime). */
export function cpuSeconds() {
  try {
    const f = readFileSync("/proc/self/stat", "utf8");
    const rest = f.slice(f.lastIndexOf(")") + 2).split(" ");
    const [ut, st, cut, cst] = [rest[11], rest[12], rest[13], rest[14]].map(Number);
    return (ut + st + cut + cst) / 100;
  } catch {
    const u = process.cpuUsage();
    return (u.user + u.system) / 1e6;
  }
}

/**
 * WHAT THE BATCH COST, MEASURED WHERE IT CAN BE MEASURED WHOLE: `{ where, cpuSeconds(), peakMemoryBytes() }`.
 *
 * Inside its own unit (the cgroup v2 path ends in `UNIT`), cpu is the cgroup's `cpu.stat` usage and memory its
 * `memory.peak`: the whole batch, the daemonized PostgreSQL included, which neither this process's own counters nor
 * its reaped children's can see. The unit is a oneshot, so its cgroup and its peak are this run's alone.
 *
 * Anywhere else (a shared login or session cgroup), a cgroup's peak is other people's memory and this process's own
 * peak misses PostgreSQL, so memory is NOT MEASURED (null), and statusOf makes the verdict incomplete: a run outside
 * its unit can never be green on a budget it did not hold to.
 */
export function unitMeter({ procCgroup = "/proc/self/cgroup", cgroupRoot = "/sys/fs/cgroup", unit = UNIT } = {}) {
  let dir = null;
  try {
    const cg = readFileSync(procCgroup, "utf8").match(/^0::(\/\S*)$/m)?.[1];
    if (cg && cg.split("/").pop() === unit) dir = join(cgroupRoot, cg);
  } catch { /* no cgroup v2 here */ }
  if (!dir) return { where: "process", cpuSeconds, peakMemoryBytes: () => null };
  const read = (f) => { try { return readFileSync(join(dir, f), "utf8"); } catch { return null; } };
  return {
    where: "unit",
    cpuSeconds: () => {
      const usec = Number(read("cpu.stat")?.match(/^usage_usec (\d+)$/m)?.[1]);
      return Number.isSafeInteger(usec) ? usec / 1e6 : cpuSeconds();
    },
    peakMemoryBytes: () => {
      const peak = Number(read("memory.peak"));
      return Number.isSafeInteger(peak) && peak > 0 ? peak : null;
    },
  };
}
/**
 * NOT WIRED IN (POS-1518, the money-path review's finding 1): the docket stage still reads the seal, because on this tree the
 * fold-input step cannot read a window's settlement without one. Kept for POS-1542's retarget of the runner at the saved
 * decision (Wright, on POS-1518: the shadow change comes out of the restoration; "incomplete" is true).
 *
 * THE DIGEST A VERDICT WOULD NAME AS ITS SNAPSHOT: window N's SAVED decision's, from settlement_decisions (POS-1518; Rivet
 * on POS-1518, 2026-12-11: "the shadow certifies this window's saved decision, with its digest read from
 * settlement_decisions"). Under POS-1025/d (Darko 2026-11-21, "Save first, then pay") the clearing saves its decision
 * and the settlement crossing seals it only after paying the returns, so a shadow, which never pays (POS-1462's brief),
 * never sees a seal. The seal adds nothing decided: world-snapshot-seal.mjs § sealDecision copies the saved header into
 * world_snapshots, nothing read live, and refuses (seal-disagrees) a seal whose digest is not the saved one. So this is
 * the digest the crossing will seal. What it does NOT certify: the crossing's payment of returns, and POS-1138's gate
 * after it, where a held return blocks the seal. A decision for another window, or a digest that is not 64 lowercase
 * hex, is no digest (null), and statusOf makes the verdict incomplete. `q(text, args)` answers `{ rows }`.
 */
export async function savedDecisionDigest(q, windowId) {
  const { rows: [d] } = await q("SELECT window_id, header->>'digest' AS digest FROM settlement_decisions WHERE window_id = $1", [windowId]);
  if (!d || Number(d.window_id) !== Number(windowId)) return null;
  return typeof d.digest === "string" && /^[0-9a-f]{64}$/.test(d.digest) ? d.digest : null;
}

/** A log file's first 8 and last 12 lines, read from at most 16 KiB at each end, as one line; "" when it is empty. */
export function headTail(path, edge = 16 * 1024) {
  let fd;
  try {
    fd = openSync(path, "r");
    const size = fstatSync(fd).size;
    if (!size) return "";
    const read = (pos, n) => { const b = Buffer.alloc(n); return b.subarray(0, readSync(fd, b, 0, n, pos)).toString("utf8"); };
    if (size <= 2 * edge) {
      const lines = read(0, size).trim().split("\n");
      return (lines.length > 24 ? [...lines.slice(0, 8), "…", ...lines.slice(-12)] : lines).join(" | ");
    }
    return [...read(0, edge).split("\n").slice(0, 8), "…", ...read(size - edge, edge).trim().split("\n").slice(-12)].join(" | ");
  } catch { return ""; } finally { if (fd !== undefined) closeSync(fd); }
}

/** 0 when `sha` names a commit in `repo` (git cat-file -e, no network, no credential). */
function catFile(repo, sha) {
  return new Promise((res) => {
    const c = spawn("git", ["-C", repo, "cat-file", "-e", `${sha}^{commit}`], { stdio: "ignore", env: { PATH: process.env.PATH } });
    c.on("close", res); c.on("error", () => res(1));
  });
}
function dirBytes(dir) {
  let n = 0;
  const walk = (d) => {
    let ents;
    try { ents = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) { try { n += statSync(p).size; } catch { /* gone */ } }
    }
  };
  walk(dir);
  return n;
}

/**
 * RUN THE SHADOW ONCE. Answers `{ verdict }` (verdict.mjs's contract), or `{ verdict: null, code }` when the capture is
 * not even nameable (no readable manifest: there is nothing honest to put in a verdict, and the slot's last one ages out).
 *
 *   captureDir   the fetched capture (manifest.json, capture.dump)
 *   workDir      the run's own directory (made; removed by the caller)
 *   office       the Office tree this runs from; officeSha its commit (pins.office)
 *   townRepo, worldRepo   checkouts holding the capture's town and World commits
 *   scratch      { open(), restore(dump, ctx), drop(ctx) }: open answers `{ host, port, database, password, ownerClient() }`.
 *                drop is called whenever open was ATTEMPTED, even when open threw part-way (ctx is then null), and the
 *                copy counts as dropped only when drop answers true
 *   onRestored   called once the restore has succeeded and before the policy or any town or World program runs: the
 *                CLI consumes the raw capture there (Rivet's lead review M1). If it throws, the run stops (`internal`)
 *                rather than run repository code beside a raw capture
 *   budget       { cpu_s, memory_bytes, wall_s }
 *   meter        unitMeter() by default; the suite passes its own, since no test runs inside the unit
 */
export async function runShadow({
  captureDir, workDir, office, officeSha, townRepo, worldRepo, scratch, onRestored = null,
  budget = DEFAULT_BUDGET, now = () => Date.now(), node = process.execPath, maxLagMs = MAX_RUN_LAG_MS, log = () => {},
  meter = unitMeter(),
}) {
  const runId = newRunId();
  const startMs = now();
  const started = new Date(startMs).toISOString();
  const cpuSeconds = meter.cpuSeconds;
  const cpu0 = cpuSeconds();
  mkdirSync(workDir, { recursive: true, mode: 0o700 });
  const home = join(workDir, "home"), tmp = join(workDir, "tmp");
  mkdirSync(home, { recursive: true }); mkdirSync(tmp, { recursive: true });

  const stages = STAGES.map((name) => ({ name, outcome: "not-run", ms: 0 }));
  const at = (name) => stages.find((s) => s.name === name);
  let refusal = null, exhausted = false, diskPeak = 0;
  const sample = () => { diskPeak = Math.max(diskPeak, dirBytes(workDir) + (scratchCtx?.diskBytes?.() ?? 0)); };
  const wallLeftMs = () => budget.wall_s * 1000 - (now() - startMs);

  /**
   * One child, its environment built. Its stdout goes to `out` (or a file of its own) and its stderr to `<out>.err`, both
   * in the run's directory, as deploy/settlement-shadow.sh's `> "$WORK/…" 2>"$WORK/….err"`: nothing is buffered in
   * this process, and neither ever enters the verdict.
   */
  let execSeq = 0;
  const exec = (cmd, args, { cwd, out = null }) => new Promise((resolve, reject) => {
    const left = wallLeftMs();
    if (left <= 0) return reject(new StageStop("budget-exhausted", { outcome: "budget" }));
    const outPath = out ?? join(workDir, "logs", `${++execSeq}-${cmd.split("/").pop()}.out`);
    mkdirSync(dirname(outPath), { recursive: true });
    const fds = [openSync(outPath, "w", 0o600), openSync(`${outPath}.err`, "w", 0o600)];
    let child;
    try { child = spawn(cmd, args, { cwd, env: env(), stdio: ["ignore", fds[0], fds[1]] }); }
    finally { for (const fd of fds) closeSync(fd); }
    let timedOut = false;
    const t = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, left);
    child.on("error", (e) => { clearTimeout(t); reject(e); });
    child.on("close", (code) => {
      clearTimeout(t);
      // the stderr's head and tail go to the run's own log (the unit's journal on the Beelink), never into the verdict
      const said = headTail(`${outPath}.err`);
      if (said) log(`[${cmd.split("/").pop()} ${args[0] ?? ""}] ${said}`);
      if (timedOut) return reject(new StageStop("budget-exhausted", { outcome: "budget" }));
      resolve({ code, stdout: readFileSync(outPath) });
    });
  });

  let scratchCtx = null, envCache = null, openAttempted = false;
  const env = () => (envCache ??= childEnv(scratchCtx, { home, tmp }));

  const stage = async (name, fn) => {
    if (refusal || exhausted) return;
    const t0 = now();
    try {
      await fn();
      at(name).outcome = "ok";
    } catch (e) {
      const stop = e instanceof StageStop ? e : new StageStop("internal");
      if (!(e instanceof StageStop)) log(`[settlement-shadow] ${name}: ${String(e?.message ?? e).split("\n")[0]}`);
      at(name).outcome = stop.outcome;
      refusal = { stage: name, code: stop.code, count: stop.count };
      if (stop.code === "budget-exhausted") exhausted = true;
    } finally {
      at(name).ms = Math.max(0, now() - t0);
      sample();
      if (!exhausted && cpuSeconds() - cpu0 > budget.cpu_s) {
        exhausted = true;
        if (!refusal) { refusal = { stage: name, code: "budget-exhausted", count: null }; at(name).outcome = "budget"; }
      }
    }
  };
  const ok = (r, code, outcome = "refused") => { if (r.code !== 0) throw new StageStop(code, { outcome }); return r; };
  const git = (args, cwd) => exec("git", args, { cwd }).then((r) => ok(r, "internal", "failed"));

  // ── verify-capture ──
  const checked = await verifyCapture(captureDir, { now: startMs, maxLagMs });
  if (!checked.manifest) return { verdict: null, code: checked.code };
  const m = checked.manifest;
  const pins = { office: officeSha ?? null, world: m.pins.world, town: m.pins.town, law: null };
  let restoredAt = null, snapshot = { window_id: null, digest: null };
  const work = { town: join(workDir, "town"), cap: join(workDir, "world-cap"), shadow: join(workDir, "shadow") };
  const file = (n) => join(workDir, n);

  await stage("verify-capture", async () => {
    if (!checked.ok) throw new StageStop(checked.code);
    for (const [repo, sha] of [[townRepo, m.pins.town], [worldRepo, m.pins.world]]) {
      if (await catFile(repo, sha) !== 0) throw new StageStop("pin-missing");
    }
  });

  // ── restore, policy, open-window: the copy ──
  await stage("restore", async () => {
    try { openAttempted = true; scratchCtx = await scratch.open({ runId, manifest: m }); await scratch.restore(checked.dump, scratchCtx); }
    catch (e) { log(`[settlement-shadow] restore: ${String(e?.message ?? e).split("\n")[0]}`); throw new StageStop("restore-failed"); }
    restoredAt = new Date(now()).toISOString();
    // the raw capture is no longer needed by anything: it goes now, before the first town or World program runs
    if (onRestored) {
      try { await onRestored(); }
      catch (e) { log(`[settlement-shadow] the capture could not be consumed after the restore: ${String(e?.message ?? e).split("\n")[0]}`); throw new StageStop("internal"); }
    }
  });
  const owner = async (fn) => { const c = await scratchCtx.ownerClient(); try { return await fn(c); } finally { await c.end(); } };
  await stage("policy", async () => {
    try {
      await owner(async (c) => {
        await c.query(policySql());
        const { rows } = await c.query(READBACK_SQL);
        const p = readbackProblems(rows);
        if (p.length) { log(`[settlement-shadow] policy readback: ${p.join(", ")}`); throw new StageStop("policy-failed"); }
      });
    } catch (e) { if (e instanceof StageStop) throw e; log(`[settlement-shadow] policy: ${e.message}`); throw new StageStop("policy-failed"); }
  });
  await stage("open-window", async () => {
    await owner(async (c) => {
      const { rows } = await c.query("SELECT id FROM windows WHERE status = 'open' ORDER BY id");
      if (rows.length !== 1) throw new StageStop("open-window-count", { count: rows.length });
      if (Number(rows[0].id) !== m.window.id) throw new StageStop("wrong-copy");
      const { rows: [law] } = await c.query("SELECT sha FROM projection_heads WHERE repo = 'world-law'");
      if (!law?.sha || !/^[0-9a-f]{40}$/.test(law.sha)) throw new StageStop("pin-missing");
      // the law the copy was cleared under must be a World commit we hold: the fold reads its ruling there, and a law it
      // cannot read leaves the settlement unread while every stage still exits 0
      if (await catFile(worldRepo, law.sha) !== 0) throw new StageStop("pin-missing");
      pins.law = law.sha;
    });
  });

  // ── the chain: the box's own programs, on the copy ──
  const N = String(m.window.id);
  await stage("clear", async () => {
    await git(["clone", "-q", "--local", "--no-checkout", townRepo, work.town], workDir);
    await git(["-C", work.town, "checkout", "-q", "--detach", m.pins.town], workDir);
    await git(["clone", "-q", "--local", "--no-checkout", worldRepo, work.cap], workDir);
    await git(["-C", work.cap, "checkout", "-q", "--detach", m.pins.world], workDir);
    const r = await exec(node, [join(office, "world2/tools/clearing-job.mjs"), "--window", N, "--town-repo", work.town, "--world-repo", work.cap],
      { cwd: office, out: file("clearing.out") });
    ok(r, "clearing-refused");
  });
  await stage("docket", async () => {
    const r = ok(await exec(node, [join(office, "world2/tools/await-clearing.mjs"), "--since", started, "--rehearse"], { cwd: office, out: file("docket.json") }), "docket-wrong-window");
    let d = null;
    try { d = JSON.parse(r.stdout.toString("utf8")); } catch { /* below */ }
    if (Number(d?.window) !== m.window.id) throw new StageStop("docket-wrong-window", { outcome: "refused" });
    await owner(async (c) => {
      const { rows: [s] } = await c.query("SELECT digest FROM world_snapshots WHERE window_id = $1 ORDER BY id DESC LIMIT 1", [m.window.id]);
      snapshot = { window_id: m.window.id, digest: s?.digest && /^[0-9a-f]{64}$/.test(s.digest) ? s.digest : null };
    });
  });
  await stage("fold-input", async () => {
    await git(["clone", "-q", "--local", "--no-checkout", worldRepo, work.shadow], workDir);
    await git(["-C", work.shadow, "checkout", "-q", "-B", "main", m.pins.world], workDir);
    // NO PUBLICATION: the clone's only remote pushes nowhere, so nothing in the chain can reach the World's origin
    await git(["-C", work.shadow, "remote", "set-url", "--push", "origin", "file:///nonexistent/postmark-shadow-publishes-nothing"], workDir);
    ok(await exec(node, [join(office, "world2/tools/fold-input-cli.mjs"), "--world-sha", m.pins.world, "--town-clone", work.town,
      "--town-sha", m.pins.town, "--window", N, "--world-repo", work.shadow], { cwd: office, out: file("fold-input.json") }), "fold-refused");
    const input = JSON.parse(readFileSync(file("fold-input.json"), "utf8"));
    writeFileSync(file("stakes.json"), `${JSON.stringify(input.stakes ?? [], null, 1)}\n`);
  });
  await stage("writedown", async () => {
    ok(await exec(node, [join(office, "src/store-writedown.mjs"), "--input", file("fold-input.json"), "--world", work.shadow], { cwd: office, out: file("store.json") }), "writedown-refused");
  });
  await stage("sweep", async () => {
    ok(await exec(node, ["tools/settlement-sweep.mjs", "--stakes", file("stakes.json"), "--json"], { cwd: work.shadow, out: file("sweep.json") }), "sweep-refused");
  });
  await stage("harm", async () => {
    if (!existsSync(join(work.shadow, "tools/harm-gate.mjs"))) throw new StageStop("harm-could-not-gate");
    const r = await exec(node, ["tools/harm-gate.mjs", "--repo", work.shadow, "--sweep", file("sweep.json"), "--base", m.pins.world,
      "--stakes", file("stakes.json"), "--json"], { cwd: work.shadow, out: file("harm.json") });
    if (r.code === 0) return;
    let named = null;
    try { named = JSON.parse(r.stdout.toString("utf8")); } catch { /* could not gate */ }
    if (r.code === 1 && Array.isArray(named?.checks)) throw new StageStop("harm-named", { outcome: "refused", count: named.checks.filter((c) => !c.ok).length });
    throw new StageStop("harm-could-not-gate");
  });
  await stage("suite", async () => {
    ok(await exec("npm", ["test", "--silent"], { cwd: work.shadow, out: file("suite.log") }), "suite-red");
  });

  // ── drop: always, whenever a copy was ever begun ──
  // Rivet's lead review M2: an open that threw part-way may have started a server, so "no context" is not "nothing to
  // drop". Only a run that never tried to open a copy has nothing to drop; otherwise the provider's own answer decides,
  // and it answers true only when its server is confirmed stopped and its files are gone.
  const tDrop = now();
  let dropped = !openAttempted;
  if (openAttempted) {
    try { dropped = (await scratch.drop(scratchCtx)) === true; } catch (e) { log(`[settlement-shadow] drop: ${String(e?.message ?? e).split("\n")[0]}`); dropped = false; }
  }
  at("drop").outcome = dropped ? "ok" : "failed";
  at("drop").ms = Math.max(0, now() - tDrop);
  if (!dropped && !refusal) refusal = { stage: "drop", code: "drop-failed", count: null };

  const end = now();
  const verdict = composeVerdict({
    run_id: runId,
    window: { id: m.window.id, opens_at: m.window.opens_at, closes_at: m.window.closes_at },
    capture: { id: m.id, at: m.captured_at, dump_sha256: m.dump_sha256, dump_bytes: m.dump_bytes, manifest_sha256: checked.manifest_sha256,
      cost: { cpu_s: m.cost?.cpu_s ?? null, wall_s: m.cost?.wall_s ?? null } },
    copy: { capture_id: m.id, restored_at: restoredAt, policy: policyPin(), dropped },
    pins, snapshot,
    started_at: started, completed_at: new Date(end).toISOString(),
    stages, refusal,
    resources: {
      cpu_s: Math.round((cpuSeconds() - cpu0) * 100) / 100, max_rss_bytes: meter.peakMemoryBytes(), disk_peak_bytes: diskPeak,
      wall_s: Math.round((end - startMs) / 10) / 100, budget: { cpu_s: budget.cpu_s, memory_bytes: budget.memory_bytes, wall_s: budget.wall_s }, exhausted,
    },
  });
  return { verdict };
}

/** The run's directory, removed whole (the CLI's last act; the work files never leave the Beelink). */
export function removeWork(workDir) { rmSync(workDir, { recursive: true, force: true }); }
