#!/usr/bin/env node
// crossing-rehearsal.mjs — THE WHOLE CROSSING, REHEARSED ON A THROWAWAY MACHINE (POS-1912).
//
// NOT FOR MERGE. It lives on a rehearsal branch and runs only on a GitHub runner that is thrown away after it.
//
// It replays crossing 396, the one a resident's stake stopped on 26 December 2026: the real town at the commit the
// ferry started from (355 letters just drained), the shipped units (postmark-ferry.service and its sandboxes, by
// systemd), the shipped deploy/ferry-crossing.sh untouched, at the box's own paths (/srv/postmark-office), over a real
// Postgres. What is not the box's: the stamp key (thrown away, so the ledger is re-signed under it and the town is
// pinned again), the store (seeded here from the town, with no World in it), the town's remote (a bare repository
// inside the office's own folder, so nothing can reach GitHub's), and the witness (no key, so the crossing owes no record).
//
//   node tools/crossing-rehearsal.mjs --report <file>

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const CFG = JSON.parse(readFileSync(join(HERE, "crossing-rehearsal.json"), "utf8"));
const LEDGER = "WHITE_PAGES/stamp-ledger.md";
const BUILD = "/srv/rehearsal";           // what is made once
const OFFICE = "/srv/postmark-office";    // the box's path, made afresh for each run
const LAB = "/srv/world2-lab";
const CLONE = `${OFFICE}/town-clone`;
const ORIGIN = `${OFFICE}/rehearsal-origin.git`;
const PW = "local";
const DB = "stamp_sandbox";               // openStore's own name for it
const t0 = Date.now();
const log = (s) => console.log(`[${String(Math.round((Date.now() - t0) / 1000)).padStart(4)} s] ${s}`);

const sh = (cmd, { user = null, ok = false, quiet = true, env = {} } = {}) => {
  const argv = user === "root" ? ["sudo", "-n", "bash", "-c", cmd] : user ? ["sudo", "-n", "-u", user, "-H", "bash", "-c", cmd] : ["bash", "-c", cmd];
  const r = spawnSync(argv[0], argv.slice(1), { encoding: "utf8", maxBuffer: 1 << 29, env: { ...process.env, ...env } });
  if (!quiet) console.log(`${r.stdout}${r.stderr}`);
  if (r.status !== 0 && !ok) throw new Error(`exit ${r.status}: ${cmd.slice(0, 200)}\n${`${r.stdout}\n${r.stderr}`.trim().slice(-1500)}`);
  return { code: r.status, out: r.stdout ?? "", err: r.stderr ?? "", all: `${r.stdout ?? ""}${r.stderr ?? ""}` };
};
const git = (repo, ...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", maxBuffer: 1 << 29 }).trim();
const imp = (p) => import(pathToFileURL(p).href);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── what is made once: the machine's user, the office trees, the town, the store ─────────────────────────────────────

function machine() {
  sh("id meepo >/dev/null 2>&1 || useradd -m -s /bin/bash meepo", { user: "root" });
  sh(`mkdir -p ${BUILD} && chown $(id -un) ${BUILD}`.replace("$(id -un)", process.env.USER || "runner"), { user: "root" });
  // the units name /usr/bin/node
  sh(`install -m 0755 ${process.execPath} /usr/bin/node`, { user: "root" });
  sh(`git config --system --add safe.directory '*'; git config --system user.name rehearsal; git config --system user.email rehearsal@postmark.invalid; git config --system gc.auto 0`, { user: "root" });
  log(`machine: ${sh("systemctl --version | head -1").out.trim()}, node ${sh("/usr/bin/node --version").out.trim()}, ${sh("df -h / | tail -1").out.trim()}`);
}

function officeTree(name, sha) {
  const dir = `${BUILD}/office-${name}`;
  sh(`git -C ${ROOT} cat-file -e ${sha}^{commit} 2>/dev/null || git -C ${ROOT} fetch -q --depth 1 origin ${sha}`);
  mkdirSync(dir, { recursive: true });
  sh(`git -C ${ROOT} archive ${sha} | tar -x -C ${dir} && cp -a ${ROOT}/node_modules ${dir}/node_modules`);
  log(`office ${name}: ${sha}`);
  return dir;
}

/** Run as its own process (--build), so no pool or client of it is left on the store when the store is copied. */
async function build() {
  const S = await imp(join(ROOT, "tools/stamp-sandbox.mjs"));
  const town = `${BUILD}/town`;
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const sb = {
    dir: BUILD, town, keyPath: `${BUILD}/stamp-key.pem`, steps: [], cleanups: [],
    keyPem: privateKey.export({ type: "pkcs8", format: "pem" }), pubPem: publicKey.export({ type: "spki", format: "pem" }),
    before: "1970-01-01", // openStore's snapshot leaves out no letter
  };
  writeFileSync(sb.keyPath, sb.keyPem, { mode: 0o600 });
  // the runner's cached town clone has the whole history up to the office's pin; the rest comes from GitHub, read only
  sh(`git clone -q --no-checkout ${ROOT}/town-clone ${town} && git -C ${town} remote set-url origin https://github.com/postmark-town/postmark.git && git -C ${town} fetch -q --no-tags origin ${CFG.town_start} ${CFG.town_after} && git -C ${town} checkout -q -B main ${CFG.town_start}`);
  sb.engine = await imp(join(town, "tools/stamp-mint.mjs"));
  const real = (sha) => sb.engine.parseStampLedger(git(town, "show", `${sha}:${LEDGER}`)).map((e) => e.canonical);
  const before = real(CFG.town_start), after = real(CFG.town_after);
  writeFileSync(`${BUILD}/real-after.json`, JSON.stringify(after.slice(before.length)));
  git(town, "remote", "remove", "origin");
  const r = S.resignTown(town, sb.keyPem, sb.engine);
  git(town, "add", "-A"); git(town, "commit", "-q", "-m", "rehearsal: the ledger under a throwaway key");
  log(`town: ${CFG.town_start.slice(0, 12)}, ${r.lines} ledger lines re-signed under a throwaway key; ${sh(`find ${town}/WHITE_PAGES -path '*/outbox/*' -type f ! -name .gitkeep | wc -l`).out.trim()} files wait in outboxes; the real town then gained ${after.length - before.length} lines by ${CFG.town_after.slice(0, 12)}`);
  S.pinSandboxTown(sb, { log });
  await S.openStore(sb, { log });
  await sb.indexReady;
  const child = (rel, ...args) => {
    const x = spawnSync(process.execPath, [join(ROOT, rel), ...args], { cwd: ROOT, env: S.childEnv(sb), encoding: "utf8", maxBuffer: 1 << 28 });
    log(`${rel} ${args[0]}: exit ${x.status} ${`${x.stdout}${x.stderr}`.trim().split("\n").filter((l) => !/Warning/.test(l)).slice(-1)}`);
    if (x.status !== 0) throw new Error(`${rel} ${args.join(" ")} exited ${x.status}: ${`${x.stdout}${x.stderr}`.slice(-1500)}`);
  };
  child("world2/tools/stamp-lines.mjs", "--sync", "--clone", town);
  child("world2/tools/stamp-lines.mjs", "--verify", "--clone", town);
  child("world2/tools/stamp-mint-parity.mjs", "--clone", town);
  const port = Number(new URL(sb.store.url("office_api", DB)).port);
  writeFileSync(`${BUILD}/store.json`, JSON.stringify({ port, head: git(town, "rev-parse", "HEAD") }));
}

// ── one run ─────────────────────────────────────────────────────────────────────────────────────────────────────────

async function copyStore(port, name) {
  const { default: pg } = await import("pg");
  const su = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: PW, database: "postgres" });
  await su.connect();
  await su.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1", [DB]);
  await su.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await su.query(`CREATE DATABASE ${name} TEMPLATE ${DB} OWNER world2_owner`);
  await su.end();
}

function placeOffice(tree, port, db) {
  sh("systemctl stop postmark-town-tool.socket postmark-town-verify-snapshot.socket postmark-town-seal.socket 2>/dev/null; true", { user: "root" });
  sh(`rm -rf ${OFFICE} ${LAB}; cp -a ${tree} ${OFFICE}
    rm -rf ${OFFICE}/src/town-pins && cp -a ${BUILD}/town-pins ${OFFICE}/src/town-pins
    cp ${BUILD}/stamp-key.pem ${OFFICE}/stamp-key.pem; : > ${OFFICE}/town.lock
    git clone -q --bare ${BUILD}/town ${ORIGIN}
    git clone -q ${ORIGIN} ${CLONE}
    mkdir -p ${LAB}/state ${LAB}/ingest-clones
    git clone -q ${ORIGIN} ${LAB}/ingest-clones/town-index
    chown -R meepo:meepo ${OFFICE} ${LAB}; chmod 0600 ${OFFICE}/stamp-key.pem`, { user: "root" });
  const env = {
    TOWN_CLONE: CLONE, TOWN_PUSH: "1", TOWN_TZ: "America/New_York", BOT_NAME: "rehearsal", BOT_EMAIL: "rehearsal@postmark.invalid",
    TOWN_SINGLE_LOG: "1", OFFICE_PAPERWORK_STORE: "1", STAMP_LINES: "store",
    WORLD2_PG: "1", WORLD2_PG_URL: `postgres://office_api:${PW}@127.0.0.1:${port}/${db}`,
    WORLD2_PGHOST: "127.0.0.1", WORLD2_PGPORT: String(port), WORLD2_DB: db, W2_TOWN_URL: ORIGIN,
  };
  writeFileSync(`${BUILD}/office.env`, Object.entries(env).map(([k, v]) => `${k}=${v}\n`).join(""));
  sh(`install -m 0644 ${BUILD}/office.env /etc/postmark-office.env; mkdir -p /etc/credstore; printf %s ${PW} > /etc/credstore/postmark-law-ingester-password; chmod 0600 /etc/credstore/postmark-law-ingester-password
    for u in postmark-ferry.service postmark-town-tool.socket postmark-town-tool@.service postmark-town-verify-snapshot.socket postmark-town-verify-snapshot@.service postmark-town-seal.socket postmark-town-seal@.service; do install -m 0644 ${OFFICE}/deploy/$u /etc/systemd/system/$u; done
    systemctl daemon-reload; systemctl start postmark-town-tool.socket postmark-town-verify-snapshot.socket postmark-town-seal.socket`, { user: "root" });
}

const asOffice = (cmd, o = {}) => sh(`set -a; . /etc/postmark-office.env; set +a; cd ${OFFICE}; ${cmd}`, { user: "meepo", ok: true, ...o });

/** A resident's stake, by the road the office's own door takes: src/town-lock.mjs § runLockedExec over src/world-stake-exec.mjs. */
function stake() {
  const f = `${BUILD}/stake.mjs`;
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  writeFileSync(f, `import { runLockedExec } from "${OFFICE}/src/town-lock.mjs";
const out = await runLockedExec("${OFFICE}/src/world-stake-exec.mjs", ${JSON.stringify({ verb: "stake", ...CFG.stake, via: "api", date })}, { clone: "${CLONE}", tripped: "the stake tripped" });
console.log(JSON.stringify(out));\n`);
  return asOffice(`/usr/bin/node ${f}`);
}

const entriesAt = (engine, rev) => engine.parseStampLedger(git(CLONE, "show", `${rev}:${LEDGER}`));

async function run(engine, port, base, { id, tree, mode }) {
  const db = `run_${id}`;
  await copyStore(port, db);
  placeOffice(tree, port, db);
  const before = entriesAt(engine, base).length;
  const since = Math.floor(Date.now() / 1000);
  const started = Date.now();
  log(`run ${id}: the crossing starts (${mode})`);
  const child = spawn("sudo", ["-n", "systemctl", "start", "postmark-ferry.service"], { stdio: "ignore" });
  let ended = false;
  const done = new Promise((r) => child.on("exit", (c) => { ended = true; r(c); }));
  const acts = [];
  const at = () => `${((Date.now() - started) / 1000).toFixed(1)} s`;
  if (mode !== "ordinary") {
    while (!ended && !existsSync(`${OFFICE}/crossing-snapshot/commit`)) await sleep(100);
    if (!ended) {
      acts.push(`${at()}: the snapshot is cut`);
      const s = stake();
      const planned = sh("journalctl -u postmark-ferry.service --since @" + since + " -o cat --no-pager | grep -c 'stamp-ledger:\\|FATAL' || true", { user: "root" }).out.trim();
      acts.push(`${at()}: the stake's door answered (exit ${s.code}): ${(s.out.trim().split("\n").at(-1) || s.err.trim().split("\n").at(-1)).slice(0, 300)}; the mint had ${planned === "0" ? "not been planned yet" : "ALREADY BEEN PLANNED"}`);
      if (mode === "lost") {
        const x = asOffice(`flock -w 30 ${OFFICE}/town.lock sh -c 'git -C ${CLONE} reset -q --hard HEAD~1 && git -C ${CLONE} push -q --force'`);
        acts.push(`${at()}: that line is taken out of the town and its remote, and left in the store (exit ${x.code}): a line truly lost`);
      }
    }
  }
  await done;
  const took = Math.round((Date.now() - started) / 1000);
  const status = sh("systemctl show postmark-ferry.service -p ExecMainStatus --value").out.trim();
  const journal = sh(`journalctl -u postmark-ferry.service --since @${since} -o cat --no-pager`, { user: "root" }).out;
  writeFileSync(`${BUILD}/journal-${id}.log`, journal);
  const lines = journal.split("\n").filter((l) => l.trim() && !/^deliver: |ExperimentalWarning|--trace-warnings/.test(l)).map((l) => l.slice(0, 400));
  const now = entriesAt(engine, "HEAD");
  const fresh = now.slice(before).map((e) => e.canonical);
  const isStake = (c) => c.includes(`stake:world-mark/${CFG.stake.mark}`) && c.includes(CFG.stake.handle);
  const verify = asOffice(`/usr/bin/node src/town-tool.mjs run stamp-verify.mjs --clone ${CLONE} --`);
  const store = asOffice(`/usr/bin/node world2/tools/stamp-lines.mjs --verify --clone ${CLONE}`);
  const last = (r) => `exit ${r.code}: ${r.all.trim().split("\n").filter((l) => !/Warning|trace-warnings/.test(l)).slice(-2).join(" | ").slice(0, 400)}`;
  // THE SECOND INSTRUMENT FOR A COMPLETE MINT: the town's own --append, which reads only the town's files and never the store, run
  // on a twin standing where the mint found the record. The lines it writes are the lines the crossing should have minted.
  let own = null;
  const mintAt = git(CLONE, "log", "--format=%H %s", `${base}..HEAD`).split("\n").find((l) => / mint: crossing pass$/.test(l))?.split(" ")[0];
  if (mintAt) {
    const twin = `${BUILD}/twin-${id}`;
    sh(`git clone -q --shared --no-checkout ${CLONE} ${twin} && git -C ${twin} checkout -q --detach ${mintAt}~1`);
    const held = engine.parseStampLedger(readFileSync(`${twin}/${LEDGER}`, "utf8")).length;
    sh(`cd ${twin} && TOWN_TZ=America/New_York node tools/stamp-mint.mjs --append --key ${BUILD}/stamp-key.pem --repo ${twin}`);
    own = engine.parseStampLedger(readFileSync(`${twin}/${LEDGER}`, "utf8")).slice(held).map((e) => e.raw);
  }
  const res = {
    own, raw: now.slice(before).filter((e) => !isStake(e.canonical)).map((e) => e.raw),
    id, mode, status, took, acts, lines,
    commits: git(CLONE, "log", "--reverse", "--format=%s", `${base}..HEAD`).split("\n").filter(Boolean),
    pushed: git(ORIGIN, "rev-parse", "main") === git(CLONE, "rev-parse", "HEAD"),
    dirty: git(CLONE, "status", "--porcelain").split("\n").filter(Boolean).length,
    fresh, stakes: fresh.filter(isStake).length, mints: fresh.filter((c) => !isStake(c)),
    verify: last(verify), verifyOk: verify.code === 0, store: last(store), storeOk: store.code === 0,
    snapshotGone: !existsSync(`${OFFICE}/crossing-snapshot/tree`),
    scratch: sh("ls -d /tmp/systemd-private-*postmark-ferry*/tmp/postmark-ferry.* 2>/dev/null | wc -l", { user: "root", ok: true }).out.trim(),
  };
  log(`run ${id}: ended in ${took} s, exit ${status}; ${fresh.length} new ledger lines, ${res.stakes} of them the stake`);
  return res;
}

// ── the box's commands, tried here first (tools/beside-dev) ──────────────────────────────────────────────────────────
// A machine shaped like the box: a live office at its own path with its sandboxes listening, a dev office beside it with
// its own clone, key, pins, env files and store, and Postgres reached by a password (on the box it is the postgres user).
async function tryBesideDev(tree, port, check, out) {
  const DEV = "/srv/postmark-office-dev", KIT = "/srv/crossing-rehearsal";
  await copyStore(port, "world2_dev"); await copyStore(port, "w2_devsandbox_20260925");
  placeOffice(tree, port, "world2_dev");
  const url = (role) => `postgres://${role}:${PW}@localhost:${port}/w2_devsandbox_20260925`;
  sh(`mkdir -p ${DEV} ${KIT}; cp -a ${tree}/node_modules ${tree}/package-lock.json ${DEV}/
    git clone -q ${BUILD}/town ${DEV}/town-clone; cp -a ${BUILD}/town-pins ${DEV}/town-pins-dev; cp ${BUILD}/stamp-key.pem ${DEV}/stamp-key.pem
    git -C ${ROOT} archive ${CFG.head} > ${KIT}/office.tar; echo ${CFG.head} > ${KIT}/office.sha; cp ${ROOT}/tools/beside-dev/run.sh ${ROOT}/tools/beside-dev/drive.mjs ${KIT}/
    chown -R meepo:meepo ${DEV} ${KIT}; chmod 0600 ${DEV}/stamp-key.pem
    printf 'WORLD2_PG_URL=%s\n' '${url("office_api")}' > /etc/postmark-office-dev.env; printf 'WORLD2_INGEST_URL=%s\n' '${url("law_ingester")}' > /etc/postmark-dev-rehearsal.env; chmod 0600 /etc/postmark-office-dev.env /etc/postmark-dev-rehearsal.env
    printf '[Service]\nExecStart=/bin/sleep infinity\n' > /etc/systemd/system/postmark-office-dev.service; systemctl daemon-reload; systemctl start postmark-office-dev.service`, { user: "root" });
  // on the box the person at the keys is meepo, who may sudo
  sh("echo 'meepo ALL=(ALL:ALL) NOPASSWD: ALL' > /etc/sudoers.d/meepo; chmod 0440 /etc/sudoers.d/meepo", { user: "root" });
  const since = Math.floor(Date.now() / 1000);
  sh(`touch ${BUILD}/mark`);
  await sleep(1100);
  const step = (verb) => {
    const r = spawnSync("sudo", ["-n", "-u", "meepo", "env", "ANY_HOUR=1", `PG_SUPER=env PGPASSWORD=${PW} psql -h 127.0.0.1 -p ${port} -U postgres`, "bash", `${KIT}/run.sh`, verb], { encoding: "utf8", maxBuffer: 1 << 28 });
    out.push(`\n### run.sh ${verb}: exit ${r.status}`, ...`${r.stdout}${r.stderr}`.trim().split("\n").map((l) => `    ${l}`));
    return r;
  };
  for (const v of ["check", "copy", "go", "after", "drop"]) {
    const s0 = Date.now(), r = step(v);
    check(`run.sh ${v} ended well`, r.status === 0, `${Math.round((Date.now() - s0) / 1000)} s`);
    if (v === "after") check("nothing of it is in the live town or store, or dev's", (r.stdout.match(/: +0 \(want 0\)/g) ?? []).length === 4 && /the copy: +[1-9]/.test(r.stdout));
  }
  const touched = sh(`find /srv/postmark-office /srv/world2-lab ${DEV} -newer ${BUILD}/mark | head -20`, { user: "root" }).out.trim();
  check("no file of the live office, the lab or dev changed", touched === "", touched.replace(/\n/g, " ").slice(0, 300));
  const woke = sh(`journalctl --since @${since} -o cat --no-pager -u 'postmark-town-tool@*' -u 'postmark-town-verify-snapshot@*' -u 'postmark-town-seal@*' | grep -vc '^-- ' || true`, { user: "root" }).out.trim();
  check("the live sandboxes were never called", woke === "0", `${woke} lines`);
  const left = sh("find /tmp /var/tmp -maxdepth 1 -name 'systemd-private-*crossing-rehearsal*' -exec sh -c 'du -sh {}; find {} | head -12' ';'", { user: "root", ok: true }).out.trim();
  check("nothing is left in /tmp", left === "", left.replace(/\n/g, " ; ").slice(0, 900));
}

// ── the start-up test's commands (tools/dev-start), their mechanics only: a stand-in server, no office, no town, no store ──
function tryDevStart(check, out) {
  const DEV = "/srv/postmark-office-dev", KIT = "/var/tmp/dev-start", OLD = CFG.dev_now;
  sh(`git -C ${ROOT} cat-file -e ${OLD}^{commit} 2>/dev/null || git -C ${ROOT} fetch -q --depth 1 origin ${OLD}; git -C ${ROOT} cat-file -e ${CFG.head}^{commit} 2>/dev/null || git -C ${ROOT} fetch -q --depth 1 origin ${CFG.head}`);
  writeFileSync(`${BUILD}/stub.mjs`, `import { createServer } from "node:http"; import { existsSync, readFileSync } from "node:fs";
const s = process.argv[3] ? JSON.parse(readFileSync(process.argv[3], "utf8")) : { sha: "live" }; const isNew = s.sha === "${CFG.head.slice(0, 7)}";
createServer((q, r) => { const at = q.url.includes("at="); const sick = isNew && existsSync("${BUILD}/sick") && q.url === "/town";
  r.writeHead(sick ? 500 : at && !isNew ? 422 : 200); r.end(q.url === "/release" ? JSON.stringify({ deployed: true, ...s }) : "x"); }).listen(Number(process.argv[2]), "127.0.0.1");\n`);
  sh(`mkdir -p ${DEV} ${KIT}; git -C ${ROOT} archive ${OLD} | tar -x -C ${DEV}; sed -i 's/$/\\r/' ${DEV}/package-lock.json
    mkdir -p ${DEV}/node_modules ${DEV}/town-clone; sha256sum ${DEV}/package-lock.json | cut -d' ' -f1 > ${DEV}/node_modules/.postmark-lock-sha
    echo box-only > ${DEV}/src/box-only.txt; echo box-only > ${DEV}/voices-log.jsonl; echo a > ${DEV}/town-clone/a
    echo '{ "tag": "train/2026-w53", "sha": "${OLD.slice(0, 7)}", "target": "dev" }' > ${DEV}/release.json
    git -C ${ROOT} -c core.autocrlf=false archive ${CFG.head} > ${KIT}/office.tar; cp ${ROOT}/tools/dev-start/dev-start.sh ${KIT}/; chown -R meepo:meepo ${DEV} ${KIT}
    echo 'meepo ALL=(ALL:ALL) NOPASSWD: ALL' > /etc/sudoers.d/meepo; chmod 0440 /etc/sudoers.d/meepo
    printf '[Service]\\nUser=meepo\\nExecStart=/usr/bin/node ${BUILD}/stub.mjs 4381 ${DEV}/release.json\\n' > /etc/systemd/system/postmark-office-dev.service
    printf '[Service]\\nExecStart=/usr/bin/node ${BUILD}/stub.mjs 4380\\n' > /etc/systemd/system/live-stub.service
    systemctl daemon-reload; systemctl start postmark-office-dev live-stub; sleep 2`, { user: "root" });
  const whole = () => sh(`cd ${DEV} && find . -type f -print0 | sort -z | xargs -0 sha256sum | sha256sum`, { user: "root" }).out.trim();
  const step = (verb, kit = KIT) => { const t = Date.now(); const r = spawnSync("sudo", ["-n", "-u", "meepo", "env", "ANY_HOUR=1", "SETTLE=3", "bash", `${kit}/dev-start.sh`, verb], { encoding: "utf8", maxBuffer: 1 << 26 });
    out.push(`\n### dev-start.sh ${verb}: exit ${r.status}, ${Math.round((Date.now() - t) / 1000)} s`, ...`${r.stdout}${r.stderr}`.trim().split("\n").map((l) => `    ${l}`)); return r; };
  const was = whole();
  check("check says yes", step("check").status === 0);
  check("carry ends well", step("carry").status === 0);
  check("dev's files changed, and its packages and its box-only root files did not", whole() !== was && existsSync(`${DEV}/voices-log.jsonl`) && !existsSync(`${DEV}/src/box-only.txt`));
  check("look says all answered", step("look").status === 0);
  check("back ends well", step("back").status === 0);
  check("every file under dev's root is byte for byte what it was, the box-only ones too", whole() === was);
  check("look says no on the old code, so it can say no", step("look").status === 1);
  // a head that starts and can't answer the town
  sh(`touch ${BUILD}/sick; mkdir ${KIT}-2; cp ${KIT}/office.tar ${KIT}/dev-start.sh ${KIT}-2/; chown -R meepo:meepo ${KIT}-2`, { user: "root" });
  const sick = step("carry", `${KIT}-2`);
  check("a head that can't answer fails the carry, and dev is put back by itself", sick.status !== 0 && /back: dev runs train\/2026-w53/.test(sick.stdout) && whole() === was);
}

// ── the whole of it ─────────────────────────────────────────────────────────────────────────────────────────────────

/** It removes and remakes /srv/postmark-office, so it runs on a GitHub runner that never held one, and nowhere else. */
function onlyOnARunner() {
  if (process.env.GITHUB_ACTIONS !== "true" || process.env.RUNNER_ENVIRONMENT !== "github-hosted") throw new Error("this rehearsal runs only on a GitHub-hosted runner");
  for (const p of [OFFICE, "/srv/postmark-office-dev", LAB, "/etc/postmark-office.env"]) if (existsSync(p)) throw new Error(`${p} is already here: this is somebody's machine`);
}

const undated = (c) => c.replace(/\d{4}-\d{2}-\d{2}/g, "DATE");
const holdsAll = (big, small) => { const n = new Map(); for (const v of big.map(undated)) n.set(v, (n.get(v) ?? 0) + 1); return small.map(undated).filter((v) => { const k = n.get(v) ?? 0; n.set(v, k - 1); return k < 1; }); };
const sameSet = (a, b) => { const x = a.map(undated).sort(), y = b.map(undated).sort(); return x.length === y.length && x.every((v, i) => v === y[i]); };

export async function main({ report }) {
  const out = [];
  const checks = [];
  const check = (name, ok, said = "") => { checks.push(ok); out.push(`  ${ok ? "ok " : "NO "} ${name}${said ? ` — ${said}` : ""}`); };
  let error = null;
  try {
    onlyOnARunner();
    machine();
    if (CFG.only_dev_start) { out.push("\n## the start-up test's commands, mechanics only"); tryDevStart(check, out); throw Object.assign(new Error("done"), { fine: true }); }
    const trees = { before: officeTree("before", CFG.before), head: officeTree("head", CFG.head) };
    const b = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--build"], { stdio: "inherit", env: { ...process.env, OFFICE_STORE_SERVER: "own" } });
    if (b.status !== 0) throw new Error(`the town and the store could not be made (exit ${b.status})`);
    const { port, head } = JSON.parse(readFileSync(`${BUILD}/store.json`, "utf8"));
    const engine = await imp(`${BUILD}/town/tools/stamp-mint.mjs`);
    const real = JSON.parse(readFileSync(`${BUILD}/real-after.json`, "utf8"));
    const realMints = real.filter((c) => !c.includes(`world-mark/${CFG.stake.mark}`));
    log(`disk: ${sh("df -h / | tail -1").out.trim()}`);
    const R = {};
    for (const r of CFG.runs) R[r.id] = await run(engine, port, head, { ...r, tree: trees[r.tree] });
    for (const r of CFG.runs) {
      const x = R[r.id];
      out.push(`\n## ${r.id}: ${r.title}`, `office ${r.tree} ${CFG[r.tree]} · exit ${x.status} · ${x.took} s`);
      for (const a of x.acts) out.push(`  - ${a}`);
      const stopped = x.lines.some((l) => /FATAL: the stamp ledger's export holds \d+ lines and the store \d+: the export lost lines/.test(l));
      const again = x.lines.filter((l) => /nothing landed; verifying again/.test(l)).length;
      check(`the letters were delivered`, x.commits.some((c) => /^ferry: [1-9]\d* delivered/.test(c)), x.commits.find((c) => /^ferry:/.test(c)) ?? "none");
      if (r.expect === "stops") {
        check("the crossing stopped at the mint, exit 1, in crossing 396's words", x.status === "1" && stopped && x.lines.some((l) => /stopped \(exit 1\) at stage mint/.test(l)));
        check("nothing was minted, and no leaderboard or seal was written", x.mints.length === 0 && !x.commits.some((c) => /^(quests|seal|mint):/.test(c)), `${x.mints.length} mint lines`);
        if (r.mode === "stake") check("the stake stands, once", x.stakes === 1);
        if (r.mode === "lost") check("the store still holds the line the town lost", !x.storeOk, x.store);
      } else {
        check("the crossing finished, exit 0", x.status === "0");
        check(r.mode === "stake" ? "it planned again, once, from a new snapshot" : "it planned once", again === (r.mode === "stake" ? 1 : 0), `${again} time(s) again`);
        if (r.mode === "stake") check("the stake is kept, exactly once", x.stakes === 1, `${x.stakes}`);
        check("the mint is complete: line for line, signatures and order too, what the town's own --append writes from its files alone", x.raw.length > 0 && x.own?.length === x.raw.length && x.raw.every((l, i) => l === x.own[i]), `${x.raw.length} minted, ${x.own?.length ?? "none"} by --append`);
        const missing = holdsAll(x.mints, realMints);
        check("every line the real town minted after crossing 396 is among them, dates aside", missing.length === 0, `${realMints.length - missing.length} of ${realMints.length}${missing.length ? `; first missing: ${missing[0]}` : ""}`);
        check("the leaderboard and the seal ran", x.commits.some((c) => /^quests:/.test(c)) && x.commits.some((c) => /^seal:/.test(c)));
        check("the town's own verifier is green over the whole ledger", x.verifyOk, x.verify);
        check("the store and the ledger hold the same lines", x.storeOk, x.store);
      }
      check("the clone is clean and everything it committed is pushed", x.dirty === 0 && x.pushed, `${x.dirty} dirty`);
      check("the snapshot is gone", x.snapshotGone);
      out.push(`  commits: ${x.commits.join(" · ")}`, "  the crossing's own log (deliveries left out):", ...x.lines.map((l) => `    ${l}`));
    }
    const both = CFG.runs.filter((r) => r.expect === "finishes").map((r) => R[r.id]);
    if (both.length > 1) { out.push("\n## the two that finished, side by side"); check("they minted the same lines", sameSet(both[0].mints, both[1].mints), `${both[0].mints.length} and ${both[1].mints.length}`); }
    if (CFG.beside_dev) { out.push("\n## the box's commands, beside a dev office, tried on a machine shaped like it"); await tryBesideDev(trees.head, port, check, out); }
  } catch (e) { if (!e?.fine) error = String(e?.stack ?? e); if (error) out.push(`\nIT TRIPPED: ${error}`); }
  const good = !error && checks.length > 0 && checks.every(Boolean);
  const text = [`# crossing rehearsal (not the stamp sandbox): ${good ? "every check held" : "NOT every check held"}`,
    `before ${CFG.before} · head ${CFG.head} · town ${CFG.town_start} · ${Math.round((Date.now() - t0) / 1000)} s`, ...out, "",
    `${good ? "GREEN" : "RED"}: ${checks.filter(Boolean).length} of ${checks.length} checks held${error ? ", and it tripped" : ""}. This is the crossing rehearsal, not the stamp sandbox, whose job it borrowed.`].join("\n");
  writeFileSync(report, `${text}\n`);
  console.log(text);
  return good ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--build")) build().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
  else main({ report: process.argv[process.argv.indexOf("--report") + 1] }).then((c) => process.exit(c));
}
