// parcel-contest.test.mjs — OF TWO PARCELS CLAIMED ON THE SAME EMPTY GROUND BEFORE ONE SETTLEMENT, THE FIRST STANDS
// (POS-1803; Darko, 2026-12-23). The rule is world2/tools/parcel-contest.mjs; the rig is the other clearing tests': a real
// Postgres with the whole schema, and the real clearing-job.mjs run as a child under its own pen. Every name is invented.
//
//   node --test test/parcel-contest.test.mjs
//
// THE FLIPS: order by the day a parcel was first laid (data.date) and 2 reds; drop `cannotStand` and 4 reds; read the claim's own
// time alone and 3 reds.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { startStore } from "./helpers/embedded-store.mjs";
import { arrivedAt } from "../world2/tools/parcel-contest.mjs";
import { REPLACED_CHECK } from "../src/world2-claims.mjs";
import { receiptFrom } from "../src/mark-receipt.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const WIN = 300, DAY = "2026-10-20T", T = (h) => `${DAY}${String(h).padStart(2, "0")}:00:00Z`;
const store = await startStore({ db: "parcel_contest_test" });
after(() => store.stop());
const skip = store.skip ?? false;
const owner = async (fn) => { const c = await store.connect("world2_owner"); try { return await fn(c); } finally { await c.end(); } };
const box = (x, w = 25) => `((${x - w / 2},${-w / 2}),(${x + w / 2},${w / 2}))`;
const geo = (slug, x, w = 25) => JSON.stringify({ slug, at: { x, y: 0 }, extent: { w, h: w } });
const HOUSES = ["wren", "finch", "moss", "lark"];

/** One window to clear. `standing`: parcels (and things) of an earlier one; `claims`: this one's, each `{ by, x, at, … }`. */
async function town({ standing = [], claims = [], houses = HOUSES }) {
  await owner(async (c) => {
    await c.query("TRUNCATE law_projection, escrow_projection, claims, marks, windows, projection_heads, households, household_pins CASCADE");
    for (const [id, opens] of [[WIN - 1, "2026-10-19T12:00:00Z"], [WIN, T(0)]])
      await c.query("INSERT INTO windows (id, opens_at, closes_at, status, cleared_at) VALUES ($1, $2, $2::timestamptz + interval '12 hours', $3, $4)", [id, opens, id === WIN ? "open" : "closed", id === WIN ? null : opens]);
    await c.query("INSERT INTO projection_heads (repo, sha, ingested_at) VALUES ('world-law', $1, now()), ('town', $2, now())", ["l".repeat(40), "t".repeat(40)]);
    for (const [i, h] of houses.entries()) {
      await c.query("INSERT INTO households (slug, ord, name, residents, since, declared_by) VALUES ($1, $2, $1, ARRAY[$1], '2026-08-01', $1)", [h, i]);
      await c.query("INSERT INTO household_pins (handle, login, gh_id, pinned) VALUES ($1, $1, $2, '2026-08-01')", [h, 500 + i]);
    }
    for (const { by, slug = `${by}/plot`, x, kind = "parcel", w = 25 } of standing) {
      const d = JSON.stringify({ date: "2026-08-02", tier: "home" });
      const { rows: [{ id }] } = await c.query(
        `INSERT INTO claims (window_id, class, claimant, household, status, decided_at, body, geometry, bbox, stake, data, slug)
         VALUES ($1, $2, $3, $4, 'locked', now(), 'Invented.', $5, $6::box, 0, $7, $8) RETURNING id::text`, [WIN - 1, kind, by, `hh:${by}`, geo(slug, x, w), box(x, w), d, slug]);
      await c.query(`INSERT INTO marks (id, slug, kind, owner, household, body, geometry, bbox, status, locked_window, data) VALUES ($1, $2, $3, $4, $5, 'Invented.', $6, $7::box, 'standing', $8, $9)`,
        [id, slug, kind, by, `hh:${by}`, geo(slug, x, w), box(x, w), WIN - 1, d]);
    }
    for (const { by, slug = `${by}/plot`, x, at, status = "pending", check = null, kind = "parcel", w = 25 } of claims)
      await c.query(
        `INSERT INTO claims (window_id, class, claimant, household, status, refusal_check, submitted_at, body, geometry, bbox, stake, data, slug, supersedes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'Invented.', $8, $9::box, 0, $10, $11, (SELECT id FROM marks WHERE slug = $11 AND status = 'standing'))`,
        [WIN, kind, by, `hh:${by}`, status, check, T(at), geo(slug, x, w), box(x, w), JSON.stringify({ date: "2026-10-20" }), slug]);
  });
  const r = spawnSync(process.execPath, [join(ROOT, "world2", "tools", "clearing-job.mjs"), "--window", String(WIN)], { cwd: ROOT, encoding: "utf8",
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WORLD2_CLEARING_URL: store.url("clearing_job") } });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  return owner(async (c) => {
    const rows = (await c.query("SELECT slug, status, refusal_check FROM claims WHERE window_id = $1 AND status <> 'retracted' ORDER BY slug", [WIN])).rows;
    const at = Object.fromEntries((await c.query("SELECT slug, (geometry->'at'->>'x')::float AS x FROM marks WHERE kind = 'parcel' AND status = 'standing'")).rows.map((m) => [m.slug.split("/")[0], m.x]));
    return { of: Object.fromEntries(rows.map((x) => [x.slug.split("/")[0], x.status === "refused" ? x.refusal_check : x.status])), at, out: r.stdout };
  });
}
const FIRST = (who) => `parcel-overlap: parcel "${who}/plot", claimed there first in this same window`;

test("1. the first claim stands and the later one is refused by name; nobody is held for a person; one that only met the refused one stands", { skip }, async () => {
  const r = await town({ claims: [{ by: "finch", x: 20, at: 5 }, { by: "wren", x: 0, at: 1 }, { by: "moss", x: 44, at: 7 }, { by: "lark", x: 200, at: 9 }] });
  assert.deepEqual([r.of, r.at], [{ wren: "locked", finch: FIRST("wren"), moss: "locked", lark: "locked" }, { wren: 0, moss: 44, lark: 200 }]);
  assert.match(r.out, /⚑ parcels: finch\/plot refused, wren\/plot was claimed on that ground first/);
  const told = receiptFrom({ id: "finch/plot", canon: null, claims: [{ slug: "finch/plot", status: "refused", refusal_check: r.of.finch, window_id: WIN }] });
  assert.deepEqual([told.status, told.cause], ["refused", "contested"]);
});

test("2. a parcel moved onto the ground counts from its move, however old it is", { skip }, async () => {
  const standing = [{ by: "wren", x: -300 }];
  const late = await town({ standing, claims: [{ by: "finch", x: 0, at: 1 }, { by: "wren", x: 10, at: 5 }] });
  assert.deepEqual([late.of, late.at], [{ finch: "locked", wren: FIRST("finch") }, { finch: 0, wren: -300 }], "the old parcel stays where it was");
  const early = await town({ standing, claims: [{ by: "finch", x: 0, at: 5 }, { by: "wren", x: 10, at: 1 }] });
  assert.deepEqual([early.of, early.at], [{ finch: FIRST("wren"), wren: "locked" }, { wren: 10 }]);
});

test("3. a change of the words keeps its place in the order; a change of the ground, and a claim taken back, do not", { skip }, async () => {
  const again = (x, status, check = null) => [{ by: "wren", x, at: 1, status, check }, { by: "finch", x: 20, at: 3 }, { by: "wren", x: 0, at: 6 }];
  assert.deepEqual((await town({ claims: again(0, "retracted", REPLACED_CHECK) })).of, { wren: "locked", finch: FIRST("wren") }, "the same ground since 01:00");
  assert.deepEqual((await town({ claims: again(500, "retracted", REPLACED_CHECK) })).of, { finch: "locked", wren: FIRST("finch") }, "elsewhere at 01:00");
  assert.deepEqual((await town({ claims: again(0, "retracted") })).of, { finch: "locked", wren: FIRST("finch") }, "taken back, and claimed again at 06:00");
});

test("4. a first claim that can't stand for another reason holds no ground, and the later one stands", { skip }, async () => {
  const stranger = await town({ houses: ["finch"], claims: [{ by: "wren", x: 0, at: 1 }, { by: "finch", x: 20, at: 5 }] });
  assert.equal(stranger.of.finch, "locked"); assert.doesNotMatch(stranger.of.wren, /^(locked|parcel-overlap)/, stranger.of.wren);
  // wren's move can't be made: the bench in it has a change of its own waiting, and a move carries all of its household's marks or none
  const stuck = await town({ standing: [{ by: "wren", x: -300 }, { by: "wren", slug: "wren/the-bench", x: -300, kind: "sited", w: 2 }],
    claims: [{ by: "wren", x: 0, at: 1 }, { by: "wren", slug: "wren/the-bench", x: -299, at: 2, kind: "sited", w: 2 }, { by: "finch", x: 20, at: 5 }] });
  assert.equal(stuck.of.finch, "locked"); assert.deepEqual([stuck.at.wren, stuck.at.finch], [-300, 20]);
});

test("5. arrivedAt: unbroken back through the claims it replaced, and no further (PURE)", () => {
  const g = (x) => ({ at: { x, y: 0 }, extent: { w: 25, h: 25 } }), c = (h, x, more = {}) => ({ submitted_at: T(h), geometry: g(x), status: "retracted", refusal_check: REPLACED_CHECK, ...more });
  const hour = (claim, before) => new Date(arrivedAt(claim, before)).getUTCHours();
  assert.equal(hour(c(9, 0), []), 9);
  assert.equal(hour(c(9, 0), [c(7, 0), c(4, 0)]), 4);
  assert.equal(hour(c(9, 0), [c(7, 0), c(4, 1), c(2, 0)]), 7, "away in between");
  assert.equal(hour(c(9, 0), [c(7, 0, { refusal_check: null }), c(4, 0)]), 9, "taken back");
  assert.equal(hour(c(9, 0), [c(7, 0, { status: "pending", refusal_check: null })]), 7, "amended in this very window, both still on the docket");
});
