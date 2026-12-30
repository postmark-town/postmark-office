// town-moon-rocks.test.mjs — FIVE MARKS, ONCE (POS-1881; tools/town-moon-rocks.mjs).
//
// Wright's scope, 30 December 2026: the town's five Moon Rocks and no other mark; words and places #574's byte for byte; a
// dry run that writes nothing; refused where any has a row or a claim, or where the text differs; a second run does nothing.
//
// A real store, and a small World in real git read by the World's own pinned engine. The five are written into it from the
// tool's own words and places, and git names each file's bytes: the same names #574's files have.

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startStore } from "./helpers/embedded-store.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { ROCKS, SLUGS, fileOf, rocksOf, run, storeRefusal, textRefusal } from "../tools/town-moon-rocks.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const office = (p) => import(new URL(`../${p}`, import.meta.url).href);
const textOf = (r) => `---\nkind: thing\nby: the-town\ndate: 2026-12-24\nat: { x: ${r.at.x}, y: ${r.at.y} }\nextent: { w: ${r.extent.w}, h: ${r.extent.h} }\n---\n\n${r.body}\n`;

const dir = tempDir("moon-rocks-");
const git = (...a) => execFileSync("git", ["-C", dir, "-c", "user.name=fixture", "-c", "user.email=fixture@test.invalid", "-c", "core.autocrlf=false", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const put = (p, text) => { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), text); };
const commit = (subject) => { git("add", "-A"); git("commit", "-qm", subject); return git("rev-parse", "HEAD"); };
git("init", "-q", "-b", "main");
mkdirSync(join(dir, "tools"));
for (const f of readdirSync(join(ROOT, "src", "world-pins", "tools"))) copyFileSync(join(ROOT, "src", "world-pins", "tools", f), join(dir, "tools", f));
put("STATE/log/1.jsonl", `${JSON.stringify({ at: "2026-12-24T00:00:00Z", type: "legacy:emission", actor: "nobody", payload: { crossing: 1 } })}\n`);
put("STATE/log/1.meta.json", JSON.stringify({ crossing: 1, covers_from: "2026-12-24T00:00:00.000Z" }));
put("WORLD/households.json", JSON.stringify({ households: {} }));
put("WORLD/skeleton.json", JSON.stringify({}));
put("WORLD/marks/let-there-be-light/mark.md", "---\nkind: sited\nby: the-town\ntier: constitution\nat: { x: 0, y: 0 }\nextent: { w: 400000, h: 400000 }\n---\n\nLet there be light.\n");
put("WORLD/marks/sable/a-hand-planted-well/mark.md", "---\nkind: sited\nby: sable\ndate: 2026-12-20\nat: { x: 10, y: 10 }\nextent: { w: 2, h: 2 }\n---\n\nA well nobody asked this tool about.\n");
const BEFORE = commit("a small World");
for (const r of ROCKS) put(fileOf(r.slug), textOf(r));
const AUTHORS = commit("five Moon Rocks");

const store = await startStore({ db: "moon_rocks_test" });
const skip = store.skip ?? false;
after(async () => { await store.stop(); rmSync(dir, { recursive: true, force: true }); });
const owner = async (fn) => { const c = await store.connect("world2_owner"); try { return await fn(c); } finally { await c.end(); } };
const read = (sql, ...args) => owner(async (c) => (await c.query(sql, args)).rows);
const fresh = () => owner(async (c) => {
  await c.query("TRUNCATE claims, marks, windows CASCADE");
  await c.query("INSERT INTO windows (id, opens_at, closes_at, status) VALUES (7, now() - interval '1 hour', now() + interval '11 hours', 'open')");
});
const go = (o = {}) => owner((c) => run(c, { office, worldRepo: dir, sha: AUTHORS, authors: AUTHORS, ...o }));
const held = async () => ({ marks: (await read("SELECT slug FROM marks ORDER BY slug")).map((r) => r.slug), claims: (await read("SELECT slug, status, stake FROM claims ORDER BY slug")).map((r) => `${r.slug} ${r.status} ${r.stake}`) });
const NOTHING = { marks: [], claims: [] };

test("the five are #574's, byte for byte: their words and places here make files git gives the same names", () => {
  assert.equal(ROCKS.length, 5);
  for (const r of ROCKS) assert.equal(git("rev-parse", `${AUTHORS}:${fileOf(r.slug)}`), r.blob, r.slug);
});

test("a text one letter off, or not there, is refused; so is anything of the five already in the store", () => {
  const at = Object.fromEntries(ROCKS.map((r) => [fileOf(r.slug), r.blob]));
  assert.equal(textRefusal((p) => at[p]), null);
  assert.match(textRefusal((p) => (p === fileOf(SLUGS[2]) ? "0".repeat(40) : at[p])), /ice-shadow is not #574's text$/);
  assert.match(textRefusal((p) => (p === fileOf(SLUGS[0]) ? null : at[p])), /crater-rim is not there$/);
  assert.equal(storeRefusal([], []), null);
  assert.match(storeRefusal([{ slug: SLUGS[0], status: "retired" }], []), /crater-rim has a row \(retired\)/);
  assert.match(storeRefusal([], [{ slug: SLUGS[4], status: "pending" }]), /regolith-plain has a claim \(pending\)/);
});

test("a plan that isn't exactly the five as reviewed is refused: one missing, one moved, one given, one from another commit", () => {
  const mark = (r, over = {}) => ({ kind: "thing", owner: "the-town", household: "solo:the-town", body: r.body, geometry: { at: r.at, extent: r.extent }, parent: null, ...over });
  const planned = (over = {}, commitSha = AUTHORS.slice(0, 9)) => ({ adds: ROCKS.map((r, i) => ({ slug: r.slug, mark: mark(r, i === 0 ? over : {}), commit: { sha: i === 0 ? commitSha : AUTHORS.slice(0, 9) } })), amends: [] });
  assert.equal(rocksOf(planned(), AUTHORS).plan.adds.length, 5);
  assert.match(rocksOf({ ...planned(), adds: planned().adds.slice(1) }, AUTHORS).refusal, /crater-rim is planned 0 times/);
  assert.match(rocksOf(planned({ geometry: { at: { x: 1, y: 1 }, extent: ROCKS[0].extent } }), AUTHORS).refusal, /crater-rim would be written as/);
  assert.match(rocksOf(planned({ owner: "sable" }), AUTHORS).refusal, /crater-rim would be written as/);
  assert.match(rocksOf(planned({}, "abcdef123"), AUTHORS).refusal, /not the authors' commit/);
});

test("the dry run plans the five and writes nothing; the apply writes them and no other mark; a second apply does nothing", { skip }, async () => {
  await fresh();
  const dry = await go();
  assert.deepEqual([dry.refusal, dry.written, dry.plan.adds.map((a) => a.slug).sort()], [undefined, 0, [...SLUGS].sort()]);
  assert.ok(dry.left.includes("sable/a-hand-planted-well"), "it names what it leaves alone");
  assert.deepEqual(await held(), NOTHING, "nothing was written");

  const did = await go({ apply: true });
  assert.deepEqual([did.refusal, did.written], [undefined, 5]);
  const after = await held();
  assert.deepEqual(after, { marks: [...SLUGS].sort(), claims: [...SLUGS].sort().map((s) => `${s} locked 0`) }, "five rows, five locked claims, no stamp, and the well is not there");
  for (const r of ROCKS) {
    const [m] = await read("SELECT kind, owner, household, body, geometry, status, locked_window, data->>'date' AS date FROM marks WHERE slug = $1", r.slug);
    assert.deepEqual(m, { kind: "thing", owner: "the-town", household: "solo:the-town", body: r.body, geometry: { at: r.at, extent: r.extent }, status: "standing", locked_window: 7, date: "2026-12-24" });
  }
  assert.match((await go({ apply: true })).refusal, /the store already has some of the five/);
  assert.deepEqual(await held(), after, "and the second wrote nothing");
});

test("one row, or one claim of any kind, refuses all five, a private draft included; so does one that arrives after the plan", { skip }, async () => {
  const claim = (status) => read("INSERT INTO claims (window_id, class, claimant, household, status, body, geometry, stake, data, slug) VALUES (7, 'thing', 'the-town', 'solo:the-town', $1, 'x', '{}', 0, '{}', $2)", status, SLUGS[3]);
  for (const status of ["draft", "pending", "held_review", "refused", "retracted"]) {
    await fresh(); await claim(status);
    for (const apply of [false, true]) assert.match((await go({ apply })).refusal, new RegExp(`landing-flats has a claim \\(${status}\\)`));
    assert.deepEqual((await held()).marks, []);
  }
  await fresh();
  await read("INSERT INTO marks (id, slug, kind, owner, household, body, geometry, status, locked_window, retired_window, data) VALUES (gen_random_uuid(), $1, 'thing', 'the-town', 'solo:the-town', 'x', '{}', 'retired', 7, 7, '{}')", SLUGS[1]);
  assert.match((await go({ apply: true })).refusal, /earthrise-ridge has a row \(retired\)/);
  await fresh();
  assert.match((await go({ apply: true, beforeWrite: () => claim("pending") })).refusal, /landing-flats has a claim \(pending\)/);
  assert.deepEqual((await held()).marks, [], "asked again inside the write");
});

test("the World must hold them, on its main, in a whole clone; and the connection must see every draft", { skip }, async () => {
  await fresh();
  assert.match((await go({ sha: BEFORE })).refusal, /crater-rim is not there/);
  assert.match((await go({ sha: "f".repeat(40) })).refusal, /has no commit/);
  git("checkout", "-q", "-b", "side"); put(fileOf(SLUGS[0]), textOf(ROCKS[0]).replace("broken", "Broken")); const side = commit("a letter changed, and not on main"); git("checkout", "-q", "main");
  assert.match((await go({ sha: side })).refusal, /is not on .*main/);
  const thin = join(tempDir("moon-rocks-thin-"), "world");
  execFileSync("git", ["clone", "-q", "--depth", "1", "--branch", "main", pathToFileURL(dir).href, thin], { stdio: "ignore" });
  assert.match((await go({ worldRepo: thin })).refusal, /is a shallow clone/);
  const c = await store.connect("office_api");
  try { assert.match((await run(c, { office, worldRepo: dir, sha: AUTHORS, authors: AUTHORS })).refusal, /refusing to plan: this connection is `office_api`/); } finally { await c.end(); }
  assert.deepEqual(await held(), NOTHING);
});

test("it waits for a clearing that is running, and files into the window that clearing opened", { skip }, async () => {
  await fresh();
  const { CLEARING_TAKES_THE_CANDLE } = await office("world2/tools/candle-lock.mjs");
  const clearing = await store.connect("world2_owner");
  let done = false, writing;
  try {
    const planned = new Promise((ok) => { writing = go({ apply: true, beforeWrite: async () => { await clearing.query("BEGIN"); await clearing.query(CLEARING_TAKES_THE_CANDLE); ok(); } }).then((r) => { done = true; return r; }); });
    await planned;
    await new Promise((ok) => setTimeout(ok, 1500));
    assert.equal(done, false, "nothing is filed while the clearing holds the candle");
    await clearing.query("UPDATE windows SET status = 'closed', cleared_at = now() WHERE id = 7");
    await clearing.query("INSERT INTO windows (id, opens_at, closes_at, status) SELECT 8, closes_at, closes_at + interval '12 hours', 'open' FROM windows WHERE id = 7");
    await clearing.query("COMMIT");
    const r = await writing;
    assert.deepEqual([r.refusal, r.window, r.written], [undefined, 8, 5]);
    assert.deepEqual((await read("SELECT DISTINCT window_id FROM claims")).map((x) => x.window_id), [8]);
  } finally { await clearing.end(); }
});
