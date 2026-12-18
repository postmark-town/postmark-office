// dev-rehearsal-local.test.mjs — the dev rehearsal, end to end, on a local
// stand-in for the dev office (POS-354, part 5).
//
// test/helpers/dev-target.mjs builds what the box holds for dev: an embedded
// Postgres with every migration in this tree, scratch clones of this tree's town
// and world (no remotes), office.db hydrated and the town index in the store, the
// dev office's env file and the pens file, and this tree's office booted on them.
// Then tools/dev-rehearsal.mjs runs against it exactly as Wright runs it on the
// box: through the office's doors, the box's own jobs, and checks that read the store.
//
// HEAVY: minutes (a hydrate, a crossing, a clearing, three settlements with the
// world's checker suite). Locally it runs through `node G:/Postmark/pool/run-heavy.mjs`.
// A store that cannot start FAILS with the reason (embedded-store.mjs § NO_STORE).
//
// THE MISTS AT THEIR LAST KEYFRAME (POS-595). The stand-in's world has its Mists
// schedule moved so the wall stands at its last front now (dev-target.mjs §
// mistsAtLastKeyframe): to the wall, the crossing this runs at is one past the
// schedule's end. Until 10-12 the rehearsal claimed fixed ground at x 30000,
// which the wall has covered since crossing 244 (the door's 422); it now finds
// its ground in the preflight, and this run claims, clears and settles there.
//
// In CI it runs under its own cap (.github/scripts/suite-lib.mjs § a file's own
// cap): about 3× its measured CI time. Measured on CI on 2026-12-07 (POS-1424, five
// office suite runs): 389 to 578 s, a median near 480 s (it was 169 s on 10-09, before the
// whole crossing came in). 3× is about 1,440 s, so it declares the most the suite allows,
// FILE_CAP_MS (25 min). The deadline report below follows this declared cap.
// Raise it when the rehearsal's chain grows.
// suite-file-timeout: 1500000

import test, { after, before } from "node:test";
import assert from "node:assert/strict";

import { localDevTarget } from "./helpers/dev-target.mjs";
import { join } from "node:path";
import { appendFileSync, readFileSync } from "node:fs";
import childProcess, { execFileSync } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { Worker } from "node:worker_threads";
import { fileURLToPath, pathToFileURL } from "node:url";

import { PROD_DB, groundOf, groundTakenIn, mistsSafeBox, runRehearsal, renderReport, storeClients, targetFromFiles } from "../tools/dev-rehearsal.mjs";
import { OVERLAP } from "../world2/tools/overlap.mjs";
import { boxOf } from "../world2/tools/seed-import.mjs";
import { publishedSkeleton } from "../src/world-branches.mjs";

// WHERE DID IT STOP? (POS-1424). The file's cap is node's, outside this process: a run that outlasts it is killed
// and says only "timed out", so a hang and a slow run read the same (Office #1330, run 47619975591, both attempts).
// This block keeps, in memory, the last step the rehearsal entered, the last it completed (both read off the
// rehearsal's own log lines), the phase, and every child command still running (the child_process calls the
// rehearsal and its helpers make, seen at the seam), and says them:
//   - 15 s before the cap, from a worker thread, to stderr and the CI step summary. A worker, because the
//     rehearsal runs sync git calls (execFileSync) and a hung one blocks this thread's timers;
//   - 3 s before the cap, in CI only, as the failure of the end-to-end test, so the message carries it.
// It reads and reports; it changes no step, no assertion and no cap. The one edge: in CI a run that would have
// passed in the last 3 s of its cap now fails 3 s early, with this report (measured CI time is about 3 min).
// DEV_REHEARSAL_DIAG_CAP_MS stands in for the declared cap, to prove the report fires on a short one.
function renderDiag(st, startedAt, capMs, now, who) {
  const s = (ms) => `${Math.round(ms / 100) / 10} s`;
  const out = [`dev-rehearsal-local DEADLINE (${who}): last entered ${st.entered ? st.entered.id : "none"}, last completed ${st.completed ? `${st.completed.id} ${st.completed.verdict}` : "none"}, ${st.children.length} child command(s) outstanding, ${s(now - startedAt)} into a ${s(capMs)} cap`];
  out.push(`  phase: ${st.phase}`);
  out.push(`  last step entered:   ${st.entered ? `${st.entered.id} (${st.entered.title}), entered at +${s(st.entered.at - startedAt)}, running ${s(now - st.entered.at)}` : "none (no step was entered)"}`);
  out.push(`  last step completed: ${st.completed ? `${st.completed.id} ${st.completed.verdict} in ${s(st.completed.ms)}, at +${s(st.completed.at - startedAt)}` : "none"}`);
  out.push(`  outstanding child commands: ${st.children.length}`);
  for (const c of st.children) out.push(`    ${c.sync ? "SYNC call, blocking this thread" : `pid ${c.pid}`}, running ${s(now - c.since)}: ${c.cmd}`);
  return out.join("\n");
}
function watchdogMain() {
  const { workerData, parentPort } = require("node:worker_threads");
  const fs = require("node:fs");
  let st = workerData.state;
  let timer = null;
  parentPort.on("message", (m) => { if (m === "stop") { clearTimeout(timer); parentPort.close(); } else st = m; });
  timer = setTimeout(() => {
    const text = renderDiag(st, workerData.startedAt, workerData.capMs, Date.now(), "worker, 15 s before the cap");
    try { fs.writeSync(2, `${text}\n`); } catch { /* stderr gone */ }
    if (workerData.summary) try { fs.appendFileSync(workerData.summary, `\n### dev-rehearsal-local: deadline report\n\n~~~\n${text}\n~~~\n`); } catch { /* the stderr line stands */ }
  }, Math.max(0, workerData.startedAt + workerData.capMs - 15_000 - Date.now()));
}
const diag = (() => {
  const startedAt = Date.now() - Math.round(process.uptime() * 1000);
  const override = Number(process.env.DEV_REHEARSAL_DIAG_CAP_MS) || null;
  const header = /^\s*\/\/\s*suite-file-timeout:\s*(\d+)\s*$/m.exec(readFileSync(fileURLToPath(import.meta.url), "utf8"));
  const capMs = override ?? (header ? Number(header[1]) : 180_000);
  const st = { phase: "the file was loaded", entered: null, completed: null };
  const live = new Map();
  const snapshot = () => ({ ...st, children: [...live.values()] });
  let worker = null;
  try {
    worker = new Worker(`const renderDiag = ${renderDiag.toString()};\n(${watchdogMain.toString()})();`, { eval: true, workerData: { state: snapshot(), startedAt, capMs, summary: process.env.GITHUB_STEP_SUMMARY ?? null } });
    worker.unref();
    worker.on("error", () => { worker = null; });
  } catch { worker = null; /* no watchdog; the test-side deadline below still runs */ }
  const post = () => { try { worker?.postMessage(snapshot()); } catch { /* worker gone */ } };
  // the seam: every child command the rehearsal, dev-target and the store helpers start goes through
  // these three, and the named imports of node:child_process follow syncBuiltinESMExports()
  const real = { spawn: childProcess.spawn, spawnSync: childProcess.spawnSync, execFileSync: childProcess.execFileSync };
  const cmdOf = (file, args) => [file, ...(Array.isArray(args) ? args : [])].join(" ").slice(0, 240);
  let seq = 0;
  childProcess.spawn = function (...a) {
    const child = real.spawn.apply(this, a);
    if (child && child.pid) {
      const key = `p${child.pid}`;
      live.set(key, { cmd: cmdOf(a[0], a[1]), pid: child.pid, since: Date.now(), sync: false });
      child.once("exit", () => { live.delete(key); post(); });
      post();
    }
    return child;
  };
  for (const name of ["spawnSync", "execFileSync"]) {
    childProcess[name] = function (...a) {
      const key = `s${++seq}`;
      live.set(key, { cmd: cmdOf(a[0], a[1]), pid: null, since: Date.now(), sync: true });
      post();
      try { return real[name].apply(this, a); } finally { live.delete(key); post(); }
    };
  }
  syncBuiltinESMExports();
  return {
    phase(name) { st.phase = name; post(); },
    /** One line of the rehearsal's own log: "· <id>: <title>" enters a step, "  green (<s> s)" or "  RED (<s> s)" completes it. */
    line(l) {
      const e = /^· (\S+): (.*)$/.exec(l);
      if (e) { st.entered = { id: e[1], title: e[2], at: Date.now() }; st.phase = `step ${e[1]}`; post(); return; }
      const d = /^ {2}(green|RED) \(([\d.]+) s\)/.exec(l);
      if (d && st.entered) { st.completed = { id: st.entered.id, verdict: d[1], ms: Number(d[2]) * 1000, at: Date.now() }; post(); }
    },
    /** In CI (or under the override): a promise that rejects with the report 3 s before the cap. Elsewhere it never settles. */
    deadline() {
      if (!(process.env.GITHUB_ACTIONS || override)) return { promise: new Promise(() => {}), cancel() {} };
      let timer;
      const promise = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(renderDiag(snapshot(), startedAt, capMs, Date.now(), "the test's own deadline, 3 s before the cap"))), Math.max(0, startedAt + capMs - 3000 - Date.now()));
      });
      return { promise, cancel: () => clearTimeout(timer) };
    },
    stop() { try { worker?.postMessage("stop"); } catch { /* worker gone */ } },
  };
})();

let dev;
before(async () => {
  diag.phase("before(): localDevTarget (the store, the scratch clones, hydrate, the office boot)");
  dev = await localDevTarget({ mistsAtLastKeyframe: true });
  diag.phase("before() done");
}, { timeout: 20 * 60_000 });
after(async () => { try { await dev?.stop(); } finally { diag.stop(); } });

const target = (extra = {}) => ({ ...targetFromFiles({ envFile: dev.envFile, rolesFile: dev.rolesFile, office: dev.officeBase, prodPubKey: dev.prodKey, pinsDir: dev.pinsDir }), ...extra });

test("the rehearsal refuses a pen pointed at PROD's database before it writes anything", async () => {
  const t = target();
  t.urls = { ...t.urls, clearing_job: t.urls.clearing_job.replace(/\/[^/]+$/, `/${PROD_DB}`) };
  const lines = [];
  const r = await runRehearsal(t, { log: (l) => lines.push(l) });
  assert.equal(r.green, false);
  assert.equal(r.setup_failed, true);
  assert.match(lines[0], /^dev-rehearsal: REFUSED, the target store is not the dev office's own: clearing_job names world2_dev, PROD's store/);
  assert.equal(r.steps.length, 0, "no step ran");
});

test("the stand-in stands on its OWN seed: sandbox/seed is its scratch town's starting commit, never the source clone's moving tag (POS-940; POS-354)", () => {
  // Darko 2026-10-10 14:26:41Z: the stand-in depended on the box's sandbox/seed, which CI holds only when it is
  // reachable at the town pin, so a moved seed reddened the re-sign ("the clone has no refs/tags/sandbox/seed").
  // The source clone's own tag (e1af5b1a on 11-18) is not its HEAD (the pin, e9cb5e87), so this tells the two apart.
  const rev = (repo, ref) => execFileSync("git", ["-C", repo, "rev-parse", ref], { encoding: "utf8" }).trim();
  const source = fileURLToPath(new URL("../town-clone", import.meta.url));
  assert.equal(rev(dev.town, "refs/tags/sandbox/seed^{commit}"), rev(source, "HEAD"), "the stand-in's seed is the commit its scratch clone started on");
});

test("the preflight goes red on a dev office that does not read the store as prod's does", async () => {
  const t = target();
  t.env = { ...t.env, OFFICE_PAPERWORK_STORE: undefined, STAMP_KEY: undefined };
  const r = await runRehearsal(t, { only: ["preflight"] });
  assert.equal(r.green, false);
  const pre = r.steps.find((s) => s.id === "preflight");
  assert.ok(pre.problems.some((p) => /without OFFICE_PAPERWORK_STORE=1/.test(p)), pre.problems.join("; "));
  assert.ok(pre.problems.some((p) => /sets no STAMP_KEY, so its pens sign with PROD's key file/.test(p)), pre.problems.join("; "));
});

test("the preflight goes red when dev's key is prod's, and when the dev clone is not on dev's key (POS-354)", async () => {
  // the 10-07 instance: the dev root's key was a byte-identical copy of prod's
  const t = target();
  t.env = { ...t.env, STAMP_KEY: dev.prodKey };
  t.stampKey = dev.prodKey;
  const r = await runRehearsal(t, { only: ["preflight"] });
  assert.equal(r.green, false);
  const pre = r.steps.find((s) => s.id === "preflight");
  assert.ok(pre.problems.some((p) => /dev would sign with PROD's key/.test(p)), pre.problems.join("; "));
  assert.ok(pre.problems.some((p) => /tools\/stamp-pubkey\.pem is not the public half of dev's STAMP_KEY/.test(p)), pre.problems.join("; "));
});

let crossed = null;

test("one crossing, end to end, through the dev office's doors, the Mists at their last keyframe: green, every step read back from the store", async () => {
  const lines = [];
  // the sandbox step reads CI's verdict for the carried sha; this stand-in hands it one, and
  // test/dev-rehearsal.test.mjs drives the real lookup's every answer
  const sandboxVerdict = async (sha) => ({ runs: 1, status: "completed", conclusion: "success", url: "(the local stand-in's verdict)", head_sha: sha });
  diag.phase("test: the one crossing");
  const deadline = diag.deadline();
  let r;
  try { r = await Promise.race([runRehearsal(target({ sandboxVerdict }), { log: (l) => { lines.push(l); diag.line(l); } }), deadline.promise]); }
  finally { deadline.cancel(); }
  const text = renderReport(r);
  // ON FAILURE, THE REPORT GOES TO THE STEP SUMMARY TOO (POS-746): a test's own output lands only in its
  // shard's artifact, which a rerun replaces, so a red step was lost once. CI's step summary is kept per
  // attempt; locally the assertion below carries the report as before.
  if (!r.green && process.env.GITHUB_STEP_SUMMARY)
    try { appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n### dev-rehearsal-local: not green\n\n~~~\n${text}\n~~~\n`); } catch { /* the assertion still says it */ }
  // the store's own database: w2_devsandbox_rehearsal, or on a pool tree t<pid>_<n>_w2_devsandbox_rehearsal (POS-479)
  assert.match(dev.store.database, /^(t\d+_\d+_)?w2_devsandbox_rehearsal$/);
  assert.match(lines[0], new RegExp(`^dev-rehearsal: target store ${dev.store.database} \\(the dev office's, from .*\\); not world2_dev$`));
  // THE FIRST LINE NAMES THE STEP (POS-926): the suite verdict prints only an error's first line
  // (.github/scripts/suite-reporter.mjs), and the report's own first line is its guard, whatever went red.
  const stopped = r.steps.find((s) => !s.ok);
  assert.equal(r.green, true, `${stopped ? `RED at ${stopped.id}: ${stopped.problems[0]}` : `RED: ${r.error ?? "no step ran"}`}\n${text}`);
  const ran = r.steps.filter((s) => !s.pending).map((s) => s.id);
  assert.deepEqual(ran, ["preflight", "sign-in", "join", "resident", "letters", "crossing", "cutover", "claim", "clearing", "settle", "bless", "clearing-rerun", "by-hand", "refused-alone", "stamp-sandbox"], text);
  assert.deepEqual(r.steps.filter((s) => s.pending).map((s) => s.id), [], "no step is pending (POS-356 landed in #427)");
  // the ground the preflight found, inside the box the wall leaves at every keyframe (POS-595): the
  // box derived from the stand-in's own blessed skeleton, never a literal that a ruled move of the
  // border or the schedule would turn red (Wright's review of #494)
  const { mistsAt } = await import(pathToFileURL(join(dev.world, "tools", "world-engine.mjs")).href);
  const safe = mistsSafeBox(publishedSkeleton(dev.world).skeleton.mists, mistsAt);
  assert.ok(safe, "the stand-in's world carries the Mists");
  const where = `inside the Mists' safe box x ${safe.box.minX}..${safe.box.maxX}, y ${safe.box.minY}..${safe.box.maxY} (clear at keyframes ${safe.keyframes.join(", ")}, inset ${safe.insetM} m)`;
  const ground = r.steps.find((s) => s.id === "preflight").notes.find((n) => n.startsWith("ground: "));
  assert.match(ground ?? "", /^ground: the parcels at \(-?\d+, -?\d+\) and \(-?\d+, -?\d+\), /, text);
  assert.ok(ground.includes(`, ${where}, place `), `${ground}\n  wanted: ${where}`);
  crossed = r;
}, { timeout: 30 * 60_000 });

test("the store names the rehearsal's own standing parcels as covered ground, by the clearing's OVERLAP (POS-595)", async (t) => {
  if (!crossed?.green) return t.skip("the end-to-end run above did not go green");
  const s = await storeClients(target());
  try {
    const [row] = await s.q("clearing_job", "SELECT slug, geometry FROM marks WHERE kind = 'parcel' AND status = 'standing' AND slug = $1", [`rh-${crossed.run}-a/rh-${crossed.run}-ground`]);
    assert.ok(row, "the rehearsal's parcel stands in the store");
    const taken = groundTakenIn(s, OVERLAP, boxOf);
    // the by-hand parcel is the second house's (handle -c, POS-896); the ground and the lamp are the first's (-a)
    const own = /^the standing (parcel|sited) "rh-[0-9a-z]+-[ac]\/rh-[0-9a-z]+-(ground|by-hand|lamp)"$/;
    // the place it stands on: covered by it, the lamp on it, or the by-hand parcel beside it (one answer, LIMIT 1)
    assert.match((await taken(groundOf(row.geometry.at, 25))) ?? "", own);
    // a parcel's width east, sharing only an edge: still covered (the operator is inclusive)
    assert.match((await taken(groundOf({ x: row.geometry.at.x + 25, y: row.geometry.at.y }, 25))) ?? "", own);
    assert.equal(await taken(groundOf({ x: row.geometry.at.x + 26, y: row.geometry.at.y }, 25)), null);

    // A STANDING MARK THAT IS NOT A PARCEL covers ground too (Wright's review of #494): the clearing
    // would take a parcel over it, the search does not. The rehearsal's own lamp, copied 60 m east
    // onto open ground (the store's owner writes it, as the clearing's materialize would), covers a
    // place no parcel does, and is named by its kind.
    const lamp = `rh-${crossed.run}-a/rh-${crossed.run}-lamp`;
    const east = `${lamp}-east`;
    const o = await dev.store.connect("world2_owner");
    try {
      const cols = (await o.query("SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'marks' AND is_generated = 'NEVER' ORDER BY ordinal_position")).rows.map((c) => c.column_name);
      const pick = cols.map((c) => c === "id" ? "gen_random_uuid()" : c === "slug" ? "$2::text"
        : c === "geometry" ? "jsonb_set(geometry, '{at,x}', to_jsonb((geometry #>> '{at,x}')::numeric + 60))"
        : c === "bbox" ? "bbox + point(60, 0)" : `"${c}"`);
      const put = await o.query(`INSERT INTO marks (${cols.map((c) => `"${c}"`).join(", ")}) SELECT ${pick.join(", ")} FROM marks WHERE slug = $1 AND status = 'standing' RETURNING kind`, [lamp, east]);
      assert.equal(put.rows.length, 1, `the rehearsal's lamp ${lamp} stands in the store, to copy`);
      assert.notEqual(put.rows[0].kind, "parcel");
      assert.equal(await taken(groundOf({ x: row.geometry.at.x + 60, y: row.geometry.at.y }, 25)), `the standing ${put.rows[0].kind} "${east}"`);
    } finally {
      await o.query("DELETE FROM marks WHERE slug = $1", [east]).catch(() => {});
      await o.end();
    }
  } finally { await s.end(); }
});
