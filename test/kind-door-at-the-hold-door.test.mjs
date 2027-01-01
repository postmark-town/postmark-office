// kind-door-at-the-hold-door.test.mjs — LOGOS v2 part 2, lane O2: the kind
// door reached through the REAL `world_hold` door (callHoldTool), the flat
// tool's own implementation, with prod's flags (the hold lane flipped, the
// guards on) on a real store, over a throwaway world that holds a published
// Candy Bowl. The office's live collaborators answer: the law snapshot, the
// world's own marks, the reach. Every call here stops at a refusal that only
// the kind door says, and writes nothing — which is the wiring proven: a
// count with no label reaches the kind door, a `label:` reaches #499's.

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
const store = await startStore({ db: "kind_door_at_the_hold_door" });
const skip = store.skip ?? ((!WORLD && NO_WORLD) || false);
const BOWL = "sbx-ana/the-bowl";
const repo = tempDir("o2-hold-door-");
const put = (p, content) => { const f = join(repo, p); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, content); };
const FLAGS = ["WORLD2_PG", "WORLD2_PG_URL", "W2_PEN", "W2_GUARDS", "WORLD_CLONE", "WORLD_SINGLE_LOG", "WORLD_POOL", "TOWN_CLONE"];
const saved = Object.fromEntries(FLAGS.map((k) => [k, process.env[k]]));
let pool;

const SHA = "e".repeat(40);
const cls = (key, data = {}) => ({ number: 300, tag_sha: SHA, newest: 300, kind: "class", key, data: { class: key, ...data } });
const prop = (klass, name, dflt, tier, parent = null) => ({ number: 300, tag_sha: SHA, newest: 300, kind: "property",
  key: `${klass}/${name}`, data: { class: klass, parent, name, tier, default: dflt, id: `the-town/${klass}-${name}` } });
const LAW = [
  cls("postmark-node"), cls("mark", { extends: "postmark-node" }), cls("sited", { extends: "mark" }), cls("thing", { extends: "sited" }),
  cls("consumable", { extends: "thing" }), cls("candy", { extends: "consumable" }), cls("pocket-comet", { extends: "candy" }),
  cls("entity", { extends: "postmark-node" }), cls("resident", { extends: "entity" }), cls("halloween-candy-bowl", { extends: "thing" }),
  prop("postmark-node", "makers", false, "constitution"), prop("thing", "makers", true, "constitution"),
  prop("resident", "holder", true, "constitution"), prop("resident", "capacity", 24, "constitution", "holder"),
  prop("thing", "holder", false, "sovereign"), prop("thing", "capacity", 30, "sovereign", "holder"), prop("thing", "open", true, "sovereign", "holder"),
  prop("thing", "keeps", false, "sovereign", "holder"),
  prop("halloween-candy-bowl", "holder", true, "constitution"),
];

// YOUR OWN THING COMES BACK (POS-1804): sbx-gus's boxes, published beside the Origin where everyone here stands. Every household and
// thing is invented. A resident named in HOMES stands there instead (null: the record places them nowhere).
const CABINET = "sbx-gus/a-cabinet", STRONGBOX = "sbx-gus/a-strongbox";
const boxMark = (id, more = {}) => ({ id, by: "sbx-gus", slug: id.split("/")[1], kind: "sited", class: "thing", holder: true, at: { x: 10, y: 0 }, extent: { w: 2, h: 2 }, ...more });
const HOMES = globalThis.__sbxHomes = {};
const HOUSES = { "sbx-eve-house": ["sbx-eve", "sbx-eve-jr"], "sbx-gus-house": ["sbx-gus", "sbx-gus-jr"], "sbx-ivy-house": ["sbx-ivy", "sbx-ivy-jr"], "sbx-hal-house": ["sbx-hal"] };
let publish;

let callHoldTool, resetLawSnapshot, walk;
if (!skip) {
  mkdirSync(join(repo, "tools"), { recursive: true });
  for (const f of readdirSync(join(WORLD, "tools")).filter((f) => f.endsWith(".mjs") && !f.endsWith(".test.mjs")))
    copyFileSync(join(WORLD, "tools", f), join(repo, "tools", f));
  // the world's own where-is, with the few residents in HOMES stood where a test puts them
  copyFileSync(join(WORLD, "tools", "where-is.mjs"), join(repo, "tools", "where-is-pinned.mjs"));
  put("tools/where-is.mjs", `
import * as pinned from "./where-is-pinned.mjs";
export * from "./where-is-pinned.mjs";
export function whereIs(handle, opts) {
  const homes = globalThis.__sbxHomes ?? {};
  if (!Object.hasOwn(homes, handle)) return pinned.whereIs(handle, opts);
  return homes[handle] ? { ...homes[handle], placed: true, source: "home", mark_id: null } : pinned.NOWHERE;
}
`);
  const root = { id: "the-town/let-there-be-light", by: "the-town", slug: "let-there-be-light", kind: "sited", at: { x: 0, y: 0 }, extent: { w: 10000, h: 10000 } };
  const bowl = { id: BOWL, by: "sbx-ana", slug: "the-bowl", kind: "sited", class: "halloween-candy-bowl", at: { x: 300, y: 300 }, extent: { w: 2, h: 2 } };
  const postcard = { id: "sbx-ana/a-postcard", by: "sbx-ana", slug: "a-postcard",
    kind: "thing", class: "thing", at: { x: 0, y: 0 }, extent: { w: 1, h: 1 } };
  // 424 m from the Origin: since world#265 (POS-740) a resident the record places nowhere else stands
  // at the Origin, so the bowl stands out of reach and the reach is still what answers below
  put("WORLD/marks/let-there-be-light/mark.md", markRecord(root, "Synthetic world frame."));
  put("WORLD/marks/sbx-ana/the-bowl/mark.md", markRecord(bowl, "A bowl of candy by the door."));
  put("WORLD/marks/sbx-ana/a-postcard/mark.md", markRecord(postcard, "A published postcard."));
  // PUBLISH: canon as a settlement leaves it, its maker's word on a box included (`open: false` is how a box is shut). Written onto
  // main whatever is checked out: a draft filed by a test above leaves this clone on its draft branch
  const WHO = ["-c", "user.name=fixture", "-c", "user.email=fixture@test.invalid"];
  const canon = (cabinet = {}, strongbox = {}) => JSON.stringify({ tick: 0, dials: {}, marks: [root, bowl, postcard,
    boxMark(CABINET, cabinet), boxMark(STRONGBOX, { keeps: true, ...strongbox })] });
  publish = (cabinet, strongbox) => {
    const g = (args, input) => execFileSync("git", ["-C", repo, ...WHO, ...args], { encoding: "utf8", input, env: { ...process.env, GIT_INDEX_FILE: join(repo, ".git", "publish-index") } }).trim();
    g(["read-tree", "main"]);
    g(["update-index", "--cacheinfo", `100644,${g(["hash-object", "-w", "--stdin"], canon(cabinet, strongbox))},WORLD/world-state.json`]);
    g(["update-ref", "refs/heads/main", g(["commit-tree", g(["write-tree"]), "-p", "main", "-m", "a settlement"])]);
  };
  put("WORLD/world-state.json", canon());
  copyFileSync(join(WORLD, "WORLD", "skeleton.json"), join(repo, "WORLD", "skeleton.json")); // the town's own: the engine reads its elevation and light
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  execFileSync("git", ["-C", repo, "add", "-A", "WORLD", "tools"]);
  execFileSync("git", ["-C", repo, ...WHO, "commit", "-qm", "synthetic canon"]);
  { const c = await store.connect("world2_owner"); let ord = 0, gh = 9000;
    try { for (const [slug, residents] of Object.entries(HOUSES)) {
      await c.query("INSERT INTO households (slug, ord, name, residents, since, declared_by) VALUES ($1, $2, $1, $3, '2026-08-01', $4)", [slug, ord++, residents, residents[0]]);
      for (const h of residents) await c.query("INSERT INTO household_pins (handle, login, gh_id, pinned) VALUES ($1, $1, $2, '2026-08-01')", [h, gh++]);
    } } finally { await c.end(); } }
  const { default: pg } = await import("pg");
  pool = new pg.Pool({ connectionString: store.url("office_api") });
  // no town clone: a purse is unread, so a set-down's stake terms are asked and its accept is not refused on a balance (POS-766)
  Object.assign(process.env, { TOWN_CLONE: join(repo, "no-town-clone"), WORLD_CLONE: repo, WORLD_SINGLE_LOG: "", WORLD_POOL: "0", WORLD2_PG: "1", WORLD2_PG_URL: store.url("office_api"), W2_PEN: "hold", W2_GUARDS: "1" });
  (await import("../src/world2-pen.mjs")).__setPoolForTest(pool);
  const snap = await import("../src/law-snapshot.mjs");
  resetLawSnapshot = snap.resetLawSnapshot;
  await snap.reloadLawSnapshot({ force: true, query: async (sql) => ({ rows: sql === snap.LAW_REFRESH_SQLS.pin ? [{ newest: 300, pinned: 300 }] : LAW }) });
  // a set-down's ground is the settlement's own walk over the store (POS-625), and it waits when that can't be read (POS-1977): the
  // walk gets this canon and these houses in a store of its own (test/helpers/walk-store.mjs)
  walk = await (await import("./helpers/walk-store.mjs")).walkStore({ db: "kind_door_at_the_hold_door_walk",
    houses: { "sbx-ana": ["sbx-ana"], "sbx-cy": ["sbx-cy"], "sbx-dee": ["sbx-dee"], ...HOUSES }, marks: JSON.parse(canon()).marks });
  ({ callHoldTool } = await import("../src/world-hold.mjs"));
}
after(async () => {
  for (const k of FLAGS) { if (saved[k] == null) delete process.env[k]; else process.env[k] = saved[k]; }
  resetLawSnapshot?.();
  if (!skip) (await import("../src/world2-pen.mjs")).__setPoolForTest(null);
  await walk?.stop();
  if (pool) await pool.end(); await store.stop();
});
const KEY = { household: "sbx-cy", handles: new Set(["sbx-cy"]) };
const units = async () => { const c = await store.connect("world2_owner"); try { return (await c.query("SELECT count(*)::int AS n FROM acts WHERE action LIKE 'units:%'")).rows[0].n; } finally { await c.end(); } };

test("world_hold { kind, count, to: <the published bowl> } reaches the kind door: the bowl is read from the world and the law, and the reach answers", { skip }, async () => {
  await assert.rejects(callHoldTool("world_hold", { kind: "pocket-comet", count: 2, to: BOWL }, KEY), (e) => {
    assert.equal(e.code, 409, `${e.defect} — ${e.hint}`);
    assert.match(e.defect, /you are not standing where sbx-ana\/the-bowl stands/, "past the holder law, at the reach: the resident stands at the Origin, 424 m off");
    return true;
  });
  assert.equal(await units(), 0, "nothing written");
});

test("world_hold { from: <a draft> } and { act: refill, thing: <a draft> } are the kind door's refusals: a holder not on the world is reached by nothing (WLD-138 F3: never 'a draft holds nothing yet', which a full holder set down is not)", { skip }, async () => {
  await assert.rejects(callHoldTool("world_hold", { from: "sbx-cy/a-draft-bowl" }, KEY), (e) => e.code === 404 && /nothing goes in or comes out until it publishes/.test(e.hint) && !/a draft holds nothing yet/.test(e.hint));
  await assert.rejects(callHoldTool("world_hold", { act: "refill", thing: "sbx-cy/a-draft-bowl", kind: "pocket-comet" }, KEY), (e) => e.code === 404);
  await assert.rejects(callHoldTool("world_hold", { from: BOWL, kind: "no-such-kind" }, KEY), (e) => e.code === 409 && /you are not standing where sbx-ana\/the-bowl stands/.test(e.defect));
  assert.equal(await units(), 0);
});

test("world_hold { from, label } still reaches #499's door (dark under #608), never the kind door", { skip }, async () => {
  await assert.rejects(callHoldTool("world_hold", { from: BOWL, label: "test-comets" }, KEY), (e) => !/draft holds nothing yet|holds nothing$/.test(String(e.hint ?? "")) && /chest/.test(`${e.defect} ${e.hint}`));
  assert.equal(await units(), 0);
});

test("POS-766 · a thing made in hand at the real door: world_hold { act: consume, thing } eats it, and a candy is never set down (refused by name, nothing written)", { skip }, async () => {
  const { leaveMarkViaOffice } = await import("../src/world.mjs");
  const comet = "sbx-cy/a-comet-of-mine";
  await leaveMarkViaOffice(repo, { slug: "a-comet-of-mine", body: "A pocket comet I made myself.", kind: "pocket-comet", to: "sbx-cy" }, KEY);
  const acts = async () => { const c = await store.connect("world2_owner"); try { return (await c.query("SELECT action, object FROM acts WHERE object = $1 ORDER BY id", [comet])).rows; } finally { await c.end(); } };
  await assert.rejects(callHoldTool("world_hold", { thing: comet }, KEY, { verb: "drop" }), (e) => {
    assert.equal(e.code, 422, `${e.defect} — ${e.hint}`);
    assert.match(e.defect, /is a pocket-comet, a kind of candy, and candy is not set down on the ground/);
    return true;
  });
  const r = await callHoldTool("world_hold", { act: "consume", thing: comet }, KEY);
  assert.deepEqual([r.did, r.thing], ["consume", comet]);
  assert.deepEqual((await acts()).map((a) => a.action), ["make", "consume"], "no set-down was written");
});

test("POS-766 part 2 · SET DOWN: the maker's house sets a thing made in hand down as its own draft where it stands; the stake's terms come first, the holding ends, and the world lays it in no more", { skip }, async () => {
  const { leaveMarkViaOffice, worldMarkById } = await import("../src/world.mjs");
  const pebble = "sbx-cy/a-pebble";
  await leaveMarkViaOffice(repo, { slug: "a-pebble", body: "A smooth pebble.", to: "sbx-cy" }, KEY);
  const c = await store.connect("world2_owner");
  const q = async (sql, a = []) => (await c.query(sql, a)).rows;
  try {
    // the Origin is the town's ground, not sbx-cy's: the terms first, nothing recorded
    const terms = await callHoldTool("world_hold", { thing: pebble }, KEY, { verb: "drop" });
    assert.deepEqual([terms.recorded, terms.stake], [false, 1], JSON.stringify(terms).slice(0, 300));
    assert.equal((await q("SELECT count(*)::int AS n FROM acts WHERE object = $1 AND action = 'set-down'", [pebble]))[0].n, 0, "nothing recorded before accept");
    const r = await callHoldTool("world_hold", { thing: pebble, accept: true }, KEY, { verb: "drop" });
    assert.equal(r.did, "set-down", JSON.stringify(r).slice(0, 400));
    assert.equal(r.draft, pebble);
    // the stake was asked (commons): its words say whether it landed, never "free"
    assert.match(r.stands_note, r.stake_bounce ? /but the stamp did not land/ : /with your stamp behind it/);
    // the draft is leave-mark's own (this office files it on the git lane: W2_PEN holds hold alone), by its maker, sited where it was set down
    assert.deepEqual([r.leave?.id, r.leave?.kind, r.leave?.at, r.leave?.extent], [pebble, "thing", r.at, { w: 1, h: 1 }], JSON.stringify(r.leave).slice(0, 300));
    assert.equal(r.leave?.branch, "draft/sbx-cy");
    const hold = await q("SELECT action, payload FROM acts WHERE object = $1 AND class = 'holding' ORDER BY id", [pebble]);
    assert.deepEqual(hold.map((a) => a.action), ["make", "set-down"]);
    assert.equal(hold[1].payload.policy, "detach");
    assert.equal((await worldMarkById(pebble)).mark, null, "set down: the overlay lets it go, and its draft is its maker's own");
    // (P2-d, "a holder is set down empty", gave way on WLD-138: a full holder is set down in the tests below)
    // P2-a: another house holding it is told what it can do, and nothing is written
    await leaveMarkViaOffice(repo, { slug: "a-gift-for-dee", body: "A paper boat.", to: "sbx-cy" }, KEY);
    await callHoldTool("world_hold", { thing: "sbx-cy/a-gift-for-dee", to: "sbx-dee" }, KEY);
    const DEE = { household: "sbx-dee", handles: new Set(["sbx-dee"]) };
    const gift = "sbx-cy/a-gift-for-dee";
    const giftActs = () => q("SELECT * FROM acts WHERE object = $1 ORDER BY id", [gift]);
    const before = await giftActs();
    const draftRefs = () => execFileSync("git", ["-C", repo, "for-each-ref", "refs/heads/draft"], { encoding: "utf8" });
    const draftsBefore = draftRefs();
    for (const args of [{ thing: gift }, { thing: gift, accept: true }]) {
      await assert.rejects(callHoldTool("world_hold", args, DEE, { verb: "drop" }), (e) => {
        assert.equal(e.code, 403, `${e.defect} — ${e.hint}`);
        assert.match(e.hint, /Give it back to its maker's house to set down, or keep, give or eat it/);
        return true;
      });
      assert.deepEqual(await giftActs(), before, "the refusal writes no act for the gift");
      assert.equal(draftRefs(), draftsBefore, "the refusal writes no draft");
      assert.equal((await worldMarkById(gift)).mark?.held_by, "sbx-dee");
    }
  } finally { await c.end(); }
});

test("#5000: a published thing can be set down by a holder outside the maker's house", { skip }, async () => {
  const thing = "sbx-ana/a-postcard";
  const taken = await callHoldTool("world_hold", { thing }, KEY, { verb: "take" });
  assert.equal(taken.did, "take");
  const terms = await callHoldTool("world_hold", { thing }, KEY, { verb: "drop" });
  assert.deepEqual([terms.recorded, terms.stake], [false, 1]);
  const dropped = await callHoldTool("world_hold", { thing, accept: true }, KEY, { verb: "drop" });
  assert.equal(dropped.did, "drop");
});

test("POS-766 · a thing made in hand changes hands like any held thing: given to another resident at the real door, it is theirs to hold", { skip }, async () => {
  const { leaveMarkViaOffice, worldMarkById } = await import("../src/world.mjs");
  const gift = "sbx-cy/a-gift";
  await leaveMarkViaOffice(repo, { slug: "a-gift", body: "A paper star, folded small.", to: "sbx-cy" }, KEY);
  const r = await callHoldTool("world_hold", { thing: gift, to: "sbx-dee" }, KEY);
  assert.equal(r.did, "give", JSON.stringify(r).slice(0, 300));
  assert.equal((await worldMarkById(gift)).mark?.held_by, "sbx-dee");
});

test("a closed box given away at the real door: from the give itself, the one it was given to puts in and takes out, and its maker is refused, nothing written", { skip }, async () => {
  const { leaveMarkViaOffice } = await import("../src/world.mjs");
  const DEE = { household: "sbx-dee", handles: new Set(["sbx-dee"]) };
  const box = "sbx-cy/a-closed-box", note = "sbx-dee/a-note-of-dees", ribbon = "sbx-cy/a-ribbon";
  await leaveMarkViaOffice(repo, { slug: "a-closed-box", body: "A small box with a latch.", holder: true, open: false, to: "sbx-cy" }, KEY);
  await leaveMarkViaOffice(repo, { slug: "a-ribbon", body: "A blue ribbon.", to: "sbx-cy" }, KEY);
  await leaveMarkViaOffice(repo, { slug: "a-note-of-dees", body: "A folded note.", to: "sbx-dee" }, DEE);
  const c = await store.connect("world2_owner");
  const rows = async () => (await c.query("SELECT count(*)::int AS n FROM acts WHERE object = ANY($1)", [[box, note, ribbon]])).rows[0].n;
  const shut = (e) => { assert.equal(e.code, 403, `${e.defect} · ${e.hint}`); assert.match(e.defect, /not open to other households/); return true; };
  try {
    // still its maker's: dee, beside cy, is kept out
    await assert.rejects(callHoldTool("world_hold", { thing: note, to: box }, DEE), shut);
    // the give, and nothing else: no settlement, no printed owner
    assert.equal((await callHoldTool("world_hold", { thing: box, to: "sbx-dee" }, KEY)).did, "give");
    const before = await rows();
    await assert.rejects(callHoldTool("world_hold", { thing: ribbon, to: box }, KEY), shut);
    assert.equal(await rows(), before, "the maker's refusal wrote nothing");
    const put = await callHoldTool("world_hold", { thing: note, to: box }, DEE);
    assert.deepEqual([put.did, put.to], ["give", box], JSON.stringify(put).slice(0, 300));
    const out = await callHoldTool("world_hold", { thing: note, from: box }, DEE);
    assert.deepEqual([out.did, out.holder], ["take", "sbx-dee"], JSON.stringify(out).slice(0, 300));
  } finally { await c.end(); }
});

test("POS-766 · leave-mark { slug, body, kind, to: yourself } at the flat tool: one make act in the store, the thing in the one world, investigate says published by its holder, its name taken for good, eaten by consume { thing }", { skip }, async () => {
  const { leaveMarkViaOffice, worldMarkById, worldInvestigate } = await import("../src/world.mjs");
  const { callKinds } = await import("../src/world-kinds.mjs");
  const { liveUnitDeps } = await import("../src/world-units.mjs");
  const id = "sbx-cy/my-comet";
  const r = await leaveMarkViaOffice(repo, { slug: "my-comet", body: "A comet of my own, still warm.", kind: "pocket-comet", to: "sbx-cy" }, KEY);
  assert.deepEqual([r.did, r.made, r.kind, r.live, r.stamps], ["make", id, "pocket-comet", true, 0]);
  const c = await store.connect("world2_owner");
  let made;
  try { made = (await c.query("SELECT action, object, class, actor, payload FROM acts WHERE object = $1 ORDER BY id", [id])).rows; } finally { await c.end(); }
  assert.deepEqual(made.map((a) => [a.action, a.object, a.class, a.actor]), [["make", id, "holding", "sbx-cy"]]);
  assert.equal(made[0].payload.made.body, "A comet of my own, still warm.");
  // the one world lays it in, held and unplaced, from the store alone
  const m = (await worldMarkById(id)).mark;
  assert.equal(m?.held_by, "sbx-cy");
  assert.equal(m?.at, undefined);
  // investigate reads it as the resident would: published by its holder, never draft or never-was
  const look = await worldInvestigate({ mark: id }, KEY);
  assert.equal(look.receipt?.status, "published", JSON.stringify(look).slice(0, 400));
  assert.equal(look.receipt?.made_in_hand, true);
  assert.match(look.receipt?.says ?? "", /published by its holder .* held by sbx-cy/);
  // its name is taken for good: a second make, and a mark on the ground by that slug, are refused
  await assert.rejects(leaveMarkViaOffice(repo, { slug: "my-comet", body: "Again.", to: "sbx-cy" }, KEY), (e) => e.code === 409);
  await assert.rejects(leaveMarkViaOffice(repo, { slug: "my-comet", body: "On the ground.", kind: "sited", at: { x: 1, y: 1 }, extent: { w: 1, h: 1 } }, KEY),
    (e) => e.code === 409 && /taken for good/.test(e.defect));
  // eaten from hand: the holding ends, and the world no longer holds it
  const eaten = await callKinds("consume", { thing: id }, KEY, "sbx-cy", await liveUnitDeps());
  assert.equal(eaten.thing, id);
  assert.equal((await worldMarkById(id)).mark, null);
});

test("#759 review A · a leave-mark when the made names cannot be read fails CLOSED: 503, nothing written (a made name is never reused by a guess)", { skip }, async () => {
  const { leaveMarkViaOffice } = await import("../src/world.mjs");
  // the hold lane is on the record (W2_PEN hold, guards on), and the made-names read is the one that fails
  const acts = await import("../src/world2-acts.mjs");
  const { MADE_NAMES_SQL } = await import("../src/named-making.mjs");
  acts.__setPoolForTest({ query: (sql, params) => (sql === MADE_NAMES_SQL ? Promise.reject(new Error("the record could not be reached (test)")) : pool.query(sql, params)) });
  try {
    await assert.rejects(leaveMarkViaOffice(repo, { slug: "a-name", body: "On the ground.", kind: "sited", at: { x: 1, y: 1 }, extent: { w: 1, h: 1 } }, KEY), (e) => {
      assert.equal(e.code, 503, String(e.defect));
      assert.match(e.defect, /could not read the hold record, so it cannot tell whether that name was made in hand/);
      return true;
    });
    await assert.rejects(leaveMarkViaOffice(repo, { slug: "a-made-name", body: "In hand.", to: "sbx-cy" }, KEY), (e) => e.code === 503);
  } finally { acts.__setPoolForTest(pool); }
});

test("#760 review 3 · a named make when the maker's drafts cannot be read fails CLOSED: 503, nothing made", { skip }, async () => {
  const { leaveMarkViaOffice } = await import("../src/world.mjs");
  const { useGuardReader } = await import("../src/world2-guards.mjs");
  const undo = useGuardReader(async () => { throw new Error("the record could not be reached (test)"); });
  try {
    await assert.rejects(leaveMarkViaOffice(repo, { slug: "while-blind", body: "Made blind.", to: "sbx-cy" }, KEY), (e) => {
      assert.equal(e.code, 503, String(e.defect));
      assert.match(e.defect, /could not read your household's drafts, so it cannot tell whether that name is taken/);
      return true;
    });
  } finally { undo(); }
  const c = await store.connect("world2_owner");
  try { assert.equal((await c.query("SELECT count(*)::int AS n FROM acts WHERE object = 'sbx-cy/while-blind'")).rows[0].n, 0, "nothing made"); } finally { await c.end(); }
});

// WLD-138 (Darko 2026-11-03 00:09 EDT, "Yes, at settlement"): a filled holder is set down WITH what it holds. The
// contents are never copied or re-filed: they stay held by the holder's id, so the record that already says what is
// in the holder is the record that says it afterwards (hold-through's printout is proved on it in
// set-down-full-holder-printout.test.mjs). Nothing here is a real record: sbx-cy, a bag and two slips are invented.
const fullBag = async (leaveMarkViaOffice, bag, slips) => {
  await leaveMarkViaOffice(repo, { slug: bag.split("/")[1], body: "A cloth bag.", holder: true, to: "sbx-cy" }, KEY);
  for (const s of slips) await leaveMarkViaOffice(repo, { slug: s.split("/")[1], body: "A slip of paper.", to: bag }, KEY);
};

test("WLD-138 · SET DOWN FULL: the door permits a full holder, asks the stake first, and writes ONE set-down act: its contents are neither moved, copied nor freed", { skip }, async () => {
  const { leaveMarkViaOffice, worldMarkById } = await import("../src/world.mjs");
  const bag = "sbx-cy/a-full-bag", s1 = "sbx-cy/a-slip-one", s2 = "sbx-cy/a-slip-two";
  await fullBag(leaveMarkViaOffice, bag, [s1, s2]);
  const c = await store.connect("world2_owner");
  const rowsOf = async (ids) => (await c.query("SELECT id::int AS id, action, object, payload FROM acts WHERE class = 'holding' AND object = ANY($1) ORDER BY id", [ids])).rows;
  try {
    const before = await rowsOf([bag, s1, s2]);
    assert.deepEqual(before.map((r) => [r.action, r.object]), [["make", bag], ["make", s1], ["make", s2]]);
    // the terms come first, exactly as for an empty holder: nothing is recorded
    const terms = await callHoldTool("world_hold", { thing: bag }, KEY, { verb: "drop" });
    assert.deepEqual([terms.recorded, terms.stake], [false, 1], JSON.stringify(terms).slice(0, 300));
    assert.deepEqual(await rowsOf([bag, s1, s2]), before, "no act before accept");
    // P2-d gave way: the full holder is set down (the stake bounces in this purse-less fixture; the words say so, as for any set-down)
    const r = await callHoldTool("world_hold", { thing: bag, accept: true }, KEY, { verb: "drop" });
    assert.equal(r.did, "set-down", JSON.stringify(r).slice(0, 400));
    assert.equal(r.draft, bag);
    assert.match(r.stands_note, /publishes at the next settlement|but the stamp did not land|with your stamp behind it/);
    // exactly one new act, the holder's own: both slips' rows are byte-for-byte what they were
    const after = await rowsOf([bag, s1, s2]);
    assert.deepEqual(after.slice(0, 3), before, "the earlier rows are untouched");
    assert.deepEqual(after.slice(3).map((a) => [a.action, a.object, a.payload.holder, a.payload.policy]), [["set-down", bag, null, "detach"]]);
    // PENDING, not live: the holder is its maker's draft until the settlement, and the world lays it in no more ...
    assert.equal((await worldMarkById(bag)).mark, null, "the holder waits for the settlement");
    // ... and its contents are still the holder's contents: held by its id, not loose, not in anyone's hands
    for (const s of [s1, s2]) {
      const m = (await worldMarkById(s)).mark;
      assert.equal(m?.held_by, bag, `${s} stays held by the holder`);
      assert.equal(m?.at, undefined, `${s} is not loose on the ground`);
    }
  } finally { await c.end(); }
});

test("WLD-138 · SET DOWN FULL, ROLLBACK: the set-down act fails, the draft goes back out, the holder stays in hand with every slip in it; the retry then lands without touching a slip", { skip }, async () => {
  const { leaveMarkViaOffice, worldMarkById } = await import("../src/world.mjs");
  const pen = await import("../src/world2-pen.mjs");
  const bag = "sbx-cy/a-rollback-bag", s1 = "sbx-cy/a-rb-slip-one", s2 = "sbx-cy/a-rb-slip-two";
  await fullBag(leaveMarkViaOffice, bag, [s1, s2]);
  const refusing = {
    connect: async () => {
      const c = await pool.connect();
      return new Proxy(c, { get(t, k) {
        if (k === "query") return (text, params) => {
          const sql = String(text?.text ?? text), vals = params ?? text?.values ?? [];
          return /INSERT INTO acts/i.test(sql) && vals.includes("set-down") ? Promise.reject(new Error("the store refused the set-down (test)")) : t.query(text, params);
        };
        const v = t[k]; return typeof v === "function" ? v.bind(t) : v;
      } });
    },
    query: (...a) => pool.query(...a),
  };
  pen.__setPoolForTest(refusing);
  try {
    await assert.rejects(callHoldTool("world_hold", { thing: bag, accept: true }, KEY, { verb: "drop" }), (e) => String(e?.cause?.message ?? "").includes("refused the set-down (test)"));
  } finally { pen.__setPoolForTest(pool); }
  assert.equal((await worldMarkById(bag)).mark?.held_by, "sbx-cy", "still in hand");
  for (const s of [s1, s2]) assert.equal((await worldMarkById(s)).mark?.held_by, bag, `${s} still in the holder`);
  const r = await callHoldTool("world_hold", { thing: bag, accept: true }, KEY, { verb: "drop" });
  assert.equal(r.did, "set-down", JSON.stringify(r).slice(0, 300));
  for (const s of [s1, s2]) assert.equal((await worldMarkById(s)).mark?.held_by, bag, `${s} still in the holder after the retry`);
});

test("WLD-138 · an EMPTY holder is set down exactly as before (the ordinary case), and a holder is no longer asked to be empty", { skip }, async () => {
  const { leaveMarkViaOffice, worldMarkById } = await import("../src/world.mjs");
  const bag = "sbx-cy/an-empty-bag";
  await leaveMarkViaOffice(repo, { slug: "an-empty-bag", body: "A cloth bag.", holder: true, to: "sbx-cy" }, KEY);
  const r = await callHoldTool("world_hold", { thing: bag, accept: true }, KEY, { verb: "drop" });
  assert.equal(r.did, "set-down");
  assert.equal((await worldMarkById(bag)).mark, null);
});

test("#760 review 2 · THE ROLLBACK: the draft is filed, the set-down act fails, and the draft is withdrawn again, so the thing stays in hand and can be set down once the store answers", { skip }, async () => {
  const { leaveMarkViaOffice, worldMarkById } = await import("../src/world.mjs");
  const pen = await import("../src/world2-pen.mjs");
  const id = "sbx-cy/a-shell";
  await leaveMarkViaOffice(repo, { slug: "a-shell", body: "A spiral shell.", to: "sbx-cy" }, KEY);
  // the pen refuses exactly the set-down act; every other write lands
  const refusing = {
    connect: async () => {
      const c = await pool.connect();
      return new Proxy(c, { get(t, k) {
        if (k === "query") return (text, params) => {
          const sql = String(text?.text ?? text), vals = params ?? text?.values ?? [];
          return /INSERT INTO acts/i.test(sql) && vals.includes("set-down") ? Promise.reject(new Error("the store refused the set-down (test)")) : t.query(text, params);
        };
        const v = t[k]; return typeof v === "function" ? v.bind(t) : v;
      } });
    },
    query: (...a) => pool.query(...a),
  };
  pen.__setPoolForTest(refusing);
  try {
    await assert.rejects(callHoldTool("world_hold", { thing: id, accept: true }, KEY, { verb: "drop" }), (e) => String(e?.cause?.message ?? "").includes("refused the set-down (test)"), "the pen refused the set-down act");
  } finally { pen.__setPoolForTest(pool); }
  assert.equal((await worldMarkById(id)).mark?.held_by, "sbx-cy", "still in hand: no set-down act was written");
  // the draft went back out: the same set-down now files its draft afresh (a draft left behind would refuse it by name)
  const r = await callHoldTool("world_hold", { thing: id, accept: true }, KEY, { verb: "drop" });
  assert.equal(r.did, "set-down", JSON.stringify(r).slice(0, 300));
});

// ── YOUR OWN THING COMES BACK OUT (POS-1804) ─────────────────────────────────
//
// Darko, 2026-12-23, of the recommendation "An owner's household can always take its own thing out of a box, unless the box is one
// that keeps what goes in": "8-11 yes". Little Bird's case, through the real door: a resident puts their own thing in a neighbour's
// open box, and the neighbour shuts the box, or picks it up and carries it. LOGOS/classes.md § Maker and owner: "Its OWNER is the one
// with the say, and starts as the maker"; § The reach of a hold: 60 m "is the town's one measure of 'beside'".
//
// Everyone stands at the Origin unless HOMES puts them elsewhere. sbx-eve owns the lamps; sbx-eve-jr is her housemate; sbx-gus owns
// the boxes and carries them; sbx-ivy is given a lamp; sbx-hal is nobody to any of them. Both ways of naming a thing are driven:
// `{ thing, from }` and the bare `{ thing }`.
const as = (h) => ({ household: h, handles: new Set([h]) });
const hold = (who, args) => callHoldTool("world_hold", args, as(who), { verb: args.to ? "give" : "take" });
const ROUTES = [["{ thing, from }", (thing, from) => ({ thing, from })], ["{ thing }", (thing) => ({ thing })]];
/** Everything a refusal must leave alone: every act in the record, and who holds each thing named. */
const recordOf = async (...things) => {
  const { worldMarkById } = await import("../src/world.mjs");
  const c = await store.connect("world2_owner");
  try {
    const acts = (await c.query("SELECT count(*)::int AS n, max(id)::int AS top FROM acts")).rows[0];
    const held = {}; for (const t of things) held[t] = (await worldMarkById(t)).mark?.held_by ?? null;
    return { ...acts, held };
  } finally { await c.end(); }
};
const refusedUnchanged = async (who, args, things, check, note) => {
  const before = await recordOf(...things);
  await assert.rejects(hold(who, args), (e) => { check(e, `${note}: ${e.code} ${e.defect} · ${e.hint}`); return true; }, `${note} is refused`);
  assert.deepEqual(await recordOf(...things), before, `${note}: no act written, nobody holds anything new`);
};
const make = async (who, slug, more = {}) => {
  const { leaveMarkViaOffice } = await import("../src/world.mjs");
  await leaveMarkViaOffice(repo, { slug, body: `${slug.replace(/-/g, " ")}.`, to: who, ...more }, as(who));
  return `${who}/${slug}`;
};
const setDown = async (who, thing) => assert.equal((await callHoldTool("world_hold", { thing, accept: true }, as(who), { verb: "drop" })).did, "drop");
const ownerOf = async (thing) => (await (await import("../src/ownership-read.mjs")).ownerLookup(thing)).owner;
const lastAct = async (thing) => { const c = await store.connect("world2_owner"); try { return (await c.query("SELECT action, actor, payload FROM acts WHERE object = $1 ORDER BY id DESC LIMIT 1", [thing])).rows[0]; } finally { await c.end(); } };
/** The four ways home: each route, by the owner and by their housemate. */
const WAYS = (owner) => ROUTES.flatMap(([route, args]) => [owner, `${owner}-jr`].map((who) => ({ route, args, who })));
const comesBack = async ({ who, args, route }, thing, box, owner) => {
  const r = await hold(who, args(thing, box)).catch((e) => assert.fail(`${who} ${route} from ${box}: ${e.code} ${e.defect} · ${e.hint}`));
  assert.deepEqual([r.did, r.thing, r.from, r.holder], ["take", thing, box, who], `${who} ${route}`);
  const act = await lastAct(thing);
  assert.deepEqual([act.action, act.actor, act.payload.holder, act.payload.previous_holder, act.payload.owns], ["take", who, who, box, undefined], "one take, out of that box, and it passes no title");
  assert.equal(await ownerOf(thing), owner, "whose it is does not move");
};

test("POS-1804 · SHUT: a neighbour shuts the box your thing is in, and you or your housemate take it back out, by { thing, from } and by { thing }", { skip }, async () => {
  const lamps = []; for (const n of [1, 2, 3, 4]) lamps.push(await make("sbx-eve", `a-shut-in-lamp-${n}`));
  const spoon = await make("sbx-gus", "a-spoon-of-his-own");
  for (const l of lamps) await hold("sbx-eve", { thing: l, to: CABINET });
  await hold("sbx-gus", { thing: spoon, to: CABINET });
  publish({ open: false });
  try {
    for (const [i, way] of WAYS("sbx-eve").entries()) await comesBack(way, lamps[i], CABINET, "sbx-eve");
    // it is her own thing she may take, and nothing else in there, by name or by a draw that names nothing
    for (const [args, note] of [[{ thing: spoon, from: CABINET }, "his spoon"], [{ thing: spoon }, "his spoon, bare"], [{ from: CABINET }, "a draw"]])
      await refusedUnchanged("sbx-eve", args, [spoon], (e, m) => { assert.equal(e.code, 403, m); assert.match(e.defect, /not open to other households/, m); }, note);
  } finally { publish(); }
  await hold("sbx-gus", { thing: spoon, from: CABINET });
});

test("POS-1804 · CARRIED: a neighbour picks up the open box your thing is in, or a shut one, and beside them you or your housemate take it back out", { skip }, async () => {
  const pouch = await make("sbx-gus", "a-carried-pouch", { holder: true });
  const lamps = []; for (const n of [1, 2, 3, 4]) lamps.push(await make("sbx-eve", `a-carried-off-lamp-${n}`));
  for (const l of lamps) await hold("sbx-eve", { thing: l, to: pouch });
  for (const [i, way] of WAYS("sbx-eve").entries()) await comesBack(way, lamps[i], pouch, "sbx-eve");
  // shut AND carried: the published cabinet, shut, then taken up by its owner
  for (const l of lamps.slice(0, 2)) await hold(l === lamps[0] ? "sbx-eve" : "sbx-eve-jr", { thing: l, to: CABINET });
  publish({ open: false });
  try {
    await hold("sbx-gus", { thing: CABINET });
    await comesBack(WAYS("sbx-eve")[0], lamps[0], CABINET, "sbx-eve");
    await comesBack(WAYS("sbx-eve")[3], lamps[1], CABINET, "sbx-eve");
  } finally { publish(); }
  await setDown("sbx-gus", CABINET);
  // a draw out of a carried box is still its carrier's to give, whatever is in it
  await hold("sbx-eve", { thing: lamps[0], to: pouch });
  await refusedUnchanged("sbx-eve", { from: pouch }, [lamps[0]], (e, m) => { assert.equal(e.code, 409, m); assert.match(e.defect, /is in sbx-gus's hands/, m); }, "a draw");
});

test("POS-1804 · WHOSE IT IS NOW: a thing given away comes back to the household it was given to; its maker's household and a stranger are refused, nothing written", { skip }, async () => {
  const pouch = await make("sbx-gus", "a-second-pouch", { holder: true });
  const given = []; for (const n of [1, 2, 3, 4]) given.push(await make("sbx-eve", `a-given-lamp-${n}`));
  for (const [i, l] of given.entries()) { await hold("sbx-eve", { thing: l, to: "sbx-ivy" }); await hold("sbx-ivy", { thing: l, to: i < 2 ? CABINET : pouch }); }
  publish({ open: false });
  try {
    for (const l of given) {
      const box = l === given[0] || l === given[1] ? CABINET : pouch;
      assert.equal(await ownerOf(l), "sbx-ivy");
      for (const who of ["sbx-eve", "sbx-eve-jr", "sbx-hal"]) for (const [route, args] of ROUTES)
        await refusedUnchanged(who, args(l, box), given, (e, m) => { assert.equal(e.code, box === CABINET ? 403 : 409, m); assert.match(e.defect, box === CABINET ? /not open to other households/ : /is in sbx-gus's hands/, m); }, `${who} ${route} from ${box}`);
    }
    const ways = WAYS("sbx-ivy");
    await comesBack(ways[0], given[0], CABINET, "sbx-ivy"); await comesBack(ways[3], given[1], CABINET, "sbx-ivy");
    await comesBack(ways[1], given[2], pouch, "sbx-ivy"); await comesBack(ways[2], given[3], pouch, "sbx-ivy");
  } finally { publish(); }
});

test("POS-1804 · THE ORDINARY TAKES ARE AS THEY WERE: out of an open box on the ground anyone's take passes title and the owner's own passes none; at a carried one a stranger is still sent to its carrier", { skip }, async () => {
  const lamps = []; for (const n of [1, 2, 3]) lamps.push(await make("sbx-eve", `a-lamp-let-go-${n}`));
  for (const l of lamps.slice(0, 2)) await hold("sbx-eve", { thing: l, to: CABINET });
  const taken = await hold("sbx-hal", { thing: lamps[0] });
  assert.deepEqual([taken.did, taken.from, taken.holder], ["take", CABINET, "sbx-hal"]);
  assert.equal((await lastAct(lamps[0])).payload.owns, true, "the candy bowl's way: whoever takes it out owns it");
  assert.equal(await ownerOf(lamps[0]), "sbx-hal");
  await comesBack(WAYS("sbx-eve")[0], lamps[1], CABINET, "sbx-eve");
  const pouch = await make("sbx-gus", "an-ordinary-pouch", { holder: true });
  await hold("sbx-eve", { thing: lamps[2], to: pouch });
  for (const [route, args] of ROUTES) await refusedUnchanged("sbx-hal", args(lamps[2], pouch), [lamps[2]], (e, m) => { assert.equal(e.code, 409, m); assert.match(e.hint, /a holder someone carries is theirs to give from; ask them/, m); }, `a stranger ${route}`);
});

test("POS-1804 · THE REACH THAT EXISTS: a carrier 500 m off, a carrier the record places nowhere, and a shut box you are not beside are refused, nothing written; the same take lands once they are beside you", { skip }, async () => {
  const lamp = await make("sbx-eve", "a-far-lamp");
  await hold("sbx-eve", { thing: lamp, to: CABINET });
  await hold("sbx-gus", { thing: CABINET }); // eve still stands where the cabinet was made: that place is not where it is now
  try {
    const kind = (e, m) => { assert.match(`${e.defect} ${e.hint}`, /is yours, so you can take it back/, m); assert.match(e.hint, /you need nobody's word/, m); assert.match(e.hint, /Nothing was changed\.$/, m); assert.doesNotMatch(`${e.defect} ${e.hint}`, /ask them|a give is|hand it over|give it into a holder/, m); };
    for (const open of [undefined, false]) {
      publish(open === false ? { open } : {});
      for (const [route, args] of ROUTES) {
        HOMES["sbx-gus"] = { x: 500, y: 0 };
        await refusedUnchanged("sbx-eve", args(lamp, CABINET), [lamp, CABINET], (e, m) => { assert.equal(e.code, 409, m); assert.match(e.defect, /^sbx-gus is carrying sbx-gus\/a-cabinet, 500 m E of you; walk 440 m E to be within 60 m of them$/, m); kind(e, m); }, `far ${route}`);
        HOMES["sbx-gus"] = null;
        await refusedUnchanged("sbx-eve", args(lamp, CABINET), [lamp, CABINET], (e, m) => { assert.equal(e.code, 409, m); assert.match(e.defect, /the record does not place sbx-gus anywhere/, m); kind(e, m); }, `unplaced ${route}`);
        HOMES["sbx-gus"] = { x: 0, y: 0 }; HOMES["sbx-eve"] = null;
        await refusedUnchanged("sbx-eve", args(lamp, CABINET), [lamp, CABINET], (e, m) => { assert.equal(e.code, 409, m); assert.match(e.defect, /the record does not place you anywhere/, m); kind(e, m); }, `yourself unplaced ${route}`);
        delete HOMES["sbx-eve"];
      }
    }
    HOMES["sbx-gus"] = { x: 60, y: 0 }; // 60 m is within a give's reach, and 61 is not
    HOMES["sbx-eve"] = { x: -1, y: 0 };
    await refusedUnchanged("sbx-eve", { thing: lamp }, [lamp, CABINET], (e, m) => assert.match(e.defect, /61 m E of you; walk 1 m E/, m), "61 m");
    HOMES["sbx-eve"] = { x: 0, y: 0 };
    await comesBack(WAYS("sbx-eve")[2], lamp, CABINET, "sbx-eve");
  } finally { for (const h of Object.keys(HOMES)) delete HOMES[h]; publish(); }
  await setDown("sbx-gus", CABINET);
  // a shut box standing on the ground keeps the reach it had: beside it, not from 500 m
  publish({}, { keeps: false });
  const lamp2 = await make("sbx-eve", "a-second-far-lamp");
  await hold("sbx-eve", { thing: lamp2, to: STRONGBOX });
  publish({}, { keeps: false, open: false });
  try {
    HOMES["sbx-eve"] = { x: 500, y: 0 };
    for (const [route, args] of ROUTES) await refusedUnchanged("sbx-eve", args(lamp2, STRONGBOX), [lamp2], (e, m) => { assert.equal(e.code, 409, m); assert.match(e.defect, /you are not standing where sbx-gus\/a-strongbox stands/, m); }, `from 500 m ${route}`);
    delete HOMES["sbx-eve"];
    await comesBack(WAYS("sbx-eve")[0], lamp2, STRONGBOX, "sbx-eve");
  } finally { delete HOMES["sbx-eve"]; publish(); }
});

test("POS-1804 · A BOX THAT KEEPS WHAT GOES IN still gives nothing back, to the thing's owner, a housemate, the box's maker or anyone: open, shut, and carried", { skip }, async () => {
  const lamp = await make("sbx-eve", "a-kept-lamp"), coin = await make("sbx-gus", "a-kept-coin");
  await hold("sbx-eve", { thing: lamp, to: STRONGBOX }); await hold("sbx-gus", { thing: coin, to: STRONGBOX });
  const kept = async (state) => {
    for (const [thing, whos] of [[lamp, ["sbx-eve", "sbx-eve-jr", "sbx-gus", "sbx-gus-jr"]], [coin, ["sbx-gus", "sbx-gus-jr"]]]) for (const who of whos) for (const [route, args] of ROUTES)
      await refusedUnchanged(who, args(thing, STRONGBOX), [lamp, coin, STRONGBOX], (e, m) => { assert.equal(e.code, 403, m); assert.equal(e.defect, `${STRONGBOX} keeps what it holds`, m); }, `${state} · ${who} ${route} ${thing}`);
  };
  // the close look agrees with the door: no take, with the box out of view or in it
  const { usableAt } = await import("../src/world-kinds.mjs");
  const { canOn } = await import("../src/usable-verbs.mjs");
  const looks = async (state) => { for (const who of ["sbx-eve", "sbx-eve-jr", "sbx-gus"]) for (const markIds of [[lamp], [lamp, STRONGBOX]])
    assert.deepEqual(canOn(await usableAt({ actor: who, here: { x: 0, y: 0 }, markIds, residents: [{ handle: "sbx-gus", distance_m: 0 }] }), lamp), [], `${state} · ${who} looks at ${markIds.join(" and ")}`); };
  try {
    await kept("open"); await looks("open");
    publish({}, { open: false }); await kept("shut"); await looks("shut");
    // a stranger at a shut box that keeps is not told a thing of theirs would come out
    await refusedUnchanged("sbx-hal", { from: STRONGBOX }, [lamp], (e, m) => { assert.equal(e.code, 403, m); assert.doesNotMatch(e.hint, /by its name/, m); }, "a stranger's draw");
    await hold("sbx-gus", { thing: STRONGBOX }); await kept("shut and carried"); await looks("shut and carried");
    publish(); await kept("carried"); await looks("carried");
  } finally { publish(); }
});

test("POS-1804 · THE READ SAYS SO TOO: looking at your own thing in a shut or a carried box shows its take, by the real hold record; a stranger's look and the thing's former maker's show none", { skip }, async () => {
  const { usableAt } = await import("../src/world-kinds.mjs");
  const { canOn } = await import("../src/usable-verbs.mjs");
  const pouch = await make("sbx-gus", "a-pouch-looked-at", { holder: true });
  const [shutIn, carried, given] = [await make("sbx-eve", "a-lamp-looked-at-1"), await make("sbx-eve", "a-lamp-looked-at-2"), await make("sbx-eve", "a-lamp-looked-at-3")];
  await hold("sbx-eve", { thing: shutIn, to: CABINET }); await hold("sbx-eve", { thing: carried, to: pouch });
  await hold("sbx-eve", { thing: given, to: "sbx-ivy" }); await hold("sbx-ivy", { thing: given, to: pouch });
  publish({ open: false });
  try {
    // the close look hands the matrix the thing looked at; the box is not among the marks in view
    const look = async (who, thing, gus = 0) => { const p = await usableAt({ actor: who, here: { x: 0, y: 0 }, markIds: [thing], residents: [{ handle: "sbx-gus", distance_m: gus }] });
      return [canOn(p, thing), canOn(p, pouch).includes("take")]; };
    for (const who of ["sbx-eve", "sbx-eve-jr"]) for (const thing of [shutIn, carried]) assert.deepEqual(await look(who, thing), [["take"], false], `${who} · ${thing}`);
    assert.deepEqual(await look("sbx-ivy", given), [["take"], false], "whoever it was given to");
    assert.deepEqual(await look("sbx-eve", given), [[], false], "its maker, who gave it away");
    for (const thing of [shutIn, carried]) assert.deepEqual(await look("sbx-hal", thing), [[], false], `a stranger · ${thing}`);
    assert.deepEqual(await look("sbx-eve", carried, 61), [[], false], "its carrier 61 m off");
  } finally { publish(); }
});

test("POS-1804 · A ROOM YOU HAVE NOT ENTERED: your thing in a shut box in a dungeon room, set down there or made there: from outside or from the next room the look shows no take and the door refuses; from inside, both allow it", { skip }, async () => {
  const world = await import("../src/world.mjs");
  const { __setOccupancyForTest } = await import("../src/creature-sight.mjs");
  const { usableAt } = await import("../src/world-kinds.mjs");
  const { canOn } = await import("../src/usable-verbs.mjs");
  const KEEP = "sbx-gus/a-keep", HALL = "sbx-gus/a-hall", CELLAR = "sbx-gus/a-cellar", CHEST = "sbx-gus/a-chest-in-the-hall";
  const m = (id, kind, x, y, w, h, more = {}) => ({ id, by: id.split("/")[0], household: id.split("/")[0], slug: id.split("/")[1], kind, tier: "market", at: { x, y }, extent: { w, h }, body: id, ...more });
  const marks = (open) => [m(KEEP, "dungeon", 2000, 2000, 400, 400), m(HALL, "sited", 2000, 2000, 60, 60), m(CELLAR, "sited", 2150, 2150, 60, 60), m(CHEST, "sited", 2005, 2005, 1, 1, { class: "thing", holder: true, open })];
  const stands = (...stack) => __setOccupancyForTest(() => new Map([["sbx-eve", stack], ["sbx-gus", [KEEP, HALL]]]));
  const here = { x: 2010, y: 2005 };
  const looks = async (thing) => canOn(await usableAt({ actor: "sbx-eve", here, markIds: [thing] }), thing);
  const refused = (e, m) => { assert.equal(e.code, 409, m); assert.equal(e.defect, "you are not standing where " + CHEST + " stands", m); };
  HOMES["sbx-eve"] = here; HOMES["sbx-gus"] = here;
  try {
    for (const made of [true, false]) {
      world.__setWorldForTest({ marks: marks(true) });
      stands(KEEP, HALL);
      const lamp = await make("sbx-eve", "a-lamp-in-the-hall-" + made);
      await hold("sbx-eve", { thing: lamp, to: CHEST });
      if (!made) { await hold("sbx-gus", { thing: CHEST }); await setDown("sbx-gus", CHEST); }
      world.__setWorldForTest({ marks: marks(false) });
      const where = made ? "made there" : "set down there";
      for (const [note, stack] of [["outside", []], ["in the next room", [KEEP, CELLAR]]]) {
        stands(...stack);
        assert.deepEqual(await looks(lamp), [], `${where} · ${note}: the look`);
        for (const [route, args] of ROUTES) await refusedUnchanged("sbx-eve", args(lamp, CHEST), [lamp], refused, `${where} · ${note} ${route}`);
      }
      stands(KEEP, HALL);
      assert.deepEqual(await looks(lamp), ["take"], where + " · in the hall: the look");
      await comesBack(WAYS("sbx-eve")[made ? 0 : 2], lamp, CHEST, "sbx-eve");
    }
  } finally { world.__setWorldForTest(null); __setOccupancyForTest(null); delete HOMES["sbx-eve"]; delete HOMES["sbx-gus"]; }
});

test("POS-1804 · THE SAME ROOM: a box somebody carries in a dungeon room gives your thing back to whoever has entered that room, within 60 m; to anyone who has not, 55 m away or beside it, the door refuses, nothing written, and the look shows no take", { skip }, async () => {
  const world = await import("../src/world.mjs");
  const { __setOccupancyForTest, __setOccupancyReaderForTest, forgetOccupancy } = await import("../src/creature-sight.mjs");
  const { usableAt } = await import("../src/world-kinds.mjs");
  const { canOn } = await import("../src/usable-verbs.mjs");
  const KEEP = "sbx-gus/a-second-keep", HALL = "sbx-gus/a-second-hall", CELLAR = "sbx-gus/a-second-cellar";
  const m = (id, kind, x, y, w, h) => ({ id, by: "sbx-gus", household: "sbx-gus", slug: id.split("/")[1], kind, tier: "market", at: { x, y }, extent: { w, h }, body: id });
  const pouch = await make("sbx-gus", "a-pouch-in-the-hall", { holder: true });
  const lamps = []; for (const n of [1, 2, 3, 4]) lamps.push(await make("sbx-eve", `a-lamp-carried-in-${n}`));
  for (const l of lamps) await hold("sbx-eve", { thing: l, to: pouch });
  world.__setWorldForTest({ marks: [m(KEEP, "dungeon", 3000, 3000, 400, 400), m(HALL, "sited", 3000, 3000, 120, 120), m(CELLAR, "sited", 3150, 3150, 60, 60)] });
  const rooms = (gus, eve) => __setOccupancyForTest(() => new Map([["sbx-gus", gus], ["sbx-eve", eve], ["sbx-eve-jr", eve]]));
  const at = (d) => { HOMES["sbx-gus"] = { x: 3000, y: 3000 }; HOMES["sbx-eve"] = HOMES["sbx-eve-jr"] = { x: 3000 + d, y: 3000 }; };
  const looks = async (who, thing, d) => canOn(await usableAt({ actor: who, here: { x: 3000 + d, y: 3000 }, markIds: [thing], residents: [{ handle: "sbx-gus", distance_m: d }] }), thing);
  const walled = (e, note) => { assert.equal(e.code, 409, note); assert.equal(e.defect, "you and sbx-gus, who is carrying " + pouch + ", are not in the same room", note);
    assert.match(e.hint, /is yours, so you can take it back out .* you need nobody's word\. .*be in the same room as them/, note); assert.match(e.hint, /Nothing was changed\.$/, note); assert.doesNotMatch(e.hint, /ask them/, note); };
  try {
    for (const [note, gus, eve] of [["not entered", [KEEP, HALL], []], ["in the next room", [KEEP, HALL], [KEEP, CELLAR]], ["entered the keep and no room", [KEEP, HALL], [KEEP]], ["he entered the keep alone, she nothing", [KEEP], []], ["she is in, he is out", [], [KEEP, HALL]]])
      for (const d of [55, 2]) { rooms(gus, eve); at(d);
        for (const who of ["sbx-eve", "sbx-eve-jr"]) { for (const [route, args] of ROUTES) await refusedUnchanged(who, args(lamps[0], pouch), [lamps[0], pouch], walled, `${note} · ${d} m · ${who} ${route}`);
          assert.deepEqual(await looks(who, lamps[0], d), [], `${note} · ${d} m · ${who}: the look`); } }
    // who has entered which room can't be read: no take through a wall on a guess
    __setOccupancyForTest(null); __setOccupancyReaderForTest(() => { throw new Error("no answer (test)"); }); forgetOccupancy(); at(2);
    await refusedUnchanged("sbx-eve", { thing: lamps[0] }, [lamps[0]], (e, note) => { assert.equal(e.code, 503, note); assert.match(e.hint, /try again shortly/, note); }, "unread");
    assert.deepEqual(await looks("sbx-eve", lamps[0], 2), [], "unread: the look");
    __setOccupancyReaderForTest(null); forgetOccupancy();
    // the same room: and the 60 m stays
    rooms([KEEP, HALL], [KEEP, HALL]); at(61);
    await refusedUnchanged("sbx-eve", { thing: lamps[0] }, [lamps[0]], (e, note) => assert.match(e.defect, /61 m W of you; walk 1 m W/, note), "61 m, in the hall");
    assert.deepEqual(await looks("sbx-eve", lamps[0], 61), [], "61 m: the look");
    at(55);
    for (const [i, way] of WAYS("sbx-eve").entries()) { assert.deepEqual(await looks(way.who, lamps[i], 55), ["take"], "in the hall, 55 m: the look"); await comesBack(way, lamps[i], pouch, "sbx-eve"); }
  } finally { world.__setWorldForTest(null); __setOccupancyForTest(null); __setOccupancyReaderForTest(null); forgetOccupancy(); for (const h of Object.keys(HOMES)) delete HOMES[h]; }
});

test("POS-1804 · A BOX INSIDE A BOX: the refusal says to take the inner one out first only where the outer one lets you, and otherwise why not; nothing is reached through it", { skip }, async () => {
  const lamp = await make("sbx-eve", "a-lamp-two-deep"), bag = await make("sbx-gus", "an-inner-bag", { holder: true });
  await hold("sbx-eve", { thing: lamp, to: bag });
  await hold("sbx-gus", { thing: bag, to: CABINET });
  const says = async (who, thing, inner, hint, note) => { for (const [route, args] of ROUTES) await refusedUnchanged(who, args(thing, inner), [thing, inner], (e, m) => { assert.equal(e.code, 409, m); assert.equal(e.defect, `${inner} is inside ${e.defect.split(" is inside ")[1]}`, m); assert.match(e.hint, hint, m); assert.match(e.hint, /Nothing was changed\.$/, m); }, `${note} ${route}`); };
  const first = (inner, outer) => new RegExp("^take " + inner + " out of " + outer + " first\\.");
  try {
    await says("sbx-eve", lamp, bag, first(bag, CABINET), "an open cabinet");
    publish({ open: false });
    await says("sbx-eve", lamp, bag, /^sbx-gus\/a-cabinet is not open to other households, so only its owner's household can take sbx-gus\/an-inner-bag out of it, and nothing is reached through it\./, "his shut cabinet");
    publish();
    await hold("sbx-gus", { thing: CABINET });
    await says("sbx-eve", lamp, bag, /^sbx-gus\/a-cabinet is in sbx-gus's hands, and what it holds is theirs to give from/, "a cabinet he carries");
    await setDown("sbx-gus", CABINET);
    // her own bag in his shut cabinet: that take is hers to make, so the refusal still says so, and it is true
    const own = await make("sbx-eve", "a-bag-of-hers", { holder: true }), pin = await make("sbx-eve", "a-pin-in-her-bag");
    await hold("sbx-eve", { thing: pin, to: own }); await hold("sbx-eve", { thing: own, to: CABINET });
    publish({ open: false });
    await says("sbx-eve", pin, own, first(own, CABINET), "her own bag in his shut cabinet");
    await comesBack(WAYS("sbx-eve")[2], own, CABINET, "sbx-eve");
  } finally { publish(); }
});

test("POS-1804 · DECIDED IN THE TURN: a thing given away while your take waits its turn is not taken back on the answer from before the wait", { skip }, async () => {
  const { holdTurn } = await import("../src/world-hold.mjs");
  const units = await import("../src/world-units.mjs");
  const pouch = await make("sbx-gus", "a-third-pouch", { holder: true });
  const lamp = await make("sbx-eve", "a-lamp-in-a-race");
  await hold("sbx-eve", { thing: lamp, to: pouch });
  let open; const gate = new Promise((r) => { open = r; });
  const blocker = holdTurn(() => gate); // a hold already in its turn
  const deps = await units.liveUnitDeps();
  let asked; const reached = new Promise((r) => { asked = r; });
  // the real kind door with the real collaborators; the reach is the last thing it asks before it waits for the turn
  const { callKinds } = await import("../src/world-kinds.mjs");
  const live = deps.reachCarrier ?? deps.reachGive;
  const waiting = callKinds("thing-from-holder", { thing: lamp, from: pouch }, as("sbx-eve"), "sbx-eve",
    { ...deps, [deps.reachCarrier ? "reachCarrier" : "reachGive"]: async (...a) => { const r = await live(...a); asked(); return r; } });
  waiting.catch(() => {});
  await Promise.race([reached, waiting]);
  // while it waits: eve's housemate takes it, gives it to ivy, and ivy puts it back in the same pouch
  const write = async (who, did, holder, previous) => {
    const { attachments } = await deps.readRows();
    return units.writeThingHolding(deps, as(who), who, attachments, { did, thing: lamp, holder, previous, madeBy: "sbx-eve" });
  };
  await write("sbx-eve-jr", "take", "sbx-eve-jr", pouch); await write("sbx-eve-jr", "give", "sbx-ivy", "sbx-eve-jr"); await write("sbx-ivy", "give", pouch, "sbx-ivy");
  assert.equal(await ownerOf(lamp), "sbx-ivy");
  const before = await recordOf(lamp);
  open(); await blocker;
  await assert.rejects(waiting, (e) => { assert.equal(e.code, 409, `${e.defect} · ${e.hint}`); assert.match(e.defect, /is not yours any more/); return true; });
  assert.deepEqual(await recordOf(lamp), before, "nothing written");
  await comesBack(WAYS("sbx-ivy")[2], lamp, pouch, "sbx-ivy");
});
