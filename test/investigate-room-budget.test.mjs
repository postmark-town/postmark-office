// investigate-room-budget.test.mjs — A ROOM'S READ MAY ASK FOR UP TO THE PAGE'S FORTY THINGS (POS-2191).
//
//   "The read for a room may say how many things it wants, up to the page's existing 40. Without that word, everything stays as
//   it is. Who may see what does not change." (POS-2191's description, 2027-01-01)
//
// The world is a REAL git fixture clone, built from the town's own world-state.json and tools (world-investigate-image.test.mjs's
// way: the door reads published state out of git), with invented marks planted far from the town: an open hall holding 45 things,
// each a little further from its centre than the last, so the engine's nearest-first order names them 00, 01, … 44; and a closed
// place (a dungeon) with a room of 20 things inside, which a reader outside is not told.
//
//   DEFAULT  no word, an empty one, or one that is no whole number from 1: the answer is the answer without it, byte for byte,
//            and the hall shows the engine's own twelve
//   ASKED    budget=40 shows the 13th and the 40th, in order; budget=5 shows five; a larger ask shows forty and no more
//   SIGHT    the closed place read from outside with budget=40 tells nothing the default did not: none of the inside
//   THE GET  GET /world/investigate carries `budget` through a running office (the same answers over HTTP)
//
// Flip: drop `budget: p.get("budget")` from server.mjs's /world/investigate arm and THE GET reds; drop the Math.min in
// world.mjs § investigateBudget and ASKED reds at the over-large ask.
//
//   node --test test/investigate-room-budget.test.mjs
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";
import { NO_WORLD, worldClone } from "./fixture-paths.mjs";
import { awaitListening } from "./spawn-office.mjs";
import { seedStaticKeys } from "./helpers/static-keys.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE_WORLD = worldClone();
const SKIP = !SOURCE_WORLD && NO_WORLD;

const HALL = "fixture/the-big-hall", KEEP = "fixture/the-keep", KEEP_ROOM = "fixture/the-keep-room";
const HALL_AT = { x: 900000, y: 900000 }, KEEP_AT = { x: 950000, y: 900000 };
const thing = (i) => `fixture/thing-${String(i).padStart(2, "0")}`;
const hidden = (i) => `fixture/keep-thing-${String(i).padStart(2, "0")}`;

// ── the fixture clone ──
const repo = tempDir("pm-room-budget-");
if (SOURCE_WORLD) {
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  mkdirSync(join(repo, "WORLD"), { recursive: true });
  cpSync(join(SOURCE_WORLD, "WORLD", "skeleton.json"), join(repo, "WORLD", "skeleton.json"));
  cpSync(join(SOURCE_WORLD, "tools"), join(repo, "tools"), { recursive: true });   // the town's own engine, never a stand-in
  const state = JSON.parse(readFileSync(join(SOURCE_WORLD, "WORLD", "world-state.json"), "utf8"));
  const template = (state.marks ?? []).find((m) => m.kind === "sited" && m.at && m.extent && !m.class) ?? state.marks[0];
  const sited = (id, at, extent, more = {}) => ({ ...template, id, by: "fixture", slug: id.split("/")[1], at, extent, body: `${id}, invented.`,
    image: undefined, weight: 0, stamps: 0, ...more });
  state.marks = [
    ...(state.marks ?? []),
    sited(HALL, HALL_AT, { w: 200, h: 200 }),
    ...Array.from({ length: 45 }, (_, i) => sited(thing(i), { x: HALL_AT.x + 1 + 2 * i, y: HALL_AT.y }, { w: 1, h: 1 })),
    sited(KEEP, KEEP_AT, { w: 300, h: 300 }, { class: "dungeon" }),
    sited(KEEP_ROOM, KEEP_AT, { w: 200, h: 200 }),
    ...Array.from({ length: 20 }, (_, i) => sited(hidden(i), { x: KEEP_AT.x + 1 + 2 * i, y: KEEP_AT.y }, { w: 1, h: 1 })),
  ];
  writeFileSync(join(repo, "WORLD", "world-state.json"), JSON.stringify(state));
  git("init", "-q", "-b", "main"); git("config", "user.email", "fixture@postmark.test"); git("config", "user.name", "fixture");
  git("add", "-A"); git("commit", "-qm", "fixture world");
  process.env.WORLD_CLONE = repo;
}
const { worldInvestigate, investigateBudget, INVESTIGATE_BUDGET_MAX } = await import("../src/world.mjs");
const kids = (r) => (r.children ?? []).filter((c) => !c.entity).map((c) => c.id);
const range = (n) => Array.from({ length: n }, (_, i) => thing(i));

test("the word, bounded: a whole number from 1, at most the page's 40; anything else is no word", () => {
  assert.equal(INVESTIGATE_BUDGET_MAX, 40);
  for (const none of [undefined, null, "", "0", "-3", "2.5", "abc", "NaN", "Infinity"]) assert.equal(investigateBudget(none), null, String(none));
  assert.deepEqual(["1", "13", "40", "41", "1000", "1e6", 7].map(investigateBudget), [1, 13, 40, 40, 40, 40, 7]);
});

test("DEFAULT: without the word the answer is the answer it always was, and the hall shows the engine's own twelve", { skip: SKIP }, async () => {
  const bare = await worldInvestigate({ mark: HALL }, null);
  assert.deepEqual(kids(bare), range(12), "nearest first, cut at twelve");
  for (const none of [undefined, null, "", "0", "-1", "2.5", "many"])
    assert.deepEqual(await worldInvestigate({ mark: HALL }, null, { budget: none }), bare, `budget ${JSON.stringify(none)} is no word`);
});

test("ASKED: the 13th and the 40th are told, in order; a smaller ask is smaller; a larger one is forty and no more", { skip: SKIP }, async () => {
  const forty = await worldInvestigate({ mark: HALL }, null, { budget: "40" });
  assert.deepEqual(kids(forty), range(40), "the first forty, nearest first: the 13th and the 40th among them");
  assert.deepEqual(kids(await worldInvestigate({ mark: HALL }, null, { budget: "13" })), range(13));
  assert.deepEqual(kids(await worldInvestigate({ mark: HALL }, null, { budget: "5" })), range(5));
  for (const big of ["41", "45", "1000", "1e9"]) assert.deepEqual(kids(await worldInvestigate({ mark: HALL }, null, { budget: big })), range(40), `budget ${big} is the page's forty`);
  const bare = await worldInvestigate({ mark: HALL }, null);
  const { children: _a, ...restForty } = forty, { children: _b, ...restBare } = bare;
  assert.deepEqual(Object.keys(restForty).sort(), Object.keys(restBare).sort(), "the same read, only longer");
});

test("SIGHT: a closed place read from outside with the page's forty tells nothing the default did not", { skip: SKIP }, async () => {
  const bare = await worldInvestigate({ mark: KEEP }, null), forty = await worldInvestigate({ mark: KEEP }, null, { budget: "40" });
  assert.deepEqual(forty, bare, "who may see what does not change");
  const told = JSON.stringify(forty);
  for (let i = 0; i < 20; i++) assert.ok(!told.includes(hidden(i)), `${hidden(i)} stays inside`);
});

// ── THE GET, through a running office ──
let office = null;
after(() => { if (office && office.exitCode === null) office.kill(); });
test("THE GET: /world/investigate carries budget through a running office, bounded, and without it answers as before", { skip: SKIP }, async () => {
  const tmp = tempDir("pm-room-budget-office-");
  office = spawn(process.execPath, [join(ROOT, "src", "server.mjs"), "--port", "0",
    "--oauth-db", seedStaticKeys(join(tmp, "oauth.db"), "pm_room_budget_key=keemin:wright"), "--roles-db", join(tmp, "roles.db")], {
    env: { ...process.env, WORLD_CLONE: repo, WORLD2_PG: "", WORLD_GRAPH_NONE: "1", VOICES_LOG: join(tmp, "voices.jsonl"),
      WORLD_STORE_DB: join(tmp, "no-world.db"), TOWN_PUSH: "", TOWN_SINGLE_LOG: "" },
    stdio: ["ignore", "pipe", "pipe"] });
  let base = null;
  office.stdout.on("data", (d) => { const m = /listening on :(\d+)/.exec(String(d)); if (m) base = `http://127.0.0.1:${m[1]}`; });
  await awaitListening(office);
  const get = async (q) => { const r = await fetch(`${base}/world/investigate?mark=${encodeURIComponent(HALL)}${q}`); assert.equal(r.status, 200); return r.json(); };
  assert.deepEqual(kids(await get("")), range(12), "no word: the engine's twelve");
  assert.deepEqual(kids(await get("&budget=40")), range(40), "the page's forty");
  assert.deepEqual(kids(await get("&budget=1000")), range(40), "no more than forty");
  assert.deepEqual(kids(await get("&budget=-1")), range(12), "no whole number from 1 is no word");
  const kept = await fetch(`${base}/world/investigate?mark=${encodeURIComponent(KEEP)}&budget=40`).then((r) => r.text());
  assert.ok(!kept.includes(hidden(0)), "and the closed place keeps its inside over HTTP too");
});
