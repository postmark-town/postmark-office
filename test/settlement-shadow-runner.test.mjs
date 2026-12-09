// settlement-shadow-runner.test.mjs — THE OPEN WINDOW, CLEARED FOR REAL ON A COPY, AND ONLY A VERDICT OUT (POS-1462).
//
//   node --test --test-timeout=600000 test/settlement-shadow-runner.test.mjs
//
// The brief's falsifiers, on invented data:
//   (a) an open claim absent from the last closed docket reaches the rehearsal: the old `--rehearse` on the same copy
//       names the closed window, whose docket does not hold it; the runner clears the open window and folds it;
//   (b) an open composition that refuses, refuses (would-refuse, at its stage, with its code);
//   (c) a stale copy, a wrong copy and an absent pin fail closed (incomplete, never would-settle);
//   (d) environment leakage cannot connect to prod or Testing: the runner's process carries decoy store settings that
//       name a second database, and nothing in that database moves;
//   (e) no publication is reachable: the World's origin is untouched, and the run's World clone pushes nowhere.
//
// WHAT RUNS FOR REAL: the runner (src/settlement-shadow/runner.mjs), the real world2/tools/clearing-job.mjs with its
// stamp ingest over the suite's own town clone, the real await-clearing.mjs --rehearse, fold-input-cli.mjs,
// store-writedown.mjs, and the World's own settlement-sweep.mjs and harm-gate.mjs, against the suite's store (a real
// PostgreSQL). WHAT DOES NOT: the dump and its restore (pg_dump and pg_restore are the box's; the copy is seeded here
// instead), and the World's full `npm test`, which a fixture commit replaces with one quick script (its outcome is
// what the run reads). The private cluster is tested on its own (test/settlement-shadow-cluster below, same file).

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";
import { NO_STORE, startStore } from "./helpers/embedded-store.mjs";
import { cpuSeconds, runShadow, UNIT, unitMeter } from "../src/settlement-shadow/runner.mjs";
import { buildManifest, DUMP_FILE, MANIFEST_FILE } from "../src/settlement-shadow/manifest.mjs";
import { verdictProblems } from "../src/settlement-shadow/verdict.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOWN = join(ROOT, "town-clone");
const WORLD = process.env.POSTMARK_WORLD_CLONE ?? join(ROOT, "world-clone");
const WHY_SKIP = !existsSync(join(TOWN, "WHITE_PAGES")) ? "no town clone beside the office (the suite's town-clone)"
  : !existsSync(join(WORLD, "tools", "settlement-sweep.mjs")) ? "no World checkout (set POSTMARK_WORLD_CLONE)" : false;
const scratch = tempDir("postmark-shadow-runner-");
after(() => { try { rmSync(scratch, { recursive: true, force: true, maxRetries: 5 }); } catch { /* litter */ } });
let seq = 0;
const fresh = (n) => join(scratch, `${n}-${++seq}`);
const git = (cwd, ...a) => execFileSync("git", ["-C", cwd, ...a], { encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "fx", GIT_AUTHOR_EMAIL: "fx@x.invalid", GIT_COMMITTER_NAME: "fx", GIT_COMMITTER_EMAIL: "fx@x.invalid" } }).trim();
const hex24 = () => Array.from({ length: 24 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("");

/** The World at the suite's commit, with its full suite replaced by one quick script; SUITE_RED makes it red. */
function fixtureWorld({ suite = "green" } = {}) {
  const dir = fresh("world");
  execFileSync("git", ["-c", "advice.detachedHead=false", "clone", "-q", "--local", WORLD, dir], { stdio: "ignore" });
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  pkg.scripts = { test: suite === "green" ? "node -e \"process.exit(0)\"" : "node -e \"console.log('not ok 1 - a world test'); process.exit(1)\"" };
  writeFileSync(join(dir, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
  git(dir, "commit", "-qam", "fixture: the World's suite, quick");
  return { dir, sha: git(dir, "rev-parse", "HEAD"), originHead: git(dir, "rev-parse", "HEAD") };
}

const WIN = 400;
// one instant for every window, whole seconds: the candle's windows tile time exactly (a trigger refuses a hole)
const BASE = Math.floor((Date.now() - 2 * 3600e3) / 1000) * 1000;
const OPENS = (id) => new Date(BASE - (WIN - id) * 12 * 3600e3);
const box = (at, ext) => `((${at.x - ext.w / 2},${at.y - ext.h / 2}),(${at.x + ext.w / 2},${at.y + ext.h / 2}))`;

/** A copy of prod: window WIN-1 closed with claim A locked into a standing mark; window WIN open holding claim B, pending. */
async function seedCopy(store, { secondOpen = false, noLaw = false, law = "1".repeat(40) } = {}) {
  const c = await store.connect("world2_owner");
  try {
    for (const id of [WIN - 1, WIN]) {
      const opens = OPENS(id).toISOString();
      await c.query(`INSERT INTO windows (id, opens_at, closes_at, status, cleared_at) VALUES ($1, $2, $2::timestamptz + interval '12 hours', $3, $4)`,
        [id, opens, id === WIN ? "open" : "closed", id === WIN ? null : new Date(OPENS(id).getTime() + 12 * 3600e3).toISOString()]);
    }
    if (secondOpen) await c.query(`INSERT INTO windows (id, opens_at, closes_at, status) VALUES ($1, now(), now() + interval '12 hours', 'open')`, [WIN + 1]);
    // the law the copy was cleared under is a World commit (the fold reads its ruling at that sha)
    if (!noLaw) await c.query("INSERT INTO projection_heads (repo, sha, ingested_at) VALUES ('world-law', $1, now())", [law]);
    await c.query(`INSERT INTO households (slug, ord, name, residents, since, declared_by) VALUES ('starforge', 0, 'Starforge', ARRAY['rei','wright'], '2026-08-01', 'wright')`);
    const A = { x: 9100, y: 9100 }, B = { x: 9300, y: 9300 }, ext = { w: 4, h: 4 };
    // wright's own parcel around both: what wright sites there stands at home, so no stake is owed behind it
    const P = { x: 9200, y: 9200 }, pext = { w: 600, h: 600 };
    await c.query(`INSERT INTO marks (id, slug, kind, owner, household, body, geometry, bbox, status, locked_window, data)
       VALUES ('c0000000-0000-4000-8000-000000001462', 'wright/home', 'parcel', 'wright', 'solo:wright', 'Home.', $1, $2::box, 'standing', $3, '{}')`,
      [JSON.stringify({ at: P, extent: pext }), box(P, pext), WIN - 1]);
    const { rows: [a] } = await c.query(
      `INSERT INTO claims (window_id, class, claimant, household, status, decided_at, body, geometry, bbox, stake, data, slug)
       VALUES ($1, 'sited', 'wright', 'solo:wright', 'locked', now(), 'A lamp.', $2, $3::box, 0, '{"tier":"home"}', 'wright/the-lamp') RETURNING id`,
      [WIN - 1, JSON.stringify({ slug: "wright/the-lamp", at: A, extent: ext }), box(A, ext)]);
    await c.query(`INSERT INTO marks (id, slug, kind, owner, household, body, geometry, bbox, status, locked_window, data)
       VALUES ($1, 'wright/the-lamp', 'sited', 'wright', 'solo:wright', 'A lamp.', $2, $3::box, 'standing', $4, '{"tier":"home"}')`,
      [a.id, JSON.stringify({ at: A, extent: ext }), box(A, ext), WIN - 1]);
    await c.query(`INSERT INTO claims (window_id, class, claimant, household, status, body, geometry, bbox, stake, data, slug)
       VALUES ($1, 'sited', 'wright', 'solo:wright', 'pending', 'A bell, filed after the last close.', $2, $3::box, 0, '{"tier":"home","date":"2026-12-20"}', 'wright/the-bell')`,
      [WIN, JSON.stringify({ slug: "wright/the-bell", at: B, extent: ext }), box(B, ext)]);
  } finally { await c.end(); }
}

/** A capture directory for the seeded copy: a stand-in dump (the restore is the box's), its manifest, at `capturedAt`. */
async function captureFor({ town, world, capturedAt = new Date(Date.now() - 10 * 60e3).toISOString(), window = WIN } = {}) {
  const dir = fresh("capture");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, DUMP_FILE), "a stand-in for prod's custom-format dump; the copy is seeded, not restored\n");
  const opens = OPENS(window).toISOString(), closes = new Date(OPENS(window).getTime() + 12 * 3600e3).toISOString();
  const m = await buildManifest({ capturedAt, dumpPath: join(dir, DUMP_FILE), window: { id: window, opens_at: opens, closes_at: closes },
    pins: { office: null, town, world }, cost: { cpu_s: 12.5, wall_s: 30 } });
  writeFileSync(join(dir, MANIFEST_FILE), `${JSON.stringify(m, null, 1)}\n`);
  return dir;
}

/** The suite's store as the scratch copy: named a shadow's, seeded rather than restored, dropped by stopping it. */
async function storeScratch(seedOpts = {}) {
  const store = await startStore({ db: `shadow_${hex24()}` });
  let dropped = false;
  return {
    store,
    dropped: () => dropped,
    provider: {
      async open() {
        await seedCopy(store, seedOpts);
        return { host: "127.0.0.1", port: Number(new URL(store.url("world2_owner")).port), database: store.database, password: "local", ownerClient: () => store.connect("world2_owner") };
      },
      async restore() { /* seeded in open: pg_restore is the box's */ },
      async drop() { await store.stop(); dropped = true; return true; },
    },
  };
}

const townSha = () => git(TOWN, "rev-parse", "HEAD");
// no test runs inside the batch's unit, whose cgroup is what measures it on the Beelink (unitMeter, tested below); the
// suite's host is shared, so the runs here are metered by this process alone
const TEST_METER = { where: "test", cpuSeconds, peakMemoryBytes: () => process.resourceUsage().maxRSS * 1024 };

test("THE METER: only the batch's own unit cgroup measures it; anywhere else memory is unmeasured, so never green", () => {
  const root = fresh("cg");
  const unitDir = join(root, "system.slice", UNIT), shared = join(root, "user.slice", "user-1000.slice", "session-1.scope");
  for (const [d, peak, usec] of [[unitDir, 1234567890, 4500000], [shared, 7373955072, 99000000]]) {
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, "memory.peak"), `${peak}\n`);
    writeFileSync(join(d, "cpu.stat"), `usage_usec ${usec}\nuser_usec 1\nsystem_usec 1\n`);
  }
  const proc = (p) => { const f = join(root, `cgroup-${++seq}`); writeFileSync(f, `0::${p}\n`); return f; };
  const inUnit = unitMeter({ procCgroup: proc(`/system.slice/${UNIT}`), cgroupRoot: root });
  assert.deepEqual([inUnit.where, inUnit.peakMemoryBytes(), inUnit.cpuSeconds()], ["unit", 1234567890, 4.5], "inside the unit: the cgroup's peak and cpu, PostgreSQL included");
  const outside = unitMeter({ procCgroup: proc("/user.slice/user-1000.slice/session-1.scope"), cgroupRoot: root });
  assert.deepEqual([outside.where, outside.peakMemoryBytes()], ["process", null], "a shared cgroup's 7 GB is not the run's: unmeasured");
  const lookalike = unitMeter({ procCgroup: proc(`/system.slice/not-${UNIT}`), cgroupRoot: root });
  assert.equal(lookalike.peakMemoryBytes(), null, "a unit merely named like it is not it");
  assert.equal(unitMeter({ procCgroup: join(root, "no-such-file"), cgroupRoot: root }).peakMemoryBytes(), null, "no cgroup v2: unmeasured");
});

test("(a) THE OPEN WINDOW: a claim filed after the last close reaches the rehearsal, where the old --rehearse never sees it", { skip: WHY_SKIP }, async (t) => {
  const world = fixtureWorld();
  const s = await storeScratch({ law: world.sha }).catch((e) => ({ failed: e }));
  if (s.failed) assert.fail(`${NO_STORE}: ${s.failed.message}`);
  // the old question on the same copy, before the run: the newest CLOSED window, whose docket cannot hold the bell
  const ctx = await s.provider.open();
  const old = spawnSync(process.execPath, [join(ROOT, "world2/tools/await-clearing.mjs"), "--since", new Date().toISOString(), "--rehearse"],
    { cwd: ROOT, encoding: "utf8", env: { PATH: process.env.PATH, WORLD2_PG: "1", WORLD2_PG_URL: s.store.url("office_api") } });
  assert.equal(JSON.parse(old.stdout).window, WIN - 1, "the prod shadow's question names the settled window");
  s.provider.open = async () => ctx; // seeded once
  const work = fresh("work");
  const log = [];
  const { verdict } = await runShadow({ captureDir: await captureFor({ town: townSha(), world: world.sha }), workDir: work, office: ROOT,
    officeSha: git(ROOT, "rev-parse", "HEAD"), townRepo: TOWN, worldRepo: world.dir, scratch: s.provider, log: (l) => log.push(l), meter: TEST_METER });
  t.diagnostic(log.join("\n").slice(0, 4000));
  assert.deepEqual(verdictProblems(verdict), []);
  assert.match(readFileSync(join(work, "clearing.out"), "utf8"), /CLEARED window 400 .*"locked":1,"refused":0/, "the scratch clearing locked the bell");
  const docket = JSON.parse(readFileSync(join(work, "docket.json"), "utf8"));
  assert.equal(docket.window, WIN, "the rehearsal's docket is the OPEN window's, cleared on the copy");
  assert.match(readFileSync(join(work, "fold-input.json"), "utf8"), /wright\/the-bell/, "and the bell is in what the fold reads");
  assert.equal(verdict.status, "would-settle", JSON.stringify({ ...verdict, stages: undefined }));
  assert.equal(verdict.window.id, WIN);
  assert.equal(verdict.snapshot.window_id, WIN);
  assert.match(verdict.snapshot.digest, /^[0-9a-f]{64}$/, "the scratch clearing sealed the window");
  assert.equal(verdict.copy.dropped, true);
  assert.equal(s.dropped(), true, "the scratch copy was dropped");
  // (e) nothing was published: the World's origin did not move, and the run's clone pushes nowhere
  assert.equal(git(world.dir, "rev-parse", "HEAD"), world.originHead);
  assert.match(git(join(work, "shadow"), "remote", "get-url", "--push", "origin"), /nonexistent\/postmark-shadow-publishes-nothing/);
});
