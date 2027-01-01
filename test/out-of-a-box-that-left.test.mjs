// out-of-a-box-that-left.test.mjs — YOUR OWN THING COMES BACK OUT OF A BOX THAT HAS LEFT THE WORLD (CORE-414).
//
// RULED (Darko, 2026-12-29, CORE-414/the-owner-may-always-take-it-back: "recs are good"): the owner may always take their own thing back, from wherever
// they stand, with a line saying where it is; a box set to keep what goes in keeps it only while the box still stands. The law's words are LOGOS/classes.md
// § You can always take your own thing back out of a box (World #654).
//
// The six takes of POS-1923 are A: Kit carries a box that has left the World, with Kit's own spoon and Lu's brooch in it. All six answered 404 before.
// Real doors (`callHoldTool`, `worldApex`, the two my-marks reads), a real store, the store's own retirement (`retireMarks`), a throwaway world,
// invented residents. Kit and Lu stand 3 km apart, so nothing here is in Lu's reach.

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { tempDir } from "./helpers/temp-dir.mjs";
import { NO_TOWN, NO_WORLD, townClone, worldClone } from "./fixture-paths.mjs";
import { startStore } from "./helpers/embedded-store.mjs";
import { markRecord } from "../src/mark-record.mjs";
import { boxLeftAround } from "../src/held.mjs";

// ── the walk outward, pure ─────────────────────────────────────────────────

test("the walk outward: the first box that left or is no longer a holder opens it, at any depth; one that stands and keeps stops it; hands are no box", () => {
  const way = (...holders) => new Map(["t", ...holders].slice(0, -1).map((id, i) => [i ? id : "k/t", { policy: "cascade", entity: holders[i] }]));
  const ask = (holders, states) => boxLeftAround("k/t", way(...holders), (b) => states[b] ?? null)?.left ?? null;
  for (const [what, holders, states, left] of [
    ["the box itself", ["a/1", "kit"], { "a/1": "left" }, "a/1"],
    ["no longer a holder", ["a/1"], { "a/1": "no holder" }, "a/1"],
    ["one further out", ["a/1", "a/2", "kit"], { "a/1": "stands", "a/2": "left" }, "a/2"],
    ["three deep", ["a/1", "a/2", "a/3"], { "a/1": "stands", "a/2": "stands", "a/3": "left" }, "a/3"],
    ["three deep, the middle one keeps", ["a/1", "a/2", "a/3"], { "a/1": "stands", "a/2": "keeps", "a/3": "left" }, null],
    ["three deep, the inner one keeps", ["a/1", "a/2", "a/3"], { "a/1": "keeps", "a/2": "stands", "a/3": "left" }, null],
    ["the inner one left, inside one that keeps", ["a/1", "a/2"], { "a/1": "left", "a/2": "keeps" }, "a/1"],
    ["all stand", ["a/1", "a/2", "kit"], { "a/1": "stands", "a/2": "stands" }, null],
    ["a resident's hands", ["kit"], { kit: "left" }, null],
    ["a box the World never had", ["a/1"], {}, null],
    ["a ring", ["a/1", "a/2", "a/1"], { "a/1": "stands", "a/2": "stands" }, null],
  ]) assert.equal(ask(holders, states), left, what);
});

// ── the real doors ─────────────────────────────────────────────────────────

const WORLD = worldClone(), TOWN = townClone(); // the town's: the my-marks reads derive the stakes from it
const store = await startStore({ db: "out_of_a_box_that_left" });
const skip = store.skip ?? ((!WORLD && NO_WORLD) || (!TOWN && NO_TOWN) || false);
const repo = tempDir("box-left-");
const put = (p, content) => { const f = join(repo, p); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, content); };
const git = (...a) => execFileSync("git", ["-C", repo, "-c", "user.name=fixture", "-c", "user.email=fixture@test.invalid", ...a]);
const FLAGS = ["WORLD2_PG", "WORLD2_PG_URL", "WORLD2_STANCE_URL", "W2_PEN", "W2_GUARDS", "WORLD_CLONE", "WORLD_SINGLE_LOG", "WORLD_POOL", "TOWN_CLONE", "WORLD_APEX", "WORLD2_CANDLE", "WORLD2_SERVE"];
const saved = Object.fromEntries(FLAGS.map((k) => [k, process.env[k]]));
const SHA = "e".repeat(40);
const cls = (key, data = {}) => ({ number: 300, tag_sha: SHA, newest: 300, kind: "class", key, data: { class: key, ...data } });
const prop = (klass, name, dflt, tier, parent = null) => ({ number: 300, tag_sha: SHA, newest: 300, kind: "property",
  key: `${klass}/${name}`, data: { class: klass, parent, name, tier, default: dflt, id: `the-town/${klass}-${name}` } });
const LAW = [
  cls("postmark-node"), cls("mark", { extends: "postmark-node" }), cls("sited", { extends: "mark" }), cls("thing", { extends: "sited" }),
  cls("consumable", { extends: "thing" }), cls("candy", { extends: "consumable" }), cls("pocket-comet", { extends: "candy" }),
  cls("entity", { extends: "postmark-node" }), cls("resident", { extends: "entity" }),
  prop("postmark-node", "makers", false, "constitution"), prop("thing", "makers", true, "constitution"),
  prop("resident", "holder", true, "constitution"), prop("resident", "capacity", 24, "constitution", "holder"),
  prop("thing", "holder", false, "sovereign"), prop("thing", "capacity", 30, "sovereign", "holder"),
  prop("thing", "open", true, "sovereign", "holder"), prop("thing", "keeps", false, "sovereign", "holder"), prop("thing", "portable", true, "sovereign"),
];

const KIT = { household: "sbx-kit", handles: new Set(["sbx-kit"]) }, LU = { household: "sbx-lu", handles: new Set(["sbx-lu"]) };
const LUZ = { household: "sbx-lu", handles: new Set(["sbx-luz"]) }, MO = { household: "sbx-mo", handles: new Set(["sbx-mo"]) }; // luz is lu's housemate; mo is nobody to them
/** The boxes, by what each is for. All are open holders of Kit's unless it says otherwise. */
const BOXES = { carried: {}, put_down: {}, keeps: { keeps: true }, shut: { open: false }, gift: {}, outer: {}, middle: {}, inner: {}, outer_k: {}, middle_k: { keeps: true }, inner_k: {}, gone_in: {}, keeper: { keeps: true }, unmade: {}, back: { keeps: true }, anew: {}, hands: {}, empty: {}, late: {}, late_in: {} };
const box = (n) => `sbx-kit/${n.replace(/_/g, "-")}`;
const BY = globalThis.__sbxPlaces = { "sbx-kit": { x: 1010, y: 10 }, "sbx-mo": { x: 1011, y: 11 }, "sbx-lu": { x: 4010, y: 10 }, "sbx-luz": { x: 4010, y: 11 } };
const at = BY["sbx-kit"], extent = { w: 2, h: 2 };
const markOf = (id, more = {}) => ({ id, by: id.split("/")[0], slug: id.split("/")[1], kind: "sited", class: "thing", at, extent, ...more });
const root = { id: "the-town/let-there-be-light", by: "the-town", slug: "let-there-be-light", kind: "sited", at: { x: 0, y: 0 }, extent: { w: 10000, h: 10000 } };
const ROPE = "sbx-lu/a-rope"; // Lu's own, lying on the ground by Kit's
// Kit's own ground, so that a set-down of his asks no stamp
const YARD = { id: "sbx-kit/yard", by: "sbx-kit", slug: "yard", kind: "parcel", at, extent: { w: 40, h: 40 } };
const marks = [root, YARD, markOf(ROPE), ...Object.entries(BOXES).map(([n, more]) => markOf(box(n), { holder: true, capacity: 20, ...more }))];
const houses = { "sbx-kit": ["sbx-kit"], "sbx-lu": ["sbx-lu", "sbx-luz"], "sbx-mo": ["sbx-mo"] };

let pool, walk, hold, world, apex, kinds, resetLawSnapshot, resetWorldGraph;
const owner = async (fn) => { const c = await store.connect("world2_owner"); try { return await fn(c); } finally { await c.end(); } };
/** Canon as a settlement leaves it. */
const canonIs = (change, why) => { const f = join(repo, "WORLD/world-state.json"), s = JSON.parse(readFileSync(f, "utf8"));
  writeFileSync(f, JSON.stringify({ ...s, tick: s.tick + 1, marks: change(s.marks) })); git("add", "-A", "WORLD"); git("commit", "-qm", why); };
if (!skip) {
  mkdirSync(join(repo, "tools"), { recursive: true });
  for (const f of readdirSync(join(WORLD, "tools")).filter((f) => f.endsWith(".mjs") && !f.endsWith(".test.mjs"))) copyFileSync(join(WORLD, "tools", f), join(repo, "tools", f));
  put("tools/where-is.mjs", `
export const NOWHERE = Object.freeze({ x: null, y: null, placed: false, source: null, mark_id: null });
export const QUAY_MARK_ID = "the-town/the-quay";
export function homeOf(handle) { const h = globalThis.__sbxPlaces[handle]; return h ? { ...h, mark_id: handle + "/home", placed: true, source: "home", parcel: { id: handle + "/home", at: { x: h.x, y: h.y }, extent: { w: 1, h: 1 } } } : NOWHERE; }
export function whereIs(handle) { const h = homeOf(handle); return h.placed ? { ...h, position: null } : NOWHERE; }
export function publicResidents() { return []; }
export function porchOf() { return null; }
export function householdOf() { return null; }
export function parcelsFor() { return []; }
export function parcelFor() { return null; }
export function sourceLabel() { return "home"; }
`);
  for (const m of marks) put(`WORLD/marks/${m.id === root.id ? m.slug : m.id}/mark.md`, markRecord(m, m.id === root.id ? "Synthetic world frame." : `${m.slug}, of pine.`));
  put("WORLD/world-state.json", JSON.stringify({ tick: 0, dials: {}, marks }));
  copyFileSync(join(WORLD, "WORLD", "skeleton.json"), join(repo, "WORLD", "skeleton.json"));
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  git("add", "-A", "WORLD", "tools"); git("commit", "-qm", "synthetic canon");
  const { default: pg } = await import("pg");
  pool = new pg.Pool({ connectionString: store.url("office_api") });
  Object.assign(process.env, { TOWN_CLONE: TOWN, WORLD_CLONE: repo, WORLD_SINGLE_LOG: "1", WORLD_POOL: "0", WORLD2_STANCE_URL: store.url("stance_reader"),
    WORLD2_PG: "1", WORLD2_PG_URL: store.url("office_api"), W2_PEN: "hold,stance", W2_GUARDS: "1", WORLD_APEX: "1", WORLD2_CANDLE: "1", WORLD2_SERVE: "1" });
  await owner(async (c) => {
    await c.query("INSERT INTO windows (id, opens_at, closes_at, status) VALUES (299, now() - interval '13 hours', now() - interval '1 hour', 'closed'), (300, now() - interval '1 hour', now() + interval '11 hours', 'open')");
    let ord = 0, gh = 900;
    for (const [slug, residents] of Object.entries(houses)) { const id = gh++;
      await c.query("INSERT INTO households (slug, ord, name, residents, since, declared_by) VALUES ($1, $2, $1, $3, '2026-08-01', $4)", [slug, ord++, residents, residents[0]]);
      for (const h of residents) await c.query("INSERT INTO household_pins (handle, login, gh_id, pinned) VALUES ($1, $2, $3, '2026-08-01')", [h, slug, id]); }
    for (const m of marks.slice(2))
      await c.query(`INSERT INTO marks (id, slug, kind, owner, household, body, geometry, bbox, status, locked_window, data)
                     VALUES ($1, $2, 'thing', $3, $4, $5, $6, '((1011,11),(1009,9))'::box, 'standing', 299, '{}')`, [randomUUID(), m.id, m.by, `hh:${m.by}`, `${m.slug}, of pine.`, JSON.stringify({ at, extent })]);
  });
  (await import("../src/world2-pen.mjs")).__setPoolForTest(pool);
  const snap = await import("../src/law-snapshot.mjs");
  resetLawSnapshot = snap.resetLawSnapshot;
  await snap.reloadLawSnapshot({ force: true, query: async (sql) => ({ rows: sql === snap.LAW_REFRESH_SQLS.pin ? [{ newest: 300, pinned: 300 }] : LAW }) });
  const graph = await import("../src/world-graph-snapshot.mjs");
  resetWorldGraph = graph.resetWorldGraph;
  const n = (id, props) => ({ id, kind: "mark", subkind: "sited", tier: "constitution", by: "the-town", at_x: 0, at_y: 0, extent_w: 100000, extent_h: 100000, props: JSON.stringify(props) });
  graph.publishWorldGraphForTest({ meta: [{ key: "hydration_status", value: "OK" }, { key: "as_of_world", value: "boxleft" }],
    nodes: [n("the-town/let-there-be-light", { slug: "let-there-be-light", body: "Let there be light.", path: "WORLD/marks/let-there-be-light/mark.md" }),
      n("the-town/resident", { slug: "resident", class: "resident", class_version: 1, ambient: true, body: "A household's living voice.",
        actions: ["leave-mark", "take", "give", "drop", "consume"].map((action) => ({ action, residue: `the-town/${action}` })),
        path: "WORLD/marks/let-there-be-light/the-town-centre/the-keeping-works/resident/mark.md" })],
    edges: [], events: [], geometryVersions: [], lintFindings: [] }, { label: "box-left" });
  walk = await (await import("./helpers/walk-store.mjs")).walkStore({ db: "out_of_a_box_that_left_walk", houses, marks });
  [hold, world, apex, kinds] = await Promise.all([import("../src/world-hold.mjs"), import("../src/world.mjs"), import("../src/world-apex.mjs"), import("../src/world-kinds.mjs")]);
  const { sealSnapshot } = await import("../world2/tools/world-snapshot-seal.mjs");
  await owner((c) => sealSnapshot((sql, p) => c.query(sql, p), { windowId: 299, held: null }));
  await owner((c) => c.query("INSERT INTO settlements (number, tag_sha, published_at, window_id, blessed_at) VALUES (1, $1, now(), 299, now())", ["c".repeat(40)]));
}
after(async () => {
  for (const k of FLAGS) { if (saved[k] == null) delete process.env[k]; else process.env[k] = saved[k]; }
  resetLawSnapshot?.(); resetWorldGraph?.();
  if (!skip) (await import("../src/world2-pen.mjs")).__setPoolForTest(null);
  if (pool) await pool.end();
  await store.stop(); await walk?.stop();
});

const act = (verb, args, k) => hold.callHoldTool("world_hold", args, k, { verb });
const who = (k) => [...k.handles][0];
/** One named thing, made by this resident into their own hands and put where it is asked to go. */
const make = async (k, slug, to = null, more = {}) => { const id = `${who(k)}/${slug}`;
  const r = await world.leaveMarkViaOffice(repo, { slug, kind: "thing", body: `${slug}.`, to: who(k), ...more }, k); assert.equal(r.error, undefined, JSON.stringify(r).slice(0, 300));
  if (to) await act("give", { thing: id, to }, k); return id; };
/** Someone stands beside Kit for as long as `fn` takes. */
const beside = async (k, fn) => { const h = who(k), home = BY[h]; BY[h] = { x: at.x + 1, y: at.y }; try { return await fn(); } finally { BY[h] = home; } };
/** Lu makes a thing and puts it into a box of Kit's, then goes home: it is hers, and nobody has taken it. */
const hers = (slug, to) => beside(LU, () => make(LU, slug, to));
const leave = async (ids, cause = "settlement-unpublish") => {
  canonIs((ms) => ms.filter((m) => !ids.includes(m.id)), `${ids.join(", ")} leave the World`);
  const { retireMarks } = await import("../world2/tools/materialize.mjs");
  const r = await owner((c) => retireMarks((sql, p) => c.query(sql, p), { slugs: ids, windowId: 300, cause }));
  assert.equal(r.retired.length, ids.length, "the store's own retirement ran");
};
/** The World has it again, as it was. */
const returns = async (id) => { canonIs((ms) => [...ms, marks.find((m) => m.id === id)], `${id} is in the World again`); await owner((c) => c.query("UPDATE marks SET status = 'standing', retired_window = NULL, retired_cause = NULL WHERE slug = $1", [id])); };
const record = async () => ({ acts: await owner(async (c) => Number((await c.query("SELECT count(*) AS n FROM acts")).rows[0].n)) });
const holderNow = async (id) => hold.liveHolder((await kinds.holdRecordNow({ decides: true })).attachments, id);
const ownerOf = async (id) => (await (await import("../src/ownership-read.mjs")).ownerLookup(id)).owner;
async function refused(k, args, code, words, note = "") {
  const before = await record(), held = args.thing ? await holderNow(args.thing) : null; let e = null;
  try { const r = await act("take", args, k); assert.fail(`${note} was not refused: ${JSON.stringify(r).slice(0, 200)}`); } catch (x) { if (x?.code === "ERR_ASSERTION") throw x; e = x; }
  assert.equal(e.code, code, `${note}: ${e.code} ${e.defect} · ${e.hint}`); assert.match(`${e.defect} · ${e.hint}`, words, note);
  assert.deepEqual(await record(), before, `${note}: nothing was written`); if (args.thing) assert.equal(await holderNow(args.thing), held, `${note}: nothing moved`);
}
async function taken(k, args, from, note = "") {
  const title = await ownerOf(args.thing), r = await act("take", args, k).catch((e) => assert.fail(`${note}: ${e.code} ${e.defect} · ${e.hint}`));
  assert.deepEqual([r.did, r.thing, r.from, r.holder], ["take", args.thing, from, who(k)], note);
  const { payload } = await owner(async (c) => (await c.query("SELECT payload FROM acts WHERE object = $1 ORDER BY id DESC LIMIT 1", [args.thing])).rows[0]);
  assert.deepEqual([payload.holder, payload.previous_holder, payload.owns], [who(k), from, undefined], `${note}: one take, out of that box, and it passes no title`);
  assert.equal(await holderNow(args.thing), who(k), note); assert.equal(await ownerOf(args.thing), title, `${note}: whose it is does not move`);
}
const NOT_HIS = /is not yours to take · .*has left the World\. What was in it still belongs to whoever owns it, and only the owner's household may take it back out, whoever carries the box/;

test("A · POS-1923's six takes: carried or let go, each owner takes their own thing from wherever they stand, and the one who carries the box takes nobody else's", { skip }, async () => {
  const B = box("carried"), spoons = [], brooches = [];
  for (const n of [1, 2]) { spoons.push(await make(KIT, `a-spoon-${n}`, B)); brooches.push(await hers(`a-brooch-${n}`, B)); }
  const [mine, lent] = [await hers("a-pin", B), await hers("a-button", B)];
  await act("take", { thing: B }, KIT);
  await leave([B]);
  for (const [moment, i] of [["carried", 0], ["let go", 1]]) {
    if (i) { assert.equal((await act("drop", { thing: B }, KIT)).left_the_world, true); assert.equal(await holderNow(B), null); }
    for (const k of [KIT, MO]) for (const args of [{ thing: brooches[i] }, { thing: brooches[i], from: B }]) await refused(k, args, 403, NOT_HIS, `${moment}: ${who(k)} takes Lu's brooch`);
    await refused(KIT, { from: B }, 409, /has left the World · nothing is drawn out of it.*by its name, from wherever you stand/, `${moment}: a draw`);
    await taken(KIT, { thing: spoons[i] }, B, `${moment}: Kit's own spoon`);
    await taken(LU, i ? { thing: brooches[i], from: B } : { thing: brooches[i] }, B, `${moment}: Lu's own brooch, 3 km off`);
  }
  await taken(LUZ, { thing: mine }, B, "her housemate, for the household");
  // what a look at her own things says, until the last of them is out
  const inside = await (await import("../src/held-view.mjs")).yoursInBoxesThatLeft(LU);
  assert.deepEqual([inside.count, inside.rows], [1, [{ thing: lent, box: B, box_name: "Carried", left_the_world: true }]]);
  await taken(LU, { thing: lent }, B);
  assert.equal(await (await import("../src/held-view.mjs")).yoursInBoxesThatLeft(LU), null);
});

test("B · looking at your own things says which are in a box that has left, which box, and that you can take them; nobody else is told, and the look offers the take", { skip }, async () => {
  const B = box("put_down"), ring = await hers("a-ring", B), fork = await make(KIT, "a-fork", B);
  const { world2MyMarks } = await import("../src/world2-serve.mjs");
  // both doors that answer your marks, which say the same
  const mine = async (k) => { const [one, two] = [await world.worldMyMarks(k), await world2MyMarks(k, { p: pool })]; for (const r of [one, two]) assert.equal(r.error, undefined, JSON.stringify(r).slice(0, 300));
    assert.deepEqual(one.in_a_box_that_left, two.in_a_box_that_left); return one.in_a_box_that_left ?? null; };
  const reads = async (k) => ({ marks: await mine(k), close: (await apex.worldApex({ mark: ring }, k)).focus });
  assert.equal((await reads(LU)).marks, null, "the box stands: nothing to say");
  assert.equal((await reads(LU)).close.in_a_box_that_left, undefined);
  await leave([B]);
  const row = { thing: ring, box: B, box_name: "Put Down", left_the_world: true }, lu = await reads(LU);
  assert.deepEqual([lu.marks.count, lu.marks.rows], [1, [row]]);
  assert.equal(lu.marks.note, `This is yours, and it is in a box that has left the World. You can take it back from wherever you stand, also while somebody carries the box: world { do: "take", args: { thing: "${ring}" } }`);
  assert.deepEqual(lu.close.in_a_box_that_left, lu.marks, "the close look at it says the same");
  assert.ok(lu.close.can?.some((c) => JSON.stringify(c).includes("take")), `and offers the take: ${JSON.stringify(lu.close.can)}`);
  for (const k of [KIT, MO]) { const r = await reads(k); assert.equal(r.close.in_a_box_that_left, undefined, who(k)); assert.ok(!JSON.stringify(r.close.can ?? []).includes("take"), who(k)); }
  assert.deepEqual((await reads(KIT)).marks.rows.map((x) => x.thing), [fork], "Kit is told of Kit's own");
  assert.equal((await reads(MO)).marks, null);
  await taken(LU, { thing: ring }, B);
  assert.equal((await reads(LU)).marks, null);
});

test("C · a box that keeps what goes in keeps it while it stands, and no longer; the moment the World has it again, it keeps it again", { skip }, async () => {
  const K = box("keeps"), R = box("back"), coin = await hers("a-coin", K), seal = await hers("a-seal", R), stays = await hers("a-key", R);
  for (const [t, b] of [[coin, K], [seal, R]]) await beside(LU, () => refused(LU, { thing: t }, 403, /keeps what it holds/, "while it stands"));
  await leave([K, R], "settlement-withdraw");
  await taken(LU, { thing: coin }, K); await taken(LU, { thing: seal }, R);
  await returns(R);
  await beside(LU, () => refused(LU, { thing: stays }, 403, /keeps what it holds/, "back in the World"));
  assert.equal(await (await import("../src/held-view.mjs")).yoursInBoxesThatLeft(LU), null);
});

test("D · a box that is back with the thing still inside: its ordinary rules, the reach among them", { skip }, async () => {
  const S = box("shut");
  // it was open when the thing went in, and its maker shut it since
  canonIs((ms) => ms.map((m) => (m.id === S ? { ...m, open: true } : m)), "open");
  const lamp = await hers("a-lamp", S);
  canonIs((ms) => ms.map((m) => (m.id === S ? { ...m, open: false } : m)), "shut");
  await refused(LU, { thing: lamp }, 409, /you are not standing where/, "shut, and she is 3 km off");
  await leave([S]);
  await refused(KIT, { thing: lamp }, 403, NOT_HIS, "its own maker");
  await returns(S);
  await refused(LU, { thing: lamp }, 409, /you are not standing where/, "back in the World, and she is 3 km off");
  await beside(LU, () => taken(LU, { thing: lamp }, S, "beside it, her own thing comes back out (POS-1804)"));
});

test("E · put forward anew with her thing inside, it has still left: the take works until the World has it", { skip }, async () => {
  const B = box("anew"), comb = await hers("a-comb", B);
  await leave([B]);
  await owner((c) => c.query("INSERT INTO claims (window_id, class, claimant, household, status, body, geometry, stake, data, slug) VALUES (300, 'thing', 'sbx-kit', 'hh:sbx-kit', 'pending', 'Of pine, again.', $1, 1, '{}', $2)", [JSON.stringify({ slug: B, at, extent }), B]));
  await taken(LU, { thing: comb }, B);
});

test("F · a box that has never stood in the World has not left it: what is in it is reached by nobody until it publishes (WLD-138)", { skip }, async () => {
  const B = await make(KIT, "a-new-box", null, { holder: true, capacity: 5 }), bead = await hers("a-bead", B);
  assert.equal((await act("drop", { thing: B, accept: true }, KIT)).did, "set-down");
  await refused(LU, { thing: bead }, 404, /does not stand on the world · .*until it publishes/, "a draft");
  await refused(KIT, { from: B }, 404, /until it publishes/, "a draw from a draft");
  assert.equal(await (await import("../src/held-view.mjs")).yoursInBoxesThatLeft(LU), null);
});

test("G · three boxes, one in the other, the outermost gone: the thing in the innermost counts as in it, by either name; not when the middle one stands and keeps what goes in", { skip }, async () => {
  const nest = async (o, m, i, slug) => { const t = await hers(slug, i); await act("take", { thing: i }, KIT); await act("give", { thing: i, to: m }, KIT); await act("take", { thing: m }, KIT); await act("give", { thing: m, to: o }, KIT); return t; };
  const [O, M, I] = ["outer", "middle", "inner"].map(box), [OK, MK, IK] = ["outer_k", "middle_k", "inner_k"].map(box);
  const t = await nest(O, M, I, "a-thimble"), u = await hers("a-needle", box("gone_in")), kept = await nest(OK, MK, IK, "a-thread");
  await leave([O, OK]);
  const { yoursInBoxesThatLeft } = await import("../src/held-view.mjs");
  assert.deepEqual((await yoursInBoxesThatLeft(LU)).rows, [{ thing: t, box: I, inside: O, box_name: "Outer", left_the_world: true }], "and not the one the middle box keeps");
  await refused(KIT, { thing: t }, 403, new RegExp(`is not yours to take · ${I} is inside ${O}, and ${O} has left the World`), "Kit");
  await refused(LU, { thing: t, from: M }, 409, new RegExp(`${M} is not holding`), "named from the box between");
  await taken(LU, { thing: t, from: O }, I);
  await refused(LU, { thing: kept }, 409, /keeps what it holds, so .* does not come back out of it/, "the middle one keeps");
  // one that has itself left stops nobody, though it lies in one that keeps
  await act("take", { thing: box("gone_in") }, KIT); await act("give", { thing: box("gone_in"), to: box("keeper") }, KIT);
  await refused(LU, { thing: u }, 409, /keeps what it holds/, "while it stands in one that keeps");
  await leave([box("gone_in")]);
  await taken(LU, { thing: u }, box("gone_in"));
});

test("H · a mark that is no longer a holder opens the same way", { skip }, async () => {
  const B = box("unmade"), nail = await hers("a-nail", B);
  canonIs((ms) => ms.map((m) => (m.id === B ? { ...m, holder: false } : m)), "no holder any more");
  assert.deepEqual((await (await import("../src/held-view.mjs")).yoursInBoxesThatLeft(LU)).rows.filter((r) => r.box === B), [{ thing: nail, box: B, box_name: "Unmade", no_longer_a_holder: true }]);
  await refused(KIT, { thing: nail }, 403, /is not yours to take · .*is no longer a holder/, "Kit");
  await taken(LU, { thing: nail }, B);
});

test("H2 · what the look offers, as the page asks it (usableAt): a carried box that has left can be let go and not given", { skip }, async () => {
  await act("take", { thing: box("empty") }, MO);
  const can = async () => (await kinds.usableAt({ actor: "sbx-mo", here: BY["sbx-mo"], markIds: [box("keeper")], residents: [{ handle: "sbx-kit", ...at }] })).map((p) => p.verb);
  assert.ok((await can()).includes("give"), "while it stands in the World it can be given");
  await leave([box("empty")]);
  assert.deepEqual((await can()).filter((v) => v === "give" || v === "drop"), ["drop"]);
});

test("I · whose it is NOW: a thing Lu gave away comes back to the one she gave it to, and not to her, its maker", { skip }, async () => {
  const B = box("gift"), vase = await beside(LU, async () => { const t = await make(LU, "a-vase"); await act("give", { thing: t, to: "sbx-mo" }, LU); return t; });
  await act("give", { thing: vase, to: B }, MO);
  await leave([B]);
  const { yoursInBoxesThatLeft } = await import("../src/held-view.mjs");
  assert.deepEqual((await yoursInBoxesThatLeft(MO)).rows.map((r) => r.thing), [vase], "and it is the new owner who is told");
  assert.ok(!(await yoursInBoxesThatLeft(LU))?.rows.some((r) => r.thing === vase), "not its maker");
  await refused(LU, { thing: vase }, 403, NOT_HIS, "its maker");
  await taken(MO, { thing: vase }, B);
});

test("J · never out of a resident's hands: what Kit has taken of Lu's stays in Kit's hands, whatever box of Kit's has left", { skip }, async () => {
  await act("take", { thing: ROPE }, KIT);
  assert.equal(await ownerOf(ROPE), "sbx-lu", "borrowed: still hers");
  await act("take", { thing: box("hands") }, KIT); await leave([box("hands")]);
  await refused(LU, { thing: ROPE }, 403, /sbx-kit is holding sbx-lu\/a-rope.*changes hands only when they give it/, "from 3 km off");
  await beside(LU, () => refused(LU, { thing: ROPE }, 403, /sbx-kit is holding sbx-lu\/a-rope/, "and beside Kit"));
  const { yoursInBoxesThatLeft } = await import("../src/held-view.mjs");
  assert.ok(!(await yoursInBoxesThatLeft(LU))?.rows.some((r) => r.thing === ROPE));
});

test("K · a record that can't be read takes nothing out and says so; a box that stands still answers by its own rules", { skip }, async () => {
  const live = await (await import("../src/world-units.mjs")).liveUnitDeps(), deps = { ...live, inBoxesThatLeft: async () => { throw new Error("down (test)"); } }, view = deps.classes();
  const t = await hers("a-clasp", box("outer_k")).catch(() => null); assert.equal(t, null, "nothing goes into a box that has left");
  const ask = (thing, from) => kinds.thingFromHolder({ args: { thing, from }, key: LU, actor: "sbx-lu", deps, view });
  await assert.rejects(ask("sbx-lu/a-thread", box("outer_k")), (e) => e.code === 503 && /whether .* has left the World could not be read/.test(e.defect));
  await assert.rejects(ask("sbx-lu/a-thread", box("keeper")), (e) => e.code === 403 && /keeps what it holds/.test(e.defect));
});

test("L · asked again in the turn that writes: a box that came back while the take waited, and a record that fails only then, each refused in its own words", { skip }, async () => {
  const live = await (await import("../src/world-units.mjs")).liveUnitDeps(), view = live.classes(), [O, I] = [box("late"), box("late_in")];
  const bolt = await hers("a-bolt", I); await act("take", { thing: I }, KIT); await act("give", { thing: I, to: O }, KIT);
  await leave([O]); // the bolt is in a box that stands, inside one that left
  const take = (again) => { let asked = 0; return kinds.thingFromHolder({ args: { thing: bolt, from: I }, key: LU, actor: "sbx-lu", deps: { ...live, inBoxesThatLeft: async (t) => (asked++ ? again() : live.inBoxesThatLeft(t)) }, view }); };
  const before = await record();
  await assert.rejects(take(async () => new Map()), (e) => e.code === 409 && e.defect === `${O} is in the World again` && /ask for sbx-lu\/a-bolt once more/.test(e.hint));
  await assert.rejects(take(async () => { throw new Error("down (test)"); }), (e) => e.code === 503 && e.defect === `whether ${O} has left the World could not be read` && /Nothing was changed; try again shortly/.test(e.hint));
  assert.deepEqual(await record(), before, "nothing was written"); assert.equal(await holderNow(bolt), I);
  await taken(LU, { thing: bolt }, I);
});
