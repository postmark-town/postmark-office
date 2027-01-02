// paper-and-avatar-held.test.mjs — A TEXT IN THE TOWN, AND AN AVATAR FOUND AGAIN, AGAINST A HOUSEHOLD'S DELETE (POS-737).
//
//   node --test test/paper-and-avatar-held.test.mjs   (the tree's own Postgres; CI starts its own)
//
// The town source counts a media address anywhere in the town's tree, so a profile's bio naming one is a use. A live
// paper write takes the town clone's lane from before its file write's snapshot until its commit, and clears the
// clock of a file its text names (town-updates.mjs § paperDoor; media.mjs § inTownLane, § touchHeld); a household's
// delete makes its last town read and its claim in the same lane (media-own-delete.mjs). So:
//   · A BIO FIRST: committed after the delete's slow read, before its decision: the delete finds it, frees nothing;
//   · A BIO DURING THE DECISION: it waits for the claim, then lands, still quoting the address (any text may);
//   · A BIO HELD AT ITS CLOCK TOUCH, INSIDE THE LANE: the delete's decision waits for it, then finds it.
// The avatar door mints or finds again its upload, then writes the town file in the file's lane under the held
// fence (edit.mjs § updateProfileAvatar): an upload found again ('already') is fenced like a fresh one, both orders.
// Invented houses and files; storage is a stub.

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync } from "node:fs";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { startStore } from "./helpers/embedded-store.mjs";
import { heldTown, sh } from "./helpers/held-town.mjs";
import { NOW, world, town, replays, PNG, put } from "./helpers/media-fixtures.mjs";

const store = await startStore({ db: "paper_and_avatar_held_test" });
after(() => store.stop());
// the box's paper door: the town log on (TOWN_SINGLE_LOG=1), so each edit also writes its journal row to the store
const ENV = { OFFICE_PAPERWORK_STORE: "1", WORLD2_PG: "1", WORLD2_PG_URL: store.url("office_api"), TOWN_SINGLE_LOG: "1" };
Object.assign(process.env, ENV);

const pg = (await import("pg")).default;
const { uploadMedia, useMediaLedger, mediaQuota, __laneDepthForTest, __townLaneDepthForTest } = await import("../src/media.mjs");
const { deleteOwnUpload } = await import("../src/media-own-delete.mjs");
const { runSweep } = await import("../src/media-sweep.mjs");
const { paperOnPool, paperworkPoolTypes } = await import("../src/paperwork.mjs");
const acts = await import("../src/world2-acts.mjs");
const { updateProfileAtDoor, updateProfileAvatar } = await import("../src/edit.mjs");
const { townSave, copyFree } = await import("../src/town-saves.mjs");
const { endSession, inSession } = await import("../src/own-session.mjs");

const pools = [];
const fresh = (max = 3) => { const p = new pg.Pool({ connectionString: store.url("office_api"), max, types: paperworkPoolTypes(pg) }); p.on("error", () => {}); pools.push(p); return p; };
after(async () => { acts.__setPoolForTest(null); for (const p of pools) await p.end().catch(() => {}); });
const owner = await store.connect("world2_owner");
after(() => owner.end());

const keyOf = (h) => ({ household: h, handles: new Set([h]) });
for (const [i, h] of ["lee", "may", "nia", "kay", "oz", "sam", "ivy", "limen", "wright", "pia", "quin", "ria", "tor"].entries())
  await owner.query("INSERT INTO households (slug, ord, name, residents, since, declared_by) VALUES ($1, $2, $1, ARRAY[$1], '2026-08-01', $1)", [h, i]);
acts.__setPoolForTest(fresh(2));
const LEDGER = paperOnPool(fresh());
useMediaLedger(LEDGER);

const upload = (h) => uploadMedia({}, keyOf(h), paperOnPool(fresh()), { put, bytes: PNG });
const stored = async (h) => ({ ledger: (await owner.query("SELECT deleted_at FROM office_media WHERE household = $1", [h])).rows[0], used: (await mediaQuota(paperOnPool(fresh()), h)).used });
const deleting = (h, url, { townClone, seams = {}, del = async () => {} }) => deleteOwnUpload({
  odb: paperOnPool(fresh()), household: h, by: h, url, pool: fresh(), draftsOf: keyOf(h),
  worldClone: world(), townClone, replayDir: replays(), now: NOW, log: () => {}, del, seams });
const profileOf = (clone, who = "sam") => { const f = join(clone, "WHITE_PAGES", who, "PROFILE.md"); return existsSync(f) ? readFileSync(f, "utf8") : ""; };
const clean = (clone) => execFileSync("git", ["-C", clone, "status", "--porcelain"], { encoding: "utf8" }).trim();
const bio = (clone, url) => updateProfileAtDoor({ handle: "sam", bio: `the lamp I painted: ${url}` }, keyOf("sam"), null, clone, paperOnPool(fresh()));
const until = async (cond, what) => { for (const by = Date.now() + 20_000; !(await cond());) { if (Date.now() > by) throw new Error(`never: ${what}`); await new Promise((ok) => setTimeout(ok, 10)); } };
const FREED = "the town no longer holds that file";
const DAY = 24 * 60 * 60 * 1000;

test("A BIO FIRST: committed after the delete's slow read, before its decision; the delete finds it and frees nothing", async () => {
  const up = await upload("lee"), clone = town(), before = await stored("lee"), asked = [];
  const r = await deleting("lee", up.url, { townClone: clone, del: async (k) => { asked.push(k); }, seams: { afterSlow: () => bio(clone, up.url) } });
  assert.deepEqual([r.refused?.code, r.refused?.defect], [409, "that file is still in use"], JSON.stringify(r));
  assert.match(profileOf(clone), new RegExp(up.sha));
  assert.deepEqual([await stored("lee"), asked], [before, []], "nothing claimed, nothing off the wall, storage untouched");
});

test("A BIO DURING THE DECISION: it waits in the town's lane while the delete claims, then lands, still quoting the address", async () => {
  const up = await upload("may"), clone = town();
  let late = null, atCommit = null;
  const r = await deleting("may", up.url, { townClone: clone, seams: {
    inLane: async () => {
      late = bio(clone, up.url).then((v) => ({ v }), (e) => ({ e }));
      // queued behind the decision, or (a door without the lane) already landed: the assertion below tells them apart
      await until(() => __townLaneDepthForTest(clone) >= 2 || new RegExp(up.sha).test(profileOf(clone)), "the bio came to the town");
    },
    beforeCommit: () => { atCommit = profileOf(clone); },
  } });
  assert.deepEqual([r.deleted, r.purged], [true, true], JSON.stringify(r));
  assert.doesNotMatch(atCommit ?? "", new RegExp(up.sha), "as the claim commits, no town text names the file");
  const { v, e } = await late;
  assert.equal(e, undefined, `the bio is never refused: ${e?.defect ?? e}`);
  assert.ok(v, "it lands");
  assert.match(profileOf(clone), new RegExp(up.sha), "after the claim, quoting the address");
});

test("A BIO HELD AT ITS CLOCK TOUCH, INSIDE THE TOWN'S LANE: the delete reads the town, then its decision waits for the bio, and finds it", async () => {
  const up = await upload("nia"), clone = town(), before = await stored("nia"), asked = [];
  const tiny = fresh(1);
  useMediaLedger(paperOnPool(tiny)); // the ledger the bio's touch asks, its one connection held
  const hold = await tiny.connect();
  let released = false;
  try {
    const late = bio(clone, up.url).then((v) => ({ v }), (e) => ({ e }));
    await until(() => tiny.waitingCount >= 1, "the bio waits at its touch (inside the lane, on the box's door)");
    const settled = { done: false };
    const deletion = deleting("nia", up.url, { townClone: clone, del: async (k) => { asked.push(k); } }).finally(() => { settled.done = true; });
    await until(() => settled.done || __townLaneDepthForTest(clone) >= 2, "the delete came to the town's lane");
    hold.release(); released = true;
    const r = await deletion;
    await late;
    assert.deepEqual([r.refused?.code, r.refused?.defect], [409, "that file is still in use"], JSON.stringify(r));
    assert.match(profileOf(clone), new RegExp(up.sha));
    assert.deepEqual([await stored("nia"), asked], [before, []], "nothing claimed, nothing off the wall, storage untouched");
  } finally { if (!released) hold.release(); useMediaLedger(LEDGER); }
});

test("A BIO WHOSE PICTURE'S CLOCK CANNOT BE CLEARED IS NOT WRITTEN, AGAINST AN ALREADY-PLANNED SWEEP: the ledger does not answer, so nothing is published, and the sweep frees no picture a town text names; a bio naming no picture is written as ever", async () => {
  const up = await upload("ivy"), clone = town();
  await owner.query("UPDATE office_media SET unreferenced_since = 1 WHERE household = 'ivy'"); // unused since long ago: due
  const dead = fresh(1); await dead.end();
  let wrote = null;
  // the daily sweep reads its plan; the bio comes in that moment, its ledger not answering; then the sweep claims
  const r = await runSweep({ odb: paperOnPool(fresh()), worldClone: world(), townClone: clone, replayDir: replays(), pool: fresh(),
    apply: true, now: NOW + 40 * DAY, del: async () => {}, officeFiles: [], seams: { afterPlan: async () => {
      useMediaLedger(paperOnPool(dead)); // a ledger that does not answer
      try { wrote = await bio(clone, up.url).then((v) => ({ v }), (e) => ({ e })); } finally { useMediaLedger(LEDGER); }
    } } });
  assert.ok(r.due?.rows?.some((x) => x.url.includes(up.sha)), `it was on the plan: ${JSON.stringify(r.due)}`);
  const freed = r.freed?.rows?.some((x) => JSON.stringify(x).includes(up.sha)) ?? false;
  assert.equal(freed && new RegExp(up.sha).test(profileOf(clone)), false, `a published bio names a freed picture: ${JSON.stringify(r.freed)}`);
  assert.equal(wrote?.e?.code, 503, JSON.stringify(wrote));
  assert.match(wrote.e.defect, /could not record that this text names a picture/);
  assert.doesNotMatch(profileOf(clone), new RegExp(up.sha), "nothing published");
  const plain = await updateProfileAtDoor({ handle: "sam", bio: "the lamp I painted" }, keyOf("sam"), null, clone, paperOnPool(fresh()));
  assert.ok(plain, "a text naming no picture needs no clock");
  assert.match(profileOf(clone), /the lamp I painted/);
});

// ── the avatar, its upload found again ('already': the same bytes, the same household) ─────────────────────────────
const avatar = (clone) => updateProfileAvatar({ handle: "kay", image: PNG.toString("base64") }, keyOf("kay"), null, clone, paperOnPool(fresh()), { upload: uploadMedia });

const lockWaits = async () => Number((await owner.query("SELECT count(*) AS n FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid WHERE NOT l.granted AND a.datname = current_database()")).rows[0].n);

test("THE AVATAR FOUND AGAIN, the delete first: it comes as the claim is about to commit, waits on the claimed row, then is refused and commits nothing", async () => {
  const up = await upload("kay"), clone = town();
  let late = null, settled = false;
  // the delete has claimed (its row held, not yet committed): the avatar's held check, a hang's, waits on that row
  const r = await deleting("kay", up.url, { townClone: clone, seams: { beforeCommit: async () => {
    late = avatar(clone).then((v) => ({ v }), (e) => ({ e })).finally(() => { settled = true; });
    await until(async () => settled || (await lockWaits()) >= 1, "the avatar waits on the claimed row");
  } } });
  assert.deepEqual([r.deleted, r.purged], [true, true], JSON.stringify(r));
  const { v, e } = await late;
  assert.equal(e?.defect, FREED, JSON.stringify(v ?? e));
  assert.doesNotMatch(profileOf(clone, "kay"), new RegExp(up.sha), "the town file never names a freed picture");
  assert.equal(clean(clone), "", "and the clone is left as it was");
});

test("THE AVATAR FOUND AGAIN, the avatar first: committed between the delete's slow read and its decision; the delete frees nothing", async () => {
  const up = await upload("oz"), clone = town(), before = await stored("oz"), asked = [];
  // the same bytes, oz's own: the avatar door finds that upload again
  const found = () => updateProfileAvatar({ handle: "oz", image: PNG.toString("base64") }, keyOf("oz"), null, clone, paperOnPool(fresh()), { upload: uploadMedia });
  let answer = null;
  const r = await deleting("oz", up.url, { townClone: clone, del: async (k) => { asked.push(k); }, seams: { afterSlow: async () => { answer = await found(); } } });
  assert.equal(answer?.already, true, "the upload was found again, not minted");
  assert.deepEqual([r.refused?.code, r.refused?.defect], [409, "that file is still in use"], JSON.stringify(r));
  assert.match(profileOf(clone, "oz"), new RegExp(up.sha));
  assert.deepEqual([await stored("oz"), asked], [before, []], "nothing claimed, nothing off the wall, storage untouched");
});

// ── a save in a process of its own (POS-2091): the boundary spans the save's commit, not its place in the queue ─────
// GitHub holds the save's pull (helpers/held-town.mjs), so its process has written nothing yet when the delete comes; a
// boundary let go when the save was queued would let the delete claim, and the save would then publish the freed address.
const heldSave = async (t, go, url) => {
  // a real town names some picture (the town source reads a town that names none as a wrong ref or an empty clone): another one
  writeFileSync(join(t.clone, "WHITE_PAGES", "wright", "NOTE.md"), `${url.split("/").slice(0, -1).join("/")}/${"b".repeat(64)}.png\n`);
  sh(t.clone, "add", "-A"); sh(t.clone, "commit", "-qm", "another picture"); sh(t.clone, "push", "-q");
  process.env.TOWN_PUSH = "1"; // the save's process pulls first, and GitHub holds that pull
  t.hold("pull");
  try { return await go(); } finally { delete process.env.TOWN_PUSH; await t.end(); }
};
const soon = (p, ms = 3000) => Promise.race([p, new Promise((ok) => setTimeout(ok, ms))]);

test("A BIO SAVED IN ITS OWN PROCESS, HELD BEFORE IT WRITES: the delete waits for the save to answer, not for its place in the queue, then finds the bio", async () => {
  const up = await upload("limen"), t = heldTown(), clone = t.clone, asked = [];
  await heldSave(t, async () => {
    const saved = updateProfileAtDoor({ handle: "limen", bio: `the lamp I painted: ${up.url}` }, keyOf("limen"), null, clone, paperOnPool(fresh()))
      .then((v) => ({ v }), (e) => ({ e }));
    await t.reached(); // the save's process is at its pull: nothing of it is in the clone
    let slow = false;
    const del = deleting("limen", up.url, { townClone: clone, del: async (k) => { asked.push(k); }, seams: { afterSlow: () => { slow = true; } } });
    await soon(del); // a delete that could decide now would have decided
    const early = await Promise.race([saved, Promise.resolve(null)]), decided = await Promise.race([del, Promise.resolve(null)]);
    assert.equal(slow, true, `the delete made its slow read while the save was held (the save: ${JSON.stringify(early?.e?.defect ?? early?.e?.message ?? early?.v ?? "still held")}; the delete: ${JSON.stringify(decided ?? "undecided")})`);
    t.letGo();
    const [r, { v, e }] = await Promise.all([del, saved]);
    const profile = profileOf(clone, "limen");
    assert.equal(r.deleted === true && new RegExp(up.sha).test(profile), false, `a published bio names a freed picture: ${JSON.stringify(r)}`);
    assert.ok(v && !e, `the bio was saved: ${JSON.stringify(e?.defect ?? e?.message ?? v)}`);
    assert.match(profile, new RegExp(up.sha));
    assert.deepEqual([r.refused?.code, r.refused?.defect, asked], [409, "that file is still in use", []], JSON.stringify(r));
  }, up.url);
});

test("AN AVATAR FOUND AGAIN, SAVED IN ITS OWN PROCESS, HELD BEFORE IT WRITES: the file's row and lane stay taken until the save answers, and the delete then finds it", async () => {
  const up = await upload("wright"), t = heldTown(), clone = t.clone, asked = [];
  await heldSave(t, async () => {
    const saved = updateProfileAvatar({ handle: "wright", image: PNG.toString("base64") }, keyOf("wright"), null, clone, paperOnPool(fresh()), { upload: uploadMedia })
      .then((v) => ({ v }), (e) => ({ e }));
    await t.reached();
    const del = deleting("wright", up.url, { townClone: clone, del: async (k) => { asked.push(k); } });
    await soon(del);
    t.letGo();
    const [r, { v, e }] = await Promise.all([del, saved]);
    const profile = profileOf(clone, "wright");
    assert.equal(r.deleted === true && new RegExp(up.sha).test(profile), false, `a published avatar names a freed picture: ${JSON.stringify(r)}`);
    assert.equal(v?.already, true, `the upload was found again: ${JSON.stringify(e?.defect ?? e?.message ?? v)}`);
    assert.match(profile, new RegExp(up.sha));
    assert.deepEqual([r.refused?.code, r.refused?.defect, asked], [409, "that file is still in use", []], JSON.stringify(r));
  }, up.url);
});

// ── a save stopped without an answer (POS-2091): what it started may still be running when its door lets go ─────────
// The save's process is killed as its git commit waits on a hook, so it gives no answer and the git and its hook are left
// in its session. The hook does not hear a TERM and stands for a git finishing its commit late: when the test says go, it
// lets that git commit the bio, or, if that git was ended, commits the bio itself. The delete contends as the save's door
// has let go, and the test says go as the delete is about to commit its claim: after its last town read. The delete
// claims only once the gate (town-saves.mjs § copyFree) says every process of that save is over and its undo confirmed.
const stoppedSave = async (h, url, { end }) => {
  const t = heldTown(), clone = t.clone, dir = t.dir;
  writeFileSync(join(clone, "WHITE_PAGES", "wright", "NOTE.md"), `${url.split("/").slice(0, -1).join("/")}/${"b".repeat(64)}.png\n`);
  mkdirSync(join(clone, "WHITE_PAGES", h), { recursive: true });
  writeFileSync(join(clone, "WHITE_PAGES", h, "ADDRESS.md"), `---\nhandle: ${h}\ngithub: ${h}\nsince: 2026-01-01\n---\n\n# ${h}\n`);
  sh(clone, "add", "-A"); sh(clone, "commit", "-qm", "another picture, and the resident");
  const hook = join(clone, ".git", "hooks", "pre-commit");
  writeFileSync(hook, [
    "#!/bin/sh", "trap '' TERM",
    `echo "$PPID $(awk '{print $4}' /proc/$PPID/stat) $$" > "${dir}/pids.new" && mv "${dir}/pids.new" "${dir}/pids"`,
    "i=0", `while [ ! -f "${dir}/go" ] && [ -d "${dir}" ] && [ $i -lt 1200 ]; do sleep 0.05; i=$((i+1)); done`,
    `[ -f "${dir}/go" ] || exit 1`,
    "kill -0 $PPID 2>/dev/null && exit 0", // its git is still there: that git commits the bio
    "unset GIT_INDEX_FILE GIT_DIR GIT_WORK_TREE GIT_PREFIX",
    `cd "${clone}" && git -c core.hooksPath=/dev/null commit -qam "the bio, late"`,
  ].join("\n") + "\n");
  chmodSync(hook, 0o755);
  const lock = process.env.TOWN_LOCK;
  process.env.TOWN_LOCK = join(dir, "town.lock"); // the undo takes the town lock
  const pids = () => { try { return readFileSync(join(dir, "pids"), "utf8").trim().split(" ").map(Number); } catch { return null; } };
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const saved = townSave(clone, { door: "profile", args: { handle: h, bio: `the lamp I painted: ${url}` }, key: keyOf(h) }, { end }).then((v) => ({ v }), (e) => ({ e }));
  await until(() => pids(), "the save's git is at its hook");
  const [git, node, hooked] = pids();
  process.kill(node, "SIGKILL"); // the save's process gives no answer; its git and the hook stay in its session
  const { e } = await saved;
  const head = sh(clone, "rev-parse", "HEAD");
  return {
    clone, dir, e, git, hooked, alive,
    /** Say go, and wait for the bio to land, or for nobody to be left to land it. */
    go: async () => { writeFileSync(join(dir, "go"), ""); await until(() => sh(clone, "rev-parse", "HEAD") !== head || (!alive(hooked) && !alive(git)), "the late bio, or nobody left to write it"); },
    names: () => new RegExp(url.split("/").pop().split(".")[0]).test(execFileSync("git", ["-C", clone, "grep", "-h", "-I", "lamp", "HEAD", "--", "."], { encoding: "utf8" }).toString()),
    async done() { writeFileSync(join(dir, "go"), ""); for (const pid of [git, hooked]) try { process.kill(pid, "SIGKILL"); } catch { /* over */ } if (lock === undefined) delete process.env.TOWN_LOCK; else process.env.TOWN_LOCK = lock; await t.end(); },
  };
};
const named = (s) => { try { return s.names(); } catch { return false; } };

test("A SAVE STOPPED WITHOUT AN ANSWER, ITS GIT STILL ENDING: the delete claims only once every process of it is seen to be over, and then no town text names the file", async () => {
  const up = await upload("pia"), asked = [];
  // the office's own ending, with a TERM that is waited on longer than the delete takes to come
  const s = await stoppedSave("pia", up.url, { end: (session) => endSession(session, { termMs: 8_000 }) });
  try {
    assert.ok(s.e, "the save gave no answer");
    const r = await deleting("pia", up.url, { townClone: s.clone, del: async (k) => { asked.push(k); }, seams: { beforeCommit: () => s.go() } });
    assert.equal(r.deleted === true && named(s), false, `the claim committed while a town text names the file: ${JSON.stringify(r)}`);
    assert.deepEqual([r.deleted, asked.length > 0], [true, true], `once the save's processes are over and its undo is done, nothing names the file: ${JSON.stringify(r)}`);
  } finally { await s.done(); }
});

test("A SAVE STOPPED WITHOUT AN ANSWER, ITS GIT NOT KNOWN TO END: the gate stays shut, and the delete claims nothing (503, unread)", async () => {
  const up = await upload("quin"), asked = [], before = await stored("quin");
  // an ending that finds the processes still there (one stuck in the kernel, or another user's): nothing proves them over
  const s = await stoppedSave("quin", up.url, { end: async (session) => inSession(session) });
  try {
    assert.ok(s.e, "the save gave no answer");
    const r = await deleting("quin", up.url, { townClone: s.clone, del: async (k) => { asked.push(k); }, seams: { beforeCommit: () => s.go() } });
    assert.equal(r.deleted === true && named(s), false, `the claim committed while a town text names the file: ${JSON.stringify(r)}`);
    assert.deepEqual([r.refused?.code, r.refused?.unread, asked], [503, ["town"], []], JSON.stringify(r));
    assert.deepEqual(await stored("quin"), before, "nothing claimed, the quota as it was");
  } finally { await s.done(); }
});

// ── a push GitHub took, its answer lost (finding 6): the clone's refs can lack a text GitHub holds ─────────────────
// GitHub (helpers/held-town.mjs's bare origin) takes the bio's push, then holds its answer and the fetch after it, so the
// save cannot learn that it landed. The pen answers unconfirmed and puts its commit back; a stopped save's undo reasons
// from the tracking ref the same way. Either way the checkout and origin/main lack the bio, and GitHub holds it. The
// delete fetches origin/main again before its last read: a fetch that fails claims nothing; one that answers finds the bio.
const takenPush = (t, { pids = false } = {}) => {
  const { clone, dir, origin } = t;
  t.hold("fetch"); // GitHub in a session of its own; the fetch after a taken push waits for go
  const wait = `i=0; while [ ! -f "${dir}/go" ] && [ -d "${dir}" ] && [ $i -lt 240 ]; do sleep 0.25; i=$((i+1)); done`;
  writeFileSync(join(origin, "hooks", "post-receive"), `#!/bin/sh\n: > "${dir}/pushed"\n${wait}\n`); // the ref is taken; its answer waits
  chmodSync(join(origin, "hooks", "post-receive"), 0o755);
  if (pids) {
    // the save's push is the hook's parent; the network wait's timeout is its parent, and the save's own process above that
    const hook = join(clone, ".git", "hooks", "pre-push");
    writeFileSync(hook, `#!/bin/sh\ng=$PPID; w=$(awk '{print $4}' /proc/$g/stat); n=$(awk '{print $4}' /proc/$w/stat)\necho "$g $w $n" > "${dir}/pids.new" && mv "${dir}/pids.new" "${dir}/pids"\ncat > /dev/null\n`);
    chmodSync(hook, 0o755);
  }
};
const seedTown = (t, h, url) => {
  writeFileSync(join(t.clone, "WHITE_PAGES", "wright", "NOTE.md"), `${url.split("/").slice(0, -1).join("/")}/${"b".repeat(64)}.png\n`);
  mkdirSync(join(t.clone, "WHITE_PAGES", h), { recursive: true });
  writeFileSync(join(t.clone, "WHITE_PAGES", h, "ADDRESS.md"), `---\nhandle: ${h}\ngithub: ${h}\nsince: 2026-01-01\n---\n\n# ${h}\n`);
  sh(t.clone, "add", "-A"); sh(t.clone, "commit", "-qm", "another picture, and the resident"); sh(t.clone, "push", "-q");
};
const shaOf = (url) => url.split("/").pop().split(".")[0];
const grepped = (repo, refs, sha) => { try { return execFileSync("git", ["-C", repo, "grep", "-l", "-I", sha, ...refs, "--", "."], { encoding: "utf8" }).trim() !== ""; } catch { return false; } };
const withEnv = async (vars, go) => {
  const was = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try { return await go(); } finally { for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
};

test("A PUSH GITHUB TOOK, ITS ANSWER AND ITS FETCH LOST (the pen answers unconfirmed): the delete's own fetch fails and it claims nothing; once GitHub answers, the fetch finds the bio and the file is kept", async () => {
  const up = await upload("ria"), t = heldTown(), sha = shaOf(up.url), asked = [], before = await stored("ria");
  try {
    seedTown(t, "ria", up.url);
    takenPush(t);
    await withEnv({ TOWN_PUSH: "1", OFFICE_GIT_NET_WAIT_SEC: "2" }, async () => {
      const saved = await updateProfileAtDoor({ handle: "ria", bio: `the lamp I painted: ${up.url}` }, keyOf("ria"), null, t.clone, paperOnPool(fresh()))
        .then((v) => ({ v }), (e) => ({ e }));
      assert.ok(saved.e, `the save could not learn that its push landed: ${JSON.stringify(saved.v)}`);
      assert.equal(grepped(t.origin, ["main"], sha), true, "CONTROL: GitHub holds the bio");
      assert.equal(grepped(t.clone, ["HEAD", "refs/remotes/origin/main"], sha), false, "CONTROL: neither the checkout nor the tracking ref holds it");
      // GitHub still holds its answers: the delete's fetch cannot be answered
      const r1 = await deleting("ria", up.url, { townClone: t.clone, del: async (k) => { asked.push(k); } });
      assert.equal(r1.deleted === true && grepped(t.origin, ["main"], sha), false, `the file was claimed while GitHub holds a text naming it: ${JSON.stringify(r1)}`);
      assert.deepEqual([r1.refused?.code, r1.refused?.unread, asked], [503, ["town"], []], JSON.stringify(r1));
      assert.deepEqual(await stored("ria"), before, "nothing claimed, the quota as it was");
      // GitHub answers again: the fetch brings the bio, and the file is kept
      t.letGo();
      const r2 = await deleting("ria", up.url, { townClone: t.clone, del: async (k) => { asked.push(k); } });
      assert.deepEqual([r2.refused?.code, r2.refused?.in_use, asked], [409, ["town"], []], JSON.stringify(r2));
    });
  } finally { await t.end(); }
});

test("A PUSH GITHUB TOOK AS ITS SAVE WAS STOPPED (the undo reasons from the tracking ref): once the gate opens, the delete's fetch finds the bio GitHub holds and the file is kept", async () => {
  const up = await upload("tor"), t = heldTown(), sha = shaOf(up.url), asked = [];
  const lock = process.env.TOWN_LOCK;
  process.env.TOWN_LOCK = join(t.dir, "town.lock"); // the undo takes the town lock
  try {
    seedTown(t, "tor", up.url);
    takenPush(t, { pids: true });
    await withEnv({ TOWN_PUSH: "1", OFFICE_GIT_NET_WAIT_SEC: "30" }, async () => {
      const saved = updateProfileAtDoor({ handle: "tor", bio: `the lamp I painted: ${up.url}` }, keyOf("tor"), null, t.clone, paperOnPool(fresh()))
        .then((v) => ({ v }), (e) => ({ e }));
      await until(() => existsSync(join(t.dir, "pushed")) && existsSync(join(t.dir, "pids")), "GitHub took the push");
      const node = Number(readFileSync(join(t.dir, "pids"), "utf8").trim().split(" ")[2]);
      process.kill(node, "SIGKILL"); // the save's process gives no answer: its push's answer is never heard
      assert.ok((await saved).e, "the save gave no answer");
      t.letGo(); // GitHub finishes what reached it, and answers fetches again
      assert.equal(await (copyFree(t.clone) ?? null), null, "the stopped save's processes are over and its undo is done: the gate is open");
      assert.equal(grepped(t.clone, ["HEAD", "refs/remotes/origin/main"], sha), false, "CONTROL: the undo took the bio out of the checkout, as its push was never confirmed here, and the tracking ref never had it");
      assert.equal(grepped(t.origin, ["main"], sha), true, "CONTROL: GitHub holds the bio");
      const r = await deleting("tor", up.url, { townClone: t.clone, del: async (k) => { asked.push(k); } });
      assert.equal(r.deleted === true && grepped(t.origin, ["main"], sha), false, `the file was claimed while GitHub holds a text naming it: ${JSON.stringify(r)}`);
      assert.deepEqual([r.refused?.code, r.refused?.in_use, asked], [409, ["town"], []], JSON.stringify(r));
    });
  } finally { if (lock === undefined) delete process.env.TOWN_LOCK; else process.env.TOWN_LOCK = lock; await t.end(); }
});
