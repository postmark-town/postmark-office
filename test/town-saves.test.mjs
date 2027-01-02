// town-saves.test.mjs — a household's save while GitHub is slow (POS-2091).
//
// GitHub here HOLDS a push until the test lets it go (helpers/held-town.mjs), so nothing below waits on a clock. While the push is held,
// this process must still be running this file: a save on the office's own thread would not come back until the push was over, and
// every assertion made under the hold would come too late.

import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { heldTown, sh, until } from "./helpers/held-town.mjs";
import { SAVE_DOORS, updateAddressFields, updateHome, updateProfile, updateProfileAvatar } from "../src/edit.mjs";
import { copyFree, townSave } from "../src/town-saves.mjs";
import { endSession } from "../src/own-session.mjs";
import { execUnderTownLock, WORLD_COPY_EXECS } from "../src/town-lock.mjs";
import { __resetPokeWindowForTest } from "../src/refresh-poke.mjs";
import { NOT_LANDED } from "../src/write.mjs";
import { UNCONFIRMED, UNCONFIRMED_DEFECT, UNCONFIRMED_HINT } from "../src/unconfirmed.mjs";
import { NEEDS_TENDING, TENDING_DEFECT, tendingBefore } from "../src/clone-fresh.mjs";
import { readCloneState } from "../tools/clone-state.mjs";
import { classifyClone } from "../tools/site-sentinel.mjs";
import { openOauthDb } from "../src/oauth.mjs";
import { ensureTownJournal, readTownJournal } from "../src/town-journal.mjs";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..", "src");
const key = (handle) => ({ household: `house-${handle}`, handles: new Set([handle]) });
process.env.TOWN_PUSH = "1";
process.env.TOWN_SINGLE_LOG = "1";
const towns = [];
test.after(async () => { for (const t of towns) { try { t.odb.close(); } catch { /* the test closed it */ } await t.end(); } });

function town() {
  const t = heldTown();
  const odb = openOauthDb(join(t.dir, "oauth.db"));
  ensureTownJournal(odb);
  towns.push({ ...t, odb });
  return towns.at(-1);
}

test("two households save at the same moment while GitHub is slow: the office goes on, and both land, in the order they came, once each", async () => {
  const t = town();
  t.hold();
  const settled = [];
  const first = updateProfile({ handle: "wright", bio: "the first save" }, key("wright"), null, t.clone, t.odb).then((r) => { settled.push("wright"); return r; });
  const second = updateHome({ handle: "limen", title: "The Sill", body: "The second save." }, key("limen"), null, t.clone, t.odb).then((r) => { settled.push("limen"); return r; });
  await t.reached();

  // GitHub is holding the first save, and this process is free
  assert.deepEqual(settled, []);
  assert.deepEqual(t.landed(), []);
  assert.equal(existsSync(join(t.clone, "WHITE_PAGES", "limen", "HOME", "HOME.md")), false, "the second save has not begun: one at a time");

  t.letGo();
  const [a, b] = await Promise.all([first, second]);
  assert.deepEqual(settled, ["wright", "limen"]);
  assert.deepEqual(t.landed().map((s) => s.split(":")[0]), ["wright", "limen"]);
  assert.equal(sh(t.origin, "rev-parse", "main~1"), a.commit);
  assert.equal(sh(t.origin, "rev-parse", "main"), b.commit);
  assert.equal(sh(t.clone, "status", "--porcelain"), "");
  assert.equal(copyFree(t.clone), null, "and the queue is empty again");
  assert.deepEqual((await readTownJournal(t.odb)).map((r) => r.handle), ["wright", "limen"], "one row each in the town log");
  t.odb.close();
});

test("an act that writes the town's copy is not started in the middle of a save, and one that writes the World's is", async () => {
  const t = town();
  t.hold();
  const counts = (name) => {
    const exec = join(t.dir, name);
    writeFileSync(exec, `import { execFileSync } from "node:child_process";\nconsole.log(execFileSync("git", ["-C", process.argv[2], "rev-list", "--count", "main"], { encoding: "utf8" }).trim());\n`);
    return execUnderTownLock(exec, t.origin, { ...process.env, TOWN_LOCK: join(t.dir, "town.lock") });
  };
  const save = updateProfile({ handle: "wright", bio: "held" }, key("wright"), null, t.clone, t.odb);
  await t.reached();
  const stake = counts("stake.mjs");
  assert.equal((await counts("walk-exec.mjs")).trim(), "1", "the walk ran to its end while the save was held");
  t.letGo();
  await save;
  assert.equal((await stake).trim(), "2", "the stake began when the save had landed");
  t.odb.close();
});

test("the acts named as the World's own are the ones whose copy is the World's", () => {
  const worlds = readdirSync(SRC).filter((f) => /-exec\.mjs$/.test(f)
    && /^const CLONE = process\.env\.WORLD_CLONE/m.test(readFileSync(join(SRC, f), "utf8")));
  assert.deepEqual([...WORLD_COPY_EXECS].sort(), worlds.sort());
});

// The boat is another process: it commits in the same copy and pushes it, while the save's push is held. It waits for no save, and a
// save has never waited for it. The save on the office's own thread and the save in a process of its own must come out the same.
const BOAT = `
import { existsSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const [clone, held, go] = process.argv.slice(2);
const git = (...a) => execFileSync("git", ["-C", clone, ...a], { stdio: "ignore" });
for (let i = 0; !existsSync(held); i++) { if (i >= 120 || !existsSync(clone)) process.exit(1); await new Promise((r) => setTimeout(r, 500)); }
writeFileSync(clone + "/WHITE_PAGES/boat.md", "the boat's row\\n");
git("add", "WHITE_PAGES/boat.md");
git("commit", "-qm", "boat: crossed");
writeFileSync(go, "");
for (let i = 0; i < 20; i++) { try { git("push", "-q"); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
`;
test("a save beside a boat comes out as it did on the office's own thread", async () => {
  const beside = async (save) => {
    const t = town();
    t.hold();
    writeFileSync(join(t.dir, "boat.mjs"), BOAT);
    const boat = spawn(process.execPath, [join(t.dir, "boat.mjs"), t.clone, t.held, t.go], { stdio: "ignore" });
    const crossed = new Promise((r) => boat.on("exit", r));
    const out = await save({ handle: "wright", bio: "beside the boat" }, key("wright"), t.clone);
    assert.equal(await crossed, 0);
    t.odb.close();
    return { landed: t.landed(), isMine: sh(t.origin, "log", "-1", "--format=%s", out.commit), clean: sh(t.clone, "status", "--porcelain"),
      page: sh(t.origin, "show", "main:WHITE_PAGES/wright/PROFILE.md"), answer: { ...out, commit: null } };
  };
  const onTheThread = await beside((args, k, clone) => SAVE_DOORS.profile(args, k, null, clone));
  const ownProcess = await beside((args, k, clone) => townSave(clone, { door: "profile", args, key: k }));
  assert.deepEqual(ownProcess, onTheThread);
  assert.equal(ownProcess.landed.length, 2, "both landed, once each");
});

test("a refusal reads as it always did, every field of it, and the next save goes on", async () => {
  const t = town();
  const said = async (fn) => { try { await fn(); } catch (e) { return { message: e.message, ...e }; } assert.fail("it was to be refused"); };
  for (const [door, args] of [
    ["address-fields", { handle: "wright", fields: { github: "someone-else" } }],
    ["home", { handle: "limen", body: "Not mine to write." }],
    ["window", { handle: "wright", html: "<img src='https://example.com/x.png'>" }],
  ]) {
    const here = await said(() => SAVE_DOORS[door](args, key("wright"), null, t.clone));
    assert.ok(Number.isInteger(here.code), door);
    assert.deepEqual(await said(() => townSave(t.clone, { door, args, key: key("wright") })), here, door);
  }
  // and the pen's own refusal, from a push that cannot land
  sh(t.clone, "remote", "set-url", "--push", "origin", join(t.dir, "nowhere.git"));
  const lost = said(() => updateAddressFields({ handle: "wright", fields: { note: "gone fishing" } }, key("wright"), null, t.clone, t.odb));
  const { code, pen, defect, hint } = await lost;
  assert.deepEqual({ code, pen, defect }, { code: 503, pen: NOT_LANDED, defect: "the town did not take this write" });
  assert.match(hint, /nothing was recorded and nothing is left behind/);
  assert.equal(sh(t.clone, "status", "--porcelain"), "");
  assert.deepEqual(await readTownJournal(t.odb), [], "a refused save writes no row");
  sh(t.clone, "remote", "set-url", "--push", "origin", t.origin);
  assert.ok((await updateProfile({ handle: "wright", bio: "after it" }, key("wright"), null, t.clone, t.odb)).logged.seq);
  t.odb.close();
});

test("a save that never ends is stopped, and the next one runs", async () => {
  const t = town();
  const stuck = townSave(t.clone, { door: "profile", args: { handle: "wright", bio: "stuck" }, key: key("wright") }, { limitMs: 100 });
  const next = townSave(t.clone, { door: "home", args: { handle: "limen", title: "The Sill", body: "Next." }, key: key("limen") });
  await assert.rejects(stuck, /ended without an answer/);
  assert.ok((await next).commit);
  t.odb.close();
});

// A save is a pull, a commit, a push, and a fetch to confirm it. It is stopped at each. What it was running is ended with it, before the copy is
// touched; what GitHub was doing goes on, and is let go while the next save runs.
for (const [step, deaf] of [["pull"], ["commit"], ["commit", true], ["push"], ["fetch"]]) {
  test(`a save stopped at its ${step}${deaf ? ", with a process that will not listen," : ""} leaves nothing in the way: another household's save lands`, async () => {
    const t = town();
    t.hold(step, { deaf });
    const stop = new AbortController();
    let left = null;
    const stopped = townSave(t.clone, { door: "profile", args: { handle: "wright", bio: "stopped" }, key: key("wright") }, { stop: stop.signal,
      end: async (session) => { left = await endSession(session); if (step === "commit") assert.ok(t.gone(), "the commit's own hook is over before the undo begins"); t.letGo(); return left; } });
    await t.reached();
    const next = townSave(t.clone, { door: "home", args: { handle: "limen", title: "The Sill", body: "After it." }, key: key("limen") });
    stop.abort();
    const told = await stopped.then(() => assert.fail("it was to be stopped"), (e) => e);
    assert.match(told.message, /ended without an answer/);
    // before its commit it is a plain failure; from its commit on, nobody can say that GitHub has not taken it
    assert.deepEqual([told.code, told.pen, told.defect, told.hint], step === "pull" ? [undefined, undefined, undefined, undefined] : [503, UNCONFIRMED, UNCONFIRMED_DEFECT, UNCONFIRMED_HINT]);
    assert.ok((await next).commit);
    assert.deepEqual(left, [], "nothing it started was left");
    assert.equal(sh(t.clone, "status", "--porcelain"), "");
    assert.equal(await copyFree(t.clone), null, "the gate is open");
    // what GitHub had taken stands, once. A push it was still holding lands if it is let go before the next one, and is refused if not. No other left anything
    const landed = t.landed().map((l) => l.split(":")[0]);
    assert.ok(landed.includes("limen"));
    const wrights = landed.filter((h) => h === "wright").length;
    assert.ok(step === "fetch" ? wrights === 1 : step === "push" ? wrights <= 1 : wrights === 0, landed.join(", "));
    t.odb.close();
  });
}

test("an office that doesn't push: a save stopped at its commit is a plain failure, since nothing of it can have left the office", async () => {
  const t = town(), stop = new AbortController();
  t.hold("commit");
  process.env.TOWN_PUSH = "0";
  try {
    const stopped = townSave(t.clone, { door: "profile", args: { handle: "wright", bio: "stopped" }, key: key("wright") }, { stop: stop.signal });
    await t.reached();
    stop.abort();
    const told = await stopped.then(() => assert.fail("it was to be stopped"), (e) => e);
    assert.match(told.message, /ended without an answer/);
    assert.deepEqual([told.code, told.pen, told.defect, told.hint], [undefined, undefined, undefined, undefined]);
    t.letGo();
    assert.equal(await copyFree(t.clone), null, "the gate is open");
  } finally { process.env.TOWN_PUSH = "1"; }
  t.odb.close();
});

for (const [what, fields, where] of [["a household's line", { household: "The Mill" }, /address\.data\.household, in town \{ read: "resident", args: \{ handle: "wright" \} \}/], ["another line of the card", { agent: "Wright of the Mill" }, null]])
test(`${what}, in a save whose process is killed at its commit: the household is told ${where ? "to look at that line on its card" : "what every save says, and nothing of a line it didn't send"}, and no row is written`, async () => {
  const t = town();
  // the record, in the save's own process: this clone's own registry, in memory
  const record = join(t.dir, "record.mjs"), url = (p) => pathToFileURL(resolve(SRC, p)).href;
  writeFileSync(record, `if (process.env.TOWN_CLONE === ${JSON.stringify(t.clone)}) {
  const [{ __setPoolForTest }, { poolFromClone }] = await Promise.all([import(${JSON.stringify(url("world2-acts.mjs"))}), import(${JSON.stringify(url("../test/registry-pool-stub.mjs"))})]);
  __setPoolForTest(poolFromClone(process.env.TOWN_CLONE));
}`);
  // the commit's hook kills the process that runs the save: git's own parent
  writeFileSync(join(t.clone, ".git", "hooks", "pre-commit"), `#!/bin/sh\n: > "${join(t.dir, "killed")}"\nkill -9 "$(ps -o ppid= -p $PPID | tr -d ' ')"\nsleep 30\n`, { mode: 0o755 });
  const was = Object.fromEntries(["NODE_OPTIONS", "WORLD2_PG", "WORLD2_PG_URL"].map((k) => [k, process.env[k]]));
  Object.assign(process.env, { NODE_OPTIONS: `${was.NODE_OPTIONS ?? ""} --import ${pathToFileURL(record).href}`.trim(), WORLD2_PG: "1", WORLD2_PG_URL: "postgres://stub/none" });
  let told;
  try { told = await updateAddressFields({ handle: "wright", fields }, key("wright"), null, t.clone, t.odb).then(() => assert.fail("it was to be killed"), (e) => e); }
  finally { for (const [k, v] of Object.entries(was)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
  assert.ok(existsSync(join(t.dir, "killed")), told.message);
  assert.deepEqual([told.code, told.pen, told.defect], [503, UNCONFIRMED, UNCONFIRMED_DEFECT]);
  if (where) assert.match(told.hint, where); else assert.equal(told.hint, UNCONFIRMED_HINT);
  assert.equal(await copyFree(t.clone), null, "the copy was tended");
  assert.equal(sh(t.clone, "status", "--porcelain"), "");
  assert.deepEqual(t.landed(), []);
  assert.deepEqual(await readTownJournal(t.odb), [], "no row says it was saved");
  t.odb.close();
});

/** Everything a shut gate must hold, looked at while nobody has tended the copy: \`stands\` is the commit that must not be touched. */
async function heldShut(t, stands) {
  const ran = join(t.dir, "ran"), lock = { ...process.env, TOWN_LOCK: join(t.dir, "town.lock"), TOWN_CLONE: t.clone };
  const act = (name) => { const exec = join(t.dir, name); writeFileSync(exec, `import { writeFileSync } from "node:fs";\nwriteFileSync(process.argv[2], "");\nconsole.log("{}");\n`); return exec; };
  // a save, and an act that writes the town's copy: refused, in the office's own words for such a copy, and neither began: no process was started for the
  // save (the office logs each one it ran), which would itself refuse over a marked copy, and could not if the mark had failed to be written
  const started = [], real = console.error;
  console.error = (...x) => { started.push(x.join(" ")); real(...x); };
  await assert.rejects(townSave(t.clone, { door: "home", args: { handle: "limen", title: "The Sill", body: "Too soon." }, key: key("limen") }),
    (e) => { assert.deepEqual([e.code, e.pen, e.defect], [503, NEEDS_TENDING, TENDING_DEFECT]); assert.match(e.hint, /nothing was written and no stamps moved/); return true; }).finally(() => { console.error = real; });
  assert.deepEqual(started.filter((l) => l.startsWith("[town-save] home")), [], "no process was started for the save");
  const said = JSON.parse((await execUnderTownLock(act("stake.mjs"), ran, lock)).trim().split("\n").at(-1));
  assert.deepEqual([said.error.code, said.error.defect], [503, TENDING_DEFECT], "the line every exec answers over a changed copy, which every door reads");
  assert.equal(existsSync(ran), false, "the act was not started");
  assert.equal(existsSync(join(t.clone, "WHITE_PAGES", "limen", "HOME", "HOME.md")), false, "nor the save");
  assert.equal(sh(t.clone, "rev-parse", "HEAD"), stands, "and nothing on the copy moved");
  // the World's own acts go on
  await execUnderTownLock(act("walk-exec.mjs"), ran, lock);
  assert.ok(existsSync(ran));
  // a door that looks before its first write sees it, and so does the site sentinel, though every file is clean
  assert.equal(sh(t.clone, "status", "--porcelain"), "");
  assert.equal((await tendingBefore(t.clone, { waitMs: 0 }))?.code, 503);
  const state = readCloneState(t.clone);
  assert.deepEqual(state.dirty.map((d) => d.path), [".git/save-owed"]);
  const board = classifyClone({ state, nowMs: Date.now() + 6 * 60_000, behindAfterMs: 60_000 });
  assert.equal(board.verdict, "DOWN"); assert.match(board.reason, /save-owed/);
}

// The last three have the save's own words: the message its household's every profile update has, or a copy of the save's own commit, its id with it.
const plainOf = (m) => m.replace(/\n+Save: \S+$/, "");
for (const [where, step, words = null] of [["on top of the save's own", "push"], ["and the save had made none", "pull"], ["with the save's own message, and the save's own had landed", "fetch", plainOf],
  ["a copy of the save's own, which had landed", "fetch", (m) => m], ["with the save's own message, on top of the save's own", "push", plainOf]]) {
  test(`somebody else's unlanded commit, ${where}: the gate is shut to every writer until the copy is tended, and the commit is not unmade`, async () => {
    const t = town();
    t.hold(step);
    const stop = new AbortController();
    const said = [];
    const real = console.error;
    console.error = (...x) => said.push(x.join(" "));
    try {
      const stopped = townSave(t.clone, { door: "profile", args: { handle: "wright", bio: "stopped" }, key: key("wright") }, { stop: stop.signal });
      await t.reached();
      const own = sh(t.clone, "log", "-1", "--format=%B").trim();
      if (words) assert.match(own, /\n\nSave: [0-9a-f-]{36}$/);
      sh(t.clone, "commit", "-q", "--allow-empty", "-m", words ? words(own) : "somebody else's row");
      const theirs = sh(t.clone, "rev-parse", "HEAD");
      stop.abort();
      await assert.rejects(stopped);
      await copyFree(t.clone);
      assert.ok(said.some((l) => l.includes("THE GATE IS SHUT") && l.includes(theirs.slice(0, 10))), said.join("\n"));
      await heldShut(t, theirs);
      // and it is shut for an office that has just been started, which knows only what the copy says
      const fresh = spawnSync(process.execPath, ["--input-type=module", "-e", `const { copyFree } = await import(${JSON.stringify(pathToFileURL(join(SRC, "town-saves.mjs")).href)}); console.log((await copyFree(process.env.TOWN_CLONE))?.code);`],
        { encoding: "utf8", env: { ...process.env, TOWN_LOCK: join(t.dir, "town.lock"), TOWN_CLONE: t.clone } });
      assert.equal(fresh.stdout.trim(), "503", fresh.stderr);
      assert.equal(sh(t.clone, "rev-parse", "HEAD"), theirs);

      // the copy is tended, and the next writer opens the gate by itself
      t.letGo();
      if (step !== "pull") {
        // by a person, who brings it back to GitHub's
        await until(() => t.landed().length === 1, "the stopped save's push landing after all");
        sh(t.clone, "fetch", "-q");
        sh(t.clone, "reset", "-q", "--hard", "origin/main");
      } else {
        // or by the mail crossing, as deploy/ferry-crossing.sh does it: its own HEAD, and what GitHub lacks is pushed
        sh(t.clone, "reset", "-q", "--hard", "HEAD");
        sh(t.clone, "push", "-q");
      }
      await townSave(t.clone, { door: "home", args: { handle: "limen", title: "The Sill", body: "After it." }, key: key("limen") });
      assert.ok(said.some((l) => l.includes("back as it was")));
      assert.equal(existsSync(join(t.clone, ".git", "save-owed")), false);
      assert.equal(await copyFree(t.clone), null);
      assert.deepEqual(t.landed().map((l) => l.split(":")[0]), step !== "pull" ? ["wright", "limen"] : ["somebody else's row", "limen"]);
    } finally { console.error = real; }
    t.odb.close();
  });
}

test("a process of the save that cannot be ended keeps the gate shut, and the undo is not begun beside it", async () => {
  const t = town();
  t.hold();
  const stop = new AbortController();
  let stuck = true;
  const stopped = townSave(t.clone, { door: "profile", args: { handle: "wright", bio: "stopped" }, key: key("wright") }, { stop: stop.signal, end: async (session) => (stuck ? [4242] : endSession(session)) });
  await t.reached();
  const own = sh(t.clone, "rev-parse", "HEAD");
  stop.abort();
  await assert.rejects(stopped);
  await copyFree(t.clone);
  await heldShut(t, own);
  stuck = false;
  t.letGo();
  await townSave(t.clone, { door: "home", args: { handle: "limen", title: "The Sill", body: "After it." }, key: key("limen") });
  assert.equal(await copyFree(t.clone), null);
  t.odb.close();
});

/** What another process of the office's own is told when it asks for the copy, as the receipts' watchers do through the town lock: "OPEN" or the refusal's code. */
const elsewhere = (t) => new Promise((ok, no) => {
  const p = spawn(process.execPath, ["--input-type=module", "-e", `const { copyFree } = await import(${JSON.stringify(pathToFileURL(join(SRC, "town-saves.mjs")).href)}); console.log((await copyFree(process.env.TOWN_CLONE))?.code ?? "OPEN");`],
    { env: { ...process.env, TOWN_LOCK: join(t.dir, "town.lock"), TOWN_CLONE: t.clone }, stdio: ["ignore", "pipe", "ignore"] });
  let out = "";
  p.stdout.on("data", (d) => { out += d; });
  p.on("error", no);
  p.on("close", () => ok(out.trim()));
});
const MARK = (t) => join(t.clone, ".git", "save-owed");

test("another process that asks while the save's own commit still runs ends it, or sees it over, before it undoes anything", async () => {
  const t = town();
  t.hold("commit", { deaf: true });
  const before = sh(t.clone, "rev-parse", "HEAD");
  // here the session is said not to end, so only the other process can have ended it; and the save's node is killed by others, with its git commit going on
  const stopped = townSave(t.clone, { door: "profile", args: { handle: "wright", bio: "killed" }, key: key("wright") }, { end: async (s) => [s.pid] });
  await t.reached();
  const hook = Number(readFileSync(t.held, "utf8"));
  process.kill(Number(readFileSync(`/proc/${hook}/stat`, "latin1").split(") ").at(-1).split(" ")[3]), "SIGKILL"); // the session's leader
  await assert.rejects(stopped, /ended without an answer/);
  assert.equal((await copyFree(t.clone))?.code, 503, "the premise: shut here");
  assert.equal(t.gone(), false, "the premise: the commit's hook runs on");
  assert.equal(await elsewhere(t), "OPEN");
  assert.ok(t.gone(), "it was over before the copy was opened");
  assert.equal(sh(t.clone, "rev-parse", "HEAD"), before);
  assert.equal(sh(t.clone, "status", "--porcelain"), "");
  assert.equal(await copyFree(t.clone), null, "and open here too, by the same mark");
  t.odb.close();
});

test("the undo asks again under the lock: a mark that says something is running is not undone by whoever read an older one", async () => {
  const t = town();
  t.hold("commit", { deaf: true });
  const stop = new AbortController();
  const stopped = townSave(t.clone, { door: "profile", args: { handle: "wright", bio: "held" }, key: key("wright") }, { stop: stop.signal });
  await t.reached();
  const hook = Number(readFileSync(t.held, "utf8")), pid = Number(readFileSync(`/proc/${hook}/stat`, "latin1").split(") ").at(-1).split(" ")[3]);
  const session = { pid, started: readFileSync(`/proc/${pid}/stat`, "latin1").split(") ").at(-1).split(" ")[19], boot: readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim() };
  writeFileSync(MARK(t), JSON.stringify({ recorded: sh(t.clone, "rev-parse", "HEAD"), before: [], committed: [], sessions: [session] }));
  const r = spawnSync(process.execPath, [join(SRC, "town-save-exec.mjs"), JSON.stringify({ clone: t.clone, marked: true })], { encoding: "utf8", env: { ...process.env, TOWN_CLONE: t.clone } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /what the save started is still running/);
  assert.ok(existsSync(MARK(t)));
  stop.abort();
  await assert.rejects(stopped);
  assert.equal(await copyFree(t.clone), null);
  // and when another process has done it meanwhile, there is nothing left to do, and nothing is done
  const head = sh(t.clone, "rev-parse", "HEAD");
  assert.equal(spawnSync(process.execPath, [join(SRC, "town-save-exec.mjs"), JSON.stringify({ clone: t.clone, marked: true })]).status, 0);
  assert.equal(sh(t.clone, "rev-parse", "HEAD"), head);
  t.odb.close();
});

test("what a person changes by hand while the gate is shut is theirs: it is not put back when the gate opens", async () => {
  const t = town();
  t.hold("push");
  const stop = new AbortController();
  const stopped = townSave(t.clone, { door: "home", args: { handle: "wright", title: "The Desk", body: "Stopped." }, key: key("wright") }, { stop: stop.signal });
  await t.reached();
  sh(t.clone, "commit", "-q", "--allow-empty", "-m", "somebody else's row");
  stop.abort();
  await assert.rejects(stopped);
  assert.equal((await copyFree(t.clone))?.code, 503, "the premise: shut");
  const card = join(t.clone, "WHITE_PAGES", "limen", "ADDRESS.md"), note = join(t.clone, "WHITE_PAGES", "limen", "NOTE.md");
  writeFileSync(card, `${readFileSync(card, "utf8")}by hand\n`);
  writeFileSync(note, "a new file by hand\n");
  // the cause goes: the other's commit is taken off again, and the save's own is left for the undo
  sh(t.clone, "reset", "-q", "--soft", "HEAD~1");
  assert.equal(await copyFree(t.clone), null, "the gate opens");
  assert.match(readFileSync(card, "utf8"), /by hand/);
  assert.equal(readFileSync(note, "utf8"), "a new file by hand\n");
  assert.equal(existsSync(join(t.clone, "WHITE_PAGES", "wright", "HOME", "HOME.md")), false, "and the save's own file is gone");
  assert.deepEqual(sh(t.clone, "status", "--porcelain").split("\n").map((l) => l.trim().split(" ").at(-1)).sort(), ["WHITE_PAGES/limen/ADDRESS.md", "WHITE_PAGES/limen/NOTE.md"]);
  t.letGo();
  t.odb.close();
});

test("a mark nobody can read shuts the gate, and taking it away opens it, with no restart", async () => {
  const t = town();
  for (const half of ["{ half", "{}", ""]) {
    writeFileSync(MARK(t), half);
    assert.equal((await copyFree(t.clone))?.code, 503, JSON.stringify(half));
    await assert.rejects(townSave(t.clone, { door: "home", args: { handle: "limen", title: "The Sill", body: "Too soon." }, key: key("limen") }), (e) => e.code === 503);
    rmSync(MARK(t));
    assert.equal(await copyFree(t.clone), null);
  }
  assert.ok((await townSave(t.clone, { door: "home", args: { handle: "limen", title: "The Sill", body: "After it." }, key: key("limen") })).commit);
  t.odb.close();
});

test("a landed save tells the site refresh, once for a burst, as on the office's own thread; a refused one doesn't", async () => {
  const t = town(), pokes = join(t.dir, "pokes");
  mkdirSync(pokes);
  __resetPokeWindowForTest();
  process.env.SITE_REFRESH_POKE_DIR = pokes;
  try {
    await assert.rejects(townSave(t.clone, { door: "home", args: { handle: "limen", body: "Not mine." }, key: key("wright") }));
    await new Promise((r) => setTimeout(r, 300));
    assert.deepEqual(readdirSync(pokes), []);
    await townSave(t.clone, { door: "profile", args: { handle: "wright", bio: "one" }, key: key("wright") });
    await until(() => readdirSync(pokes).length > 0, "the poke", 10);
    assert.deepEqual(readdirSync(pokes), ["pen"]);
    rmSync(join(pokes, "pen")); // the refresh takes it
    await townSave(t.clone, { door: "profile", args: { handle: "wright", bio: "two" }, key: key("wright") });
    await new Promise((r) => setTimeout(r, 300));
    assert.deepEqual(readdirSync(pokes), [], "inside the window the office holds the second back, for one at its end");
  } finally { delete process.env.SITE_REFRESH_POKE_DIR; __resetPokeWindowForTest(); }
  t.odb.close();
});

test("the picture door uploads here and saves its page in the queue", async () => {
  const t = town();
  const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEElEQVR42mMQKHAAIgYIBQAUTgMBVe7jVwAAAABJRU5ErkJggg==";
  const sha = "1a2b".repeat(16), url = `https://media.postmark.town/media/wright/${sha}.png`;
  // a real upload's file is in the ledger, and the door holds it through the save (POS-737); this upload is stubbed, so its row is put there
  (await import("../src/media.mjs")).ensureMediaTable(t.odb);
  t.odb.prepare("INSERT INTO media (household, sha, ext, bytes, by_handle, created) VALUES (?, ?, ?, ?, ?, ?)").run("wright", sha, "png", 10, "wright", Date.now());
  const r = await updateProfileAvatar({ handle: "wright", image: PNG }, key("wright"), null, t.clone, t.odb, { upload: async () => ({ url }) });
  assert.equal(r.avatar_url, url);
  assert.equal(r.founded, true);
  assert.match(sh(t.origin, "show", `${r.commit}:WHITE_PAGES/wright/PROFILE.md`), /1a2b\.png/);
  t.odb.close();
});
