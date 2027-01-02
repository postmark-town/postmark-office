// world-cache-eviction.test.mjs — THE OFFICE HOLDS ONLY THE LIVE SETTLEMENT'S WORLD (POS-1831).
//
//   node --test test/world-cache-eviction.test.mjs
//
// THE INSTANCE: src/world.mjs kept `_worlds` by the selected settlement ref and never dropped one. Every settlement
// blesses a new `settlement/S<n>` tag, so every assembled World it ever served stayed held. Wright read the live office
// on 23 December: seven restarts in about four days, 3.6 GB two hours after its last start, on a box with 9 GB.
//
// THE COUNT (Bevel's test): held Worlds across settlement refs. After the ref changes and a read selects the new one,
// ONE World is held, not two; a read already in flight on the old ref finishes on the old World; the same input is the
// same assembly; a changed sha under the same ref is a fresh one. Remove the eviction and the count reds.
//
// THE FIXTURE is the one bless-tag-refreshes-the-header.test.mjs uses: a World clone whose engine at the blessed ref
// is the smallest fold there is, and settlement tags cut by hand. Each commit's skeleton names its commit, so which
// World a read was served is read off the object it returns.
//
// ONE SETTLEMENT PER WORLD (POS-1833). Until then world() read the skeleton after its await, at whatever was blessed by
// then, so a blessing that landed mid-read paired the old state with the new skeleton under the old receipt, and this
// file judged the read in flight by its settlement and sha alone. world() now assembles from one selection
// (world-branches.mjs § publishedSnapshot): the last tests hold the read in flight to its state, skeleton and receipt
// together, both when a new settlement is blessed and when the selected tag is re-cut, and hold the selection lazy.

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";

const repo = tempDir("postmark-world-eviction-");
const git = (...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const put = (p, t) => { const f = join(repo, p); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, t); };
const sha = (ref) => git("rev-parse", `${ref}^{commit}`).trim();
const bless = (n, rev, force = false) =>
  git("-c", "user.name=keeper", "-c", "user.email=k@t.invalid", "tag", ...(force ? ["-f"] : []), "-a", "-m", `S${n}`, `settlement/S${n}`, rev);
/** One settlement's World: its marks and a skeleton that names it. */
function settle(name, marks) {
  put("WORLD/skeleton.json", JSON.stringify({ name }));
  put("WORLD/world-state.json", JSON.stringify({ marks }));
  git("add", "-A");
  git("-c", "user.name=f", "-c", "user.email=f@t.invalid", "commit", "-q", "-m", `settlement: ${name}`);
  return sha("refs/heads/main");
}

put("tools/world-build.mjs", "export function assembleWorld({ worldState }) { return { marks: worldState.marks }; }\n");
put("tools/world-verbs.mjs", "export {};\n");
git("init", "-q", "-b", "main");
const C1 = settle("S1", [{ id: "a/one", at: { x: 1, y: 1 } }]);
bless(1, C1);

process.env.WORLD_CLONE = repo;
const { worldCanon, worldSkeletonRaw, __heldWorldsForTest, __worldRawForTest } = await import("../src/world.mjs");
const { publishedSnapshot } = await import("../src/world-branches.mjs");

after(() => rmSync(repo, { recursive: true, force: true }));

let s2Skeleton = null;

test("IN FLIGHT: a read that selected S1 finishes on S1's World although S2 is blessed and read before it lands; then ONE World is held", async () => {
  assert.equal(__heldWorldsForTest(), 0, "nothing is cached before the first read");
  // The first read selects S1 synchronously and then waits on the engine's import: it is in flight.
  const old = worldCanon();
  const C2 = settle("S2", [{ id: "a/one", at: { x: 1, y: 1 } }, { id: "b/two", at: { x: 2, y: 2 } }]);
  bless(2, C2);
  const fresh = worldCanon();
  const [oldCanon, newCanon] = await Promise.all([old, fresh]);
  assert.equal(oldCanon.as_of_settlement, "S1", "the in-flight read finished on the World it selected");
  assert.equal(oldCanon.canon_sha, C1);
  assert.equal(newCanon.as_of_settlement, "S2");
  assert.equal(newCanon.canon_sha, C2);
  // whichever of the two landed last, the next read selects S2 and the cache holds that one World
  assert.equal((await worldCanon()).as_of_settlement, "S2");
  assert.deepEqual(await worldSkeletonRaw(), { name: "S2" });
  assert.equal(__heldWorldsForTest(), 1, "two settlement refs read, and both assembled Worlds are still held: the old one was never dropped");
});

test("THE SAME INPUT is the same assembly: repeated reads at one ref and sha reuse it, and nothing more is held", async () => {
  const a = await worldSkeletonRaw();
  const b = await worldSkeletonRaw();
  assert.equal(a, b, "a repeated read at the same ref and sha assembled the World again");
  assert.deepEqual(a, { name: "S2" });
  s2Skeleton = a;
  assert.equal(__heldWorldsForTest(), 1);
});

test("A CHANGED SHA under the same ref is a fresh World, and still only one is held", async () => {
  const before = await worldSkeletonRaw();
  const C3 = settle("S2 re-cut", [{ id: "c/three", at: { x: 3, y: 3 } }]);
  bless(2, C3, true);
  const canon = await worldCanon();
  assert.equal(canon.as_of_settlement, "S2");
  assert.equal(canon.canon_sha, C3);
  const after = await worldSkeletonRaw();
  assert.notEqual(after, before, "the ref's commit moved and the old assembly was served");
  assert.deepEqual(after, { name: "S2 re-cut" });
  assert.equal(__heldWorldsForTest(), 1);
});

test("THE COUNT ACROSS ANOTHER REF: S3 blessed and read, one World held; an old World's object a reader holds is untouched", async () => {
  const C4 = settle("S3", [{ id: "d/four", at: { x: 4, y: 4 } }]);
  bless(3, C4);
  assert.equal((await worldCanon()).as_of_settlement, "S3");
  assert.deepEqual(await worldSkeletonRaw(), { name: "S3" });
  assert.equal(__heldWorldsForTest(), 1, "three settlement refs read, and more than the live one is held");
  assert.deepEqual(s2Skeleton, { name: "S2" }, "dropping an old World from the cache changed the object a reader still holds");
});

// ── one settlement per World (POS-1833) ──────────────────────────────────────
/** What a World assembled from settlement `name` at commit `c` was given: the skeleton and state that commit holds, and its receipt. */
const coherent = (raw, name, c, marks) => {
  assert.deepEqual(raw.skeleton, { name }, `the skeleton is ${name}'s`);
  assert.deepEqual(raw.worldState.marks.map((m) => m.id), marks, `the state is ${name}'s`);
  assert.deepEqual([raw.sha, raw.blessed?.sha], [c, c], `and the receipt names ${name}'s commit`);
};

test("POS-1833 · A BLESSING WHILE THE ASSEMBLY AWAITS ITS ENGINE: the read in flight is one settlement's state, skeleton and receipt, and so is the next", async () => {
  const C5 = settle("S4", [{ id: "e/five", at: { x: 5, y: 5 } }]);
  bless(4, C5);
  // selected S4 synchronously, a miss, so it waits on the engine: S5 is blessed in that gap
  const inFlight = __worldRawForTest();
  const C6 = settle("S5", [{ id: "f/six", at: { x: 6, y: 6 } }, { id: "g/seven", at: { x: 7, y: 7 } }]);
  bless(5, C6);
  const newer = __worldRawForTest();
  const [old, now] = await Promise.all([inFlight, newer]);
  assert.equal(old.ref, "refs/tags/settlement/S4");
  coherent(old, "S4", C5, ["e/five"]);
  assert.equal(now.ref, "refs/tags/settlement/S5");
  coherent(now, "S5", C6, ["f/six", "g/seven"]);
  coherent(await __worldRawForTest(), "S5", C6, ["f/six", "g/seven"]);
  assert.equal(__heldWorldsForTest(), 1, "and still one World held");
});

test("POS-1833 · THE SELECTED TAG RE-CUT IN THE GAP: the read in flight is still the commit it selected, never the re-cut one's files under its receipt", async () => {
  const C7 = settle("S6", [{ id: "h/eight", at: { x: 8, y: 8 } }]);
  bless(6, C7);
  const inFlight = __worldRawForTest();
  settle("S6 re-cut", [{ id: "i/nine", at: { x: 9, y: 9 } }]);
  bless(6, "refs/heads/main", true);
  coherent(await inFlight, "S6", C7, ["h/eight"]);
  coherent(await __worldRawForTest(), "S6 re-cut", sha("refs/heads/main"), ["i/nine"]);
});

const cp = createRequire(import.meta.url)("node:child_process");
/** The git children `fn` starts synchronously (world-refresher.test.mjs § countingSpawns): world-branches reads through this binding. */
function shows(fn) {
  const orig = cp.execFileSync, seen = [];
  cp.execFileSync = function (file, args, ...rest) { if (args?.includes("show")) seen.push(args.slice(args[0] === "-C" ? 2 : 0).join(" ")); return orig.call(this, file, args, ...rest); };
  syncBuiltinESMExports();
  try { return { value: fn(), seen }; } finally { cp.execFileSync = orig; syncBuiltinESMExports(); }
}

test("POS-1833 · THE SELECTION IS LAZY: finding a World by ref and sha reads neither file; each is read once, at the selected commit, when first asked for", () => {
  const C8 = settle("S7", [{ id: "j/ten", at: { x: 10, y: 10 } }]);
  bless(7, C8);
  const { value: snap, seen } = shows(() => publishedSnapshot(repo));
  assert.deepEqual([snap.ref, snap.sha], ["refs/tags/settlement/S7", C8]);
  assert.deepEqual(seen, [], "selecting the settlement read its state or skeleton");
  const state = shows(() => [snap.state, snap.state]);
  assert.deepEqual(state.seen, [`show ${C8}:WORLD/world-state.json`], "the state is read once, by the commit selected");
  assert.equal(state.value[0], state.value[1]);
  const skeleton = shows(() => snap.skeleton);
  assert.deepEqual([skeleton.seen, skeleton.value], [[`show ${C8}:WORLD/skeleton.json`], { name: "S7" }]);
});
