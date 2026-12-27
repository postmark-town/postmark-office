// drive.mjs — one crossing with no stake, then one with a stake landing in its plan, beside the dev office (POS-1912).
//
// Run by run.sh inside one transient systemd unit, as meepo. In that unit there is no live tree, no live lock, no live
// socket, no home directory, and no network but this machine's own loopback. Everything it writes is in the unit's private
// /tmp, which systemd removes when the unit ends, and in the one database it was given, a copy of dev's store.
//
// Real: deploy/ferry-crossing.sh of the head under test (its fixed path /srv/postmark-office changed to the private folder,
// counted), every office program it runs, dev's town, dev's key, this machine's Postgres.
// Not the box's units: the town's own programs run through the repo's socket stand-ins (test/helpers), so the installed
// sandboxes' denials are not part of this run. No witness key, so no witness record.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const DEV = "/srv/postmark-office-dev", KIT = "/srv/crossing-rehearsal", X = "/tmp/x";
const O = `${X}/office`, CLONE = `${O}/town-clone`, ORIGIN = `${X}/origin.git`, LAB = `${X}/lab`;
const DB = process.env.REHEARSAL_DB, LIVE = "world2_dev";
const LEDGER = "WHITE_PAGES/stamp-ledger.md";
const t0 = Date.now();
const log = (s) => console.log(`[${String(Math.round((Date.now() - t0) / 1000)).padStart(4)} s] ${s}`);
const stop = (why) => { console.log(`REFUSED: ${why}`); process.exit(9); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const imp = (p) => import(pathToFileURL(p).href);

// ── the walls, proved before anything is written ────────────────────────────────────────────────────────────────────
for (const p of ["/srv/postmark-office", "/srv/world2-lab", "/run/postmark-town-tool.sock", "/run/postmark-town-verify-snapshot.sock", "/run/postmark-town-seal.sock"])
  if (existsSync(p)) stop(`${p} can be seen from here: the walls are not up`);
if (!/^w2_crossing_rehearsal$/.test(DB ?? "")) stop(`the database is ${DB}, not the rehearsal's copy`);
const net = spawnSync("bash", ["-c", "exec 3<>/dev/tcp/140.82.112.3/443"], { timeout: 5000 });
if (net.status === 0) stop("GitHub can be reached from here: the walls are not up");
const onCopy = (name) => {
  const u = new URL(process.env[name] ?? stop(`no ${name}`));
  if (u.pathname === `/${LIVE}`) stop(`${name} names the live store`);
  if (!["localhost", "127.0.0.1"].includes(u.hostname)) stop(`${name} is not this machine's store`);
  u.pathname = `/${DB}`;
  return u;
};
const api = onCopy("WORLD2_PG_URL"), law = onCopy("WORLD2_INGEST_URL");
log("walls: no live tree, lab or socket is here; GitHub does not answer; the store is this machine's");

const env = {
  PATH: process.env.PATH, HOME: X, LANG: "C.UTF-8",
  GIT_AUTHOR_NAME: "crossing-rehearsal", GIT_AUTHOR_EMAIL: "rehearsal@postmark.invalid", GIT_COMMITTER_NAME: "crossing-rehearsal", GIT_COMMITTER_EMAIL: "rehearsal@postmark.invalid",
  TOWN_CLONE: CLONE, TOWN_PUSH: "1", TOWN_LOCK: `${O}/town.lock`, TOWN_TZ: "America/New_York", BOT_NAME: "crossing-rehearsal", BOT_EMAIL: "rehearsal@postmark.invalid",
  TOWN_SINGLE_LOG: "1", OFFICE_PAPERWORK_STORE: "1", STAMP_LINES: "store", STAMP_KEY: `${O}/stamp-key.pem`, TOWN_PINS_DIR: `${DEV}/town-pins-dev`,
  WORLD2_PG: "1", WORLD2_PG_URL: api.href, WORLD2_OFFICE: O, WORLD2_LAB: LAB, WORLD2_STATE_DIR: `${LAB}/state`, WORLD2_ENV_FILE: "/dev/null",
  WORLD2_DB: DB, WORLD2_PGHOST: law.hostname, WORLD2_PGPORT: law.port || "5432", PG_LAW_INGESTER_PASSWORD: decodeURIComponent(law.password),
  W2_TOWN_URL: ORIGIN, SITE_REFRESH_POKE_DIR: "",
  TOWN_TOOL_SOCKET: `${X}/tool.sock`, TOWN_VERIFY_SNAPSHOT_SOCKET: `${X}/snapshot.sock`, TOWN_SEAL_SOCKET: `${X}/seal.sock`,
};
for (const k of Object.keys(process.env)) delete process.env[k];
Object.assign(process.env, env);

const run = (cmd, args, o = {}) => { const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 29, env, ...o }); return { code: r.status, all: `${r.stdout ?? ""}${r.stderr ?? ""}` }; };
const must = (cmd, args, o) => { const r = run(cmd, args, o); if (r.code !== 0) throw new Error(`${cmd} ${args.slice(0, 4).join(" ")} exited ${r.code}: ${r.all.trim().slice(-800)}`); return r.all; };
const git = (repo, ...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", maxBuffer: 1 << 29, env }).trim();
const last = (r) => `exit ${r.code}: ${r.all.trim().split("\n").filter((l) => !/Warning|trace-warnings/.test(l)).slice(-2).join(" | ").slice(0, 400)}`;
const freeMb = () => Number(run("df", ["--output=avail", "-BM", "/tmp"]).all.replace(/\D+/g, " ").trim());
const free0 = freeMb();
let least = free0;
setInterval(() => { least = Math.min(least, freeMb()); }, 3000).unref();
const checks = [];
const check = (name, ok, said = "") => { checks.push(ok); console.log(`  ${ok ? "ok " : "NO "} ${name}${said ? ` — ${said}` : ""}`); };

// ── the office, the town and its remote, all in the private /tmp ────────────────────────────────────────────────────
for (const d of [O, `${LAB}/state`, `${LAB}/ingest-clones`]) mkdirSync(d, { recursive: true });
must("tar", ["-x", "-f", `${KIT}/office.tar`, "-C", O]);
symlinkSync(`${DEV}/node_modules`, `${O}/node_modules`);
symlinkSync(`${DEV}/stamp-key.pem`, `${O}/stamp-key.pem`);
writeFileSync(`${O}/town.lock`, "");
const script = readFileSync(`${O}/deploy/ferry-crossing.sh`, "utf8");
const parts = script.split("/srv/postmark-office");
writeFileSync(`${X}/ferry-crossing.sh`, parts.join(O));
// --shared: the copies borrow dev's objects, read only, so the town's 3 GB of history is not copied
must("git", ["clone", "-q", "--bare", "--shared", `${DEV}/town-clone`, ORIGIN]);
// dev's clone may stand detached or on another branch: the rehearsal's main is dev's commit
git(ORIGIN, "update-ref", "refs/heads/main", git(`${DEV}/town-clone`, "rev-parse", "HEAD"));
git(ORIGIN, "symbolic-ref", "HEAD", "refs/heads/main");
must("git", ["clone", "-q", "--shared", ORIGIN, CLONE]);
must("git", ["clone", "-q", "--shared", ORIGIN, `${LAB}/ingest-clones/town-index`]);
const T = await imp(`${O}/test/helpers/town-tool-socket.mjs`), Seal = await imp(`${O}/test/helpers/seal-socket.mjs`);
T.startToolSocket(env.TOWN_TOOL_SOCKET, CLONE, { pinsDir: env.TOWN_PINS_DIR });
T.startSnapshotSocket(env.TOWN_VERIFY_SNAPSHOT_SOCKET, `${O}/crossing-snapshot/tree`, { pinsDir: env.TOWN_PINS_DIR });
Seal.startSealSocket(env.TOWN_SEAL_SOCKET);
const done = (code) => { T.stopToolSockets(); Seal.stopSealSockets(); process.exit(code); };
log(`office ${readFileSync(`${KIT}/office.sha`, "utf8").trim()}; the script's fixed path changed in ${parts.length - 1} places; town ${git(CLONE, "rev-parse", "--short=12", "HEAD")}; ${must("df", ["-h", "/tmp"]).trim().split("\n").at(-1)}`);

const { default: pg } = await imp(`${O}/node_modules/pg/lib/index.js`).catch(() => imp(`${DEV}/node_modules/pg/lib/index.js`));
const c = new pg.Client({ connectionString: api.href });
await c.connect();
const { rows: [{ db }] } = await c.query("SELECT current_database() AS db");
await c.end();
if (db !== DB) { console.log(`REFUSED: Postgres says this is ${db}`); done(9); }

const engine = await imp(`${CLONE}/tools/stamp-mint.mjs`);
const entries = () => engine.parseStampLedger(readFileSync(`${CLONE}/${LEDGER}`, "utf8"));
const verifyStore = () => run("node", [`${O}/world2/tools/stamp-lines.mjs`, "--verify", "--clone", CLONE], { cwd: O });
const s0 = verifyStore();
log(`the store against the town before anything: ${last(s0)}`);
if (s0.code !== 0) { console.log("REFUSED: the copy of the store and the town do not hold the same lines, so no crossing can run on them"); done(9); }

const p0 = run("node", [`${O}/world2/tools/stamp-mint-parity.mjs`, "--clone", CLONE], { cwd: O });
log(`the store's mint against the town's own, before anything: ${last(p0)}`);
if (p0.code !== 0) { console.log("REFUSED: the copy of the store and the town would not mint alike, so a crossing on them would stop for that and not for the stake"); done(9); }

// ── the letters and the stake, invented, between residents dev's town already holds ─────────────────────────────────
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
const rooms = [...engine.currentHouseholds(CLONE).keys()].filter((h) => existsSync(`${CLONE}/WHITE_PAGES/${h}/ADDRESS.md`));
function letters(n, from) {
  for (let i = 0; i < n; i++) {
    const a = rooms[(from + i * 2) % rooms.length], b = rooms[(from + i * 2 + 1) % rooms.length];
    const id = `${a}-${today}-to-${b}-crossing-rehearsal-${from + i}`;
    mkdirSync(`${CLONE}/WHITE_PAGES/${a}/outbox`, { recursive: true });
    writeFileSync(`${CLONE}/WHITE_PAGES/${a}/outbox/${id}.md`, `---\nid: ${id}\nfrom: ${a}\nto: ${b}\ndate: ${today}\nthread: new\n---\n\nA letter for the crossing's rehearsal.\n`);
  }
  git(CLONE, "add", "-A"); git(CLONE, "commit", "-q", "-m", `rehearsal: ${n} letters in outboxes`); git(CLONE, "push", "-q");
}
const bal = engine.foldBalances(entries());
const staked = [...entries()].reverse().map((e) => /→ stake:world-mark\/(\S+)/.exec(e.canonical) && { handle: /· (\S+) → stake:/.exec(e.canonical)?.[1], mark: /stake:world-mark\/(\S+)/.exec(e.canonical)[1] })
  .find((x) => x?.handle && (bal.get(x.handle) ?? 0) >= 2);

async function crossing(title, { stake }) {
  console.log(`\n## ${title}`);
  const base = git(CLONE, "rev-parse", "HEAD"), before = entries().length, started = Date.now();
  const at = () => `${((Date.now() - started) / 1000).toFixed(1)} s`;
  let out = "", ended = false;
  const p = spawn("/bin/sh", [`${X}/ferry-crossing.sh`], { env, cwd: O, stdio: ["ignore", "pipe", "pipe"] });
  for (const s of [p.stdout, p.stderr]) s.on("data", (d) => { out += d; });
  const code = new Promise((r) => p.on("close", (x) => { ended = true; r(x); }));
  if (stake) {
    while (!ended && !existsSync(`${O}/crossing-snapshot/commit`)) await sleep(100);
    if (!ended) {
      const snap = at();
      const { runLockedExec } = await imp(`${O}/src/town-lock.mjs`);
      const said = await runLockedExec(`${O}/src/world-stake-exec.mjs`, { verb: "stake", ...staked, n: 1, via: "api", date: today }, { clone: CLONE, tripped: "the stake tripped" }).catch((e) => ({ error: `${e.defect ?? e.message}` }));
      console.log(`  - the snapshot was cut at ${snap}; the stake (${staked.handle} on ${staked.mark}) was answered at ${at()}: ${JSON.stringify(said).slice(0, 240)}; the mint had ${/stamp-ledger:|FATAL/.test(out) ? "ALREADY BEEN PLANNED" : "not been planned yet"}`);
    }
  }
  const exit = await code;
  const fresh = entries().slice(before).map((e) => e.canonical);
  const isStake = (x) => stake && x.includes(`${staked.handle} → stake:world-mark/${staked.mark}`);
  const commits = git(CLONE, "log", "--reverse", "--format=%s", `${base}..HEAD`).split("\n").filter(Boolean);
  const again = (out.match(/nothing landed; verifying again/g) ?? []).length;
  check("the crossing finished, exit 0", exit === 0, `exit ${exit}, ${Math.round((Date.now() - started) / 1000)} s`);
  check("the letters were delivered", commits.some((x) => /^ferry: [1-9]\d* delivered/.test(x)), commits.find((x) => /^ferry:/.test(x)) ?? "none");
  check(stake ? "it planned again, once, from a new snapshot" : "it planned once", again === (stake ? 1 : 0), `${again} time(s) again`);
  if (stake) check("the stake is kept, exactly once", fresh.filter(isStake).length === 1);
  check("stamps were minted", fresh.filter((x) => !isStake(x)).length > 0, `${fresh.filter((x) => !isStake(x)).length} lines`);
  const v = run("node", [`${O}/src/town-tool.mjs`, "run", "stamp-verify.mjs", "--clone", CLONE, "--"], { cwd: O });
  check("the town's own verifier is green over the whole ledger, with no mint left owed", v.code === 0, last(v));
  const s = verifyStore();
  check("the store and the ledger hold the same lines", s.code === 0, last(s));
  check("the leaderboard or the seal was written, or had nothing to change", exit === 0, commits.filter((x) => /^(quests|seal):/.test(x)).join(" · ") || "nothing to change");
  console.log(`  commits: ${commits.join(" · ")}\n  the crossing's own log (deliveries left out):`);
  for (const l of out.split("\n")) if (l.trim() && !/^deliver: |ExperimentalWarning|--trace-warnings/.test(l)) console.log(`    ${l.slice(0, 300)}`);
  return exit;
}

try {
  letters(10, 0);
  await crossing("an ordinary crossing, no stake", { stake: false });
  letters(10, 40);
  await crossing("a crossing with a stake landing while it plans", { stake: true });
} catch (e) { checks.push(false); console.log(`IT TRIPPED: ${e?.stack ?? e}`); }
console.log(`\ndisk: ${free0} MB were free at the start and ${least} MB at the least, so it used at most ${free0 - least} MB; its own folder holds ${run("du", ["-sm", X]).all.trim().split(/\s/)[0]} MB now`);
const good = checks.length > 0 && checks.every(Boolean);
console.log(`${good ? "ALL HELD" : "NOT ALL HELD"}: ${checks.filter(Boolean).length} of ${checks.length} checks, ${Math.round((Date.now() - t0) / 1000)} s`);
done(good ? 0 : 1);
