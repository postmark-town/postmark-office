// a-given-thing-moves-with-its-owners-parcel.test.mjs: WHATEVER ITS MAKER AND ITS OWNER DO IN ONE WINDOW (CORE-442).
//
//   node --import ./test/helpers/sparse-guard.mjs --import ./test/helpers/world-pins-env.mjs --test test/a-given-thing-moves-with-its-owners-parcel.test.mjs
//
// THE LAW (LOGOS/edit-law.md § Amend, World #654): what a household owns moves with its ground, what it made and gave away stays, and "its maker's waiting
// change to its words never holds your move up: the thing goes along, and the change is settled on it at its new place." Where the change also asks
// another place, the owner's move decides where the thing stands, and the rest of the change counts.
//
// THE RIG: the real clearing (clearing-job.mjs), then the real seal and the real printout over a small World with the real engine. Every thing is FILED IN
// THE YARD'S FOLDER, where the printout asks whether a mark stands in the one its folder names: a mark keeps its folder for good, whoever owns it since.
// Alfa and Bravo each have a yard; `made` and `owner` of each thing are in its name. Every place is read back from the printed World's own fold.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { startStore } from "./helpers/embedded-store.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { pinFixtureWorld } from "./helpers/world-pins-fixture.mjs";
import { renderRecord } from "../world2/tools/mark-render.mjs";
import { sealSnapshot } from "../world2/tools/world-snapshot-seal.mjs";
import { printSettlement, recordPrintout } from "../world2/tools/settlement-printout.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PINNED = process.env.WORLD_CLONE ?? join(ROOT, "world-clone");
const store = await startStore({ db: "given_things_print" });
after(() => store.stop());
const skip = store.skip ?? (existsSync(join(PINNED, "tools", "marks-fold.mjs")) ? false : "no World clone here");

const git = (repo, ...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", maxBuffer: 1 << 28 }).trim();
const as = async (role, fn) => { const c = await store.connect(role); try { return await fn((t, a) => c.query(t, a)); } finally { await c.end(); } };
const read = (sql, args = []) => as("world2_owner", async (q) => (await q(sql, args)).rows);
const box = (p, e) => `((${p.x - e.w / 2},${p.y - e.h / 2}),(${p.x + e.w / 2},${p.y + e.h / 2}))`;

/** A World of its own: the pinned one's engine and files, its root mark, and no other mark. */
const WORLD = join(tempDir("given-things-"), "world");
if (!skip) {
  cpSync(join(PINNED, "tools"), join(WORLD, "tools"), { recursive: true });
  for (const f of readdirSync(join(PINNED, "WORLD"), { withFileTypes: true })) if (f.name !== "marks") cpSync(join(PINNED, "WORLD", f.name), join(WORLD, "WORLD", f.name), { recursive: true });
  mkdirSync(join(WORLD, "WORLD", "marks", "let-there-be-light"), { recursive: true });
  cpSync(join(PINNED, "WORLD", "marks", "let-there-be-light", "mark.md"), join(WORLD, "WORLD", "marks", "let-there-be-light", "mark.md"));
  writeFileSync(join(WORLD, "WORLD", "settlement-publications.json"), `${JSON.stringify({ version: 1, published: {} }, null, 2)}\n`);
  writeFileSync(join(WORLD, "WORLD", "world-state.json"), `${JSON.stringify({ marks: [] })}\n`);
  execFileSync("git", ["init", "-q", "-b", "main", WORLD]);
  for (const [k, v] of [["user.name", "t"], ["user.email", "t@example.invalid"], ["core.autocrlf", "false"]]) git(WORLD, "config", k, v);
}
const fileAt = (path) => join(WORLD, path);
const commit = (what) => { git(WORLD, "add", "-A"); git(WORLD, "commit", "-qm", what); return git(WORLD, "rev-parse", "HEAD"); };


const YARDS = { alfa: { slug: "alfa/the-yard", at: { x: 2000, y: 6000 } }, bravo: { slug: "bravo/the-yard", at: { x: -4000, y: 1000 } } };
const EXT = { w: 200, h: 200 }, SMALL = { w: 4, h: 4 }, other = { alfa: "bravo", bravo: "alfa" }, HOUSE = { alfa: "hh:alfas", bravo: "hh:bravos" };
/** Made by `maker`, owned by `owner`, filed in and standing on `yard`'s yard. */
const thing = (maker, owner, yard, dx) => ({ slug: `${maker}/made-by-${maker}-owned-by-${owner}-on-${yard}s`, maker, owner, yard, at: { x: YARDS[yard].at.x + dx, y: YARDS[yard].at.y + 5 }, dir: `WORLD/marks/${yard}/the-yard/made-by-${maker}-owned-by-${owner}-on-${yard}s` });
const THINGS = ["alfa", "bravo"].flatMap((yard) => [thing("alfa", "alfa", yard, 10), thing("alfa", "bravo", yard, 20), thing("bravo", "alfa", yard, 30), thing("bravo", "bravo", yard, 40)]);
// a cup of alfa's own, which stands in the gift where a test makes that one wide
const CUP = { ...thing("alfa", "alfa", "alfa", 32), slug: "alfa/a-cup", dir: "WORLD/marks/alfa/the-yard/a-cup" }; THINGS.push(CUP);
const pick = (maker, owner, yard = "alfa") => THINGS.find((t) => t.maker === maker && t.owner === owner && t.yard === yard);
const ALL = [...Object.entries(YARDS).map(([h, y]) => ({ ...y, maker: h, owner: h, dir: `WORLD/marks/${y.slug}`, from: { x: 0, y: 0 }, ext: EXT, kind: "sited" })), ...THINGS.map((t) => ({ ...t, from: YARDS[t.yard].at, ext: SMALL, kind: "sited", class: "thing" })),
  // alfa's parcel, where the yard takes the gift: there a thing of alfa's needs no stamp
  { slug: "alfa/home", at: { x: 2530, y: 6005 }, maker: "alfa", owner: "alfa", dir: "WORLD/marks/alfa/home", from: { x: 0, y: 0 }, ext: { w: 25, h: 25 }, kind: "parcel" }];
const WIDER = { w: 30, h: 30 }, WIN = 700, TOWN = "t".repeat(40), LAW = "l".repeat(40), id = (n) => `d0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
let base = null, folded = true, settlement = 90000;

/** The town as it stands before each test: printed, sealed, and each thing given away on record where its owner didn't make it. */
async function seed({ inHands = [], wide = [], bare = [] } = {}) {
  if (base) { git(WORLD, "reset", "-q", "--hard", base); git(WORLD, "clean", "-fdq"); }
  else {
    for (const m of ALL) { mkdirSync(dirname(fileAt(`${m.dir}/mark.md`)), { recursive: true });
      writeFileSync(fileAt(`${m.dir}/mark.md`), renderRecord({ slug: m.slug, kind: m.kind, owner: m.maker, body: "Old words.", geometry: { at: { x: m.at.x - m.from.x, y: m.at.y - m.from.y }, extent: m.ext }, data: { by: m.maker, date: "2026-08-20", ...(m.class ? { class: m.class } : {}), ...(m.owner !== m.maker ? { owned_by: m.owner } : {}) } })); }
    writeFileSync(fileAt("WORLD/settlement-publications.json"), `${JSON.stringify({ version: 1, published: Object.fromEntries(ALL.map((m) => [m.slug, { household: HOUSE[m.maker].slice(3), path: `${m.dir}/mark.md`, class: "commons" }])) }, null, 2)}\n`);
    base = commit("a small World"); pinFixtureWorld(WORLD); folded = false;
  }
  await as("world2_owner", async (q) => {
    await q("TRUNCATE acts, escrow_projection, stamp_projection, claims, marks, windows, settlements, settlement_publications, world_snapshots, projection_heads, households, household_pins CASCADE");
    await q("INSERT INTO projection_heads (repo, sha, ingested_at) VALUES ('world-law',$1,now()),('town',$2,now())", [LAW, TOWN]);
    await q("INSERT INTO households (slug, ord, name, residents, since, declared_by, accounts) VALUES ('alfas', 0, 'Alfa', ARRAY['alfa'], '2026-08-01', 'alfa', '[]'), ('bravos', 1, 'Bravo', ARRAY['bravo'], '2026-08-01', 'bravo', '[]')");
    await q("INSERT INTO stamp_projection (town_sha, handle, household, balance) VALUES ($1, 'bravo', $2, 5)", [TOWN, HOUSE.bravo]);
    await q("INSERT INTO household_pins (handle, login, gh_id, pinned) VALUES ('alfa', 'alfa', 204, '2026-08-01'), ('bravo', 'bravo', 205, '2026-08-01')");
    for (const w of [WIN - 1, WIN]) await q("INSERT INTO windows (id, opens_at, closes_at, status, cleared_at, receipts) VALUES ($1::int, $5::timestamptz + ($1::int - 700) * interval '12 hours', $5::timestamptz + ($1::int - 699) * interval '12 hours', $2, $3, $4)", [w, w === WIN ? "open" : "closed", w === WIN ? null : new Date().toISOString(), w === WIN ? null : JSON.stringify({ hold_through: 0 }), new Date(Date.now() - 6 * 3600e3).toISOString().slice(0, 13) + ":00:00Z"]);
    for (const [i, m] of ALL.entries()) { const held = inHands.includes(m.slug);
      const ext = wide.includes(m.slug) ? WIDER : m.ext, g = JSON.stringify(held ? { slug: m.slug } : { slug: m.slug, at: m.at, extent: ext }), b = held ? null : box(m.at, ext);
      const data = JSON.stringify({ by: m.maker, kind: m.kind, date: "2026-08-20", tier: "home", ...(m.class ? { class: m.class } : {}), ...(m.owner !== m.maker ? { owned_by: m.owner } : {}), ...(held ? { held_by: m.owner, _placed: { at: m.at, extent: m.ext } } : {}), ...(m.class ? { _parentMarkId: YARDS[m.yard].slug } : {}) });
      await q("INSERT INTO claims (id, window_id, class, claimant, household, status, decided_at, body, geometry, bbox, stake, data, slug) VALUES ($1,$2,$3,$4,$5,'locked',now(),'Old words.',$6,$7::box,0,$8,$9)", [id(i + 1), WIN - 1, m.kind, m.maker, HOUSE[m.maker], g, b, data, m.slug]);
      await q("INSERT INTO marks (id, slug, kind, owner, household, body, geometry, bbox, status, locked_window, data) VALUES ($1,$2,$3,$4,$5,'Old words.',$6,$7::box,'standing',$8,$9)", [id(i + 1), m.slug, m.kind, m.maker, HOUSE[m.maker], g, b, WIN - 1, data]);
      await q("INSERT INTO settlement_publications (slug, class, stale, ord, from_window) VALUES ($1, 'commons', false, $2, $3)", [m.slug, i, WIN - 1]);
      if (!bare.includes(m.slug)) await q("INSERT INTO escrow_projection (town_sha, mark, holder, household, own_household, n, weight_k) VALUES ($1,$2,$3,$4,$4,1,1)", [TOWN, m.slug, m.maker, HOUSE[m.maker]]);
      if (m.owner !== m.maker || held) { // given for good, and set down where it stands unless it is in hand
        await q("INSERT INTO acts (at, crossing, actor, action, object, class, payload, household) VALUES (now(), $1, $2, 'give', $3, 'holding', $4, $5)", [WIN - 1, m.maker, m.slug, JSON.stringify({ thing: m.slug, holder: m.owner, previous_holder: m.maker, made_by: m.maker, policy: "cascade" }), HOUSE[m.maker]]);
        if (!held) await q("INSERT INTO acts (at, crossing, actor, action, object, at_anchor, at_dx, at_dy, class, payload, household) VALUES (now(), $1, $2, 'drop', $3, 'the-town/let-there-be-light', $4, $5, 'holding', $6, $7)", [WIN - 1, m.owner, m.slug, m.at.x, m.at.y, JSON.stringify({ thing: m.slug, holder: null, previous_holder: m.owner, made_by: m.maker, policy: "detach" }), HOUSE[m.owner]]);
      } }
    // all of that is long past: the last settlement has printed every hand and every set-down
    await q("UPDATE windows SET receipts = jsonb_build_object('hold_through', (SELECT coalesce(max(id), 0) FROM acts)) WHERE id = $1", [WIN - 1]);
  });
  await seal(WIN - 1); await read("UPDATE world_snapshots SET printout_sha = $1, printed_at = now() WHERE window_id = $2", [base, WIN - 1]);
  // once, a quiet settlement: the printed World then holds its own fold, which says where each mark stood before the next one
  if (!folded) { folded = true; await settle(); base = git(WORLD, "rev-parse", "HEAD"); await seed({ inHands, wide, bare }); }
}
const seal = (w) => as("clearing_job", async (q) => { await q("BEGIN"); await sealSnapshot(q, { windowId: w, settlement: ++settlement }); await q("COMMIT"); });
let clock = 0;
/** A household changes a mark of its making: its claim, as the leave door files it, in the window that is open. */
const change = async (m, { at = null, ext = null, body = "New words.", late = false } = {}) => { const mark = ALL.find((x) => x.slug === m.slug), g = { slug: m.slug, at: at ?? mark.at, extent: ext ?? mark.ext };
  const [a] = await read("INSERT INTO acts (at, crossing, actor, action, object, class, payload) VALUES (now(), $1, $2, 'amend', $3, 'mark', '{}') RETURNING id::text", [WIN, mark.maker, m.slug]);
  await read("INSERT INTO claims (window_id, class, claimant, household, status, submitted_at, body, geometry, bbox, stake, data, slug, supersedes) VALUES ((SELECT max(id) FROM windows WHERE status = 'open'),$1,$2,$3,'pending',CASE WHEN $10 THEN (SELECT max(closes_at) FROM windows WHERE status = 'open') ELSE now() END + $4 * interval '1 millisecond',$5,$6,$7::box,$10::int,$8,$9,(SELECT id FROM marks WHERE slug = $9))",
    [mark.kind, mark.maker, HOUSE[mark.maker], ++clock, body, JSON.stringify(g), box(g.at, g.extent), JSON.stringify({ by: mark.maker, kind: mark.kind, ...(mark.class ? { class: mark.class } : {}), date: "2026-08-21", _act_id: a.id }), m.slug, late]); };
const clear = (w) => { const r = spawnSync(process.execPath, [join(ROOT, "world2", "tools", "clearing-job.mjs"), "--window", String(w)], { cwd: ROOT, encoding: "utf8", env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WORLD2_CLEARING_URL: store.url("clearing_job") } }); assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`.slice(-1500)); return r.stdout; };
/** The clearing, then its World sealed with a settlement's number and printed, as the crossing does. Answers the clearing's log. */
async function settle(w = WIN) {
  const log = clear(w);
  await read("DELETE FROM world_snapshots WHERE window_id = $1", [w]); await seal(w);
  const printed = await as("clearing_job", (q) => printSettlement(q, { world: WORLD, window: w, stakes: ALL.map((m) => ({ mark: m.slug, holder: m.maker, n: 1 })) }));
  await as("clearing_job", (q) => recordPrintout(q, { window: w, commit: printed.commit }));
  return log;
}
/** The printed World's own fold: where a mark stands and its size. */
const printed = (m) => { assert.ok(existsSync(fileAt(`${m.dir}/mark.md`)), `${m.slug} is filed where it was`);
   const x = JSON.parse(readFileSync(fileAt("WORLD/world-state.json"), "utf8")).marks.find((y) => y.id === m.slug); return x ? { at: x.at ?? null, w: x.extent?.w ?? null, body: String(x.body ?? "").trim() } : null; };
const off = (p, dx, dy) => ({ x: p.x + dx, y: p.y + dy });
const FAR = 500, yard = ALL[0], moved = (m) => off(m.at, FAR, 0);
/** Both orders of two acts. */
const orders = (name, a, b, fn, more = {}) => { for (const [how, acts] of [["the change first", [b, a]], ["the move first", [a, b]]]) test(`${name} (${how})`, { skip }, async () => { await seed(more); for (const act of acts) await act(); await fn(); }); };
const yardMoves = () => change(yard, { at: moved(yard), body: "Old words." });

const GIFT = pick("bravo", "alfa"), GAVE = pick("alfa", "bravo"), MINE = pick("alfa", "alfa"), THEIRS = pick("bravo", "bravo");
/** What every move of alfa's yard does to the other things on it. */
const therest = (...but) => { for (const m of [MINE, GIFT, GAVE, THEIRS, CUP]) if (!but.includes(m)) assert.deepEqual(printed(m).at, m.owner === "alfa" ? moved(m) : m.at, m.slug); assert.deepEqual(printed(yard).at, moved(yard)); };

test("the control: alfa's yard moves and nobody changes anything", { skip }, async () => { await seed(); await yardMoves(); await settle(); therest(); });
orders("the maker changes the words of a gift while its owner moves the yard: both move, and the new words stand at the new place", yardMoves, () => change(GIFT), async () => {
  const log = await settle(); therest(); assert.deepEqual(printed(GIFT), { at: moved(GIFT), w: 4, body: "New words." }); assert.doesNotMatch(log, /falls away/); });
orders("the maker asks another place for a gift while its owner moves the yard: the move decides where it stands, the words count, and the log says so", yardMoves, () => change(GIFT, { at: off(GIFT.at, 7, 9) }), async () => {
  const log = await settle(); therest(); assert.deepEqual(printed(GIFT), { at: moved(GIFT), w: 4, body: "New words." }); assert.match(log, new RegExp(`its maker had asked another place for ${GIFT.slug}, which falls away`)); });
orders("the maker takes the gift's place off the yard altogether: the same", yardMoves, () => change(GIFT, { at: off(GIFT.at, 60, 0) }), async () => { await settle(); therest(); assert.equal(printed(GIFT).body, "New words."); });
orders("the maker makes a gift far larger than the yard: it goes along at its new size, and nothing stops", yardMoves, () => change(GIFT, { ext: { w: 900, h: 900 } }), async () => { await settle(); therest(); assert.deepEqual(printed(GIFT), { at: moved(GIFT), w: 900, body: "New words." }); });
orders("a household changes the place of a thing it gave away and moves its own yard, where that thing is filed: the settlement prints, and the thing stands where its maker put it", yardMoves, () => change(GAVE, { at: off(GAVE.at, 3, 2) }), async () => {
  await settle(); therest(GAVE); assert.deepEqual(printed(GAVE), { at: off(GAVE.at, 3, 2), w: 4, body: "New words." }); });
orders("another household's own thing, filed in the yard, is changed as the yard leaves: as ever, it stands where its maker put it", yardMoves, () => change(THEIRS, { at: off(THEIRS.at, 3, 2) }), async () => { await settle(); therest(THEIRS); assert.deepEqual(printed(THEIRS).at, off(THEIRS.at, 3, 2)); });
test("a thing printed in somebody's hands and filed in the yard, a gift or alfa's own, holds nothing up", { skip }, async () => {
  await seed({ inHands: [GIFT.slug, MINE.slug] }); await yardMoves(); await settle(); therest(GIFT, MINE); for (const m of [GIFT, MINE]) assert.equal(printed(m).at, null); });
test("alfa's own thing with alfa's own change waiting refuses alfa's move, as before, and the settlement prints", { skip }, async () => {
  await seed(); await yardMoves(); await change(MINE); const log = await settle(); void log; assert.deepEqual([printed(yard).at, printed(MINE)], [yard.at, { at: MINE.at, w: 4, body: "New words." }]); });
test("the next settlement prints too, and leaves everything where the move put it", { skip }, async () => {
  await seed(); await change(GIFT, { at: off(GIFT.at, 7, 9) }); await change(GAVE, { at: off(GAVE.at, 3, 2) }); await yardMoves(); await settle(); await settle(WIN + 1); therest(GAVE); assert.deepEqual([printed(GIFT).body, printed(GAVE).at], ["New words.", off(GAVE.at, 3, 2)]); });
orders("the owner's move is refused after all (a change of alfa's own waits): the maker's change counts in full, the place it asks for too", yardMoves, () => change(GIFT, { at: off(GIFT.at, 7, 9) }), async () => {
  await change(MINE); const log = await settle(); assert.deepEqual([printed(yard).at, printed(GIFT)], [yard.at, { at: off(GIFT.at, 7, 9), w: 4, body: "New words." }]); assert.doesNotMatch(log, /falls away/); });
orders("a gift with other things standing in it, moved by its maker while its owner moves the yard: each goes along once, by the yard's move alone", yardMoves, () => change(GIFT, { at: off(GIFT.at, 7, 9), ext: WIDER }), async () => { await settle(); therest(); }, { wide: [GIFT.slug] });
test("the same gift moved by its maker alone: what its owner owns in it goes along with it", { skip }, async () => {
  await seed({ wide: [GIFT.slug] }); await change(GIFT, { at: off(GIFT.at, 7, 9), ext: WIDER }); await settle(); assert.deepEqual([GIFT, CUP, MINE, GAVE, yard].map((m) => printed(m).at), [off(GIFT.at, 7, 9), off(CUP.at, 7, 9), MINE.at, GAVE.at, yard.at]); });
orders("the same gift, and the owner's move is refused after all: the gift moves as its maker asked, and what stands in it comes along", yardMoves, () => change(GIFT, { at: off(GIFT.at, 7, 9), ext: WIDER }), async () => {
  await change(MINE); await settle(); assert.deepEqual([GIFT, CUP, MINE, yard].map((m) => printed(m).at), [off(GIFT.at, 7, 9), off(CUP.at, 7, 9), MINE.at, yard.at]); }, { wide: [GIFT.slug] });
orders("the place its maker asks for would need a stamp, and there is none behind it: that place falls away, so nothing is asked for it and the words count", yardMoves, () => change(GIFT, { at: off(GIFT.at, 3000, 0) }), async () => { await settle(); therest(); assert.equal(printed(GIFT).body, "New words."); }, { bare: [GIFT.slug] });
test("a gift whose maker is on no household's list any more: it is left where it stands and named, and the yard moves", { skip }, async () => {
  await seed(); await as("world2_owner", async (q) => { await q("DELETE FROM household_pins WHERE handle = 'bravo'"); await q("UPDATE households SET residents = ARRAY['somebody-else'] WHERE slug = 'bravos'"); });
  await yardMoves(); const log = clear(WIN); // the store alone: how a mark of somebody off the roll is printed or held is the settlement's own decision (POS-2025)
  const at = new Map((await read("SELECT slug, geometry->'at' AS at FROM marks")).map((r) => [r.slug, r.at]));
  assert.deepEqual([yard, MINE, GIFT, GAVE, THEIRS].map((m) => at.get(m.slug)), [moved(yard), moved(MINE), GIFT.at, GAVE.at, THEIRS.at]); assert.match(log, new RegExp(`${GIFT.slug} stayed behind \\(its maker bravo is on no household's list`)); });

// THE CHANGE WAITS ON: filed after the window closed, with a stamp the ledger hasn't got yet, it goes on to the next window. The yard moves to open ground.
const OPEN = (m) => off(m.at, 0, 900), toOpenGround = () => change(yard, { at: OPEN(yard), body: "Old words." });
const stampLands = () => read("INSERT INTO escrow_projection (town_sha, mark, holder, household, own_household, n, weight_k) VALUES ($1,$2,'bravo',$3,$3,1,1)", [TOWN, GIFT.slug, HOUSE.bravo]);
for (const [what, more] of [["words", {}], ["words and another place", { at: off(GIFT.at, 7, 9) }], ["words and its size", { ext: { w: 6, h: 6 } }]])
  orders(`the maker's change of a gift (${what}) goes on to the next window while its owner moves the yard: it is settled where the move put the gift`, toOpenGround, () => change(GIFT, { ...more, late: true }), async () => {
    assert.match(await settle(), new RegExp(`carried: ${GIFT.slug}`)); assert.deepEqual([printed(yard).at, printed(GIFT)], [OPEN(yard), { at: OPEN(GIFT), w: 4, body: "Old words." }]);
    await stampLands(); await settle(WIN + 1); assert.deepEqual(printed(GIFT), { at: OPEN(GIFT), w: more.ext?.w ?? 4, body: "New words." }); }, { bare: [GIFT.slug] });
test("the same change, and the owner's move is refused: it waits as its maker filed it, and counts in full at the next settlement", { skip }, async () => {
  await seed({ bare: [GIFT.slug] }); await toOpenGround(); await change(MINE); await change(GIFT, { at: off(GIFT.at, 400, 0), late: true }); await settle(); assert.deepEqual([printed(yard).at, printed(GIFT).at], [yard.at, GIFT.at]);
  await stampLands(); await settle(WIN + 1); assert.deepEqual(printed(GIFT), { at: off(GIFT.at, 400, 0), w: 4, body: "New words." }); });
