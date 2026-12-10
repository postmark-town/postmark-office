// pos-1364-door-pickup.test.mjs — the pick-up act refuses to take a door whole (POS-1364).
//
// LAW (LOGOS/classes.md § What an instance writes, 2026-10-16): "a `thing` that says nothing about `portable` is portable" and "a flat field must be
// a declared property": carrying is a thing's property, and `door` is its sibling under `sited` and declares no `portable`. The World's lint agrees
// (mark-lint § carriable: "A record that names a class is held only when that class is a thing"). Darko, POS-1364/b: "Yes, the Office refusal";
// Wright: "the Office's pick-up act refuses to take a door whole, whatever its record says, read by declared class (a door subclass included) and
// naming no id." Until this, the executor read a door's absent `portable` as the thing default (true) and took the door whole; the independent
// POS-1361 review reproduced it through the real executor on base. Little Bird's three doors carry an own `portable: false`, so they were refused.
//
// THE REAL EXECUTOR (callHoldTool, the flat world_hold's own implementation, prod's flags: hold lane flipped, guards on) on a real store over a
// throwaway world, as sited-take.test.mjs drives it. The class law is S211's shape: door beside thing under sited, NO `portable` declared on door
// (a door-class portable property would mask the veto, so none is invented). Every refusal asserts no holding act was written, and the writer is
// shown live by a thing taken from the same spot.
//
//   D1  a door with no `portable` field is refused before any act is written
//   D2  a door SUBCLASS is refused whatever its instance says (portable: true)
//   D3  a door that carries its own `portable: false` (Little Bird's three) is still refused, now by the class first
//   D4  a door that HOLDS (holder, capacity, open) is no more carried than any other: the whole take is refused
//   D5  controls: a thing with `portable` absent is taken; with true is taken; with false keeps its own existing refusal word for word; a classless
//       sited piece keeps the POS-1143 refusal; give of a held thing is untouched
//
// FLIP: remove the door veto in world-hold.mjs § holdAct → D1, D2, D4 go red (the door is taken: a `take` act is written and it is held) and D3's
//       refusal falls back to the old portable:false wording (checked).
//
//   node --import ./test/helpers/sparse-guard.mjs --import ./test/helpers/town-pins-env.mjs --test --test-concurrency=1 test/pos-1364-door-pickup.test.mjs

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { execFileSync } from "node:child_process";
import { NO_WORLD, worldClone } from "./fixture-paths.mjs";
import { startStore } from "./helpers/embedded-store.mjs";
import { markRecord } from "../src/mark-record.mjs";

const WORLD = worldClone();
const store = await startStore({ db: "pos1364_door_pickup" });
const skip = store.skip ?? ((!WORLD && NO_WORLD) || false);
const repo = tempDir("pos1364-door-pickup-");
const put = (p, content) => { const f = join(repo, p); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, content); };
const FLAGS = ["WORLD2_PG", "WORLD2_PG_URL", "W2_PEN", "W2_GUARDS", "WORLD_CLONE", "WORLD_SINGLE_LOG", "WORLD_POOL", "TOWN_CLONE"];
const saved = Object.fromEntries(FLAGS.map((k) => [k, process.env[k]]));
let pool;

const DOOR = "sbx-ana/a-plain-door", GRAND = "sbx-ana/a-grand-door", OWN_FALSE = "sbx-ana/a-pinned-door", HOLDING = "sbx-ana/a-holding-door";
const STOOL = "sbx-ana/a-stool", TRUE_STOOL = "sbx-ana/a-true-stool", WASHSTAND = "sbx-ana/a-washstand", CABINET = "sbx-ana/a-cabinet";
const SHA = "f".repeat(40);
const cls = (key, data = {}) => ({ number: 300, tag_sha: SHA, newest: 300, kind: "class", key, data: { class: key, ...data } });
const prop = (klass, name, dflt, tier, parent = null) => ({ number: 300, tag_sha: SHA, newest: 300, kind: "property",
  key: `${klass}/${name}`, data: { class: klass, parent, name, tier, default: dflt, id: `the-town/${klass}-${name}` } });
const LAW = [
  cls("postmark-node"), cls("mark", { extends: "postmark-node" }), cls("sited", { extends: "mark" }), cls("thing", { extends: "sited" }),
  cls("door", { extends: "sited" }), cls("grand-door", { extends: "door" }),
  cls("entity", { extends: "postmark-node" }), cls("resident", { extends: "entity" }),
  prop("postmark-node", "makers", false, "constitution"), prop("thing", "makers", true, "constitution"),
  prop("resident", "holder", true, "constitution"), prop("resident", "capacity", 24, "constitution", "holder"),
  prop("thing", "holder", false, "sovereign"), prop("thing", "capacity", 30, "sovereign", "holder"), prop("thing", "open", true, "sovereign", "holder"),
  prop("thing", "portable", true, "sovereign"),
  // the door's declared holding (S211); and NO `portable` on door, because S211 declares none
  prop("door", "holder", false, "sovereign"), prop("door", "capacity", 30, "sovereign", "holder"), prop("door", "open", true, "sovereign", "holder"),
];

let callHoldTool, resetLawSnapshot;
if (!skip) {
  mkdirSync(join(repo, "tools"), { recursive: true });
  for (const f of readdirSync(join(WORLD, "tools")).filter((f) => f.endsWith(".mjs") && !f.endsWith(".test.mjs")))
    copyFileSync(join(WORLD, "tools", f), join(repo, "tools", f));
  const root = { id: "the-town/let-there-be-light", by: "the-town", slug: "let-there-be-light", kind: "sited", at: { x: 0, y: 0 }, extent: { w: 10000, h: 10000 } };
  const at = { at: { x: 0, y: 0 }, extent: { w: 1, h: 1 } };
  const mk = (id, over = {}) => ({ id, by: "sbx-ana", slug: id.split("/")[1], kind: "sited", ...at, ...over });
  const marks = [root,
    mk(DOOR, { class: "door" }), mk(GRAND, { class: "grand-door", portable: true }), mk(OWN_FALSE, { class: "door", portable: false }),
    mk(HOLDING, { class: "door", holder: true, capacity: 120, open: true }),
    mk(STOOL, { class: "thing" }), mk(TRUE_STOOL, { class: "thing", portable: true }), mk(WASHSTAND, { class: "thing", portable: false }), mk(CABINET)];
  put("WORLD/marks/let-there-be-light/mark.md", markRecord(root, "Synthetic world frame."));
  for (const m of marks.slice(1)) put(`WORLD/marks/sbx-ana/${m.slug}/mark.md`, markRecord(m, `Synthetic ${m.slug}.`));
  put("WORLD/world-state.json", JSON.stringify({ tick: 0, dials: {}, marks }));
  copyFileSync(join(WORLD, "WORLD", "skeleton.json"), join(repo, "WORLD", "skeleton.json"));
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  execFileSync("git", ["-C", repo, "add", "-A", "WORLD", "tools"]);
  execFileSync("git", ["-C", repo, "-c", "user.name=fixture", "-c", "user.email=fixture@test.invalid", "commit", "-qm", "synthetic canon"]);
  const { default: pg } = await import("pg");
  pool = new pg.Pool({ connectionString: store.url("office_api") });
  Object.assign(process.env, { TOWN_CLONE: join(repo, "no-town-clone"), WORLD_CLONE: repo, WORLD_SINGLE_LOG: "", WORLD_POOL: "0", WORLD2_PG: "1", WORLD2_PG_URL: store.url("office_api"), W2_PEN: "hold", W2_GUARDS: "1" });
  (await import("../src/world2-pen.mjs")).__setPoolForTest(pool);
  const snap = await import("../src/law-snapshot.mjs");
  resetLawSnapshot = snap.resetLawSnapshot;
  await snap.reloadLawSnapshot({ force: true, query: async (sql) => ({ rows: sql === snap.LAW_REFRESH_SQLS.pin ? [{ newest: 300, pinned: 300 }] : LAW }) });
  ({ callHoldTool } = await import("../src/world-hold.mjs"));
}
after(async () => {
  for (const k of FLAGS) { if (saved[k] == null) delete process.env[k]; else process.env[k] = saved[k]; }
  resetLawSnapshot?.();
  if (!skip) (await import("../src/world2-pen.mjs")).__setPoolForTest(null);
  if (pool) await pool.end(); await store.stop();
});
const KEY = { household: "sbx-cy", handles: new Set(["sbx-cy"]) };
const holdActs = async (thing) => {
  const c = await store.connect("world2_owner");
  try { return (await c.query("SELECT action FROM acts WHERE object = $1 AND class = 'holding' ORDER BY id", [thing])).rows.map((r) => r.action); } finally { await c.end(); }
};
const heldBy = async (id) => (await (await import("../src/world.mjs")).worldMarkById(id)).mark?.held_by ?? null;
const refusedAsDoor = (id) => (e) => {
  assert.equal(e.code, 409, `${e.defect} — ${e.hint}`);
  assert.equal(e.defect, `${id} is a door, not a thing`);
  // the pointer a visitor refused at a holding door still needs (the portable:false refusal's own, kept: POS-1364 L1), naming THIS door; no act written
  assert.equal(e.hint, `a door is part of what its maker built, so it stays where it stands: it is not picked up or carried; if it holds things, take from it instead: world { do: "take", args: { from: "${id}" } }. Nothing was recorded.`);
  return true;
};

test("D1 · a door with no portable field is refused before any act is written (the writer is live: a thing is taken from the same spot)", { skip }, async () => {
  assert.deepEqual(await holdActs(DOOR), [], "no act before");
  await assert.rejects(callHoldTool("world_hold", { thing: DOOR }, KEY), refusedAsDoor(DOOR));
  assert.deepEqual(await holdActs(DOOR), [], "nothing was recorded");
  assert.equal(await heldBy(DOOR), null, "it stands where it stood");
  // the control that keeps this honest: reach, freeze and holder let a thing through from the same spot, so the veto is what answered
  const r = await callHoldTool("world_hold", { thing: STOOL }, KEY);
  assert.equal(r.did, "take", JSON.stringify(r).slice(0, 300));
  assert.deepEqual(await holdActs(STOOL), ["take"], "the writer is live");
});

test("D2 · a door SUBCLASS is refused, whatever its instance says (portable: true), by lineage and not by the literal kind", { skip }, async () => {
  await assert.rejects(callHoldTool("world_hold", { thing: GRAND }, KEY), refusedAsDoor(GRAND));
  assert.deepEqual(await holdActs(GRAND), []);
  assert.equal(await heldBy(GRAND), null);
});

test("D3 · a door with its own portable: false (Little Bird's three) is still refused", { skip }, async () => {
  await assert.rejects(callHoldTool("world_hold", { thing: OWN_FALSE }, KEY), refusedAsDoor(OWN_FALSE));
  assert.deepEqual(await holdActs(OWN_FALSE), []);
});

test("D4 · a door that HOLDS (holder, capacity, open) is no more carried than any other: the whole take is refused, no act written", { skip }, async () => {
  await assert.rejects(callHoldTool("world_hold", { thing: HOLDING }, KEY), refusedAsDoor(HOLDING));
  assert.deepEqual(await holdActs(HOLDING), []);
  assert.equal(await heldBy(HOLDING), null);
});

test("D5 · controls: a thing is taken with portable absent or true; false keeps its own refusal word for word; a classless sited piece keeps POS-1143's; a give is untouched", { skip }, async () => {
  const t = await callHoldTool("world_hold", { thing: TRUE_STOOL }, KEY);
  assert.equal(t.did, "take", "portable: true");
  assert.equal(await heldBy(TRUE_STOOL), "sbx-cy");
  if ((await heldBy(STOOL)) == null) assert.equal((await callHoldTool("world_hold", { thing: STOOL }, KEY)).did, "take", "portable absent");
  assert.equal(await heldBy(STOOL), "sbx-cy", "portable absent: taken");
  await assert.rejects(callHoldTool("world_hold", { thing: WASHSTAND }, KEY), (e) => {
    assert.equal(e.code, 409);
    assert.equal(e.defect, `${WASHSTAND} is fixed where it stands`, "the thing's existing wording, byte for byte");
    assert.match(e.hint, /^its maker made it portable: false, so it is not carried;/);
    return true;
  });
  assert.deepEqual(await holdActs(WASHSTAND), []);
  await assert.rejects(callHoldTool("world_hold", { thing: CABINET }, KEY), (e) => e.defect === `${CABINET} is a fixed piece, not a thing`, "the classless veto, unchanged");
  const gave = await callHoldTool("world_hold", { thing: STOOL, to: "sbx-dee" }, KEY);
  assert.equal(gave.did, "give", "a give is a give");
});
