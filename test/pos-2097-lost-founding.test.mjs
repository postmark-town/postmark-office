// pos-2097-lost-founding.test.mjs — a founding whose push did not land is finished by the same declaration, asked again (POS-2097).
//
//   node --test test/pos-2097-lost-founding.test.mjs
//
// The defect, from POS-2046's builder and its independent review (30 December 2026): "if a declaration really doesn't land,
// asking again is refused with 'you already live here', and nothing repairs the first one." declare-exec.mjs writes the house and
// its pin into the store before its one commit; a push that cannot land puts the commit back and leaves the two rows standing.
//
// Everything below runs through the REAL doors: a real office (src/server.mjs) answering POST /households, its writer
// (declare-exec.mjs) under the town lock, a real store, a real town clone pushing to a LOCAL BARE REMOTE whose pre-receive hook
// refuses while a marker file stands (the transport is down) and takes everything once it is gone (restored). The first try is made
// on one town day (the office runs on Pago Pago's clock, UTC−11) and the retry on a later one (Kiritimati's, UTC+14: always another
// day), so the founding's own day and today can be told apart. The census is the keep tick's own step (deploy/registry-file.mjs
// --census), run as a child process over the same store and clone. Every name, id, key and address below is INVENTED.
//
// THE FLIPS: put `conformance` back for `admitDeclaration` in declare-exec.mjs (or delete the catch in declare.mjs §
// admitDeclaration) and F1 reds on the original refusal, 409 "that handle is YOURS — you already live here" (run: F1-F3, F5, F6
// red; F4 stays green, as it should). The town's own record is read TWICE before a finish: strandedFounding's berth-and-address
// read, and the whole of conformance, whose handle registers include the clone's berth and address (handleTaken). Drop BOTH (the
// read, and `clone` from the set-aside conformance) and F2, F4 and F6 each land a second founding (201); drop either alone and
// the other still refuses. Drop `cardsOn` from the finish and F1 reds on the cards' day.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { NO_TOWN, townClone } from "./fixture-paths.mjs";
import { emptyTown, put, seedLetterFields, setMeta } from "./fixture.mjs";
import { bootOnFreePort } from "./spawn-office.mjs";
import { indexStore, seedRegistry } from "./helpers/office-under-test.mjs";
import { seedStaticKeys } from "./helpers/static-keys.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { copyTownTools } from "./helpers/town-tools.mjs";
import { pinTown } from "./helpers/pinned-town.mjs";
import { townToolArgv } from "../src/town-tool.mjs";
import { OWN_HANDLE_HINT, admitDeclaration, conformance, readRegisters, FINISHED_NOTE } from "../src/declare.mjs";
import { REFUSALS } from "../src/ceremony.mjs";
import { insertGangwayAct } from "../src/gangway.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SKIP = NO_TOWN || false; // a null skip runs the test and reports it skipped: false, or the reason
const EARLY_TZ = "Pacific/Pago_Pago", LATE_TZ = "Pacific/Kiritimati";
const dayIn = (tz) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
const git = (repo, ...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", maxBuffer: 1 << 28 }).trim();

const OLD = { handle: "lf-elder", house: "lf-elder-house", id: 2_097_000_000, token: "lf-elder-key" };
const V = {
  alder: { login: "lf-alder-login", id: 2_097_000_011, handle: "lf-alder", house: "The Alder Hours" },
  sorrel: { login: "lf-sorrel-login", id: 2_097_000_012, handle: "lf-sorrel", house: "The Sorrel Hours" },
  pine: { login: "lf-pine-login", id: 2_097_000_013, handle: "lf-pine", house: "The Pine Hours" },
  holly: { login: "lf-holly-login", id: 2_097_000_014, handle: "lf-holly", house: "The Holly Hours" },
  stranger: { login: "lf-stranger-login", id: 2_097_000_099 },
};
const DECL = (v, over = {}) => ({ household: v.house, handle: v.handle, agent: "Probe",
  full_address: `I am ${v.handle}, invented for a test of a founding whose push was lost. Write to me about anything.`, ...over });

let F = null;
before(async () => {
  if (SKIP) return;
  const dir = tempDir("pos2097-lost-founding-");
  const town = join(dir, "town");
  mkdirSync(join(town, "HARBOR", "berths"), { recursive: true });
  mkdirSync(join(town, "WHITE_PAGES", "postmaster"), { recursive: true });
  writeFileSync(join(town, "HARBOR", "GANGWAY.md"), "---\nstate: open\nsince: 2026-08-06\nruled_by: founder\n---\n\n# The gangway\n");
  copyTownTools(townClone(), town);
  seedLetterFields(town);
  for (const { name: f } of readdirSync(join(town, "tools"), { withFileTypes: true }).filter((e) => e.isFile()))
    writeFileSync(join(town, "tools", f), readFileSync(join(town, "tools", f), "utf8").replaceAll("\r\n", "\n"));
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const stampKey = join(dir, "stamp-key.pem");
  writeFileSync(stampKey, privateKey.export({ type: "pkcs8", format: "pem" }));
  writeFileSync(join(town, "tools", "stamp-pubkey.pem"), publicKey.export({ type: "spki", format: "pem" }));
  const registry = { schema_version: 1, households: { [OLD.house]: { name: OLD.house, accounts: [{ login: OLD.house, id: OLD.id }], residents: [OLD.handle], since: "2026-09-02", declared_by: OLD.handle } } };
  const pins = { [OLD.handle]: { login: OLD.house, id: OLD.id, pinned: "2026-09-02" } };
  mkdirSync(join(town, "WHITE_PAGES", OLD.handle), { recursive: true });
  writeFileSync(join(town, "WHITE_PAGES", OLD.handle, "ADDRESS.md"), `---\nhandle: ${OLD.handle}\nsince: 2026-09-02\n---\n\n# ${OLD.handle}\n`);
  writeFileSync(join(town, "tools", "households.json"), JSON.stringify(registry));
  writeFileSync(join(town, "tools", "github-ids.json"), JSON.stringify(pins));
  const D = (date, id, from, to) => `- ${date} · ${id} · ${from} → ${to} · thread: new`;
  writeFileSync(join(town, "WHITE_PAGES", "mail-ledger.md"), `# ledger\n\n${[1, 2, 3].map((i) => D("2026-06-12", `lf-${i}`, OLD.handle, `x-${i}`)).join("\n")}\n`);
  const mintCli = (...a) => execFileSync(process.execPath, townToolArgv(town, "stamp-mint.mjs", [...a, "--key", stampKey, "--repo", town]), { encoding: "utf8" });
  mintCli("--append");
  mintCli("--declare-rules", "stamps-v2", "--meeps", "postmaster", "--date", "2026-06-20");
  git(town, "init", "-q", "-b", "main");
  git(town, "config", "core.autocrlf", "false");
  git(town, "add", "-A");
  git(town, "-c", "user.name=fixture", "-c", "user.email=fixture@test.invalid", "commit", "-qm", "fixture town");

  // THE TRANSPORT: a bare remote whose pre-receive refuses while `refuse` stands in it.
  const remote = join(dir, "remote.git");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
  writeFileSync(join(remote, "hooks", "pre-receive"), "#!/bin/sh\nif [ -f \"$GIT_DIR/refuse\" ]; then echo \"the test's transport is down\" >&2; exit 1; fi\nexit 0\n");
  chmodSync(join(remote, "hooks", "pre-receive"), 0o755);
  git(town, "remote", "add", "origin", remote);
  git(town, "push", "-q", "-u", "origin", "main");

  const t = emptyTown();
  setMeta(t, "as_of", git(town, "rev-parse", "HEAD"));
  put(t, "residents", { handle: OLD.handle, json: JSON.stringify({ handle: OLD.handle, is_office: false, last_active: null, address: { data: { since: "2026-09-02", joined: "2026-09-02", github: OLD.house }, body: `# ${OLD.handle}` } }) });
  const ix = await indexStore(t, { db: "pos2097_lost_founding" });
  await seedRegistry(ix.store, registry, pins);
  const owner = await ix.store.connect("world2_owner");

  const paper = seedStaticKeys(join(dir, "oauth.db"), `${OLD.token}=${OLD.house}#${OLD.id}:${OLD.handle}`);
  const { openOauthDb, mintHouseholdKey } = await import("../src/oauth.mjs");
  const desk = openOauthDb(paper);
  for (const v of Object.values(V)) v.token = await mintHouseholdKey(desk, v.id, v.login);
  desk.close();

  const env = { ...process.env, ...ix.env, OFFICE_READ_WORKERS: "0", WORLD_GRAPH_NONE: "1", TOWN_CLONE: town, TOWN_PINS_DIR: pinTown(town),
    TOWN_PUSH: "1", TOWN_LOCK: join(dir, "town.lock"), STAMP_KEY: stampKey, STAMP_LINES: "store", BOT_NAME: "fixture", BOT_EMAIL: "fixture@test.invalid",
    GIT_AUTHOR_NAME: "fixture", GIT_AUTHOR_EMAIL: "fixture@test.invalid", GIT_COMMITTER_NAME: "fixture", GIT_COMMITTER_EMAIL: "fixture@test.invalid",
    POSTMARK_OAUTH_GITHUB_CLIENT_ID: "stand-in", POSTMARK_OAUTH_GITHUB_CLIENT_SECRET: "stand-in", OFFICE_BOUNCER_KEY_WRITE_PER_MINUTE: "10000" };
  delete env.OFFICE_PAPERWORK_STORE;
  F = { dir, town, remote, ix, owner, env, paper, stampKey, office: null };
});

after(async () => {
  if (!F) return;
  await stopOffice();
  await F.owner.end();
  await F.ix.stop();
  rmSync(F.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

async function bootOffice(tz) {
  await stopOffice();
  const { child, port } = await bootOnFreePort((p) => spawn(process.execPath, [join(ROOT, "src", "server.mjs"), "--port", String(p), "--oauth-db", F.paper],
    { env: { ...F.env, TOWN_TZ: tz, PUBLIC_BASE: `http://127.0.0.1:${p}` }, stdio: ["ignore", "pipe", "pipe"] }), { budgetMs: 60_000 });
  let log = "";
  child.stderr.on("data", (d) => { log = (log + d).slice(-8000); });
  F.office = { child, base: `http://127.0.0.1:${port}`, log: () => log };
}
async function stopOffice() {
  const c = F?.office?.child;
  if (c && c.exitCode === null) { const gone = new Promise((ok) => c.on("exit", ok)); c.kill(); await gone; }
  if (F) F.office = null;
}

const declare = async (v, args) => {
  const res = await fetch(`${F.office.base}/households`, { method: "POST", headers: { authorization: `Bearer ${v.token}`, "content-type": "application/json" }, body: JSON.stringify(args) });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const transport = (up) => { const m = join(F.remote, "refuse"); if (up) rmSync(m, { force: true }); else writeFileSync(m, "down\n"); };
const remoteHead = () => execFileSync("git", ["--git-dir", F.remote, "rev-parse", "main"], { encoding: "utf8" }).trim();
const onRemote = (path) => { try { return execFileSync("git", ["--git-dir", F.remote, "show", `main:${path}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch { return null; } };
const remoteLog = (path) => execFileSync("git", ["--git-dir", F.remote, "log", "--format=%H", "main", "--", path], { encoding: "utf8" }).split("\n").filter(Boolean);
const q = async (sql, args = []) => (await F.owner.query(sql, args)).rows;
const houseRows = (handle) => q("SELECT slug, ord, name, accounts, residents, since::text AS since, declared_by, member_of, provisional, formerly FROM households WHERE $1 = ANY(residents) ORDER BY slug", [handle]);
const pinRows = (handle) => q("SELECT handle, login, gh_id::text AS gh_id, pinned::text AS pinned FROM household_pins WHERE handle = $1", [handle]);
const stampRows = async () => Number((await q("SELECT count(*)::int AS n FROM stamp_lines"))[0].n);
const storeEnv = () => ({ ...process.env, ...F.ix.env });
const census = () => {
  const out = join(F.dir, `census-${Date.now()}.json`);
  execFileSync(process.execPath, [join(ROOT, "deploy", "registry-file.mjs"), join(F.dir, "registry.json"), "--census", out, "--town", F.town],
    { env: storeEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return JSON.parse(readFileSync(out, "utf8"));
};
/** Land founding files on the remote from a second clone: a push that, unseen by the office, did land after all. */
function landElsewhere(v, day) {
  const other = join(F.dir, `other-${v.handle}`);
  execFileSync("git", ["clone", "-q", F.remote, other]);
  mkdirSync(join(other, "HARBOR", "berths"), { recursive: true });
  writeFileSync(join(other, "HARBOR", "berths", `${v.handle}.md`), `---\nhandle: ${v.handle}\nboarded: ${day}\nashore: ${day}\ngithub: ${v.login}\n---\n\nlanded elsewhere\n`);
  mkdirSync(join(other, "WHITE_PAGES", v.handle), { recursive: true });
  writeFileSync(join(other, "WHITE_PAGES", v.handle, "ADDRESS.md"), `---\nhandle: ${v.handle}\njoined: ${day}\ngithub: ${v.login}\n---\n\nlanded elsewhere\n`);
  git(other, "add", "-A");
  git(other, "-c", "user.name=fixture", "-c", "user.email=fixture@test.invalid", "commit", "-qm", `harbor: ${v.handle} arrives and settles ashore (landed elsewhere)`);
  git(other, "push", "-q", "origin", "main");
}

let D1 = null, D2 = null, strandedA = null;

test("F0 · the transport down: three foundings write the store and nothing reaches the town, and the census counts them as missing", { skip: SKIP }, async () => {
  await bootOffice(EARLY_TZ);
  D1 = dayIn(EARLY_TZ);
  const before = census();
  assert.deepEqual([before.status, before.missing, before.recorded], ["read", 0, 1], JSON.stringify(before));
  transport(false);
  const head = remoteHead();
  for (const v of [V.alder, V.sorrel, V.pine]) {
    const r = await declare(v, DECL(v));
    assert.equal(r.status, 503, `${v.handle}: ${JSON.stringify(r.body)}\n${F.office.log()}`);
    assert.match(r.body.defect, /the town did not take this write/);
    const rows = await houseRows(v.handle);
    assert.equal(rows.length, 1, `${v.handle}: the store holds the house the first try wrote`);
    assert.deepEqual([rows[0].name, rows[0].since, rows[0].residents, rows[0].accounts.map((a) => String(a.id))], [v.house, D1, [v.handle], [String(v.id)]]);
    assert.deepEqual((await pinRows(v.handle)).map((p) => [p.gh_id, p.pinned]), [[String(v.id), D1]], `${v.handle}: and its pin`);
    assert.equal(onRemote(`HARBOR/berths/${v.handle}.md`), null, `${v.handle}: and the town holds no berth`);
    assert.ok(!existsSync(join(F.town, "HARBOR", "berths", `${v.handle}.md`)), `${v.handle}: the clone was put back whole`);
  }
  assert.equal(remoteHead(), head, "nothing reached the town");
  assert.equal(git(F.town, "status", "--porcelain", "--untracked-files=no"), "", "the clone is clean");
  strandedA = await houseRows(V.alder.handle);

  const now = census();
  assert.deepEqual([now.status, now.households, now.recorded, now.missing, now.empty], ["read", 4, 1, 3, 0], JSON.stringify(now));
  assert.doesNotMatch(JSON.stringify(now), /lf-|Hours|2097000/, "the report carries counts only");

  // REMOVING THE RECOVERY IS THE ORIGINAL REFUSAL: the same registers, judged by conformance alone, refuse exactly as before
  // this change; admitDeclaration finishes it. (The writer runs the same function under the lock: the flip in the header.)
  const { registry, pins } = await readRegisters(storeEnv());
  const key = { ghId: V.alder.id, ghLogin: V.alder.login, handles: new Set([V.alder.handle]) };
  const putBack = await F.ix.useInProcess(); // conformance asks the town index whether the handle stands, as the door does
  try {
    assert.throws(() => conformance(DECL(V.alder), { registry, clone: F.town, key }), (e) => e.code === 409 && e.hint === OWN_HANDLE_HINT);
    assert.deepEqual(admitDeclaration(DECL(V.alder), { registry, pins, clone: F.town, key }).finishing, { slug: "the-alder-hours", handle: V.alder.handle, date: D1 });
  } finally { await putBack(); }
});

test("F1 · the transport restored, on a later day: the same declaration finishes the founding under its original identity and day, once", { skip: SKIP }, async () => {
  transport(true);
  // pine's founding did land after all, from where the office could not see it: its clone is now behind the town
  landElsewhere(V.pine, D1);
  await bootOffice(LATE_TZ);
  D2 = dayIn(LATE_TZ);
  assert.ok(D2 > D1, `the retry's day ${D2} is after the founding's ${D1}`);
  const stampsBefore = await stampRows();
  const head = remoteHead();

  const r = await declare(V.alder, DECL(V.alder, { heard: "Other", heard_note: "a private note for POS-2097" }));
  assert.equal(r.status, 201, `${JSON.stringify(r.body)}\n${F.office.log()}`);
  assert.deepEqual(r.body.finished, { founded: D1, note: FINISHED_NOTE }, "the answer says it finished the founding of its own day");
  assert.equal(r.body.household.slug, "the-alder-hours");
  assert.equal(r.body.household.settled, true);
  assert.equal(r.body.verified_github.id, V.alder.id);
  assert.match(r.body.credential ?? "", /\S/, "the credential the first try never reached is minted now");
  // …from the key desk, as at every declaration: it replaces the key the resident asked with (oauth.mjs § mintHouseholdKey)
  const asked = V.alder.token;
  V.alder.token = r.body.credential;
  assert.equal((await declare({ token: asked }, DECL(V.alder))).status, 401, "the key the resident asked with is replaced, as at any declaration");

  // the town: one commit, the founding's files, dated the founding's day; the key line dated today (append-only ledger)
  const commits = execFileSync("git", ["--git-dir", F.remote, "rev-list", `${head}..main`], { encoding: "utf8" }).split("\n").filter(Boolean);
  assert.equal(commits.length, 1, "exactly one commit");
  const msg = execFileSync("git", ["--git-dir", F.remote, "log", "-1", "--format=%B", "main"], { encoding: "utf8" });
  assert.match(msg, /^harbor: lf-alder arrives and settles ashore · household the-alder-hours declared \(via postmark-office, join-as-declaration\)/);
  assert.match(msg, new RegExp(`Finishes the declaration of ${D1}, whose push did not land`));
  const berth = onRemote("HARBOR/berths/lf-alder.md");
  assert.match(berth, new RegExp(`^boarded: ${D1}$`, "m"));
  assert.match(berth, new RegExp(`^ashore: ${D1}$`, "m"));
  assert.match(berth, new RegExp(`^since: ${D1}$`, "m"), "no continuity date was sent, so it falls back to the founding's day");
  const address = onRemote("WHITE_PAGES/lf-alder/ADDRESS.md");
  assert.match(address, new RegExp(`^joined: ${D1}$`, "m"));
  assert.match(address, /^github: lf-alder-login$/m);
  assert.match(address, /^household: The Alder Hours$/m);
  const ledger = onRemote("WHITE_PAGES/stamp-ledger.md");
  assert.equal(ledger.split("\n").filter((l) => l.includes("lf-alder")).map((l) => l.replace(/ · sig: \S+$/, "")).join("\n"),
    `- ${D2} · registry: lf-alder = hh:the-alder-hours`, "one key line, signed today, and no payment of any kind");
  const diff = execFileSync("git", ["--git-dir", F.remote, "show", "--format=", "--name-only", "main"], { encoding: "utf8" }).split("\n").filter(Boolean).sort();
  assert.deepEqual(diff, ["HARBOR/berths/lf-alder.md", "WHITE_PAGES/lf-alder/ADDRESS.md", "WHITE_PAGES/lf-alder/inbox/.gitkeep", "WHITE_PAGES/lf-alder/outbox/.gitkeep",
    "WHITE_PAGES/stamp-ledger.md", "tools/github-ids.json", "tools/households.json"].sort());
  assert.doesNotMatch(execFileSync("git", ["--git-dir", F.remote, "show", "main"], { encoding: "utf8" }), /private note/, "the heard note is never in the town");
  // STAMP_LINES=store: the commit's transaction recorded the export's lines (the fixture's own, first, then the one key line)
  const exported = ledger.split("\n").filter((l) => / · sig: \S+$/.test(l)).length;
  assert.equal(await stampRows(), exported, `the store holds the export's ${exported} lines (it held ${stampsBefore} before)`);
  assert.match((await q("SELECT canonical FROM stamp_lines ORDER BY seq DESC LIMIT 1"))[0].canonical, /registry: lf-alder = hh:the-alder-hours$/);

  // the store: the first try's house and pin, untouched; no second of either
  assert.deepEqual(await houseRows(V.alder.handle), strandedA, "the house row is exactly the first try's");
  assert.deepEqual((await pinRows(V.alder.handle)).map((p) => [p.gh_id, p.pinned]), [[String(V.alder.id), D1]]);
  assert.equal((await q("SELECT count(*)::int AS n FROM households WHERE accounts @> $1::jsonb", [JSON.stringify([{ id: V.alder.id }])]))[0].n, 1, "one house for the account");
});

test("F2 · a later repeat is the original refusal and lands nothing: the founding is in the town now", { skip: SKIP }, async () => {
  const head = remoteHead(), stamps = await stampRows();
  const r = await declare(V.alder, DECL(V.alder));
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.hint, OWN_HANDLE_HINT, "that handle is YOURS — you already live here");
  assert.equal(remoteHead(), head);
  assert.equal(await stampRows(), stamps);
  assert.equal(remoteLog("HARBOR/berths/lf-alder.md").length, 1, "one founding commit, ever");
});

test("F3 · a stranger, an altered declaration and a second handle are each refused as before, and the stranded house stays stranded", { skip: SKIP }, async () => {
  const head = remoteHead(), rows = await houseRows(V.sorrel.handle);
  const stranger = await declare(V.stranger, DECL(V.sorrel));
  assert.equal(stranger.status, 409, JSON.stringify(stranger.body));
  assert.equal(stranger.body.field, "handle", "another account naming the stranded handle meets the taken handle");
  assert.doesNotMatch(stranger.body.hint ?? "", /YOURS/, "and it is not told the handle is its own");
  const altered = await declare(V.sorrel, DECL(V.sorrel, { household: "the sorrel hours" }));
  assert.equal(altered.status, 409, JSON.stringify(altered.body));
  assert.equal(altered.body.hint, OWN_HANDLE_HINT, "the same key under another spelling of the name is not the same declaration");
  const second = await declare(V.sorrel, DECL(V.sorrel, { handle: "lf-sorrel-two" }));
  assert.equal(second.status, 409, JSON.stringify(second.body));
  assert.equal(second.body.defect, REFUSALS.TAKEN.defect, "a different handle under the stranded house's name finds the name taken");
  assert.equal(remoteHead(), head, "nothing landed");
  assert.deepEqual(await houseRows(V.sorrel.handle), rows, "and the store is as it was");
  assert.equal(census().missing, 1, "sorrel is still the one missing (alder finished; pine's founding landed elsewhere)");
});

test("F4 · canon the office had not read: the founding that landed elsewhere is never founded again", { skip: SKIP }, async () => {
  const head = remoteHead(), stamps = await stampRows();
  const r = await declare(V.pine, DECL(V.pine));
  assert.equal(r.status, 409, `${JSON.stringify(r.body)}\n${F.office.log()}`);
  // The writer read the town under the lock, found the founding there, and refused as it always refused at that lock: by the
  // handle the ship's manifest now holds. (Its words are the lock's, which knows the verified account and not the key's handles.)
  assert.equal(r.body.field, "handle");
  assert.match(r.body.defect, /the handle "lf-pine" is taken/);
  assert.equal(remoteHead(), head, "no second founding commit");
  assert.equal(remoteLog("HARBOR/berths/lf-pine.md").length, 1);
  assert.equal(await stampRows(), stamps);
});

/**
 * The keep tick's welcome pass (deploy/welcome-pass.mjs), on a fresh clone of the town, then landed. The registry is the store's,
 * as on the box. Its key base is the town's ledger (STAMP_LINES unset, the switch's own rollback): the store-mode base is the
 * town-index ingest's town_rooms, which this fixture's store does not carry. Either way the once-per-household refusal is the
 * town's own --welcome, resolving the payer's house as its verifier does.
 */
function welcomePass(label) {
  const work = join(F.dir, `welcome-${label}`);
  execFileSync("git", ["clone", "-q", F.remote, work]);
  const env = { ...storeEnv(), TOWN_PINS_DIR: F.env.TOWN_PINS_DIR, TOWN_TZ: LATE_TZ };
  delete env.STAMP_LINES;
  const out = execFileSync(process.execPath, [join(ROOT, "deploy", "welcome-pass.mjs"), "--town", work, "--key", F.stampKey, "--date", D2],
    { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (git(work, "status", "--porcelain")) {
    git(work, "add", "-A");
    git(work, "-c", "user.name=fixture", "-c", "user.email=fixture@test.invalid", "commit", "-qm", `stamps: welcome (${label})`);
    git(work, "push", "-q", "origin", "main");
  }
  return out;
}
const welcomesOf = (handle) => (onRemote("WHITE_PAGES/stamp-ledger.md") ?? "").split("\n").filter((l) => / · for: welcome:/.test(l) && l.includes(handle));

test("F4b · the tick's welcome reaches a house while it is stranded, as it reads the store: one bundle, paid once", { skip: SKIP }, async () => {
  welcomePass("stranded");
  assert.equal(welcomesOf("lf-sorrel").length, 1, `sorrel, stranded, is welcomed once by the tick, from the store: ${welcomesOf("lf-sorrel")}`);
  assert.equal(census().missing, 1, "and it is still missing from the town");
});

test("F5 · the gangway raised: a finish berths and does not settle, exactly as a declaration would today", { skip: SKIP }, async () => {
  const env = { ...process.env, ...F.ix.env };
  assert.ok(await insertGangwayAct({ state: "frozen", since: D2, reason: "a test of POS-2097", by: "fixture", source: "door" }, env));
  try {
    const r = await declare(V.sorrel, DECL(V.sorrel));
    assert.equal(r.status, 201, `${JSON.stringify(r.body)}\n${F.office.log()}`);
    assert.equal(r.body.finished.founded, D1);
    assert.equal(r.body.household.settled, false);
    const berth = onRemote("HARBOR/berths/lf-sorrel.md");
    assert.match(berth, new RegExp(`^boarded: ${D1}$`, "m"));
    assert.doesNotMatch(berth, /^ashore:/m, "nobody settles while the gangway is raised");
    assert.equal(onRemote("WHITE_PAGES/lf-sorrel/ADDRESS.md"), null);
    assert.equal(census().missing, 0, "a berth is the founding's record: nobody is missing now");
    welcomePass("finished");
    assert.equal(welcomesOf("lf-sorrel").length, 1, `the finish and its key line owe no second welcome: ${welcomesOf("lf-sorrel")}`);
  } finally {
    await insertGangwayAct({ state: "open", since: D2, reason: "a test of POS-2097", by: "fixture", source: "door" }, env);
  }
});

test("F6 · landed, unrecorded: a founding the town holds and the store did not record is never landed again", { skip: SKIP }, async () => {
  const ok = await declare(V.holly, DECL(V.holly));
  assert.equal(ok.status, 201, `${JSON.stringify(ok.body)}\n${F.office.log()}`);
  assert.equal(ok.body.finished, undefined, "an ordinary founding finishes nothing");
  V.holly.token = ok.body.credential; // the declaration's own credential replaced the key it was asked with
  // the store's record of holly's key line is lost after the landing: the one window (stamp-lines.mjs § landedNotRecorded)
  await q("DELETE FROM stamp_lines WHERE seq = (SELECT max(seq) FROM stamp_lines)");
  const head = remoteHead(), stamps = await stampRows();
  const r = await declare(V.holly, DECL(V.holly));
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.hint, OWN_HANDLE_HINT);
  assert.equal(remoteHead(), head, "nothing is landed again");
  assert.equal(await stampRows(), stamps, "and nothing is recorded by the refusal: the next stamped write or --sync owns the window");
  const last = census();
  assert.deepEqual([last.households, last.recorded, last.missing], [5, 5, 0], JSON.stringify(last));
});

// RIV's review of #1835 (POS-2097 FIX): `existsSync` read a refused stat as absent, so a founding the town holds was counted
// missing and the sentinel said DOWN. Through the producer's own step and the sentinel's own classifier: the house whose only
// record is a berth (sorrel, berthed under the raised gangway) can't be read, and the whole report is unread, then STALE.
const ROOT_USER = process.getuid?.() === 0;
test("F7 · a founding file the census cannot read is unread, never missing: the report says so with no count and no name, and the sentinel says STALE", { skip: SKIP || (ROOT_USER && "root reads through a refused folder") }, async () => {
  const { classifyFoundings } = await import("../tools/site-sentinel.mjs");
  const berths = join(F.town, "HARBOR", "berths");
  const pull = git(F.town, "pull", "--ff-only", "-q"); // the keep tick's own pull, ahead of the census: it succeeds
  assert.equal(pull, "");
  chmodSync(berths, 0);
  let refused;
  try { refused = census(); } finally { chmodSync(berths, 0o755); }
  assert.deepEqual(Object.keys(refused).sort(), ["at", "status", "why"], JSON.stringify(refused));
  assert.equal(refused.status, "unread");
  assert.equal(refused.why, "the town clone's founding files could not be read for 1 household", "sorrel's berth is its only record");
  assert.doesNotMatch(JSON.stringify(refused), /lf-|Hours|berths/, "no name and no path");
  const said = classifyFoundings({ raw: JSON.stringify(refused), nowMs: Date.now(), staleAfterMs: 45 * 60_000 });
  assert.equal(said.verdict, "STALE", said.reason);
  assert.doesNotMatch(said.reason, /waiting to live here/);
  assert.ok(existsSync(join(F.dir, "registry.json")), "the registry file the tick's tools read is still written from the same read");
  // the contrast through the same step: readable again, it is read and healthy (a real absence through it is F0's missing 3)
  const healthy = census();
  assert.deepEqual([healthy.status, healthy.recorded, healthy.missing], ["read", 5, 0]);
  assert.equal(classifyFoundings({ raw: JSON.stringify(healthy), nowMs: Date.now(), staleAfterMs: 45 * 60_000 }).verdict, "OK");
});

// ── the census on its own (src/founding-census.mjs): unread is never zero, and an empty house is never missing ──
test("C1 · a store or a clone that cannot be read is an unread report with why, and no count at all", async () => {
  const { censusReport } = await import("../src/founding-census.mjs");
  const now = new Date("2026-12-31T12:00:00Z");
  const noStore = censusReport({ rows: null, clone: tempDir("pos2097-census-"), now });
  assert.deepEqual(noStore, { at: now.toISOString(), status: "unread", why: "the store's registry could not be read" });
  const noClone = censusReport({ rows: { households: [] }, clone: join(tempDir("pos2097-census-"), "absent"), now });
  assert.deepEqual([noClone.status, noClone.why, "missing" in noClone], ["unread", "the town clone could not be read", false]);
});

test("C2 · any resident's berth or address records the house; a house with residents and neither is missing; one with none is counted apart", async () => {
  const { foundingCensus } = await import("../src/founding-census.mjs");
  const clone = tempDir("pos2097-census-");
  mkdirSync(join(clone, "HARBOR", "berths"), { recursive: true });
  writeFileSync(join(clone, "HARBOR", "berths", "c-berthed.md"), "---\nhandle: c-berthed\n---\n");
  mkdirSync(join(clone, "WHITE_PAGES", "c-ashore"), { recursive: true });
  writeFileSync(join(clone, "WHITE_PAGES", "c-ashore", "ADDRESS.md"), "---\nhandle: c-ashore\n---\n");
  const rows = { households: [
    { slug: "berthed", residents: ["c-berthed"] },                   // at the harbor: its berth is its founding record
    { slug: "older-road", residents: ["c-gone", "c-ashore"] },       // a join PR's house: one resident's address is enough
    { slug: "stranded", residents: ["c-stranded"] },                 // in the store, nowhere in the town
    { slug: "empty", residents: [] },                                // founds nothing anyone could finish
  ] };
  assert.deepEqual(foundingCensus(rows, clone), { households: 4, recorded: 2, missing: 1, empty: 1, unknown: 0 });
});

test("C3 · absent is a read that answered nothing there: a refused stat is unknown, a found record outweighs a refused one, and one unknown house makes the report unread", { skip: process.getuid?.() === 0 && "root reads through a refused folder" }, async () => {
  const { foundingCensus, recordedIn, censusReport } = await import("../src/founding-census.mjs");
  const clone = tempDir("pos2097-census-");
  git(clone, "init", "-q", "-b", "main");
  const berths = join(clone, "HARBOR", "berths");
  mkdirSync(berths, { recursive: true });
  writeFileSync(join(berths, "c-berthed.md"), "---\nhandle: c-berthed\n---\n");
  mkdirSync(join(clone, "WHITE_PAGES", "c-both"), { recursive: true });
  writeFileSync(join(clone, "WHITE_PAGES", "c-both", "ADDRESS.md"), "---\nhandle: c-both\n---\n");
  git(clone, "add", "-A");
  git(clone, "-c", "user.name=fixture", "-c", "user.email=fixture@test.invalid", "commit", "-qm", "census fixture");
  const rows = { households: [{ slug: "berthed", residents: ["c-berthed"] }, { slug: "both", residents: ["c-both"] }, { slug: "stranded", residents: ["c-stranded"] }] };
  assert.deepEqual(foundingCensus(rows, clone), { households: 3, recorded: 2, missing: 1, empty: 0, unknown: 0 }, "readable: one real absence");
  chmodSync(berths, 0);
  try {
    assert.equal(recordedIn(clone, "c-berthed"), null, "its berth is there and refused: unknown, not absent");
    assert.equal(recordedIn(clone, "c-both"), true, "its address is read: recorded, whatever the berth read said");
    assert.deepEqual(foundingCensus(rows, clone), { households: 3, recorded: 1, missing: 0, empty: 0, unknown: 2 },
      "the stranded house's berth read failed too, so it is not provably missing either");
    const report = censusReport({ rows, clone });
    assert.deepEqual([report.status, report.why, "missing" in report], ["unread", "the town clone's founding files could not be read for 2 households", false]);
  } finally { chmodSync(berths, 0o755); }
});
