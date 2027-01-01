// media-sweep.test.mjs — POS-737: a file nothing hangs is freed after a 30-day
// grace; the sweep is dry by default and fails closed; an operator can take a
// file down at once; history counts as in use, read whole. Storage is a stub in
// every test: nothing here deletes a real object, and nothing here needs a bucket.
// The household's own delete is test/media-own-delete.test.mjs.
//
//   node --test test/media-sweep.test.mjs

import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tempDir } from "./helpers/temp-dir.mjs";
import {
  NOW, sha, url, ledger, row, repo, crossing, world, town, replays, replayFiles, sources, LEDGER, stubDel, HISTORY, trackDir,
  HUNG_MARK, OLD, LOOSE, GONE, REPLAYED, ESCAPED, FRAMED, PNG, KEY, put,
} from "./helpers/media-fixtures.mjs";

const media = await import("../src/media.mjs");
const sweep = await import("../src/media-sweep.mjs");
const { MEDIA_BASE, mediaHeldRefusal, mediaQuota, mediaLedgerRows, uploadMedia } = media;
const { keysIn, planSweep, gitKeys, referenceSet, runSweep, takedown, rowKey, DAY_MS, GRACE_MS, MEDIA_URL_ERE, sweepClonesFrom } = sweep;
const keyOf = (household, c, ext = "png") => rowKey({ household, sha: sha(c), ext });

// ── the pieces ──────────────────────────────────────────────────────────────

test("keysIn: a copy's URL names its original's row; prose, other hosts and the old /m/ path name none", () => {
  const text = `see ${url("a", sha("1"))}. and ${url("a", sha("1"), "png", 256)}, ${url("b", sha("2"), "jpg")}) and `
    + `${MEDIA_BASE}/m/d849fa0eb84fc1399cb1.jpg https://evil.example/media/c/${sha("3")}.png ${url("d", sha("4"), "png", 128)}`;
  assert.deepEqual([...keysIn(text)].sort(), [`a/${sha("1")}.png`, `b/${sha("2")}.jpg`]);
  assert.ok(new RegExp(MEDIA_URL_ERE).test(HUNG_MARK));
});

test("planSweep: hung clears, first sight stamps, the grace decides due from waiting, and a claimed row owes storage", () => {
  const rows = [
    { household: "h", sha: "1", ext: "png", bytes: 1, unreferenced_since: NOW - 40 * DAY_MS },   // hung again: clear
    { household: "h", sha: "2", ext: "png", bytes: 1, unreferenced_since: null },               // unhung, first sight: stamp
    { household: "h", sha: "3", ext: "png", bytes: 1, unreferenced_since: NOW - GRACE_MS },      // exactly the grace: due
    { household: "h", sha: "4", ext: "png", bytes: 1, unreferenced_since: NOW - GRACE_MS + 1 },  // a millisecond short: waiting
    { household: "h", sha: "5", ext: "png", bytes: 1, deleted_at: NOW - DAY_MS, purged_at: null }, // claimed, not purged
    { household: "h", sha: "6", ext: "png", bytes: 1, deleted_at: NOW - DAY_MS, purged_at: NOW - DAY_MS }, // freed: done
  ];
  const p = planSweep(rows, new Set(["h/1.png"]), { now: NOW });
  assert.deepEqual([p.clear, p.stamp, p.due, p.waiting, p.unpurged].map((l) => l.map((r) => r.sha)), [["1"], ["2"], ["3"], ["4"], ["5"]]);
  assert.deepEqual([p.live, p.hung], [4, 1]);
});

test("the world source reads the blessing and main but not STATE/log; the history, the frames and the replays are their own sources; drafts are their own; the town reads its whole tree", async () => {
  const w = world(), t = town();
  assert.deepEqual([...await gitKeys(w, ["refs/heads/main"], { exclude: sweep.WORLD_HISTORY })], [keyOf("alta", "a")]);
  assert.equal((await gitKeys(w, ["refs/heads/main"])).has(keyOf("dane", "d")), true, "precondition: the history does name OLD");
  const h = await sweep.historyRead(w, ["refs/heads/main"]);
  assert.deepEqual([...h.keys], [keyOf("dane", "d")], "the history source reads only STATE/log");
  assert.equal(h.asOf.size, 1, "and names the one commit crossing 157 was read at");
  // git's "no match" (exit 1) is an empty answer; a read error (a ref that is not there) is a refusal: the async reader keeps both
  assert.deepEqual([...await gitKeys(w, ["refs/heads/main"], { only: ["WORLD/marks/nowhere"] })], [], "no match is no keys");
  await assert.rejects(gitKeys(w, ["refs/heads/no-such-ref"]), /git grep in .* failed/, "a read error is never read as no match");
  const r = await referenceSet({ ...sources({ worldClone: w, townClone: t }), pool: null, officeFiles: [] });
  assert.equal(r.ok, true, JSON.stringify(r.sources));
  // LAW (Darko, 2026-11-25 08:34 EST, POS-737/b): "history counts as in use ... the World's logs (STATE/log/*) and the public replays"
  assert.deepEqual([...r.keys].sort(), [
    keyOf("alta", "a"), keyOf("bree", "b"), keyOf("cole", "c"), keyOf("dane", "d"), keyOf("gil", "1"), keyOf("hal", "3"), keyOf("ida", "2"),
  ].sort(), "HISTORY counts as in use: the world's log, the frame a replay shows, a replay's small copy and a replay's escaped URL");
  // a draft branch carries main's marks beside its own: alta's and bree's; the frame carries alta's and hal's
  assert.deepEqual(r.sources.map((s) => [s.name, s.found]),
    [["world", 1], ["world-history", 1], ["replay-frames", 2], ["drafts", 2], ["town", 1], ["replays", 2]]);
  assert.equal(r.sources.find((s) => s.name === "replays").files, 2, "two replay files are read; the index and a README are not replays");
  assert.equal(r.sources.find((s) => s.name === "replay-frames").frames, 1);
});

test("an extra clone the operator names keeps every file any of its branches names, and an unreadable one refuses", async () => {
  const extra = repo({ "README.md": "nothing yet" }, { branches: { "work/one": { "a.md": `picture: ${LOOSE}` } } });
  const r = await referenceSet({ ...sources({ extraClones: [extra] }), pool: null });
  assert.equal(r.ok, true, JSON.stringify(r.sources));
  assert.ok(r.keys.has(keyOf("eve", "e", "jpg")), "a picture named only on an unpublished branch is kept");
  const db = LEDGER();
  await runSweep({ odb: db, ...sources({ extraClones: [extra] }), now: NOW });
  assert.equal(row(db, "eve", sha("e")).unreferenced_since, null, "so its clock never starts");
  const bad = await referenceSet({ ...sources({ extraClones: [join(tmpdir(), "no-such-extra-xyz")] }), pool: null });
  assert.equal(bad.ok, false);
});

test("FAIL CLOSED: a source that cannot be read, a store with no pool, and a world with no pictures at all each make the set untrustworthy", async () => {
  const t = town();
  const missing = await referenceSet({ ...sources({ worldClone: join(tmpdir(), "no-such-world-xyz"), townClone: t }), pool: null });
  assert.equal(missing.ok, false);
  assert.match(missing.sources.find((s) => s.name === "world").error, /./);
  const noPool = await referenceSet({ worldClone: world(), townClone: t, replayDir: replays(), pool: null });
  assert.equal(noPool.ok, false, "the store's tables are sources; with no store they cannot be read");
  assert.match(noPool.sources.find((s) => s.name === "store:posts").error, /not configured/);
  const empty = await referenceSet({ ...sources({ worldClone: repo({ "WORLD/marks/x/mark.md": "no picture" }, { then: [(c) => crossing(1, [], { as_of_world: c })] }), townClone: t }), pool: null });
  assert.equal(empty.ok, false);
  assert.match(empty.sources.find((s) => s.name === "world").error, /found no picture at all/);
});

test("the two halves: `parts: \"slow\"` reads git and files only, `parts: \"fast\"` the store only, and together they are the sweep's one read", async () => {
  const src = { ...sources(), pool: null, officeFiles: [] };
  const slow = await referenceSet({ ...src, parts: "slow" });
  assert.equal(slow.ok, true, JSON.stringify(slow.sources));
  assert.ok(slow.sources.every((s) => !s.name.startsWith("store:")));
  const fast = await referenceSet({ ...src, storeSources: [{ table: "posts" }], parts: "fast" });
  assert.deepEqual(fast.sources.map((s) => s.name), ["store:posts"], "the store only (here with no store, so unread)");
  assert.equal(fast.ok, false);
});

// ── history counts as in use (POS-737/b) ────────────────────────────────────
//
// LAW (Darko, 2026-11-25 08:34 EST, POS-737/b, "1 as rec"): "history counts as in use. Before freeing
// anything, the sweep must also read the World's logs (STATE/log/*) and the public replays
// (/world-engine/replay/*.json)." A replay page shows each crossing's marks from the World as that crossing was
// read (WORLD/world-state.json at its as_of_world), so those frames are history too. Each history source is
// asserted on its own: a file named ONLY in a log, ONLY in a frame, and ONLY in a replay stay in use after 30
// days, and the writer is shown live beside them (LOOSE and GONE are freed in the same run).

test("POS-737/b: a file named ONLY in a World log, ONLY in a replayed frame, or ONLY in a public replay is never freed by the sweep, not after 30 days; the unnamed files are (the writer is live)", async () => {
  const db = LEDGER(), { keys, del } = stubDel(), src = sources();
  const first = await runSweep({ odb: db, ...src, now: NOW, del });
  assert.deepEqual(first.clock, { cleared: 0, stamped: 2, waiting: 0 }, "eve and fay only: first sight");
  for (const [h, , s, c] of HISTORY) assert.equal(row(db, h, sha(c)).unreferenced_since, null, `${h}: held by ${s}, so no clock starts`);
  const r = await runSweep({ odb: db, ...src, now: NOW + 40 * DAY_MS, apply: true, del });
  assert.equal(r.refused, undefined, JSON.stringify(r.refused));
  assert.deepEqual(r.freed.rows.map((x) => x.url).sort(), [GONE, LOOSE].sort(), "the nowhere-named files are freed: the writer is live");
  for (const [h, , s, c] of HISTORY) {
    const x = row(db, h, sha(c));
    assert.deepEqual([x.deleted_at, x.purged_at, x.unreferenced_since], [null, null, null], `${h}: still in use (${s}) after 40 days`);
    assert.equal((await mediaQuota(db, h)).used, 1000, `${h}: its wall is untouched`);
  }
  assert.equal(keys.length, 6, "storage saw only eve's and fay's three objects each");
  assert.ok(keys.every((k) => /^media\/(eve|fay)\//.test(k)));
});

test("POS-737/b READ WHOLE: a log short of the lines its meta counts, a log with no meta, a meta counting a log that is not there, a crossing still owed its spoken words, and a meta naming no World commit (absent, null, not one) each refuse the history; an escaped URL in a log is read", async () => {
  const base = { "WORLD/marks/alta/mooring/mark.md": `image: ${HUNG_MARK}` };
  const cut = (files) => ({ ...base, ...files });
  const pin = "0".repeat(40); // any commit: these refuse for another reason before the frames are asked
  for (const [why, files, re] of [
    ["short", cut({ "STATE/log/1.jsonl": `${JSON.stringify({ say: OLD })}\n`, "STATE/log/1.meta.json": JSON.stringify({ event_count: 2, as_of_world: pin }) }), /holds 1 lines where its meta counts 2/],
    ["no meta", cut({ "STATE/log/1.jsonl": `${JSON.stringify({ say: OLD })}\n` }), /has no meta counting its lines/],
    ["a meta with no log", cut({ ...crossing(1, [{ say: "x" }], { as_of_world: pin }), "STATE/log/2.meta.json": JSON.stringify({ event_count: 3, as_of_world: pin }) }), /counts lines of a log that is not there/],
    ["words owed", cut(crossing(1, [{ say: "x" }], { words_left_out: true, as_of_world: pin })), /still waits for its spoken words/],
    ["no history at all", base, /holds no STATE\/log/],
    // THE FRAME'S PIN: a replay draws this crossing at its as_of_world, so a meta without one is a frame unread, never none
    ["no pin", cut(crossing(1, [{ say: "x" }])), /1\.meta\.json names no World commit it was read at/],
    ["a null pin", cut(crossing(1, [{ say: "x" }], { as_of_world: null })), /names no World commit it was read at/],
    ["a pin that is no commit", cut(crossing(1, [{ say: "x" }], { as_of_world: "main" })), /names no World commit it was read at/],
    ["a short pin", cut(crossing(1, [{ say: "x" }], { as_of_world: "abc1234" })), /names no World commit it was read at/],
    ["an empty crossing's pin", cut({ ...crossing(1, [{ say: "x" }], { as_of_world: pin }), "STATE/log/2.meta.json": JSON.stringify({ event_count: 0 }) }), /2\.meta\.json names no World commit/],
  ]) {
    const db = LEDGER(), { keys, del } = stubDel();
    const r = await runSweep({ odb: db, ...sources({ worldClone: repo(files) }), now: NOW + 40 * DAY_MS, apply: true, del });
    assert.match(r.refused ?? "", /a source could not be read \(world-history, replay-frames\)/, `${why}: ${JSON.stringify(r.refused)}`);
    assert.match(r.sources.find((s) => s.name === "world-history").error, re, why);
    assert.equal(r.sources.find((s) => s.name === "world").error, undefined, `${why}: while the world's marks read fine: only the history is unread`);
    assert.equal(db.prepare("SELECT count(*) AS n FROM media WHERE unreferenced_since IS NOT NULL OR deleted_at IS NOT NULL").get().n, 0, `${why}: no clock, no claim`);
    assert.deepEqual(keys, [], `${why}: storage untouched`);
  }
  // a JSON writer that escapes its slashes: the history reader takes that spelling too
  const escaped = repo({ ...base, ...crossing(1, [{ say: `look: ${OLD}` }], { as_of_world: pin }) });
  const raw = readFileSync(join(escaped, "STATE/log/1.jsonl"), "utf8");
  const w = repo({ ...base, "STATE/log/1.jsonl": raw.replaceAll("/", "\\/"), "STATE/log/1.meta.json": JSON.stringify({ event_count: 1, as_of_world: pin }) });
  assert.deepEqual([...(await sweep.historyRead(w, ["refs/heads/main"])).keys], [keyOf("dane", "d")], "an escaped URL in the log names its file");
});

test("POS-737/b FRAMES: every commit the history names must be in the clone; a commit with no world-state names nothing; a frame's keys are read once per blob", async () => {
  // a crossing read at a commit the clone does not hold: the frames are unread, never empty
  const db = LEDGER();
  const lost = repo({ "WORLD/marks/alta/mooring/mark.md": `image: ${HUNG_MARK}`, ...crossing(1, [{ say: "x" }], { as_of_world: "f".repeat(40) }) });
  const r = await runSweep({ odb: db, ...sources({ worldClone: lost }), now: NOW + 40 * DAY_MS, apply: true, del: stubDel().del });
  assert.match(r.refused ?? "", /a source could not be read \(replay-frames\)/, JSON.stringify(r.refused));
  assert.match(r.sources.find((s) => s.name === "replay-frames").error, /not in .*so the frames cannot be read/);
  // a commit that holds no world-state gives the replay page nothing to show: no refusal, no keys
  const bare = repo({ "WORLD/marks/alta/mooring/mark.md": `image: ${HUNG_MARK}` }, { then: [(c) => crossing(1, [{ say: "x" }], { as_of_world: c })] });
  const f = await referenceSet({ ...sources({ worldClone: bare }), pool: null, officeFiles: [] });
  assert.equal(f.ok, true, JSON.stringify(f.sources));
  assert.deepEqual([f.sources.find((s) => s.name === "replay-frames").found, f.sources.find((s) => s.name === "replay-frames").frames], [0, 0]);
  // read once: the same world read again answers from the blob's kept keys, and the same keys
  const w = world();
  const a = await sweep.frameKeys(w, (await sweep.historyRead(w, ["refs/heads/main"])).asOf);
  const b = await sweep.frameKeys(w, (await sweep.historyRead(w, ["refs/heads/main"])).asOf);
  assert.deepEqual([[...a.keys].sort(), a.frames], [[keyOf("alta", "a"), keyOf("hal", "3")].sort(), 1]);
  assert.deepEqual([...b.keys].sort(), [...a.keys].sort());
});

test("POS-737/b FAIL CLOSED: a replay directory that is not bound, missing, without its index, missing a crossing its index lists, empty of replays, or holding one that is not whole JSON refuses the whole run", async () => {
  const { "index.json": index, ...noIndex } = replayFiles();
  const unreadable = replays({ "index.json": JSON.stringify({ crossings: [{ n: 157 }, { n: 158 }] }), "157.json": "{}" });
  mkdirSync(join(unreadable, "158.json")); // a directory named like a replay: readFile refuses it
  for (const [why, over, re] of [
    ["unset", { replayDir: undefined }, /not configured: the public replays' directory is MEDIA_SWEEP_REPLAY_DIR/],
    ["missing", { replayDir: join(tmpdir(), "no-such-replays-xyz") }, /./],
    ["no index", { replayDir: replays(noIndex) }, /no readable replay index/],
    ["a listed crossing with no file", { replayDir: replays({ ...replayFiles(), "index.json": JSON.stringify({ crossings: [{ n: 157 }, { n: 158 }, { n: 159 }] }) }) }, /lists 1 crossing\(s\) with no file \(first: 159\)/],
    ["an index that lists nothing whole", { replayDir: replays({ ...replayFiles(), "index.json": JSON.stringify({ crossings: "all" }) }) }, /does not list its crossings/],
    ["no replay file in it", { replayDir: replays({ "index.json": JSON.stringify({ crossings: [] }), "notes.txt": "not a replay" }) }, /holds no replay file/],
    ["one cut short", { replayDir: replays({ ...replayFiles(), "158.json": '{"crossing": 158, "voices": [' }) }, /158\.json could not be read whole/],
    ["one cannot be read", { replayDir: unreadable }, /./],
  ]) {
    const db = LEDGER(), { keys, del } = stubDel();
    const r = await runSweep({ odb: db, ...sources(over), now: NOW + 40 * DAY_MS, apply: true, del });
    assert.match(r.refused ?? "", /a source could not be read \(replays\)/, `${why}: ${JSON.stringify(r.refused)}`);
    assert.match(r.sources.find((s) => s.name === "replays").error, re, why);
    assert.equal(db.prepare("SELECT count(*) AS n FROM media WHERE unreferenced_since IS NOT NULL OR deleted_at IS NOT NULL").get().n, 0, `${why}: no clock, no claim`);
    assert.deepEqual(keys, [], `${why}: storage untouched`);
  }
  assert.ok(index, "precondition: the fixture's replays carry an index");
  // parsed, a unicode-escaped slash names its file as plainly as any spelling
  const uni = replays({ "index.json": JSON.stringify({ crossings: [{ n: 1 }] }), "1.json": `{"said": "${OLD.replaceAll("/", "\\u002f")}"}` });
  assert.deepEqual([...(await sweep.replayKeys(uni)).keys], [keyOf("dane", "d")]);
});

test("POS-737/b: the replay directory is resolved ONCE at the start of a run: a webroot swapped mid-run cannot split the read", async () => {
  const { symlinkSync, unlinkSync } = await import("node:fs");
  const idx = JSON.stringify({ crossings: [{ n: 157 }] });
  const releaseA = replays({ "index.json": idx, "157.json": JSON.stringify({ said: REPLAYED }) });
  const releaseB = replays({ "index.json": idx, "157.json": JSON.stringify({ said: "the next release names nothing" }) });
  const webroot = join(trackDir(tempDir("media-sweep-webroot-")), "replay");
  symlinkSync(releaseA, webroot, "junction");
  // a store source's read is the moment the refresh swaps the link: after the run began, before the replays are read
  const pool = { query: async (sql) => {
    if (/pg_class/.test(sql)) return { rows: [{ rls: false, can: true, policy: false }] };
    unlinkSync(webroot); symlinkSync(releaseB, webroot, "junction");
    return { rows: [] };
  } };
  const r = await referenceSet({ ...sources({ replayDir: webroot }), pool, storeSources: [{ table: "posts" }], officeFiles: [] });
  assert.equal(r.ok, true, JSON.stringify(r.sources));
  assert.match(readFileSync(join(webroot, "157.json"), "utf8"), /names nothing/, "precondition: the link now points at the other release");
  assert.ok(r.keys.has(keyOf("gil", "1")), "the run read the release it started on");
});

// ── the sweep ───────────────────────────────────────────────────────────────

test("DRY (the default): the clock is kept, what would be freed is named, and nothing is claimed or deleted", async () => {
  const db = LEDGER(), src = sources(), { keys, del } = stubDel();
  const first = await runSweep({ odb: db, ...src, now: NOW, del });
  assert.equal(first.mode, "dry");
  assert.deepEqual(first.clock, { cleared: 0, stamped: 2, waiting: 0 }, "fay and eve: first sight");
  assert.equal(first.would_free.files, 0, "first sight is never due");
  assert.equal(row(db, "fay", sha("f")).unreferenced_since, NOW);

  const later = await runSweep({ odb: db, ...src, now: NOW + GRACE_MS, del });
  assert.deepEqual(later.would_free.rows.map((r) => r.url).sort(), [GONE, LOOSE].sort());
  assert.equal(later.would_free.bytes, 7000);
  assert.deepEqual(keys, [], "a dry run never reaches storage");
  assert.equal(row(db, "fay", sha("f")).deleted_at, null, "and claims nothing");
  assert.equal((await mediaQuota(db, "eve")).used, 5000, "the wall is untouched");
});

test("APPLY: a file unhung for 30 days is claimed, its original and copies deleted, purged; it leaves the wall and stops being held", async () => {
  const db = LEDGER(), src = sources(), { keys, del } = stubDel();
  await runSweep({ odb: db, ...src, now: NOW, del });
  const r = await runSweep({ odb: db, ...src, now: NOW + GRACE_MS, apply: true, del });
  assert.equal(r.freed.files, 2);
  assert.deepEqual(keys.sort(), [
    `media/eve/${sha("e")}-256.jpg`, `media/eve/${sha("e")}-96.jpg`, `media/eve/${sha("e")}.jpg`,
    `media/fay/${sha("f")}-256.png`, `media/fay/${sha("f")}-96.png`, `media/fay/${sha("f")}.png`,
  ]);
  const eve = row(db, "eve", sha("e"));
  assert.deepEqual([eve.deleted_cause, eve.deleted_by, eve.deleted_at, eve.purged_at], ["sweep", "media-sweep", NOW + GRACE_MS, NOW + GRACE_MS]);
  assert.match(eve.deleted_reason, /hung nowhere for 30 days/);
  assert.equal((await mediaQuota(db, "eve")).used, 0, "its bytes gave the wall back");
  assert.deepEqual(await mediaLedgerRows(db, "eve"), [], "and the household's media read no longer lists it");
  const held = await mediaHeldRefusal(LOOSE, { odb: db });
  assert.deepEqual([held.code, held.defect], [422, "the town no longer holds that file"]);
  assert.match(held.hint, /hung nowhere for 30 days and was freed — upload it first/);
  for (const k of ["alta", "bree", "cole"]) assert.equal(row(db, k, sha(k[0])).deleted_at, null, `${k}'s hung file is kept`);
});

test("A HANG RESETS THE GRACE: a door that hangs the file clears its clock, so the claim misses it", async () => {
  const db = ledger([{ household: "eve", sha: sha("e"), ext: "jpg", since: NOW - 60 * DAY_MS }]);
  assert.equal(await mediaHeldRefusal(LOOSE, { odb: db }), null, "a door hangs it (and touches the clock)");
  assert.equal(row(db, "eve", sha("e")).unreferenced_since, null);
  const { keys, del } = stubDel();
  const r = await runSweep({ odb: db, ...sources(), now: NOW, apply: true, del });
  assert.equal(r.freed.files, 0);
  assert.deepEqual(keys, []);
  assert.equal(row(db, "eve", sha("e")).unreferenced_since, NOW, "the sources still do not name it, so its clock starts again from today");
});

test("storage that refuses leaves the row claimed and unpurged, named, and the next run retries it", async () => {
  const db = ledger([{ household: "eve", sha: sha("e"), ext: "jpg", since: NOW - GRACE_MS }]);
  const r = await runSweep({ odb: db, ...sources(), now: NOW, apply: true,
    del: async () => { throw new Error("storage answered 503"); } });
  assert.equal(r.storage_failed.length, 1);
  assert.match(r.storage_failed[0].error, /503/);
  assert.equal(row(db, "eve", sha("e")).purged_at, null);
  assert.notEqual(row(db, "eve", sha("e")).deleted_at, null, "claimed: it no longer counts against the wall");
  const { keys, del } = stubDel();
  const again = await runSweep({ odb: db, ...sources(), now: NOW + DAY_MS, apply: true, del });
  assert.equal(again.unpurged.length, 1);
  assert.equal(again.freed.rows[0].retried, true);
  assert.equal(keys.length, 3);
  assert.equal(row(db, "eve", sha("e")).purged_at, NOW + DAY_MS);
});

test("a run that finds more files due than its limit frees NONE and says why", async () => {
  const db = ledger([1, 2, 3].map((n) => ({ household: "eve", sha: sha(String(n)), since: NOW - GRACE_MS })));
  const { keys, del } = stubDel();
  const r = await runSweep({ odb: db, ...sources(), now: NOW, apply: true, maxDelete: 2, del });
  assert.match(r.refused, /3 files are due, more than this run's limit of 2/);
  assert.deepEqual(keys, []);
  assert.equal(db.prepare("SELECT count(*) AS n FROM media WHERE deleted_at IS NOT NULL").get().n, 0);
});

test("a source that cannot be read refuses the whole run: no clock is written, nothing is claimed", async () => {
  const db = LEDGER(), { keys, del } = stubDel();
  const r = await runSweep({ odb: db, ...sources({ townClone: join(tmpdir(), "no-such-town-xyz") }), now: NOW, apply: true, del });
  assert.match(r.refused, /a source could not be read \(town\)/);
  assert.equal(db.prepare("SELECT count(*) AS n FROM media WHERE unreferenced_since IS NOT NULL").get().n, 0);
  assert.deepEqual(keys, []);
});

// ── the door after a sweep ──────────────────────────────────────────────────

test("a freed file uploaded again lives again; not while the sweep is between its claim and storage's answer", async () => {
  const db = new DatabaseSync(":memory:");
  const first = await uploadMedia({}, KEY("eve", "eve"), db, { put, bytes: PNG });
  const s = first.sha;
  db.prepare("UPDATE media SET unreferenced_since = ? WHERE sha = ?").run(NOW - GRACE_MS, s);
  db.prepare("UPDATE media SET deleted_at = ?, deleted_cause = 'sweep' WHERE sha = ?").run(NOW, s); // claimed, storage not yet answered
  await assert.rejects(uploadMedia({}, KEY("eve", "eve"), db, { put, bytes: PNG }),
    (e) => e.code === 409 && e.defect === "the town is freeing this exact file right now");
  db.prepare("UPDATE media SET purged_at = ? WHERE sha = ?").run(NOW, s);
  const puts = [];
  const back = await uploadMedia({}, KEY("eve", "eve"), db, { put: async (k) => { puts.push(k); }, bytes: PNG });
  assert.equal(back.url, first.url, "the same bytes, the same URL");
  assert.notEqual(back.already, true, "a fresh upload, not the dedupe answer");
  assert.ok(puts.includes(`media/eve/${s}.png`), "the bytes were put again");
  const r = row(db, "eve", s);
  assert.deepEqual([r.deleted_at, r.deleted_cause, r.purged_at, r.unreferenced_since], [null, null, null, null], "every state cleared");
  assert.equal(await mediaHeldRefusal(back.url, { odb: db }), null, "and it hangs again");
});

// ── the takedown ────────────────────────────────────────────────────────────

test("TAKEDOWN: dry by default; with --apply the file goes at once, hung or not, with a receipt, and stays down in every household", async () => {
  const db = new DatabaseSync(":memory:");
  const up = await uploadMedia({}, KEY("eve", "eve"), db, { put, bytes: PNG });
  assert.match((await takedown({ odb: db, url: up.url, by: "wright" })).refused, /names its reason/);
  assert.match((await takedown({ odb: db, url: up.url, reason: "x" })).refused, /names the operator/);
  assert.match((await takedown({ odb: db, url: `${MEDIA_BASE}/m/abc.png`, reason: "x", by: "wright" })).refused, /not an address the media door mints/);
  const { keys, del } = stubDel();
  const dry = await takedown({ odb: db, url: up.url, reason: "a stranger's face", by: "wright", now: NOW, del });
  assert.equal(dry.dry, true);
  assert.deepEqual(keys, [], "the dry answer touches nothing");
  assert.equal(row(db, "eve", up.sha).deleted_at, null);

  const done = await takedown({ odb: db, url: up.url, reason: "a stranger's face", by: "wright", now: NOW, apply: true, del });
  assert.deepEqual([done.taken_down, done.purged], [true, true]);
  assert.deepEqual(done.receipt, { url: up.url, household: "eve", bytes: PNG.length, uploaded_by: "eve",
    objects: [`media/eve/${up.sha}.png`, `media/eve/${up.sha}-96.png`, `media/eve/${up.sha}-256.png`],
    reason: "a stranger's face", by: "wright", at: new Date(NOW).toISOString() });
  assert.equal(keys.length, 3);
  const r = row(db, "eve", up.sha);
  assert.deepEqual([r.deleted_cause, r.deleted_by, r.deleted_reason, r.purged_at], ["takedown", "wright", "a stranger's face", NOW]);
  const held = await mediaHeldRefusal(up.url, { odb: db });
  assert.equal(held.defect, "the town took that file down");
  for (const k of [KEY("eve", "eve"), KEY("frank", "frank")])
    await assert.rejects(uploadMedia({}, k, db, { put, bytes: PNG }),
      (e) => e.code === 403 && e.defect === "the town took this file down", `${k.household} cannot bring it back`);
  assert.equal((await takedown({ odb: db, url: up.url, reason: "again", by: "wright", apply: true, del })).already, true);
});

// ── coverage: every door that hangs a URL has a source that sees it ─────────

test("every office door that hangs a media URL is named, and so is the source the sweep reads it back from", async () => {
  const { readdirSync } = await import("node:fs");
  const src = new URL("../src/", import.meta.url);
  const callers = readdirSync(src).filter((f) => f.endsWith(".mjs") && f !== "media.mjs" && f !== "media-sweep.mjs")
    .filter((f) => /\b(mediaHeldRefusal|assertMediaHeld)\(/.test(readFileSync(new URL(f, src), "utf8"))).sort();
  assert.deepEqual(callers, Object.keys(sweep.HANGING_DOORS).sort(), "a new hanging door names its sweep source in HANGING_DOORS");
  const names = new Set(["world", "drafts", "town", ...sweep.STORE_SOURCES.map((s) => `store:${s.table}`)]);
  for (const [file, { sources: used }] of Object.entries(sweep.HANGING_DOORS))
    for (const s of used) assert.ok(names.has(s), `${file} names ${s}, which is not a source the sweep reads`);
});

test("POS-737: the sweep and the household's delete read the same clones from the office's env", () => {
  assert.deepEqual(sweepClonesFrom({ WORLD_CLONE: "/w", TOWN_CLONE: "/t", MEDIA_SWEEP_REPLAY_DIR: "/r", MEDIA_SWEEP_EXTRA_CLONES: " /a, ,/b " }),
    { worldClone: "/w", townClone: "/t", replayDir: "/r", extraClones: ["/a", "/b"] });
  assert.deepEqual(sweepClonesFrom({}), { worldClone: null, townClone: null, replayDir: null, extraClones: [] },
    "POS-737/b: an unbound replay directory reads as null, which the reference set refuses (never as a skipped source)");
  const cli = readFileSync(new URL("../tools/media-sweep.mjs", import.meta.url), "utf8");
  assert.match(cli, /\.\.\.sweepClonesFrom\(process\.env\)/, "a text pin (the CLI runs nothing at import): the sweep's CLI takes its clones from the one reader");
});

test("WLD-83: the office's own likeness gallery is a source, so a picture it hangs is never freed", async () => {
  const file = join(trackDir(tempDir("gallery-src-")), "likeness-gallery.json");
  writeFileSync(file, JSON.stringify({ household: "starforge", entries: [{ handle: "rei", url: LOOSE }] }));
  const r = await referenceSet({ ...sources(), pool: null, officeFiles: [file] });
  assert.equal(r.ok, true, JSON.stringify(r.sources));
  assert.ok(r.keys.has(keyOf("eve", "e", "jpg")), "the gallery's picture is referenced");
  assert.ok(r.sources.some((s) => s.name === "office:likeness-gallery.json" && s.found === 1));
  const db = LEDGER();
  await runSweep({ odb: db, ...sources(), officeFiles: [file], now: NOW });
  assert.equal(row(db, "eve", sha("e")).unreferenced_since, null, "so its clock never starts");
  const shipped = await referenceSet({ ...sources(), pool: null });
  assert.ok(shipped.sources.some((s) => s.name === "office:likeness-gallery.json"), "the shipped gallery is read by default");
});

test("`locate` adds `holds` only when asked; the set is the same set", async () => {
  const src = { ...sources(), pool: null, officeFiles: [] };
  const plain = await referenceSet(src);
  assert.ok(plain.sources.every((s) => !("holds" in s)), "the sweep's report is unchanged");
  const located = await referenceSet({ ...src, locate: keyOf("alta", "a") });
  assert.deepEqual(located.sources.filter((s) => s.holds).map((s) => s.name), ["world", "replay-frames", "drafts"]);
  assert.deepEqual([...located.keys].sort(), [...plain.keys].sort());
});

void dirname; void ESCAPED; void FRAMED; void OLD;
