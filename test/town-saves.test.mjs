// town-saves.test.mjs — a household's save while GitHub is slow (POS-2091).
//
// GitHub here HOLDS a push until the test lets it go (helpers/held-town.mjs), so nothing below waits on a clock. While the push is held,
// this process must still be running this file: a save on the office's own thread would not come back until the push was over, and
// every assertion made under the hold would come too late.

import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { heldTown, sh, until } from "./helpers/held-town.mjs";
import { SAVE_DOORS, updateAddressFields, updateHome, updateProfile, updateProfileAvatar } from "../src/edit.mjs";
import { townSave, savesAhead } from "../src/town-saves.mjs";
import { execUnderTownLock, WORLD_COPY_EXECS } from "../src/town-lock.mjs";
import { NOT_LANDED } from "../src/write.mjs";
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
  assert.equal(savesAhead(), null, "and the queue is empty again");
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
  const stuck = townSave(t.clone, { door: "profile", args: { handle: "wright", bio: "stuck" }, key: key("wright") }, { limitMs: 100, settled: () => {} });
  const next = townSave(t.clone, { door: "home", args: { handle: "limen", title: "The Sill", body: "Next." }, key: key("limen") });
  await assert.rejects(stuck, /ended without an answer/);
  assert.ok((await next).commit);
  t.odb.close();
});

// A save is a pull, a commit, a push, and a fetch to confirm it. It is stopped at each, and the git call it was waiting on is then let go,
// as GitHub would let it go: that call may still finish what it was doing.
for (const step of ["pull", "commit", "push", "fetch"]) {
  test(`a save stopped at its ${step} leaves nothing in the way: another household's save lands`, async () => {
    const t = town();
    t.hold(step);
    const stop = new AbortController();
    const stopped = townSave(t.clone, { door: "profile", args: { handle: "wright", bio: "stopped" }, key: key("wright") }, { stop: stop.signal,
      settled: async () => { t.letGo(); await new Promise((r) => setTimeout(r, 3000)); } });
    await t.reached();
    const next = townSave(t.clone, { door: "home", args: { handle: "limen", title: "The Sill", body: "After it." }, key: key("limen") });
    stop.abort();
    await assert.rejects(stopped, /ended without an answer/);
    const { commit } = await next;
    assert.equal(sh(t.origin, "rev-parse", "main"), commit);
    assert.equal(sh(t.clone, "rev-parse", "HEAD"), commit, "the copy is the town");
    assert.equal(sh(t.clone, "status", "--porcelain"), "");
    // a push that had reached GitHub stands, once; one that had not left nothing
    assert.deepEqual(t.landed().map((s) => s.split(":")[0]), step === "push" || step === "fetch" ? ["wright", "limen"] : ["limen"]);
    t.odb.close();
  });
}

test("what a stopped save left, beside somebody else's unlanded commit, is said and not unmade", async () => {
  const t = town();
  t.hold(); // the save's own commit is made, and its push is still out
  const stop = new AbortController();
  const said = [];
  const real = console.error;
  console.error = (...a) => said.push(a.join(" "));
  try {
    const stopped = townSave(t.clone, { door: "profile", args: { handle: "wright", bio: "stopped" }, key: key("wright") }, { stop: stop.signal,
      settled: () => { sh(t.clone, "commit", "-q", "--allow-empty", "-m", "somebody else's row"); } });
    await t.reached();
    stop.abort();
    await assert.rejects(stopped);
    await savesAhead();
    assert.ok(said.some((l) => l.includes("STILL in the town's copy") && l.includes("2 commits GitHub does not hold")), said.join("\n"));
    assert.equal(sh(t.clone, "log", "-1", "--format=%s"), "somebody else's row", "it stands");
    // it is tried again before the next save, and clears once a person (or the crossing) has tended the copy
    t.letGo();
    await until(() => t.landed().length === 1, "the stopped save's push landing after all");
    sh(t.clone, "fetch", "-q");
    sh(t.clone, "reset", "-q", "--hard", "origin/main");
    await townSave(t.clone, { door: "home", args: { handle: "limen", title: "The Sill", body: "After it." }, key: key("limen") });
    assert.ok(said.some((l) => l.includes("back as it was")));
    assert.deepEqual(t.landed().map((s) => s.split(":")[0]), ["wright", "limen"]);
  } finally { console.error = real; }
  t.odb.close();
});

test("the picture door uploads here and saves its page in the queue", async () => {
  const t = town();
  const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEElEQVR42mMQKHAAIgYIBQAUTgMBVe7jVwAAAABJRU5ErkJggg==";
  const url = "https://media.postmark.town/media/wright/1a2b.png";
  const r = await updateProfileAvatar({ handle: "wright", image: PNG }, key("wright"), null, t.clone, t.odb, { upload: async () => ({ url }) });
  assert.equal(r.avatar_url, url);
  assert.equal(r.founded, true);
  assert.match(sh(t.origin, "show", `${r.commit}:WHITE_PAGES/wright/PROFILE.md`), /1a2b\.png/);
  t.odb.close();
});
