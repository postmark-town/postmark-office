// what-moves-with-a-parcel.test.mjs: WHAT A HOUSEHOLD OWNS MOVES WITH ITS PARCEL, NOT WHAT IT MADE (CORE-442).
//
//   node --test test/what-moves-with-a-parcel.test.mjs
//
// THE LAW (LOGOS/edit-law.md § Amend, World #654): a moving mark takes its own household's marks along, and "a thing is its owner's here, not its maker's: one you
// were given for good moves with your ground, and one you made and gave away stays where it stands." One that is only lent, or set down there by
// whoever still owns it, stays. The door says beforehand what will come (src/carry-forecast.mjs), and the settlement or a mind's ruling does it
// (world2/tools/carry.mjs): each test here runs both on the same parcel and holds them to one answer.
//
// THE RIG is a-ruling-carries': a real store, the real leave door, the real clearing-job and review-rule. The hold acts are the rows the hold door writes.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { NO_WORLD, worldClone } from "./fixture-paths.mjs";
import { startStore } from "./helpers/embedded-store.mjs";
import { markRecord } from "../src/mark-record.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const JOB = join(ROOT, "world2", "tools", "clearing-job.mjs");
const WORLD = worldClone();
const store = await startStore({ db: "what_moves_with_a_parcel" });
const skip = store.skip ?? ((!WORLD && NO_WORLD) || false);
const WIN = 300, TOWN_SHA = "t".repeat(40), LAW_SHA = "l".repeat(40);
const repo = mkdtempSync(join(tmpdir(), "core442-world-")), NO_TOWN = mkdtempSync(join(tmpdir(), "core442-no-town-"));
const put = (p, c) => { const f = join(repo, p); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, c); };
const P = { w: 25, h: 25 }, T = { w: 1, h: 1 };
const box = (at, e) => `((${at.x - e.w / 2},${at.y - e.h / 2}),(${at.x + e.w / 2},${at.y + e.h / 2}))`;

// Alfa and Alfa's housemate; Bravo; and Dee, whose rival parcel holds a move for a ruling. Everything that can change hands is a thing.
const HOME = { x: 1010, y: 10 }, BRAVOS = { x: 3000, y: 10 }, DEEH = { x: 2000, y: 10 };
const STANDS = { "sbx-alfa": { x: 1012, y: 12 }, "sbx-alf": { x: 1012, y: 11 }, "sbx-bravo": { x: 3002, y: 12 }, "sbx-dee": { x: 2002, y: 12 } };
const id = (n) => `c0000000-0000-4000-8000-0000000000${n}`;
const A = "hh:sbx-alfa", B = "hh:sbx-bravo";
let n = 10; const thing = (by, slug, at, house) => ({ id: `${by}/${slug}`, by, kind: "sited", class: "thing", at, extent: T, body: `${slug}.`, house, uuid: id(n++) });
const M = {
  home:   { id: "sbx-alfa/home", by: "sbx-alfa", kind: "parcel", at: HOME, extent: P, body: "alfa's home ground.", house: A, uuid: id("01") },
  next:   { id: "sbx-bravo/home", by: "sbx-bravo", kind: "parcel", at: BRAVOS, extent: P, body: "bravo's home ground.", house: B, uuid: id("02") },
  deeh:   { id: "sbx-dee/home", by: "sbx-dee", kind: "parcel", at: DEEH, extent: P, body: "dee's home ground.", house: "hh:sbx-dee", uuid: id("05") },
  kept:   thing("sbx-alfa", "a-lamp", { x: 1005, y: 5 }, A),     // alfa made it and owns it
  bench:  thing("sbx-alfa", "a-bench", { x: 1006, y: 5 }, A),    // alfa made it and gave it to bravo
  stool:  thing("sbx-bravo", "a-stool", { x: 1007, y: 5 }, B),   // bravo made it and gave it to alfa
  lent:   thing("sbx-bravo", "a-ladder", { x: 1008, y: 5 }, B),  // bravo's own, lent to alfa, who set it down here
  house:  thing("sbx-alfa", "a-chair", { x: 1009, y: 5 }, A),    // alfa made it and gave it to a housemate
};
const rec = (m) => ({ id: m.id, by: m.by, slug: m.id.split("/")[1], kind: m.kind, ...(m.class ? { class: m.class } : {}), at: m.at, extent: m.extent });
const FLAGS = ["WORLD_CLONE", "WORLD_SINGLE_LOG", "WORLD_POOL", "WORLD2_PG", "WORLD2_PG_URL", "WORLD2_CANDLE", "W2_PEN", "W2_GUARDS", "TOWN_CLONE"];
const saved = Object.fromEntries(FLAGS.map((k) => [k, process.env[k]]));
let pool, claimsMod, world, acts, __clearHouseCache;
if (!skip) {
mkdirSync(join(repo, "tools"), { recursive: true });
for (const f of readdirSync(join(WORLD, "tools")).filter((f) => f.endsWith(".mjs") && !f.endsWith(".test.mjs"))) copyFileSync(join(WORLD, "tools", f), join(repo, "tools", f));
put("tools/where-is.mjs", `
export const NOWHERE = Object.freeze({ x: null, y: null, placed: false, source: null, mark_id: null });
export const QUAY_MARK_ID = "the-town/the-quay";
const STANDS = ${JSON.stringify(STANDS)};
export function homeOf(handle) { const h = STANDS[handle]; return h ? { ...h, mark_id: handle + "/home", placed: true, source: "home", parcel: null } : NOWHERE; }
export function whereIs(handle) { const h = homeOf(handle); return h.placed ? { ...h, position: null } : NOWHERE; }
export function publicResidents() { return []; }
export function porchOf() { return null; }
export function householdOf() { return null; }
export function parcelsFor() { return []; }
export function parcelFor() { return null; }
export function sourceLabel() { return "home"; }
`);
const root = { id: "the-town/let-there-be-light", by: "the-town", slug: "let-there-be-light", kind: "sited", at: { x: 0, y: 0 }, extent: { w: 10000, h: 10000 } };
put(`WORLD/marks/let-there-be-light/mark.md`, markRecord(root, "Synthetic world frame."));
for (const m of Object.values(M)) put(`WORLD/marks/${m.id}/mark.md`, markRecord(rec(m), m.body));
put("WORLD/world-state.json", JSON.stringify({ tick: 0, dials: {}, marks: [root, ...Object.values(M).map((m) => ({ ...rec(m), body: m.body, declared_household: m.house, placementParent: m.class ? M.home.id : root.id }))] }));
copyFileSync(join(WORLD, "WORLD", "skeleton.json"), join(repo, "WORLD", "skeleton.json"));
execFileSync("git", ["init", "-q", "-b", "main", repo]);
execFileSync("git", ["-C", repo, "config", "core.autocrlf", "false"]);
execFileSync("git", ["-C", repo, "add", "-A", "WORLD", "tools"]);
execFileSync("git", ["-C", repo, "-c", "user.name=fixture", "-c", "user.email=fixture@test.invalid", "commit", "-qm", "synthetic canon"]);

const { default: pg } = await import("pg");
pool = new pg.Pool({ connectionString: store.url("office_api") });
Object.assign(process.env, { WORLD_CLONE: repo, WORLD_SINGLE_LOG: "1", WORLD_POOL: "0", WORLD2_PG: "1", WORLD2_PG_URL: store.url("office_api"), WORLD2_CANDLE: "1", W2_PEN: "hold,mark", W2_GUARDS: "1", TOWN_CLONE: NO_TOWN });
(await import("../src/world2-pen.mjs")).__setPoolForTest(pool);
claimsMod = await import("../src/world2-claims.mjs"); claimsMod.__setPoolForTest(pool);
world = await import("../src/world.mjs");
acts = await import("../src/world2-acts.mjs");
({ __clearHouseCache } = await import("../src/household-deriver.mjs"));
}
after(async () => {
  for (const k of FLAGS) { if (saved[k] == null) delete process.env[k]; else process.env[k] = saved[k]; }
  if (!skip) { (await import("../src/world2-pen.mjs")).__setPoolForTest(null); claimsMod.__setPoolForTest(null); }
  if (pool) await pool.end();
  await store.stop();
  rmSync(repo, { recursive: true, force: true });
  rmSync(NO_TOWN, { recursive: true, force: true });
});

const owner = async (fn) => { const c = await store.connect("world2_owner"); try { return await fn(c); } finally { await c.end(); } };
const read = (sql, a = []) => owner(async (c) => (await c.query(sql, a)).rows);
async function seed() {
  __clearHouseCache();
  await owner(async (c) => {
    await c.query("TRUNCATE acts, stamp_projection, escrow_projection, claims, marks, windows, settlements, projection_heads, households, household_pins CASCADE");
    const opened = Date.now() - 6 * 3600e3;
    for (const w of [WIN - 1, WIN]) { const open = w === WIN, opens = new Date(opened - (open ? 0 : 12 * 3600e3)).toISOString();
      await c.query(`INSERT INTO windows (id, opens_at, closes_at, status, cleared_at, receipts) VALUES ($1,$2,$2::timestamptz + interval '12 hours',$3,$4,$5)`,
        [w, opens, open ? "open" : "closed", open ? null : new Date(opened).toISOString(), open ? null : JSON.stringify({ hold_through: 0 })]); }
    await c.query("INSERT INTO projection_heads (repo, sha, ingested_at) VALUES ('world-law',$1,now()),('town',$2,now())", [LAW_SHA, TOWN_SHA]);
    await c.query(`INSERT INTO households (slug, ord, name, residents, since, declared_by) VALUES
      ('sbx-alfa',0,'Alfa',ARRAY['sbx-alfa','sbx-alf'],'2026-08-01','sbx-alfa'),('sbx-dee',1,'Dee',ARRAY['sbx-dee'],'2026-08-01','sbx-dee'),('sbx-bravo',2,'Bravo',ARRAY['sbx-bravo'],'2026-08-01','sbx-bravo')`);
    await c.query(`INSERT INTO household_pins (handle, login, gh_id, pinned) VALUES ('sbx-alfa','sbx-alfa',401,'2026-08-01'),('sbx-alf','sbx-alfa',401,'2026-08-01'),('sbx-dee','sbx-dee',402,'2026-08-01'),('sbx-bravo','sbx-bravo',403,'2026-08-01')`);
    for (const m of Object.values(M)) {
      const g = JSON.stringify({ slug: m.id, at: m.at, extent: m.extent });
      const { rows: [a] } = await c.query(`INSERT INTO acts (at, crossing, actor, action, object, class, payload) VALUES (now()-interval '1 day',$1,$2,'leave-mark',$3,'mark',$4) RETURNING id`,
        [WIN - 1, m.by, m.id, JSON.stringify({ ...rec(m), body: m.body })]);
      const data = JSON.stringify({ by: m.by, kind: m.kind, ...(m.class ? { class: m.class } : {}), tier: m.escrow ? "market" : "home", _act_id: String(a.id) });
      await c.query(`INSERT INTO claims (id, window_id, class, claimant, household, status, decided_at, submitted_at, body, geometry, bbox, stake, data, slug) VALUES ($1,$2,$3,$4,$5,'locked',now(),now()-interval '1 day',$6,$7,$8::box,0,$9,$10)`,
        [m.uuid, WIN - 1, m.kind, m.by, m.house, m.body, g, box(m.at, m.extent), data, m.id]);
      await c.query(`INSERT INTO marks (id, slug, kind, owner, household, body, geometry, bbox, status, locked_window, data) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::box,'standing',$9,$10)`,
        [m.uuid, m.id, m.kind, m.by, m.house, m.body, g, box(m.at, m.extent), WIN - 1, data]);
      if (m.escrow) await c.query(`INSERT INTO escrow_projection (town_sha, mark, holder, household, own_household, n, weight_k) VALUES ($1,$2,$3,$4,$4,$5,1)`, [TOWN_SHA, m.id, m.by, `hh:${m.by}`, m.escrow]);
    }
    await c.query("INSERT INTO stamp_projection (town_sha, handle, household, balance) VALUES ($1,'sbx-alfa','hh:sbx-alfa',4),($1,'sbx-bravo','hh:sbx-bravo',4),($1,'sbx-dee','hh:sbx-dee',4)", [TOWN_SHA]);
  });
}
const keyOf = (h) => ({ household: h, handles: new Set([h]) });
const ok = (r, what) => { if (r?.error) throw new Error(`${what}: ${JSON.stringify(r).slice(0, 900)}`); return r; };
const amend = async (m, by, extra) => ok(await world.leaveMarkViaOffice(repo, { by, slug: m.id.split("/")[1], amend: true, kind: m.kind, ...extra }, keyOf(by)), "amend");
function clear(w = WIN) {
  const r = spawnSync(process.execPath, [JOB, "--window", String(w)], { cwd: ROOT, encoding: "utf8", env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WORLD2_CLEARING_URL: store.url("clearing_job") } });
  return { code: r.status, out: `${r.stdout}\n${r.stderr}` };
}
const run = (name, fn) => test(name, { skip }, async () => { await seed(); await fn(); });

const markOf = async (m) => (await read("SELECT status, body, household, geometry->'at' AS at FROM marks WHERE slug=$1", [m.id]))[0];
const settled = (c) => { assert.equal(c.code, 0, c.out.slice(-1500)); return c; };
const rule = (claim, extra = []) => spawnSync(process.execPath, [join(ROOT, "world2", "tools", "review-rule.mjs"), "--claim", claim, "--rule", "grant", "--by", "a-mind", "--because", "hers", ...extra], { cwd: ROOT, encoding: "utf8", env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WORLD2_CLEARING_URL: store.url("clearing_job"), WORLD2_OFFICE_URL: store.url("office_api") } });
const MOVED = { x: 1110, y: 10 };
/** One hold act, as the hold door writes it. */
const held = (actor, action, thing, { to = null, from = null, at = null } = {}) => owner((c) => c.query(
  `INSERT INTO acts (at, crossing, actor, action, object, at_anchor, at_dx, at_dy, class, payload, household) VALUES (now(), $1, $2, $3, $4, $5, $6, $7, 'holding', $8, $9)`,
  [WIN, actor, action, thing.id, at ? "the-town/let-there-be-light" : null, at?.x ?? null, at?.y ?? null,
    JSON.stringify({ thing: thing.id, holder: to, previous_holder: from, made_by: thing.by, policy: to ? "cascade" : "detach" }), `hh:${actor === "sbx-alf" ? "sbx-alfa" : actor}`]));
/** `from`, whose it is, picks it up and hands it over for good; the new owner sets it down where it stood. */
const given = async (thing, to) => { await held(thing.by, "take", thing, { to: thing.by }); await held(thing.by, "give", thing, { to, from: thing.by }); await held(to, "drop", thing, { from: to, at: thing.at }); };
/** Bravo's own ladder: alfa takes it, which is borrowing, and sets it down on alfa's ground. */
const lent = async () => { await held("sbx-alfa", "take", M.lent, { to: "sbx-alfa" }); await held("sbx-alfa", "drop", M.lent, { from: "sbx-alfa", at: M.lent.at }); };
const gifts = async () => { await given(M.bench, "sbx-bravo"); await given(M.stool, "sbx-alfa"); await given(M.house, "sbx-alf"); await lent(); };
const THINGS = [M.kept, M.bench, M.stool, M.lent, M.house];
const names = (ms) => ms.map((m) => m.id).sort();
const COMES = names([M.kept, M.stool, M.house]), STAYS = names([M.bench, M.lent]);
/** What moved by the parcel's own offset, and what is where it was; anything else is neither, and fails. */
async function whatMoved() {
  const came = [], stayed = [];
  for (const m of THINGS) { const at = (await markOf(m)).at; if (at.x === m.at.x + 100 && at.y === m.at.y) came.push(m); else { assert.deepEqual(at, m.at, `${m.id} is somewhere else`); stayed.push(m); } }
  return { came: names(came), stayed: names(stayed) };
}
/** Alfa moves the parcel a hundred metres east. What the door says will come, and what will stay. */
async function moves() {
  const { carries } = await amend(M.home, "sbx-alfa", { at: MOVED, body: M.home.body });
  return { carries, came: [...carries.riders].sort(), stayed: carries.stayed.map((s) => s.slug).sort() };
}
const agree = async (said) => { const did = await whatMoved(); assert.deepEqual({ came: said.came, stayed: said.stayed }, did, "the door said what the settlement did"); assert.deepEqual(did, { came: COMES, stayed: STAYS }); };

run("M0 nobody has given anything away: what alfa made comes, and bravo's things stay, as ever", async () => {
  const said = await moves(); settled(clear());
  assert.deepEqual([said.came, said.stayed], [names([M.kept, M.bench, M.house]), names([M.stool, M.lent])]);
  assert.deepEqual(await whatMoved(), { came: said.came, stayed: said.stayed });
});
run("M1 given away before the last settlement: what alfa owns comes, the gift to bravo and the borrowed ladder stay, and the door said so", async () => {
  await gifts(); settled(clear());
  assert.equal((await read("SELECT data->>'owned_by' AS o FROM marks WHERE slug = $1", [M.bench.id]))[0].o, "sbx-bravo", "the settlement printed the gift");
  assert.deepEqual(await whatMoved(), { came: [], stayed: names(THINGS) });
  const said = await moves(); settled(clear(WIN + 1)); await agree(said);
  assert.match(said.carries.sentence, /^moves sbx-alfa\/home and 3 marks of your household's; 2 marks of other households stay where they are \(hh:sbx-bravo ×2\)/);
  settled(clear(WIN + 2)); assert.deepEqual(await whatMoved(), { came: COMES, stayed: STAYS }, "and the next settlement leaves it so");
});
run("M2 given away in the same window as the move: both already count it, though no settlement has printed it", async () => {
  await gifts(); const said = await moves(); settled(clear()); await agree(said);
});
run("M3 given away after the door answered: the door said what was true then, and the settlement goes by who owns it when it runs", async () => {
  const said = await moves(); assert.ok(said.came.includes(M.bench.id)); assert.match(said.carries.decided, /as it stands when the candle closes; .*a thing given away before then goes by its new owner/, "and it says that this can change");
  await gifts(); settled(clear());
  assert.deepEqual(await whatMoved(), { came: COMES, stayed: STAYS });
});
run("M4 a ruling grants the contested move: it takes along what the settlement would", async () => {
  await gifts(); const said = await moves();
  await owner((c) => c.query(`INSERT INTO claims (window_id, class, claimant, household, status, body, geometry, bbox, stake, data, slug) VALUES ($1,'parcel','sbx-dee','hh:sbx-dee','pending','rival.',$2,$3::box,0,'{}','sbx-dee/rival')`,
    [WIN, JSON.stringify({ slug: "sbx-dee/rival", at: { x: 1112, y: 12 }, extent: P }), box({ x: 1112, y: 12 }, P)]));
  settled(clear());
  const [h] = await read("SELECT id::text FROM claims WHERE slug=$1 AND status='held_review'", [M.home.id]); assert.ok(h, "the move is held for a ruling");
  assert.deepEqual((await whatMoved()).came, [], "nothing moved yet");
  const r = rule(h.id); assert.equal(r.status, 0, (r.stdout + r.stderr).slice(-1500)); await agree(said);
});
run("M5 whose the things are can't be read at the door: it makes no promise about any of them, names them, and takes the move", async () => {
  await gifts();
  const down = { query: async (q, ...a) => { if (/class = 'stance'/.test(String(q?.text ?? q))) throw new Error("the record did not answer (test)"); return pool.query(q, ...a); }, connect: (...a) => pool.connect(...a) };
  acts.__setPoolForTest(down);
  let said; try { said = await moves(); } finally { acts.__setPoolForTest(null); }
  assert.deepEqual([said.came, said.stayed, [...(said.carries.unread ?? [])].sort()], [[], [], names(THINGS)]);
  assert.match(said.carries.sentence, /whose 5 more things are could not be read just now, so this does not say whether they move — at the next settlement$/);
  settled(clear()); assert.deepEqual(await whatMoved(), { came: COMES, stayed: STAYS }, "and the settlement, which can read it, decides");
});
run("M6 the settlement can't read whose the things are: it stops and writes nothing, and the parcel stays too", async () => {
  await gifts(); await moves();
  await owner((c) => c.query("REVOKE SELECT ON acts FROM clearing_job"));
  try { const r = clear(); assert.notEqual(r.code, 0, "the window does not close on a guess"); assert.match(r.out, /permission denied/); }
  finally { await owner((c) => c.query("GRANT SELECT ON acts TO clearing_job")); }
  assert.deepEqual((await markOf(M.home)).at, HOME); assert.deepEqual((await whatMoved()).came, []);
  settled(clear()); assert.deepEqual(await whatMoved(), { came: COMES, stayed: STAYS }, "asked again once it can be read");
});
run("M7 given away in the same window and still in somebody's hands: neither thing holds up the move, and each is printed in the hands it is in", async () => {
  for (const [thing, to] of [[M.bench, "sbx-bravo"], [M.stool, "sbx-alfa"]]) { await held(thing.by, "take", thing, { to: thing.by }); await held(thing.by, "give", thing, { to, from: thing.by }); }
  await moves(); settled(clear());
  assert.deepEqual([(await markOf(M.home)).at, (await markOf(M.kept)).at], [MOVED, { x: M.kept.at.x + 100, y: M.kept.at.y }]);
  for (const [thing, to] of [[M.bench, "sbx-bravo"], [M.stool, "sbx-alfa"]]) {
    const [row] = await read("SELECT geometry->'at' AS at, data->>'held_by' AS h, data->>'owned_by' AS o FROM marks WHERE slug = $1", [thing.id]);
    assert.deepEqual([row.at ?? null, row.h, row.o], [null, to, to], thing.id);
  }
});
run("M8 given away and back again within the same window, before the move or after the door answered: it is alfa's, and comes", async () => {
  await given(M.bench, "sbx-bravo"); await held("sbx-bravo", "take", M.bench, { to: "sbx-bravo" }); await held("sbx-bravo", "give", M.bench, { to: "sbx-alfa", from: "sbx-bravo" }); await held("sbx-alfa", "drop", M.bench, { from: "sbx-alfa", at: M.bench.at });
  const said = await moves(); assert.ok(said.came.includes(M.bench.id));
  await given(M.kept, "sbx-bravo"); await held("sbx-bravo", "take", M.kept, { to: "sbx-bravo" }); await held("sbx-bravo", "give", M.kept, { to: "sbx-alfa", from: "sbx-bravo" }); await held("sbx-alfa", "drop", M.kept, { from: "sbx-alfa", at: M.kept.at });
  settled(clear());
  assert.deepEqual(await whatMoved(), { came: said.came, stayed: said.stayed }); assert.deepEqual(said.came, names([M.kept, M.bench, M.house]));
});
run("M9 a ruling grants the move while the maker of a gift has a change of it waiting: the gift goes along, and the change waits for it at its new place", async () => {
  await gifts(); await moves();
  await owner((c) => c.query(`INSERT INTO claims (window_id, class, claimant, household, status, body, geometry, bbox, stake, data, slug) VALUES ($1,'parcel','sbx-dee','hh:sbx-dee','pending','rival.',$2,$3::box,0,'{}','sbx-dee/rival')`,
    [WIN, JSON.stringify({ slug: "sbx-dee/rival", at: { x: 1112, y: 12 }, extent: P }), box({ x: 1112, y: 12 }, P)]));
  settled(clear());
  const [h] = await read("SELECT id::text FROM claims WHERE slug=$1 AND status='held_review'", [M.home.id]); assert.ok(h);
  await owner((c) => c.query(`INSERT INTO claims (window_id, class, claimant, household, status, body, geometry, bbox, stake, data, slug, supersedes) VALUES ($1,'sited','sbx-bravo',$2,'pending','NEW WORDS stool.',$3,$4::box,0,$5,$6,(SELECT id FROM marks WHERE slug=$6))`,
    [WIN + 1, B, JSON.stringify({ slug: M.stool.id, at: { x: 1001, y: 1 }, extent: T }), box({ x: 1001, y: 1 }, T), JSON.stringify({ by: "sbx-bravo", kind: "sited", class: "thing" }), M.stool.id]));
  const r = rule(h.id); assert.equal(r.status, 0, (r.stdout + r.stderr).slice(-1500)); assert.match(r.stdout, /its maker had asked another place for sbx-bravo\/a-stool, which falls away/);
  assert.deepEqual(await whatMoved(), { came: COMES, stayed: STAYS }); assert.equal((await markOf(M.stool)).body, M.stool.body, "the change still waits");
  settled(clear(WIN + 1));
  assert.deepEqual(await whatMoved(), { came: COMES, stayed: STAYS }, "and the settlement leaves it at its new place"); assert.equal((await markOf(M.stool)).body, "NEW WORDS stool.");
});
