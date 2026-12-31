// think-tank-order.test.mjs — POS-1899: the order of `town { read: "ideas" }`, and what paging does when the list moves under it.
//
//   node --test test/think-tank-order.test.mjs
//
// "The list comes newest first, or most backed first when asked. Today it is oldest first, 20 at a time." The default order through the
// door, posts and carried posts included, is in pos854-idea-post-reads.test.mjs beside its store; here is the backed order over a real
// signed ledger in an invented town, the refusal, and the pages.
//
// THE FLIPS: `newest` in ideas.mjs § tankInOrder turned round → the order and the pages red; `stakes` not handed in (mcp.mjs) → "most
// backed first" red; the unreadable ledger's fallback dropped → its test throws.

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { pinnedTown } from "./helpers/pinned-town.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// the town must be named before any office module reads TOWN_CLONE
const scratch = tempDir("pos1899-");
const town = pinnedTown();
process.env.TOWN_CLONE = town;
delete process.env.IDEA_POSTS;
after(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 5 }));

const LEDGER = join(town, "WHITE_PAGES", "stamp-ledger.md");
mkdirSync(join(town, "WHITE_PAGES"), { recursive: true });
const { appendSigned, worldStakeLine } = await import(pathToFileURL(join(town, "tools", "stamp-mint.mjs")).href);
const stake = (handle, mark, n) => worldStakeLine({ date: "2026-11-02", handle, mark, n, via: "api" });
appendSigned(town, [stake("bo", "ana/a-bell", 2), stake("cy", "bo/a-lamp", 5), stake("cy", "ana/a-bell", 1), stake("ana", "cy/a-gate", 3)],
  generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }));

const { callTool, TOOLS } = await import("../src/mcp.mjs");
const { ideasPage, tankInOrder, TANK_SORTS } = await import("../src/ideas.mjs");

/** An invented world whose Think Tank holds these marks: [id, by, date]. */
async function publishTank(marks) {
  const world = await import("./helpers/world-rows.mjs");
  const path = join(scratch, `world-${marks.length}.db`), db = new DatabaseSync(path);
  db.exec(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE nodes (id TEXT PRIMARY KEY, kind TEXT, subkind TEXT, tier TEXT, by TEXT, at_x REAL, at_y REAL, extent_w REAL, extent_h REAL, props TEXT);
           CREATE TABLE edges (seq INTEGER PRIMARY KEY AUTOINCREMENT, src TEXT, dst TEXT, type TEXT, props TEXT, born_at TEXT)`);
  db.prepare("INSERT INTO meta (key, value) VALUES ('hydration_status','OK')").run();
  db.prepare("INSERT INTO nodes (id, kind, subkind, tier, by, props) VALUES ('the-town/idea', 'mark', 'class', 'constitution', 'the-town', ?)").run(JSON.stringify({ class: "idea", in_works: 1, body: "the law" }));
  for (const [id, by, date] of marks) {
    db.prepare("INSERT INTO nodes (id, kind, subkind, tier, by, props) VALUES (?, 'mark', 'sited', 'market', ?, ?)").run(id, by, JSON.stringify({ class: "idea", body: `${id}.`, date }));
    db.prepare("INSERT INTO edges (src, dst, type) VALUES (?, 'the-town/idea', 'instance-of')").run(id);
  }
  db.close();
  world.publishWorld(path);
  process.env.WORLD_STORE_DB = world.NO_WORLD_DB;
}
await publishTank([["ana/a-bell", "ana", "2026-09-01"], ["bo/a-lamp", "bo", "2026-09-02"], ["cy/a-gate", "cy", "2026-09-03"], ["cy/a-new-one", "cy", "2026-10-01"], ["bo/an-older-one", "bo", "2026-08-01"]]);
const ids = (rows) => rows.map((r) => r.id);

test("newest first by default, most backed first when asked, with each mark's stamps said", async () => {
  assert.deepEqual(ids((await callTool("read_ideas", {}, {})).ideas), ["cy/a-new-one", "cy/a-gate", "bo/a-lamp", "ana/a-bell", "bo/an-older-one"]);
  const r = await callTool("read_ideas", { sort: "staked" }, {});
  assert.equal(r.sort, "staked"); assert.equal(r.sort_note, undefined);
  assert.deepEqual(r.ideas.map((i) => [i.id, i.stake]), [["bo/a-lamp", 5], ["cy/a-gate", 3], ["ana/a-bell", 3], ["cy/a-new-one", 0], ["bo/an-older-one", 0]],
    "the ledger's own sums; equal backing reads newest first");
});

test("the note for the next page, followed word for word, walks the whole of the list that was asked for", async () => {
  for (const sort of ["staked", "recent"]) {
    const whole = ids((await callTool("read_ideas", { sort }, {})).ideas);
    const seen = [];
    for (let args = { sort, limit: 2 }, turns = 0; args && turns < 9; turns++) {
      const r = await callTool("read_ideas", args, {});
      seen.push(...ids(r.ideas));
      // only what the note says goes into the next call: its offset, and its sort when it names one
      const said = r.more_note && /call again with offset: (\d+)(?:, keeping sort: "(\w+)")?$/.exec(r.more_note);
      assert.equal(Boolean(said), !r.complete, `a cut page says how to go on: ${r.more_note}`);
      args = said ? { limit: 2, offset: Number(said[1]), ...(said[2] ? { sort: said[2] } : {}) } : null;
    }
    assert.deepEqual(seen, whole, `${sort}: every idea once, in the order asked for`);
  }
});

test("the read offers exactly the orders it answers, and refuses any other by name", async () => {
  assert.deepEqual(TOOLS.find((t) => t.name === "read_ideas").inputSchema.properties.sort.enum, [...TANK_SORTS]);
  const r = await callTool("read_ideas", { sort: "loudest" }, {});
  assert.deepEqual([r.error, r.code, r.field], ["bounce", 422, "sort"]);
  assert.match(r.defect, /sort is one of recent or staked/);
});

test("a ledger that cannot be read answers newest first and says so, never a quiet zero", async () => {
  renameSync(LEDGER, `${LEDGER}.away`);
  try {
    const r = await callTool("read_ideas", { sort: "staked" }, {});
    assert.equal(r.sort, "recent");
    assert.match(r.sort_note, /could not all be read just now, so this list is newest first/);
    assert.equal(r.ideas[0].id, "cy/a-new-one"); assert.equal("stake" in r.ideas[0], false);
  } finally { renameSync(`${LEDGER}.away`, LEDGER); }
});

test("an idea put up between two pages repeats one row and passes none over", () => {
  const day = (n) => new Date(Date.UTC(2026, 8, 1 + n)).toISOString();
  const mark = (n) => ({ id: `ana/idea-${String(n).padStart(2, "0")}`, by: "ana", body: "a wish", date: day(n) });
  const tank = { source: "store", ideas: Array.from({ length: 9 }, (_, n) => mark(n)) };
  const page = (t, offset) => ideasPage(tankInOrder(t, "recent"), { limit: 4, offset }).ideas;
  const first = page(tank, 0);
  const grown = { ...tank, ideas: [...tank.ideas, mark(9)] };          // somebody posts a newer one
  const rest = [...page(grown, 4), ...page(grown, 8)];
  assert.equal(first.at(-1).id, rest[0].id, "the second page begins with the row the first one ended on");
  assert.deepEqual(new Set([...ids(first), ...ids(rest)]), new Set(ids(tank.ideas)), "every idea that stood at the first page was seen");
});
