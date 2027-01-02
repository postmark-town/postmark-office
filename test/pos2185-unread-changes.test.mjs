// pos2185-unread-changes.test.mjs — a checked payment lands over changes proved unread, and over nothing else (POS-2185).
//
//   node --test test/pos2185-unread-changes.test.mjs
//
// Darko, 2027-01-01: "build more now, though the list isn't proved yet". The keep tick's plan is made off the town lock on the
// arrival commit; until now ANY later commit made it stale. Now a landing may be CARRIED over later commits whose every changed file
// is on the turned list (src/keep-unread-changes.mjs), with Alance's four conditions. This file holds:
//
//   · the list itself: exact entries, a window only in a room that stood at the arrival, plain files, changed or added, never taken
//     away, and a head that descends from the arrival (judgeChanges, unreadChangesBetween on a real git history);
//   · the REAL preparation and landing (world2/tools/stamp-mint-run.mjs prepareMint and landPlannedMint) on an invented fixture town
//     with a real bare origin and a real store (test/helpers/embedded-store.mjs), the way test/stamp-mint-run.test.mjs builds one:
//       - an admitted window survives an intervening change and a lost push (tried again from the remote's new tip);
//       - a changed letter, a new letter, a new room, a changed register and a stamp line each make it stale, nothing recorded;
//       - a store-only change to the pins, the rooms or the delivery lines makes it stale (the fence, Alance's third condition);
//       - the retries are bounded: three lost pushes in a row, and nothing lands;
//       - without the arrival and the candidate, the landing is what it was.
//
// THE CAN-FAIL FLIPS (run by hand on the build, each restored): make judgeChanges admit every path and the refusal controls go red;
// drop the fence from landPlannedMint and the store-only controls go red; set LAND_TRIES to 1 and the lost-push window goes red. The
// keep tick's own half (the blanket head guard turned into this) is in test/office-keep-receipt.test.mjs § POS-2185, whose window
// test is red on the train's script (KEEP_BASELINE_REF=5b2fa20b).

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { tempDir } from "./helpers/temp-dir.mjs";
import { startStore } from "./helpers/embedded-store.mjs";
import { rowsFromRegistry } from "../src/registry-rows.mjs";
import { writeMintInputs } from "../src/mint-inputs.mjs";
import { stampLinesVia, syncStampLinesVia, verifyStampLinesVia } from "../src/stamp-lines.mjs";
import { copyTownModule, pinTown } from "./helpers/pinned-town.mjs";
import { UNREAD_ENTRIES, judgeChanges, parseRaw, unreadChangesBetween } from "../src/keep-unread-changes.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CLONE = join(ROOT, "town-clone");
const hasClone = existsSync(join(CLONE, "tools", "stamp-mint.mjs")) && existsSync(join(CLONE, "WHITE_PAGES", "stamp-ledger.md"));
const skip = hasClone ? false : "no town-clone beside the office: the fixture is built from its files";
const MAIL_LINES = 3000, STAMP_LINES = 200;
const LEDGER = "WHITE_PAGES/stamp-ledger.md";
const ROOM = "harbor-test-room";
const WINDOW = `WHITE_PAGES/${ROOM}/WINDOW/window.html`;

const tmp = tempDir("pos2185-");
const A = join(tmp, "a");
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const PRIV = privateKey.export({ type: "pkcs8", format: "pem" });
const ID = ["-c", "user.name=t", "-c", "user.email=t@t"];
const git = (repo, ...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

// ── the list, pure and over a real history ───────────────────────────────────

const ch = (path, status = "M", from = "100644", to = "100644") => ({ path, status, from, to });

test("the list · each entry is an exact file, never a folder; a window counts only in a room that stood at the arrival", () => {
  const rooms = new Set(["kogane"]);
  const ok = (changes) => judgeChanges(changes, rooms).ok;
  for (const p of ["WHITE_PAGES/kogane/WINDOW/window.html", "WHITE_PAGES/kogane/WINDOW/WINDOW.md", "WHITE_PAGES/kogane/WINDOW/window-state.json",
    "WHITE_PAGES/kogane/PROFILE.md", "MEEPS/bugcatcher/MEMORY.md", "MEEPS/bugcatcher/memory/daily/2027-01-01.md", "MEEPS/registrar/memory/door-notes.md",
    "PROJECTS/build-the-town/atlas/THE-ATLAS.md", "PROJECTS/build-the-town/atlas/town.html", "PROJECTS/build-the-town/atlas/town.json",
    "WHITE_PAGES/INDEX.md", "TOWN_BULLETIN/quests.md", "PROJECTS/the-town-seal/seal.json", "PROJECTS/the-town-seal/the-town-seal.html", "WITNESS/records/00000177.json"])
    assert.equal(ok([ch(p)]), true, `${p} is an entry`);
  // everything the pass reads, and a few near misses, are not
  for (const p of ["WHITE_PAGES/stamp-ledger.md", "WHITE_PAGES/mail-ledger.md", "WHITE_PAGES/kogane/ADDRESS.md", "WHITE_PAGES/kogane/outbox/a-letter.md",
    "WHITE_PAGES/kogane/inbox/a-letter.md", "WHITE_PAGES/ballot-hearth.json", "WHITE_PAGES/pot-harbor.json", "tools/github-ids.json", "tools/households.json",
    "tools/stamp-mint.mjs", "ECONOMY-DIALS.json", "WHITE_PAGES/kogane/WINDOW/operator.html", "WHITE_PAGES/kogane/WINDOW/photos/a.jpg",
    "WHITE_PAGES/kogane/WINDOW/window.html.bak", "WHITE_PAGES/kogane/window.html", "MEEPS/bugcatcher/tools/round-checks.mjs", "MEEPS/SKILLS/bugcatcher-round.md",
    "MEEPS/bugcatcher/memory/topics/a.md", "WHITE_PAGES/_archived/kogane/WINDOW/window.html", "WHITE_PAGES/TEMPLATE/WINDOW/window.html",
    "WITNESS/records/177.json", "PROJECTS/the-town-seal/seal.mjs", "TOWN_BULLETIN/quests.json"])
    assert.equal(ok([ch(p)]), false, `${p} is not an entry`);
  assert.equal(ok([ch("WHITE_PAGES/a-new-room/WINDOW/window.html", "A", "000000")]), false, "a window in a room that was not there");
  assert.equal(ok([ch("WHITE_PAGES/kogane/WINDOW/window.html", "A", "000000")]), true, "a window hung in a room that was there");
  assert.equal(ok([ch("WHITE_PAGES/kogane/WINDOW/window.html", "D", "100644", "000000")]), false, "a window taken away");
  assert.equal(ok([ch("WHITE_PAGES/kogane/WINDOW/window.html", "M", "100644", "120000")]), false, "a window turned into a link");
  assert.equal(ok([ch("WHITE_PAGES/kogane/WINDOW/window.html", "M", "100644", "100755")]), false, "a window made executable");
  assert.equal(ok([ch("WHITE_PAGES/INDEX.md", "T", "100644", "120000")]), false, "a type change");
  // one path off the list is enough to refuse the whole move
  assert.equal(ok([ch("WHITE_PAGES/kogane/WINDOW/window.html"), ch("WHITE_PAGES/kogane/outbox/a-letter.md", "A", "000000")]), false);
  assert.equal(UNREAD_ENTRIES.every((e) => e.re.source.startsWith("^") && e.re.source.endsWith("$")), true, "every entry is anchored both ends");
});

test("the list · over a real history: renames are a delete and an add, a head that does not descend is never carried, a new room refuses", () => {
  const r = join(tmp, "history");
  mkdirSync(join(r, "WHITE_PAGES", "kogane", "WINDOW"), { recursive: true });
  writeFileSync(join(r, "WHITE_PAGES", "kogane", "ADDRESS.md"), "github: kogane\n");
  writeFileSync(join(r, "WHITE_PAGES", "kogane", "WINDOW", "window.html"), "<p>one</p>\n");
  execFileSync("git", ["init", "-q", "-b", "main", r]);
  git(r, "add", "-A"); git(r, ...ID, "commit", "-qm", "arrival");
  const arrival = git(r, "rev-parse", "HEAD");
  writeFileSync(join(r, "WHITE_PAGES", "kogane", "WINDOW", "window.html"), "<p>two</p>\n");
  git(r, ...ID, "commit", "-qam", "window updated");
  assert.deepEqual(unreadChangesBetween(r, arrival, git(r, "rev-parse", "HEAD")), { ok: true, admitted: [`WHITE_PAGES/kogane/WINDOW/window.html`] });
  git(r, "mv", "WHITE_PAGES/kogane/WINDOW/window.html", "WHITE_PAGES/kogane/WINDOW/WINDOW.md");
  git(r, ...ID, "commit", "-qm", "renamed");
  const renamed = unreadChangesBetween(r, arrival, git(r, "rev-parse", "HEAD"));
  assert.equal(renamed.ok, false, "a rename is the window taken away");
  assert.match(renamed.why, /window\.html was removed/);
  git(r, "reset", "-q", "--hard", "HEAD~1");
  mkdirSync(join(r, "WHITE_PAGES", "new-room", "WINDOW"), { recursive: true });
  writeFileSync(join(r, "WHITE_PAGES", "new-room", "WINDOW", "window.html"), "<p>hello</p>\n");
  git(r, "add", "-A"); git(r, ...ID, "commit", "-qm", "a window in a new room");
  assert.match(unreadChangesBetween(r, arrival, git(r, "rev-parse", "HEAD")).why, /a room that was not there at the arrival/);
  git(r, "checkout", "-q", "-b", "side", arrival);
  writeFileSync(join(r, "WHITE_PAGES", "kogane", "PROFILE.md"), "a profile\n");
  git(r, "add", "-A"); git(r, ...ID, "commit", "-qm", "side");
  const side = git(r, "rev-parse", "HEAD");
  assert.match(unreadChangesBetween(r, git(r, "rev-parse", "main"), side).why, /does not descend from the arrival/);
  assert.throws(() => parseRaw(":100644 abc M\0x\0"), /does not read/);
  assert.equal(unreadChangesBetween(join(tmp, "nowhere"), arrival, side).ok, false, "a read that fails is never an admitted list");
});

// ── the real preparation and landing, on an invented town and a real store ───

let store, owner, ingester, office, engine, runner;
before(async () => {
  if (skip) return;
  engine = await import(pathToFileURL(join(CLONE, "tools", "stamp-mint.mjs")).href);
  cpSync(join(CLONE, "tools"), join(A, "tools"), { recursive: true });
  writeFileSync(join(A, "tools", "stamp-pubkey.pem"), publicKey.export({ type: "spki", format: "pem" }));
  copyTownModule(CLONE, A, "witness-chain.mjs");
  for (const e of readdirSync(join(CLONE, "WHITE_PAGES"), { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    mkdirSync(join(A, "WHITE_PAGES", e.name), { recursive: true });
    const addr = join(CLONE, "WHITE_PAGES", e.name, "ADDRESS.md");
    if (existsSync(addr)) cpSync(addr, join(A, "WHITE_PAGES", e.name, "ADDRESS.md"));
  }
  // the room whose window changes: it stands at every arrival below, with a window, a profile and a letter of its own
  mkdirSync(join(A, "WHITE_PAGES", ROOM, "WINDOW"), { recursive: true });
  mkdirSync(join(A, "WHITE_PAGES", ROOM, "outbox"), { recursive: true });
  writeFileSync(join(A, WINDOW), "<p>the first window</p>\n");
  writeFileSync(join(A, "WHITE_PAGES", ROOM, "outbox", "a-letter.md"), "a letter, as sent\n");
  const mail = readFileSync(join(CLONE, "WHITE_PAGES", "mail-ledger.md"), "utf8").replace(/\r\n/g, "\n").split("\n").filter((l) => l.startsWith("- ")).slice(0, MAIL_LINES);
  writeFileSync(join(A, "WHITE_PAGES", "mail-ledger.md"), `# Mail ledger\n\n${mail.join("\n")}\n`);
  const canon = engine.parseStampLedger(readFileSync(join(CLONE, LEDGER), "utf8")).slice(0, STAMP_LINES).map((e) => e.canonical);
  engine.appendSigned(A, canon, PRIV);
  execFileSync("git", ["init", "-q", "-b", "main", A]); git(A, "config", "core.autocrlf", "false");
  git(A, "add", "-A"); git(A, ...ID, "commit", "-qm", "the fixture town");
  process.env.TOWN_PINS_DIR = pinTown(A);
  store = await startStore({ db: "pos2185_unread" });
  owner = await store.connect("world2_owner");
  ingester = await store.connect("law_ingester");
  office = await store.connect("office_api");
  Object.assign(process.env, { WORLD2_PG: "1", WORLD2_PG_URL: store.url("office_api"), TOWN_PUSH: "", WORLD2_PG_IDLE_TX_MS: "2000" });
  runner = await import("../world2/tools/stamp-mint-run.mjs");
});
after(async () => {
  for (const c of [owner, ingester, office]) if (c) await c.end().catch(() => {});
  if (store?.stop) await store.stop();
});

/**
 * One scenario's town: a bare origin of A, the shared clone S, the store reset to S's pins, rooms, deliveries and chain, and the
 * tick's plan made on a snapshot of S's head, its verified ledger kept as the candidate file, as office-keep.sh keeps it.
 */
async function planned(name) {
  for (const t of ["stamp_lines", "household_pins", "town_rooms", "town_mail_lines"]) await owner.query(`DELETE FROM ${t}`);
  const remote = join(tmp, `${name}.git`), S = join(tmp, `${name}-shared`), side = join(tmp, `${name}-side`);
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
  git(A, "push", "-q", remote, "HEAD:refs/heads/main");
  for (const d of [S, side]) { execFileSync("git", ["clone", "-q", "-c", "core.autocrlf=false", remote, d]); git(d, "config", "user.name", "w"); git(d, "config", "user.email", "w@w"); }
  const rows = rowsFromRegistry(null, JSON.parse(readFileSync(join(S, "tools", "github-ids.json"), "utf8")));
  for (const p of rows.pins)
    await owner.query(`INSERT INTO household_pins (handle, login, gh_id, pinned, renamed, note, retired, renamed_to) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [p.handle, p.login ?? "", p.gh_id, p.pinned ?? null, p.renamed ?? null, p.note ?? null, p.retired ?? null, p.renamed_to ?? null]);
  await ingester.query("BEGIN"); await writeMintInputs(ingester, S); await ingester.query("COMMIT");
  await office.query("BEGIN"); await syncStampLinesVia(office, S, { engine }); await office.query("COMMIT");
  const env = { ...process.env, WORLD2_PG: "1", WORLD2_PG_URL: store.url("office_api"), TOWN_PUSH: "1" };
  const arrival = git(S, "rev-parse", "HEAD");
  const W = join(tmp, `${name}-work`);
  execFileSync("git", ["clone", "-q", "-c", "core.autocrlf=false", "--local", "--no-checkout", S, W]);
  git(W, "checkout", "-q", "-B", "main", arrival);
  const plan = await runner.prepareMint(W, { keyPem: PRIV, env });
  assert.ok(plan.appended > 0 && plan.sigs.length === plan.appended, `the fixture owes lines: ${plan.summary}`);
  assert.ok(Array.isArray(plan.fence) && plan.fence.length === 5, "the plan fences the decision's five store reads: the registry's three, the rooms, the delivery lines");
  const candidate = join(tmp, `${name}.candidate`);
  writeFileSync(candidate, readFileSync(join(W, LEDGER), "utf8"));
  const held = (await stampLinesVia(office)).length;
  const was = process.env.TOWN_PUSH;
  process.env.TOWN_PUSH = "1";
  /** Another writer's commit, in the shared clone and pushed (a resident's write, under the town lock). */
  const land = (dir, files, message) => {
    if (dir !== S) git(dir, "pull", "-q", "--ff-only");
    for (const [p, body] of Object.entries(files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), body); }
    git(dir, "add", "-A"); git(dir, "commit", "-qm", message); git(dir, "push", "-q");
  };
  /**
   * The landing as the shell runs it: the candidate's bytes into the shared clone, then the store's landing; on a refusal the
   * shell's roll-back puts the ledger back over the head the bytes were put on (office-keep.sh § restore, `put_head`).
   */
  const landing = async (opts = { arrival, candidate }) => {
    const put = git(S, "rev-parse", "HEAD");
    writeFileSync(join(S, LEDGER), readFileSync(candidate, "utf8"));
    try { return await runner.landPlannedMint(S, plan, { env, message: "mint: tick catch-up pass", ...opts }); }
    catch (e) { if (git(S, "rev-parse", "HEAD") === put) { git(S, "reset", "-q", "--", LEDGER); git(S, "checkout", "-q", "HEAD", "--", LEDGER); } throw e; }
  };
  /**
   * The push's far end, through S's remote.origin.receivepack: before each push from S the wrapper lands `files` from the side
   * clone (`times` pushes in a row; then it only passes the push on), so S's push finds main moved and loses its race.
   */
  const raceOnPush = (files, times = 1) => {
    const wrap = join(tmp, `${name}-receive-pack.sh`), count = join(tmp, `${name}-pushes`);
    const writes = Object.entries(files).map(([p, body]) => `mkdir -p "$(dirname "${join(side, p)}")" && printf '%s\\n' "${body} $n" > "${join(side, p)}"`).join(" && ");
    writeFileSync(wrap, `#!/bin/sh\nn=$(cat "${count}" 2>/dev/null | wc -c); printf x >> "${count}"\n`
      + `if [ "$n" -lt ${times} ]; then ( git -C "${side}" pull -q --ff-only && ${writes} && git -C "${side}" add -A && git -C "${side}" commit -qm "another writer $n" && git -C "${side}" push -q ) >/dev/null 2>&1; fi\n`
      + `exec git receive-pack "$@"\n`);
    chmodSync(wrap, 0o755);
    git(S, "config", "remote.origin.receivepack", wrap);
    return () => (existsSync(count) ? readFileSync(count, "utf8").length : 0);
  };
  const stop = () => { process.env.TOWN_PUSH = was; };
  return { S, remote, side, arrival, plan, candidate, held, env, land, landing, raceOnPush, stop };
}

/** Nothing landed: the origin and the store are as the arrival left them, the clone's ledger back to its head's bytes. */
async function nothingLanded(fx, originTip) {
  assert.equal(git(fx.remote, "rev-parse", "main"), originTip, "the origin holds nothing of the candidate");
  assert.equal((await stampLinesVia(office)).length, fx.held, "the store recorded nothing");
  assert.equal(git(fx.S, "status", "--porcelain", "--untracked-files=no"), "", "the shared clone is clean: the candidate's bytes went back");
}

test("POS-2185 · a resident's window changed after the plan's arrival: the candidate is CARRIED over it, lands once, the store last, the window kept", async (t) => {
  if (skip) return t.skip(skip);
  const fx = await planned("window");
  try {
    fx.land(fx.S, { [WINDOW]: "<p>the window, changed meanwhile</p>\n" }, `${ROOM}: window updated`);
    const moved = git(fx.S, "rev-parse", "HEAD");
    const out = await fx.landing();
    assert.equal(out.carried, true, out.summary);
    assert.match(out.summary, /carried over 1 later commit\(s\) that change only files the pass never reads/);
    assert.equal(out.appended, fx.plan.appended);
    assert.equal(git(fx.S, "rev-parse", "HEAD"), git(fx.remote, "rev-parse", "main"), "the commit landed");
    assert.equal(git(fx.S, "rev-parse", "HEAD^"), moved, "on the window's commit, not the arrival: not the tree the plan verified whole");
    assert.equal(git(fx.S, "show", `HEAD:${LEDGER}`) + "\n", readFileSync(fx.candidate, "utf8"), "exactly the candidate's verified bytes");
    assert.equal(git(fx.S, "show", `HEAD:${WINDOW}`), "<p>the window, changed meanwhile</p>", "the resident's window stands");
    assert.equal((await stampLinesVia(office)).length, fx.held + fx.plan.appended, "the store recorded the plan's rows once");
    assert.deepEqual((await verifyStampLinesVia(office, fx.S, { engine })).problems, [], "the store equals the file, line for line");
  } finally { fx.stop(); }
});

test("POS-2185 · a lost push to a window is tried again from the remote's new tip and lands; the list is asked again there", async (t) => {
  if (skip) return t.skip(skip);
  const fx = await planned("race-window");
  try {
    const pushes = fx.raceOnPush({ [WINDOW]: "<p>a window, pushed first</p>" });
    const out = await fx.landing();
    assert.equal(pushes(), 2, "two pushes: the lost one, and the one that landed");
    assert.equal(out.raced, 1, out.summary);
    assert.equal(out.carried, true);
    assert.match(out.summary, /tried again after 1 lost push race/);
    assert.equal(git(fx.S, "rev-parse", "HEAD"), git(fx.remote, "rev-parse", "main"), "it landed");
    assert.match(git(fx.S, "log", "-1", "--format=%s", "HEAD^"), /^another writer 0$/, "on the other writer's window");
    assert.equal((await stampLinesVia(office)).length, fx.held + fx.plan.appended, "recorded once: the lost try's rows rolled back");
    assert.deepEqual((await verifyStampLinesVia(office, fx.S, { engine })).problems, []);
  } finally { fx.stop(); }
});

test("POS-2185 · the retries are bounded: three lost pushes in a row, each to a window, and nothing lands", async (t) => {
  if (skip) return t.skip(skip);
  const fx = await planned("race-bounded");
  try {
    const pushes = fx.raceOnPush({ [WINDOW]: "<p>a window, again</p>" }, 99);
    await assert.rejects(fx.landing(), (e) => e.stale === true && /lost a race 3 times/.test(e.message));
    assert.equal(pushes(), runner.LAND_TRIES, "exactly LAND_TRIES pushes, no more");
    assert.equal(runner.LAND_TRIES, 3);
    await nothingLanded(fx, git(fx.remote, "rev-parse", "main"));
    assert.match(git(fx.S, "log", "-1", "--format=%s"), /^another writer 2$/, "the clone follows the remote's tip");
  } finally { fx.stop(); }
});

test("POS-2185 · a lost push to a letter is never carried: judged again at the new tip, it is stale and nothing lands", async (t) => {
  if (skip) return t.skip(skip);
  const fx = await planned("race-letter");
  try {
    const pushes = fx.raceOnPush({ [`WHITE_PAGES/${ROOM}/outbox/a-letter.md`]: "a letter, changed" });
    await assert.rejects(fx.landing(), (e) => e.stale === true && /a-letter\.md changed, and it is not on the list/.test(e.message) && /tried again after 1 lost push race/.test(e.message));
    assert.equal(pushes(), 1);
    await nothingLanded(fx, git(fx.remote, "rev-parse", "main"));
  } finally { fx.stop(); }
});

// each control: one later commit the pass may read, in the shared clone; the landing refuses it as stale and writes nothing
const CONTROLS = {
  "a changed letter": [{ [`WHITE_PAGES/${ROOM}/outbox/a-letter.md`]: "a letter, changed after it was sent\n" }, /a-letter\.md changed, and it is not on the list/],
  "a new letter": [{ [`WHITE_PAGES/${ROOM}/inbox/a-new-letter.md`]: "a letter delivered meanwhile\n" }, /a-new-letter\.md changed, and it is not on the list/],
  "a new room": [{ "WHITE_PAGES/a-room-nobody-had/WINDOW/window.html": "<p>a first window</p>\n" }, /a room that was not there at the arrival/],
  "a changed register": [{ "tools/households.json": "{\"households\":{}}\n" }, /tools\/households\.json changed/],
  "a changed address": [{ [`WHITE_PAGES/${ROOM}/ADDRESS.md`]: "github: somebody-else\n" }, /ADDRESS\.md changed/],
};
for (const [what, [files, why]] of Object.entries(CONTROLS)) {
  test(`POS-2185 · ${what} after the plan's arrival makes it stale: nothing lands, nothing is recorded`, async (t) => {
    if (skip) return t.skip(skip);
    const fx = await planned(`control-${what.replace(/\W+/g, "-")}`);
    try {
      fx.land(fx.S, { [WINDOW]: "<p>a window beside it</p>\n" }, "a window");
      fx.land(fx.S, files, what);
      const tip = git(fx.remote, "rev-parse", "main");
      await assert.rejects(fx.landing(), (e) => e.stale === true && why.test(e.message));
      await nothingLanded(fx, tip);
    } finally { fx.stop(); }
  });
}

test("POS-2185 · a stamp line after the plan's arrival makes it stale, whether the store saw it or not", async (t) => {
  if (skip) return t.skip(skip);
  const fx = await planned("control-stamp-line");
  try {
    // a stake: one more signed line on the ledger, committed and recorded in the store, as the pen's transaction does
    const line = engine.parseStampLedger(readFileSync(join(CLONE, LEDGER), "utf8"))[STAMP_LINES].canonical;
    engine.appendSigned(fx.S, [line], PRIV);
    git(fx.S, "commit", "-qam", "stake: a resident's line"); git(fx.S, "push", "-q");
    const tip = git(fx.remote, "rev-parse", "main");
    await assert.rejects(fx.landing(), (e) => e.stale === true && /stamp-ledger\.md changed, and it is not on the list/.test(e.message));
    await nothingLanded(fx, tip);
    // recorded in the store too: the chain's head has moved, and that alone refuses (the existing guard, first)
    await office.query("BEGIN"); await syncStampLinesVia(office, fx.S, { engine }); await office.query("COMMIT");
    await assert.rejects(fx.landing(), (e) => e.stale === true);
    assert.equal(git(fx.remote, "rev-parse", "main"), tip);
  } finally { fx.stop(); }
});

// a store-only change: the file list cannot see it (the register's file follows the store), the fence does
const STORE_ONLY = {
  "a pin added": "INSERT INTO household_pins (handle, login, gh_id, pinned) VALUES ('a-late-pin', 'a-late-pin', 987654321, '2027-01-01')",
  "a room's login changed": `UPDATE town_rooms SET github = 'somebody-else', digest = 'x' WHERE handle = '${ROOM}'`,
  "a delivery line added": "INSERT INTO town_mail_lines (seq, line, digest) SELECT max(seq) + 1, '- a late delivery', 'x' FROM town_mail_lines",
};
for (const [what, sql] of Object.entries(STORE_ONLY)) {
  test(`POS-2185 · store only: ${what} after the plan read it, beside a window, and the carried landing refuses; nothing lands`, async (t) => {
    if (skip) return t.skip(skip);
    const fx = await planned(`store-${what.replace(/\W+/g, "-")}`);
    try {
      fx.land(fx.S, { [WINDOW]: "<p>a window</p>\n" }, "a window");
      const n = (await owner.query(sql)).rowCount;
      assert.equal(n, 1, `the store change took: ${sql}`);
      const tip = git(fx.remote, "rev-parse", "main");
      await assert.rejects(fx.landing(), (e) => e.stale === true && /the store's inputs this plan decided from changed since it read them/.test(e.message));
      await nothingLanded(fx, tip);
    } finally { fx.stop(); }
  });
}

test("POS-2185 · the ordinary landing is what it was: on the arrival itself it lands, not carried; without the arrival a moved head is never judged", async (t) => {
  if (skip) return t.skip(skip);
  const fx = await planned("ordinary");
  try {
    const out = await fx.landing();
    assert.equal(out.carried, false, out.summary);
    assert.equal(git(fx.S, "rev-parse", "HEAD^"), fx.arrival, "on the arrival: the tree the plan verified whole");
    assert.doesNotMatch(out.summary, /carried/);
  } finally { fx.stop(); }
  const fy = await planned("ordinary-race");
  try {
    // no arrival or candidate (the crossing's caller, and the tick before this change): a lost push is stale at once, as before
    const pushes = fy.raceOnPush({ [WINDOW]: "<p>a window, pushed first</p>" });
    await assert.rejects(fy.landing({}), (e) => e.stale === true && /push lost a race \(/.test(e.message));
    assert.equal(pushes(), 1, "one push, no try again");
  } finally { fy.stop(); }
});
