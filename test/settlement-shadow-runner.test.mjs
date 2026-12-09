// settlement-shadow-runner.test.mjs — THE OPEN WINDOW, CLEARED FOR REAL ON A COPY, AND ONLY A VERDICT OUT (POS-1462).
//
//   node --test --test-timeout=600000 test/settlement-shadow-runner.test.mjs
//
// suite-file-timeout: 600000
// (three whole runs of the real chain, each a clearing, a fold and a World sweep: ~170 s on a pool tree)
//
// THE COPY'S DATA POLICY (src/settlement-shadow/policy.mjs; Wright's fit on POS-1446, condition 3: "named in the box
// packet, against CORE-165's own scrub. It keeps every fold input and nothing that can sign in.") is held here first:
// every statement decided, the two it retains each still read by the chain where it says, every capability removed,
// and the whole policy run for real on the suite's store. ITS CAN-FAIL FLIPS: mark a capability statement `retain` (the
// capability test goes red); delete a retained reader's line from its file, or retain a statement with no reader (the
// evidence test goes red); apply the drafts statement (the store test finds the draft gone); drop a statement from
// CORE165 (the verbatim test goes red where train/2026-w50 reads).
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
// what the run reads).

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
import { CORE165, policyPin, policySql, READBACK_SQL, readbackProblems } from "../src/settlement-shadow/policy.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

// ── the copy's data policy ───────────────────────────────────────────────────

test("POLICY: every CORE-165 statement is decided by name, and each one retained names the chain's line that reads it", () => {
  for (const s of CORE165) {
    assert.ok(["apply", "retain"].includes(s.shadow), `${s.label}: decided`);
    assert.ok(s.ruled, `${s.label}: where Darko's word is`);
    if (s.shadow === "retain") {
      assert.ok(s.reader?.file && s.reader?.reads && s.why, `${s.label}: a retained statement says what reads it and why`);
      assert.ok(readFileSync(join(ROOT, s.reader.file), "utf8").includes(s.reader.reads),
        `${s.label}: ${s.reader.file} still reads "${s.reader.reads}" (if it no longer does, the statement can apply)`);
    }
  }
  assert.deepEqual(CORE165.filter((s) => s.shadow === "retain").map((s) => s.label), ["claims_drafts", "households_human_likeness"]);
  assert.equal(new Set(CORE165.map((s) => s.label)).size, CORE165.length);
});

test("POLICY: nothing that can sign in or sign survives: every capability statement is applied, whatever else is retained", () => {
  const caps = CORE165.filter((s) => s.capability);
  assert.deepEqual(caps.map((s) => s.label), ["oauth_tokens", "oauth_codes", "oauth_pending", "oauth_key_claims", "berths_token_hash", "harness_secret_address"]);
  for (const s of caps) assert.equal(s.shadow, "apply", `${s.label} is a capability`);
  const sql = policySql();
  for (const s of caps) assert.ok(sql.includes(s.sql), `${s.label} is in what the shadow applies`);
  for (const s of CORE165.filter((x) => x.shadow === "retain")) assert.ok(!sql.includes(s.sql), `${s.label} is not`);
  assert.match(sql, /^BEGIN;\n[\s\S]*\nCOMMIT;$/, "one transaction");
  assert.match(policyPin(), /^shadow-policy\/1@[0-9a-f]{64}$/);
});

// CORE-165's file lives on train/2026-w50 (the UAT kit); this train was cut from main and does not carry it. Where the
// ref is in the clone, every statement here is checked against it verbatim, and it holds no statement this file lacks.
const W50 = (() => {
  try { return execFileSync("git", ["-C", ROOT, "show", "origin/train/2026-w50:deploy/uat/scrub.sql"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); }
  catch { return null; }
})();
test("POLICY: the decided statements are CORE-165's own, verbatim, and all of them", { skip: W50 ? false : "origin/train/2026-w50 is not in this clone (CI fetches one branch); the statements are pinned by label above" }, () => {
  const statements = W50.split("\n").filter((l) => /^(DELETE|UPDATE) /.test(l)).map((l) => l.replace(/\s+--.*$/, ""));
  assert.deepEqual(new Set(statements), new Set(CORE165.map((s) => s.sql)), "the same statements, no more and no fewer");
});

test("POLICY on a real store: it removes every capability and the private rows it applies to, keeps the drafts and the households whole, and its readback holds", async (t) => {
  const store = await startStore({ db: "shadow_policy_test" }).catch((e) => ({ failed: e }));
  if (store.failed) assert.fail(`${NO_STORE}: ${store.failed.message}`);
  t.after(() => store.stop());
  const c = await store.connect("world2_owner");
  try {
    await c.query("INSERT INTO windows (id, opens_at, closes_at, status) VALUES (900, now() - interval '1 hour', now() + interval '11 hours', 'open')");
    await c.query("INSERT INTO households (slug, ord, since, declared_by, human, likeness_state) VALUES ('ember', 1, '2026-01-01', 'rei', 'Rei R.', '{\"request\": {\"x\": 1}, \"official\": \"p\"}')");
    await c.query("INSERT INTO claims (window_id, class, claimant, status) VALUES (900, 'mark', 'rei', 'draft')");
    await c.query("INSERT INTO oauth_tokens (token_hash) VALUES ('a-real-token-hash')");
    await c.query("INSERT INTO oauth_codes (code) VALUES ('a-code')");
    await c.query("INSERT INTO oauth_key_claims (ask_hash) VALUES ('an-ask')");
    await c.query("INSERT INTO oauth_berths (slug, token_hash) VALUES ('ember-berth', 'a-berth-hash')");
    await c.query("INSERT INTO household_harnesses (handle, household, kind, address, registered_at, secret) VALUES ('rei', 'ember', 'webhook', 'https://rei.example/agent', now(), 's3cret')");
    await c.query("INSERT INTO resident_notes (handle, household, body, written_at) VALUES ('rei', 'ember', 'a private note', now())");

    const before = (await c.query("SELECT count(*)::int AS n FROM claims WHERE status = 'draft'")).rows[0].n;
    await c.query(policySql());
    const { rows } = await c.query(READBACK_SQL);
    assert.deepEqual(readbackProblems(rows), [], JSON.stringify(rows));
    assert.equal((await c.query("SELECT count(*)::int AS n FROM claims WHERE status = 'draft'")).rows[0].n, before, "the drafts the clearing reads are kept");
    assert.deepEqual((await c.query("SELECT human, likeness_state FROM households WHERE slug = 'ember'")).rows[0],
      { human: "Rei R.", likeness_state: { request: { x: 1 }, official: "p" } }, "the households the seal hashes are kept whole");
    assert.equal((await c.query("SELECT token_hash FROM oauth_berths WHERE slug = 'ember-berth'")).rows[0].token_hash, "uat-scrubbed:ember-berth");
    assert.match((await c.query("SELECT address FROM household_harnesses")).rows[0].address, /^https:\/\/harness\.invalid\/uat-scrubbed\//, "no harness a run could reach");
  } finally { await c.end(); }
});

test("POLICY: the readback fails closed: a capability left, a label missing or twice, or an empty copy", () => {
  const good = [...READBACK_SQL.matchAll(/'((?:zero|present)_[a-z_]+)'/g)].map((m) => ({ label: m[1], n: m[1].startsWith("zero_") ? 0 : 3 }));
  assert.deepEqual(readbackProblems(good), []);
  assert.deepEqual(readbackProblems(good.map((r) => (r.label === "zero_oauth_tokens" ? { ...r, n: 1 } : r))), ["zero_oauth_tokens is 1"]);
  assert.deepEqual(readbackProblems(good.filter((r) => r.label !== "zero_oauth_codes")), ["zero_oauth_codes missing"]);
  assert.deepEqual(readbackProblems([...good, good[0]]), [`${good[0].label} counted twice`]);
  assert.deepEqual(readbackProblems(good.map((r) => (r.label === "present_households" ? { ...r, n: 0 } : r))), ["present_households is 0"]);
  assert.notDeepEqual(readbackProblems([]), []);
});

// ── the run ──────────────────────────────────────────────────────────────────
const TOWN = join(ROOT, "town-clone");
const WORLD = process.env.POSTMARK_WORLD_CLONE ?? join(ROOT, "world-clone");
const WHY_SKIP = !existsSync(join(TOWN, "WHITE_PAGES")) ? "no town clone beside the office (the suite's town-clone)"
  : !existsSync(join(WORLD, "tools", "settlement-sweep.mjs")) ? "no World checkout (set POSTMARK_WORLD_CLONE)"
  : !wrightsGround(WORLD) ? "the World holds no standing parcel of wright's to file the bell on" : false;
const scratch = tempDir("postmark-shadow-runner-");
after(() => { try { rmSync(scratch, { recursive: true, force: true, maxRetries: 5 }); } catch { /* litter */ } });
let seq = 0;
const fresh = (n) => join(scratch, `${n}-${++seq}`);
const git = (cwd, ...a) => execFileSync("git", ["-C", cwd, ...a], { encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "fx", GIT_AUTHOR_EMAIL: "fx@x.invalid", GIT_COMMITTER_NAME: "fx", GIT_COMMITTER_EMAIL: "fx@x.invalid" } }).trim();
const hex24 = () => Array.from({ length: 24 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("");

// the World's own suite, replaced by one quick script: green, or one that refuses a World holding the open window's bell
const SUITES = {
  green: "node -e \"process.exit(0)\"",
  "refuses-the-bell": "node -e \"const r=require('fs').readdirSync('WORLD/marks',{recursive:true}).some((p)=>String(p).split('/').includes('the-bell'));if(r)console.log('not ok 1 - the bell may not stand');process.exit(r?1:0)\"",
};
/** The World at the suite's commit, with its full suite replaced by one quick script (SUITES). */
function fixtureWorld({ suite = "green" } = {}) {
  const dir = fresh("world");
  execFileSync("git", ["-c", "advice.detachedHead=false", "clone", "-q", "--local", WORLD, dir], { stdio: "ignore" });
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  pkg.scripts = { test: SUITES[suite] };
  writeFileSync(join(dir, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
  git(dir, "commit", "-qam", "fixture: the World's suite, quick");
  return { dir, sha: git(dir, "rev-parse", "HEAD"), originHead: git(dir, "rev-parse", "HEAD") };
}

const WIN = 400;
// one instant for every window, whole seconds: the candle's windows tile time exactly (a trigger refuses a hole)
const BASE = Math.floor((Date.now() - 2 * 3600e3) / 1000) * 1000;
const OPENS = (id) => new Date(BASE - (WIN - id) * 12 * 3600e3);
const box = (at, ext) => `((${at.x - ext.w / 2},${at.y - ext.h / 2}),(${at.x + ext.w / 2},${at.y + ext.h / 2}))`;

/**
 * THE GROUND THE BELL IS FILED ON: wright's own standing parcel in the suite's World, read from it rather than invented.
 * The sweep publishes only what stands at home (or has escrow behind it), and the World caps a resident at one parcel,
 * so an invented parcel would be quarantined and the bell left drafted, never reaching the composition the World judges.
 */
function wrightsGround(worldDir) {
  try {
    const p = JSON.parse(readFileSync(join(worldDir, "WORLD", "world-state.json"), "utf8")).marks
      .find((m) => m.kind === "parcel" && m.by === "wright" && m.at && m.extent);
    return p ? { slug: p.id, at: p.at, extent: p.extent } : null;
  } catch { return null; }
}
const GROUND = wrightsGround(WORLD);
const HH = "hh:starforge"; // wright's household, as WORLD/households.json names it

/**
 * A copy of prod: window WIN-1 closed, with claim A (the lamp, invented ground) locked into a standing mark; window WIN
 * open, holding claim B (the bell) pending on wright's household's own parcel.
 */
async function seedCopy(store, { secondOpen = false, noLaw = false, law = "1".repeat(40) } = {}) {
  const c = await store.connect("world2_owner");
  try {
    for (const id of [WIN - 1, WIN]) {
      const opens = OPENS(id).toISOString();
      await c.query(`INSERT INTO windows (id, opens_at, closes_at, status, cleared_at) VALUES ($1, $2, $2::timestamptz + interval '12 hours', $3, $4)`,
        [id, opens, id === WIN ? "open" : "closed", id === WIN ? null : new Date(OPENS(id).getTime() + 12 * 3600e3).toISOString()]);
    }
    if (secondOpen) await c.query(`INSERT INTO windows (id, opens_at, closes_at, status) VALUES ($1, $2, $2::timestamptz + interval '12 hours', 'open')`, [WIN + 1, OPENS(WIN + 1).toISOString()]);
    // the law the copy was cleared under is a World commit (the fold reads its ruling at that sha)
    if (!noLaw) await c.query("INSERT INTO projection_heads (repo, sha, ingested_at) VALUES ('world-law', $1, now())", [law]);
    await c.query(`INSERT INTO households (slug, ord, name, residents, since, declared_by) VALUES ('starforge', 0, 'Starforge', ARRAY['rei','wright'], '2026-08-01', 'wright')`);
    const A = { x: 9100, y: 9100 }, B = { ...GROUND.at }, ext = { w: 4, h: 4 };
    // the household's parcel, standing in the copy exactly as the World holds it: the bell sited at its centre stands at
    // home, so no stake is owed behind it and the sweep publishes it
    await c.query(`INSERT INTO marks (id, slug, kind, owner, household, body, geometry, bbox, status, locked_window, data)
       VALUES ('c0000000-0000-4000-8000-000000001462', $1, 'parcel', 'wright', $2, 'Ground.', $3, $4::box, 'standing', $5, '{}')`,
      [GROUND.slug, HH, JSON.stringify({ at: GROUND.at, extent: GROUND.extent }), box(GROUND.at, GROUND.extent), WIN - 1]);
    const { rows: [a] } = await c.query(
      `INSERT INTO claims (window_id, class, claimant, household, status, decided_at, body, geometry, bbox, stake, data, slug)
       VALUES ($1, 'sited', 'wright', 'solo:wright', 'locked', now(), 'A lamp.', $2, $3::box, 0, '{"tier":"home"}', 'wright/the-lamp') RETURNING id`,
      [WIN - 1, JSON.stringify({ slug: "wright/the-lamp", at: A, extent: ext }), box(A, ext)]);
    await c.query(`INSERT INTO marks (id, slug, kind, owner, household, body, geometry, bbox, status, locked_window, data)
       VALUES ($1, 'wright/the-lamp', 'sited', 'wright', 'solo:wright', 'A lamp.', $2, $3::box, 'standing', $4, '{"tier":"home"}')`,
      [a.id, JSON.stringify({ at: A, extent: ext }), box(A, ext), WIN - 1]);
    await c.query(`INSERT INTO claims (window_id, class, claimant, household, status, body, geometry, bbox, stake, data, slug)
       VALUES ($1, 'sited', 'wright', $4, 'pending', 'A bell, filed after the last close.', $2, $3::box, 0, '{"tier":"home","date":"2026-12-20"}', 'wright/the-bell')`,
      [WIN, JSON.stringify({ slug: "wright/the-bell", at: B, extent: ext }), box(B, ext), HH]);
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

/** One run of the shadow over a capture, with the suite's meter; `env` is laid over the runner's OWN process while it runs. */
async function run({ world, scratch, capture, maxLagMs, env = {}, t }) {
  const work = fresh("work");
  const log = [];
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  try {
    const { verdict } = await runShadow({ captureDir: capture, workDir: work, office: ROOT, officeSha: git(ROOT, "rev-parse", "HEAD"),
      townRepo: TOWN, worldRepo: world.dir, scratch, log: (l) => log.push(l), meter: TEST_METER, ...(maxLagMs ? { maxLagMs } : {}) });
    t?.diagnostic(log.join("\n").slice(0, 3000));
    return { verdict, work };
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

/** Everything a leaked clearing, ingest or fold would move in a store, as one string. */
async function fingerprint(store) {
  const c = await store.connect("world2_owner");
  try {
    const { rows: [r] } = await c.query(`SELECT
      (SELECT json_agg(w ORDER BY w.id) FROM (SELECT id, status, cleared_at FROM windows) w) AS windows,
      (SELECT json_agg(x ORDER BY x.slug) FROM (SELECT slug, status, decided_at FROM claims) x) AS claims,
      (SELECT json_agg(m ORDER BY m.slug) FROM (SELECT slug, status, data FROM marks) m) AS marks,
      (SELECT json_agg(h ORDER BY h.repo) FROM (SELECT repo, sha FROM projection_heads) h) AS heads,
      (SELECT count(*) FROM world_snapshots) AS snapshots`);
    return JSON.stringify(r);
  } finally { await c.end(); }
}

test("(a)(d)(e) THE OPEN WINDOW: a claim filed after the last close reaches the rehearsal, where the old --rehearse never sees it; a decoy store named by the runner's own environment never moves; nothing is published", { skip: WHY_SKIP }, async (t) => {
  const world = fixtureWorld();
  const s = await storeScratch({ law: world.sha }).catch((e) => ({ failed: e }));
  if (s.failed) assert.fail(`${NO_STORE}: ${s.failed.message}`);
  // the old question on the same copy, before the run: the newest CLOSED window, whose docket cannot hold the bell
  const ctx = await s.provider.open();
  const old = spawnSync(process.execPath, [join(ROOT, "world2/tools/await-clearing.mjs"), "--since", new Date().toISOString(), "--rehearse"],
    { cwd: ROOT, encoding: "utf8", env: { PATH: process.env.PATH, WORLD2_PG: "1", WORLD2_PG_URL: s.store.url("office_api") } });
  assert.equal(JSON.parse(old.stdout).window, WIN - 1, "the prod shadow's question names the settled window");
  s.provider.open = async () => ctx; // seeded once
  // (d) a decoy "prod": the same open window and the same pending bell, in another database on the same server, named by
  // every store setting the runner's own process carries; a leak anywhere in the chain would clear it
  const decoy = await startStore({ db: "decoy_prod" });
  t.after(() => decoy.stop());
  await seedCopy(decoy, { law: world.sha });
  const before = await fingerprint(decoy);
  const d = new URL(decoy.url("world2_owner"));
  const decoyEnv = {
    PGHOST: d.hostname, PGPORT: d.port, PGDATABASE: decoy.database, PGUSER: "world2_owner", PGPASSWORD: "local",
    WORLD2_PG: "1", WORLD2_PG_URL: decoy.url("office_api"), WORLD2_CLEARING_URL: decoy.url("clearing_job"),
    WORLD2_INGEST_URL: decoy.url("law_ingester"), DATABASE_URL: decoy.url("world2_owner"),
  };
  const { verdict, work } = await run({ world, scratch: s.provider, capture: await captureFor({ town: townSha(), world: world.sha }), env: decoyEnv, t });
  assert.equal(await fingerprint(decoy), before, "(d) the decoy store did not move: no window cleared, no claim decided, no head ingested, nothing sealed");
  assert.deepEqual(verdictProblems(verdict), []);
  assert.match(readFileSync(join(work, "clearing.out"), "utf8"), /CLEARED window 400 .*"locked":1,"refused":0/, "the scratch clearing locked the bell");
  const docket = JSON.parse(readFileSync(join(work, "docket.json"), "utf8"));
  assert.equal(docket.window, WIN, "the rehearsal's docket is the OPEN window's, cleared on the copy");
  assert.match(readFileSync(join(work, "fold-input.json"), "utf8"), /wright\/the-bell/, "and the bell is in what the fold reads");
  const sweep = JSON.parse(readFileSync(join(work, "sweep.json"), "utf8"));
  assert.ok(sweep.published.some((p) => (p.id ?? p.mark ?? p) === "wright/the-bell"), `and the sweep composed it into the World: ${JSON.stringify({ published: sweep.published, left_drafted: sweep.left_drafted, quarantined: sweep.quarantined }).slice(0, 1500)}`);
  assert.equal(verdict.status, "would-settle", JSON.stringify({ ...verdict, stages: undefined }));
  assert.equal(verdict.window.id, WIN);
  assert.equal(verdict.snapshot.window_id, WIN);
  assert.match(verdict.snapshot.digest, /^[0-9a-f]{64}$/, "the scratch clearing sealed the window");
  assert.equal(verdict.copy.dropped, true);
  assert.equal(s.dropped(), true, "the scratch copy was dropped");
  // (e) nothing was published: the World's origin did not move, and the run's clone pushes nowhere
  assert.equal(git(world.dir, "rev-parse", "HEAD"), world.originHead);
  assert.match(git(join(work, "shadow"), "remote", "get-url", "--push", "origin"), /nonexistent\/postmark-shadow-publishes-nothing/);
  assert.equal(spawnSync("git", ["-C", join(work, "shadow"), "push", "-q", "origin", "HEAD:refs/heads/shadow-probe"], { env: { PATH: process.env.PATH } }).status === 0, false,
    "(e) a push from the run's World clone has nowhere to go");
  assert.equal(git(world.dir, "branch", "--list", "shadow-probe"), "", "(e) and the World's origin holds nothing from it");
});

test("(b) A REFUSING COMPOSITION REFUSES: the same open window, against a World whose own tests refuse the bell, would refuse at the suite", { skip: WHY_SKIP }, async (t) => {
  const world = fixtureWorld({ suite: "refuses-the-bell" });
  const s = await storeScratch({ law: world.sha }).catch((e) => ({ failed: e }));
  if (s.failed) assert.fail(`${NO_STORE}: ${s.failed.message}`);
  const { verdict, work } = await run({ world, scratch: s.provider, capture: await captureFor({ town: townSha(), world: world.sha }), t });
  t.diagnostic(`sweep: ${readFileSync(join(work, "sweep.json"), "utf8").slice(0, 1500)}`);
  assert.deepEqual(verdictProblems(verdict), []);
  assert.equal(verdict.status, "would-refuse", JSON.stringify({ ...verdict, stages: undefined }));
  assert.deepEqual(verdict.refusal, { stage: "suite", code: "suite-red", count: null });
  assert.deepEqual(verdict.stages.map((x) => x.outcome), [...Array(10).fill("ok"), "refused", "ok"], "every stage before it ran ok; the drop still ran");
  assert.equal(s.dropped(), true);
});

/** A scratch provider that must never be opened: a capture refused at verify-capture never reaches a database. */
const untouchable = () => {
  const calls = [];
  return { calls, provider: { async open() { calls.push("open"); throw new Error("opened"); }, async restore() { calls.push("restore"); }, async drop() { calls.push("drop"); return true; } } };
};

test("(c) STALE, DAMAGED AND UNPINNED CAPTURES FAIL CLOSED before a database is touched: incomplete, never green", { skip: WHY_SKIP }, async () => {
  const world = fixtureWorld();
  const cases = [
    ["a stale capture (older than the run's lag)", async () => ({ capture: await captureFor({ town: townSha(), world: world.sha }), maxLagMs: 60e3 }), "capture-stale"],
    ["a dump that is not the one the manifest names", async () => {
      const capture = await captureFor({ town: townSha(), world: world.sha });
      writeFileSync(join(capture, DUMP_FILE), "a different dump\n");
      return { capture };
    }, "capture-checksum"],
    ["a town pin this Beelink does not hold", async () => ({ capture: await captureFor({ town: "e".repeat(40), world: world.sha }) }), "pin-missing"],
    ["a World pin this Beelink does not hold", async () => ({ capture: await captureFor({ town: townSha(), world: "e".repeat(40) }) }), "pin-missing"],
  ];
  for (const [what, make, code] of cases) {
    const u = untouchable();
    const { verdict } = await run({ world, scratch: u.provider, ...(await make()) });
    assert.deepEqual(verdictProblems(verdict), [], what);
    assert.equal(verdict.status, "incomplete", what);
    assert.deepEqual([verdict.refusal.stage, verdict.refusal.code], ["verify-capture", code], what);
    assert.deepEqual(u.calls, [], `${what}: no copy was opened, so there was none to drop`);
    assert.equal(verdict.copy.restored_at, null, what);
  }
});

test("(c) WRONG COPIES AND ABSENT LAW FAIL CLOSED at the copy: incomplete, never green, and the copy is dropped", { skip: WHY_SKIP }, async () => {
  const world = fixtureWorld();
  const cases = [
    // the manifest says it captured window 399 while it was open; the copy restored holds window 400 open
    ["a copy that is not the capture's window", {}, () => ({ window: WIN - 1, capturedAt: new Date(OPENS(WIN).getTime() - 3600e3).toISOString() }), 6 * 3600e3, "wrong-copy"],
    ["a copy with two open windows", { secondOpen: true }, () => ({}), undefined, "open-window-count"],
    ["a copy with no law head", { noLaw: true }, () => ({}), undefined, "pin-missing"],
    ["a copy whose law is no World commit this Beelink holds", { law: "1".repeat(40) }, () => ({}), undefined, "pin-missing"],
  ];
  for (const [what, seed, capOpts, maxLagMs, code] of cases) {
    const s = await storeScratch({ law: world.sha, ...seed }).catch((e) => ({ failed: e }));
    if (s.failed) assert.fail(`${NO_STORE}: ${s.failed.message}`);
    const { verdict } = await run({ world, scratch: s.provider, capture: await captureFor({ town: townSha(), world: world.sha, ...capOpts() }), maxLagMs });
    assert.deepEqual(verdictProblems(verdict), [], what);
    assert.equal(verdict.status, "incomplete", what);
    assert.deepEqual([verdict.refusal.stage, verdict.refusal.code], ["open-window", code], what);
    assert.equal(s.dropped(), true, `${what}: the copy was dropped`);
  }
});
