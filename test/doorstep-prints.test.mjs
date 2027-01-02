// doorstep-prints.test.mjs — what a doorstep is made of, as a fingerprint (POS-1445, step 1, stage 1: it only counts).
//
// LAW. Jetto, POS-1445, 1 January 2027: "the website asks only for residents whose doorstep can have changed since its last pass. A changed doorstep is
// never called unchanged." Wright, 30 December 2026: "list what on the public doorstep depends on the clock". This stage skips nothing: it counts. So what
// is held here is that the count can be believed.
//
//   1. EVERY INPUT ON THE LISTS moves the part it belongs to, for everybody it touches and for nobody else: one row, one clock at a time.
//   2. THE CLOCK alone: the two crossings, the settlements, the town's midnight, an event's doors, start, end and last day on the list.
//   3. THE COUNT: a page that moved under a print that did not is `missed`; a key of the page that moved without one of its own parts is `unexplained`,
//      even while the print moved for another reason; a row that landed meanwhile is `raced`, and neither. One second is all the prints may cost an answer.
//   4. What could not be read is unknown, never the same; a page that says so is not remembered.
//   5. AT THE DOOR: the answer is byte for byte the answer without the count; the numbers are on the access line and name no resident; the switch.
//
//   node --import ./test/helpers/sparse-guard.mjs --import ./test/helpers/town-pins-env.mjs --import ./test/helpers/world-pins-env.mjs --test test/doorstep-prints.test.mjs

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { fixtureTown, put, setMeta } from "./fixture.mjs";
import { indexStore, seedRegistry } from "./helpers/office-under-test.mjs";
import { pinFixtureWorld } from "./helpers/world-pins-fixture.mjs";
import { OFFICE_ROOT, townClone, worldClone } from "./fixture-paths.mjs";
import { TOWN_WIDE_BLOCKS } from "../src/doorstep-rev.mjs";
import { rowsEnv } from "./helpers/world-rows.mjs";
import { bootOnFreePort, freePort, portOtherThan } from "./spawn-office.mjs";

process.env.WORLD_GRAPH_NONE = "1";
const WORLD = worldClone(), TOWN = townClone();   // the town's own tools fold the stamp ledger; without a checkout the posts and the stakes read as unread at the door
const NOW = Date.parse("2026-11-18T09:00:00Z");   // 04:00 in the town, between a settlement and a crossing

// ── an invented World, town and registry ────────────────────────────────────
const repo = tempDir("doorstep-prints-world-"), clone = tempDir("doorstep-prints-town-");
const file = (root, p, text) => { const f = join(root, p); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text); };
const git = (...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const MARKS = [{ id: "wright/a-bench", by: "wright", kind: "sited", at: { x: 1, y: 1 }, extent: { w: 2, h: 2 }, date: "2026-08-01" },
  { id: "postmaster/a-box", by: "postmaster", kind: "sited", at: { x: 90, y: 90 }, extent: { w: 2, h: 2 }, date: "2026-08-01" }];
file(repo, "WORLD/world-state.json", JSON.stringify({ tick: 0, marks: MARKS, parcels: [], households: {} }));
file(repo, "WORLD/skeleton.json", JSON.stringify({ features: [] }));
file(repo, "WORLD/settlement-publications.json", JSON.stringify({ published: {} }));
// the World's own engine, where there is a checkout: the page's stances and stakes are judged by it
if (WORLD) for (const f of readdirSync(join(WORLD, "tools")).filter((f) => f.endsWith(".mjs") && !f.endsWith(".test.mjs"))) file(repo, `tools/${f}`, readFileSync(join(WORLD, "tools", f)));
git("init", "-q", "-b", "main"); git("config", "core.autocrlf", "false"); git("add", "-A"); git("-c", "user.name=fixture", "-c", "user.email=fixture@test.invalid", "commit", "-qm", "canon");
process.env.WORLD_CLONE = repo; pinFixtureWorld(repo);
mkdirSync(join(clone, "WHITE_PAGES"), { recursive: true });

// wright and limen share a house; postmaster lives in another
const REGISTRY = { schema_version: 1, note: "invented for POS-1445", households: {
  "ember-lane": { name: "Ember Lane", since: "2026-08-01", declared_by: "wright", accounts: [{ login: "ember-gh", id: 9101 }], residents: ["wright", "limen"] } } };
const PINS = { wright: { login: "ember-gh", id: 9101 }, limen: { login: "ember-gh", id: 9101 } };
const WHO = ["wright", "limen", "postmaster"], HOUSE = ["wright", "limen"];

let IX, owner, pool, prints, mod;
/** What the readers outside the store's one turn answer; a test changes one and puts it back. */
const world = { positions: new Map(), holders: new Map(), ideaHolders: new Map(), ideas: [], owners: new Map(), holds: new Map() };
const readers = {
  ledger: async () => ({ positions: new Map(world.positions), backing: { holders: world.holders }, ideas: { holders: world.ideaHolders, returned: new Map(), moved: new Map() } }),
  tank: async () => ({ source: "store", ideas: world.ideas }),
  record: async () => ({ owners: world.owners, places: new Map() }),
  holding: async () => (h) => world.holds.get(h) ?? "nothing",
};
const take = (nowMs = NOW, more = {}) => mod.doorstepPrints(WHO, { nowMs, clone, odb: null, readers, ...more });

/** Which parts moved between two takings: `{ town: [part, …], of: { handle: [part, …] } }`, those that moved nowhere left out. */
function moved(a, b) {
  const diff = (x, y) => Object.keys(x).filter((k) => x[k] !== y[k]);
  const of = Object.fromEntries(WHO.map((h) => [h, diff(a.of.get(h), b.of.get(h))]).filter(([, l]) => l.length));
  return { town: diff(a.town, b.town), of };
}
const only = (part, whom = WHO) => Object.fromEntries(WHO.filter((h) => whom.includes(h)).map((h) => [h, [part]]));
const sql = (text, params = []) => owner.query(text, params);

const act = async (actor, action, object, cls, payload = {}) => Number((await sql(
  "INSERT INTO acts (at, actor, action, object, class, payload, household) VALUES (now(), $1, $2, $3, $4, $5::jsonb, 'ember-lane') RETURNING id", [actor, action, object, cls, JSON.stringify(payload)])).rows[0].id);
async function post(id, cls, { state, starts = null, ends = null, fields = {} }) {
  const a = await act(id.split("/")[0], "post", id, cls);
  await sql(`INSERT INTO posts (id, class, title, body, author, household, place_x, place_y, starts, ends, state, fields, revised, posted_act, last_act)
    VALUES ($1, $2, $1, '', $3, 'ember-lane', $4, $4, $5, $6, $7, $8::jsonb, 0, $9, $9)`, [id, cls, id.split("/")[0], starts ? 3 : null, starts, ends, state, JSON.stringify(fields), a]);
}

before(async () => {
  const t = fixtureTown();
  setMeta(t, "quest_registry", JSON.stringify({ version: 1, quests: [{ id: "correspond-send", title: "Reach out", cadence: "daily", validation: "automatic", source: "Send a letter to 5 different residents.", target: 5, reward: "1 stamp each" }] }));
  put(t, "quest_standing", { handle: "wright", json: JSON.stringify({ card: true }) });
  IX = await indexStore(t, { db: "pos1445_prints" });
  await seedRegistry(IX.store, REGISTRY, PINS);
  owner = await IX.store.connect("world2_owner");
  Object.assign(process.env, { WORLD2_PG: "1", WORLD2_PG_URL: IX.env.WORLD2_PG_URL, WORLD2_STANCE_URL: IX.store.url("stance_reader") });
  const { default: pg } = await import("pg");
  pool = new pg.Pool({ connectionString: IX.env.WORLD2_PG_URL, max: 3 }); pool.on("error", () => {});
  (await import("../src/world2-pen.mjs")).__setPoolForTest(pool);
  mod = await import("../src/doorstep-prints.mjs");
  await post("wright/tea", "event", { state: "announced", starts: "2026-11-20T18:00:00Z", ends: "2026-11-20T20:00:00Z", fields: { doors_open: "2026-11-20T17:45:00.000Z" } });
  await post("wright/the-gate-sticks", "bug", { state: "reported" });
  prints = await take();
});
after(async () => {
  (await import("../src/world2-pen.mjs")).__setPoolForTest(null);
  const acts = await import("../src/world2-acts.mjs"); await acts.__setStancePoolForTest?.(null); await acts.__setPoolForTest?.(null);
  await owner?.end(); await pool?.end().catch(() => {}); await IX?.stop();
});

test("every part has an answer here, every resident has every part, and two takings of an unmoved town are one", async () => {
  assert.deepEqual(Object.keys(prints.town), Object.keys(mod.TOWN_PARTS));
  for (const h of WHO) assert.deepEqual(Object.keys(prints.of.get(h)), Object.keys(mod.RESIDENT_PARTS), h);
  const unread = [...Object.entries(prints.town), ...WHO.flatMap((h) => Object.entries(prints.of.get(h)).map(([k, v]) => [`${h}.${k}`, v]))].filter(([, v]) => v === null || v === undefined).map(([k]) => k);
  assert.deepEqual(unread, [], "a part nobody could read holds nothing in the tests below");
  assert.deepEqual(moved(prints, await take()), { town: [], of: {} });
});

// ── 1. one row at a time ────────────────────────────────────────────────────
const set = (table, handle, cols) => sql(`UPDATE ${table} SET ${Object.keys(cols).map((c, i) => `${c} = $${i + 2}`).join(", ")} WHERE handle = $1`, [handle, ...Object.values(cols)]);
const letter = (id, from, to, box = "inbox") => sql("INSERT INTO town_letters (id, from_h, to_h, date, box, owner, path, json, digest) VALUES ($1, $2, $3, '2026-11-18', $4, $3, $1, '{}', md5($1))", [id, from, to, box]);
let seq = 900_000;
const delivery = (from, to, day = "2026-06-20") => sql("INSERT INTO town_ledger (seq, kind, date, id, from_h, to_h, json, digest) VALUES ($1, 'delivery', $5, $2, $3, $4, '{}', 'd')", [seq, `l-${seq++}`, from, to, day]);
const claim = (slug, status) => sql(`INSERT INTO claims (window_id, slug, class, claimant, household, status, geometry, data, body, submitted_at) VALUES ((SELECT max(id) FROM windows), $1, 'sited', $2, 'x', $3, '{"at":{"x":1,"y":1}}'::jsonb, '{}'::jsonb, '', now())`, [slug, slug.split("/")[0], status]);

const ROWS = [
  ["a resident's card", () => set("town_residents", "limen", { digest: "moved" }), { of: only("index", ["limen"]) }],
  ["their mail's law", () => set("town_mail_state", "wright", { digest: "moved" }), { of: only("index", ["wright"]) }],
  ["their stamps", () => set("town_stamps", "wright", { digest: "moved" }), { of: only("index", ["wright"]) }],
  ["their quest standing", () => set("town_quest_standing", "wright", { digest: "moved" }), { of: only("index", ["wright"]) }],
  ["their quest progress", () => sql("INSERT INTO town_quest_progress (handle, send, receive, house_size, house_send, house_receive, sent_to, heard_from, digest) VALUES ('limen', 1, 0, 2, 1, 0, '[]', '[]', 'one')"), { of: only("index", ["limen"]) }],
  ["a neighbour they invited", () => sql("INSERT INTO town_meta (key, value, digest) VALUES ('quest_invites', $1, 'i') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify({ month: "2026-11", paid: { limen: 1 } })]),
    { of: { wright: ["index"], limen: ["index"], postmaster: ["index"] } }],   // the month is new here for everybody
  ["another one", () => sql("UPDATE town_meta SET value = $1 WHERE key = 'quest_invites'", [JSON.stringify({ month: "2026-11", paid: { limen: 2 } })]), { of: only("index", ["limen"]) }],
  ["the quest registry", () => sql("UPDATE town_meta SET digest = 'moved' WHERE key = 'quest_registry'"), { town: ["quests"] }],
  ["a letter in their inbox", () => letter("prints-1", "limen", "postmaster"), { of: only("mail", ["postmaster"]) }],
  ["a letter of theirs in the outbox", () => letter("prints-2", "limen", "nobody", "outbox"), { of: only("mail", ["limen"]) }],
  ["a delivery", () => delivery("limen", "postmaster"), { of: only("mail", ["limen", "postmaster"]) }],
  ["the ledger's newest day, which only a page with a returned letter on it counts from", () => delivery("nobody", "nobody", "2026-11-18"), { of: only("index", ["wright"]) }],
  ["what a pot gave the household", () => sql("INSERT INTO town_funding_holo (seq, party, pot, holo, epoch, date, receipt, digest) VALUES (1, 'ember-lane', 'lamp', 1, '2026-11', '2026-11-01', 'r1', 'h1')"), { of: only("funding", HOUSE) }],
  ["the receipt under it", () => sql("INSERT INTO town_pot_receipts (seq, pot, rail, usd, date, receipt, payer, digest) VALUES (1, 'lamp', 'card', 5, '2026-11-01', 'r1', 'x', 'p1')"), { of: only("funding", HOUSE) }],
  ["their standing", () => sql("INSERT INTO standing_acts (date, act, handle, by_who, reason, line, source) VALUES ('2026-11-18', 'quarantine', 'limen', 'the-town', 'invented', 'l', 'door')"), { of: only("paper", ["limen"]) }],
  ["a housemate's event is amended", async () => { const a = await act("wright", "amend-event", "wright/tea", "event"); await sql("UPDATE posts SET title = 'Tea, later', last_act = $1 WHERE id = 'wright/tea'", [a]); }, { of: only("posts", HOUSE) }],
  ["somebody of another house answers it", async () => { const a = await act("postmaster", "rsvp", "wright/tea", "event");
    await sql("INSERT INTO responses (post, handle, household, kind, state, fields, act) VALUES ('wright/tea', 'postmaster', 'postmaster', 'rsvp', 'standing', $2::jsonb, $1)", [a, JSON.stringify({ harness: "mail", budget: 5 })]); }, { of: only("posts") }],
  ["an act that changes no column of the post", () => act("wright", "announce", "wright/tea", "event"), { of: only("posts") }],
  ["a housemate's bug is closed", () => sql("UPDATE posts SET state = 'fixed' WHERE id = 'wright/the-gate-sticks'"), { of: only("posts", HOUSE) }],
  ["a window opens", () => sql("INSERT INTO windows (id, opens_at, closes_at, status) VALUES (9001, '2026-11-18T06:00:00Z', '2026-11-18T18:00:00Z', 'open')"), { town: ["windows"] }],
  ["a mark of theirs left the world at a settlement", () => sql(`INSERT INTO marks (id, slug, kind, owner, body, geometry, bbox, status, locked_window, retired_window, retired_cause)
      VALUES (gen_random_uuid(), 'limen/a-gate', 'sited', 'limen', 'A gate.', '{"at":{"x":1,"y":1}}'::jsonb, '((0,0),(1,1))'::box, 'retired', 9001, 9001, 'settlement-unpublish')`), { town: ["marks"], of: only("alerts", ["limen"]) }],
  ["somebody files a draft", () => claim("postmaster/a-draft", "draft"), { town: ["claims"] }],
  ["it is changed", () => sql("UPDATE claims SET body = 'again' WHERE slug = 'postmaster/a-draft'"), { town: ["claims"] }],
  ["it is taken away", () => sql("DELETE FROM claims WHERE slug = 'postmaster/a-draft'"), { town: ["claims"] }],
  ["a word on a mark", () => act("postmaster", "declare-stance-on", "wright/a-bench", "stance", { stance: "welcomed" }), { town: ["stance_acts"] }],
  ["the law moves", () => sql("INSERT INTO projection_heads (repo, sha, ingested_at) VALUES ('world-law', $1, now()) ON CONFLICT (repo) DO UPDATE SET sha = EXCLUDED.sha", ["a".repeat(40)]), { town: ["law"] }],
  ["the copy of the stakes is taken again", () => sql("INSERT INTO projection_heads (repo, sha, ingested_at) VALUES ('town', $1, now()) ON CONFLICT (repo) DO UPDATE SET sha = EXCLUDED.sha, ingested_at = EXCLUDED.ingested_at", ["b".repeat(40)]), { town: ["escrow_copy"] }],
  ["somebody leaves a house", () => sql("UPDATE households SET residents = $1 WHERE slug = 'ember-lane'", [["wright"]]), { town: ["registry"], of: only("posts", HOUSE) }, { limenAlone: true }],
  ["and comes back", () => sql("UPDATE households SET residents = $1 WHERE slug = 'ember-lane'", [["wright", "limen"]]), { town: ["registry"], of: only("posts", HOUSE) }, { limenAlone: true }],
  ["a resident is renamed", () => sql("UPDATE household_pins SET renamed = '2026-11-18' WHERE handle = 'limen'"), { town: ["registry"] }],
  ["the name they had before", () => sql("INSERT INTO household_pins (handle, login, gh_id, pinned, retired, renamed_to) VALUES ('limen-once', 'ember-gh', 9101, '2026-08-01', '2026-11-18', 'limen')"), { town: ["registry"] }],
  ["a letter they wrote under it is delivered", () => delivery("limen-once", "nobody"), { of: only("mail", ["limen"]) }],
  ["and one under it waits in the outbox", () => letter("prints-3", "limen-once", "nobody", "outbox"), { of: only("mail", ["limen"]) }],
];
for (const [what, change, want, opts = {}] of ROWS) test(`1 · a row: ${what}`, async () => {
  const was = await take();
  await change();
  const got = moved(was, await take());
  if (opts.limenAlone) for (const h of HOUSE) got.of[h] = (got.of[h] ?? []).filter((p) => p !== "funding");   // the house's pot goes with the house: its own case above
  assert.deepEqual(got, { town: want.town ?? [], of: want.of ?? {} });
});

const OUTSIDE = [
  ["somebody stakes on their mark", () => world.positions.set("a", { family: "mark", target: "wright/a-bench", handle: "postmaster", n: 2 }), only("stakes", ["wright", "postmaster"])],
  ["more stamps on it", () => world.positions.set("a", { family: "mark", target: "wright/a-bench", handle: "postmaster", n: 3 }), only("stakes", ["wright", "postmaster"])],
  ["they stake on a pot", () => world.positions.set("b", { family: "pot", target: "lamp", handle: "limen", n: 1 }), only("stakes", ["limen"])],
  ["somebody backs a housemate's post", () => world.holders.set("wright/the-gate-sticks", [{ handle: "nobody", n: 1 }]), only("posts", HOUSE)],
  ["an idea of theirs that is still a mark", () => world.ideas.push({ id: "limen/a-kite", by: "limen", body: "A kite.", date: "2026-09-01" }), only("posts", HOUSE)],
  ["somebody backs that", () => world.ideaHolders.set("limen/a-kite", [{ handle: "postmaster", n: 1 }]), only("posts")],
  ["somebody takes a thing of theirs", () => world.owners.set("limen/a-cup", { owner: "limen", outing: { word: null, acts: [{ kind: "take", by: "postmaster", act_id: "5" }] } }), only("things", HOUSE)],
  ["what they hold", () => world.holds.set("limen", "a lamp"), only("holds", ["limen"])],
  ["a window hung in the checkout", () => file(clone, "WHITE_PAGES/limen/WINDOW/window.html", '<script type="application/json" id="window-state">{"a":1}</script>'), only("pane", ["limen"])],
];
for (const [what, change, want] of OUTSIDE) test(`1 · outside the store's turn: ${what}`, async () => {
  const was = await take();
  change();
  assert.deepEqual(moved(was, await take()), { town: [], of: want });
});

test("1 · the World, a thing that changes owner, a ballot", async () => {
  let was = await take();
  world.owners.set("wright/a-cup", { owner: "postmaster", state: "held" });
  let now = await take();
  assert.deepEqual(moved(was, now).town, ["owners"]);
  was = now;
  file(repo, "WORLD/world-state.json", JSON.stringify({ tick: 1, marks: MARKS, parcels: [], households: {} }));
  git("add", "-A"); git("-c", "user.name=fixture", "-c", "user.email=fixture@test.invalid", "commit", "-qm", "settled");
  (await import("../src/world-branches.mjs")).__resetForTest?.();
  now = await take();
  assert.deepEqual(moved(was, now), { town: ["world"], of: {} });
  const ballots = (votes) => async () => [{ post: { id: "ballot/lamp", state: "staking", fields: {} }, votes }];
  const open = await take(NOW, { clone: TOWN ?? clone, readers: { ...readers, ballots: ballots([]) } });
  if (TOWN) assert.deepEqual(moved(await take(NOW, { clone: TOWN }), open), { town: ["ballots"], of: only("votes") }, "while a ballot is open, whose household a stake counts in is on the page");
  assert.deepEqual(moved(open, await take(NOW, { clone: TOWN ?? clone, readers: { ...readers, ballots: ballots([{ handle: "postmaster" }]) } })), { town: ["ballots"], of: {} }, "a vote");
});

// ── 2. the clock alone ──────────────────────────────────────────────────────
const CLOCKS = [
  ["nothing between two moments", "2026-11-18T09:00:00Z", "2026-11-18T11:59:59Z", {}],
  ["a crossing", "2026-11-18T11:59:59Z", "2026-11-18T12:00:00Z", { town: ["crossing"] }],
  ["a settlement", "2026-11-18T17:59:59Z", "2026-11-18T18:00:00Z", { town: ["settlement"] }],
  ["midnight by the world's clock is a crossing, not the town's day", "2026-11-18T23:59:59Z", "2026-11-19T00:00:00Z", { town: ["crossing"] }],
  ["the town's midnight", "2026-11-19T04:59:59Z", "2026-11-19T05:00:00Z", { town: ["day"] }],
  ["a month does not turn by the world's clock", "2026-11-30T23:59:59Z", "2026-12-01T00:00:00Z", { town: ["crossing"] }],
  ["THE MONTH'S TURN, at the town's midnight: the count of invited neighbours starts again (Wright, POS-1445: proved here, not waited for)", "2026-12-01T04:59:59Z", "2026-12-01T05:00:00Z", { town: ["day"] }],
];
for (const [what, a, b, want] of CLOCKS) test(`2 · the clock: ${what}`, async () => {
  assert.deepEqual(moved(await take(Date.parse(a)), await take(Date.parse(b))), { town: want.town ?? [], of: want.of ?? {} });
});
for (const [what, at] of [["its doors open", "2026-11-20T17:45:00Z"], ["it starts", "2026-11-20T18:00:00Z"], ["it ends", "2026-11-20T20:00:00Z"], ["seven days after it ended", "2026-11-27T20:00:00Z"]])
  test(`2 · the clock: an event, ${what}: its house and whoever answered`, async () => {
    const t = Date.parse(at);
    assert.deepEqual(moved(await take(t - 1000), await take(t + (what.startsWith("seven") ? 1 : 0))).of, only("posts"));
  });

test("2 · the clock: the notice that a mark left the world goes after fourteen settlements", async () => {
  const t = Date.parse("2026-11-25T18:00:00Z");
  assert.deepEqual(moved(await take(t - 1000), await take(t)), { town: ["settlement"], of: only("alerts", ["limen"]) });
});

// ── 3 and 4. the count ──────────────────────────────────────────────────────
const P = (town, of) => ({ town, of: new Map(Object.entries(of)) });
const page = (more = {}) => ({ handle: "wright", as_of: "x", mail: { total: 1 }, posts: { rows: [] }, ...more });
const count = async (d, p, handle = "wright") => mod.countPrints([{ handle, doorstep: d }], p);

test("3 · the count: first, same, moved, wasted, and missed by name", async () => {
  mod.__forgetPrintsForTest();
  const p = P({ day: "1" }, { wright: { mail: "a" } }), p2 = P({ day: "1" }, { wright: { mail: "b" } }), p3 = P({ day: "2" }, { wright: { mail: "c" } });
  assert.equal((await count(page(), p)).first, 1);
  assert.equal((await count(page(), p)).same, 1);
  assert.equal((await count(page({ as_of: "y" }), p)).same, 1, "a leaf that is everybody's is not the page's own move");
  let r = await count(page(), p2);
  assert.deepEqual([r.wasted, r.only, r.parts], [1, { mail: 1 }, { mail: 1 }]);
  r = await count(page({ mail: { total: 2 } }), p3);
  assert.deepEqual([r.moved, r.wasted, r.parts, r.only], [1, 0, { day: 1, mail: 1 }, {}]);
  r = await count(page({ mail: { total: 3 }, posts: { rows: ["a secret of somebody's"] } }), p3);
  assert.deepEqual([r.missed, r.unexplained, r.keys], [1, { mail: 1, posts: 1 }, { mail: 1, posts: 1 }], "THE ONE THAT MATTERS: the page moved and its print did not");
  assert.doesNotMatch(JSON.stringify(r), /secret|wright/, "names of parts, never a resident or a word of theirs");
  assert.equal((await count(page({ mail: { total: 3 }, posts: { rows: ["a secret of somebody's"] } }), p3)).same, 1, "and it is measured from the page it last saw");
  assert.equal((await count(null, p3)).asked, 0, "no such resident: nothing to compare");
});

test("3 · the count: a mark filed by anybody moves every print, and does not hide that something on no list moved the page", async () => {
  mod.__forgetPrintsForTest();
  const was = P({ claims: "1" }, { wright: { mail: "a", posts: "p" } }), filed = P({ claims: "2" }, { wright: { mail: "a", posts: "p" } });
  await count(page({ stances: { n: 1 } }), was);
  let r = await count(page({ stances: { n: 2 } }), filed);
  assert.deepEqual([r.moved, r.missed, r.unexplained], [1, 0, {}], "a mark over their ground: the stances moved, and the claims part stands for them");
  r = await count(page({ stances: { n: 2 }, mail: { total: 9 } }), P({ claims: "3" }, { wright: { mail: "a", posts: "p" } }));
  assert.deepEqual([r.moved, r.missed, r.unexplained], [1, 0, { mail: 1 }], "the mail moved and no mail part did: somebody's claim explains nothing about it");
  r = await count(page({ stances: { n: 2 }, mail: { total: 9 }, a_new_part: 1 }), P({ claims: "4" }, { wright: { mail: "a", posts: "p" } }));
  assert.deepEqual(r.unexplained, { a_new_part: 1 }, "a key of the page that is on no list explains itself by nothing");
});

test("3 · the count: a row that lands while the pages are composed is raced, not missed and not unexplained", async () => {
  mod.__forgetPrintsForTest();
  const one = (d, p, now) => mod.countPrints([{ handle: "wright", doorstep: d }], p, { again: async (list) => { assert.deepEqual(list, ["wright"], "only the resident in doubt is asked for again"); return now; } });
  const p = P({ claims: "1" }, { wright: { mail: "a" } }), landed = P({ claims: "1" }, { wright: { mail: "b" } });
  await count(page(), p);
  let r = await one(page({ mail: { total: 2 } }), p, landed);
  assert.deepEqual([r.raced, r.missed, r.unexplained], [1, 0, {}]);
  r = await one(page({ mail: { total: 3 } }), P({ claims: "2" }, { wright: { mail: "a" } }), P({ claims: "2" }, { wright: { mail: "b" } }));
  assert.deepEqual([r.raced, r.moved, r.unexplained], [1, 0, {}], "nor is it a fault while the print moved for somebody's claim");
  r = await one(page({ mail: { total: 4 } }), P({ claims: "2" }, { wright: { mail: "a" } }), P({ claims: "3" }, { wright: { mail: "a" } }));
  assert.deepEqual([r.missed, r.raced, r.unexplained], [0, 1, { mail: 1 }], "another part moved meanwhile: the mail is still explained by nothing");
  r = await one(page({ mail: { total: 5 } }), P({ claims: "2" }, { wright: { mail: "a" } }), P({ claims: "2" }, { wright: { mail: "a" } }));
  assert.deepEqual([r.missed, r.raced, r.unexplained], [1, 0, { mail: 1 }], "and where nothing has moved by now, it is a miss");
  r = await one(page({ mail: { total: 6 } }), P({ claims: "2" }, { wright: { mail: "a" } }), null);
  assert.deepEqual([r.missed, r.unknown, r.unread], [0, 1, { again: 1 }], "the second look could not be had: nothing is concluded");
});

test("3 · every key of a real page is on the list, and every part stands for some key", async () => {
  const keyed = new Set(Object.values(mod.PAGE_KEYS).flat());
  assert.deepEqual([...Object.keys(mod.TOWN_PARTS), ...Object.keys(mod.RESIDENT_PARTS)].filter((p) => !keyed.has(p)), [], "a part that stands for nothing is read for nothing");
  assert.deepEqual([...keyed].filter((p) => !(p in mod.TOWN_PARTS) && !(p in mod.RESIDENT_PARTS)), [], "and no key leans on a part there isn't");
});

test("3 · one second is all: a store that hangs, slow statements and no connection each give up in time, and the pages go on", async () => {
  const pen = await import("../src/world2-pen.mjs"), rows = [{ handle: "wright", doorstep: page() }];
  const never = { connect: () => new Promise(() => {}), query: () => new Promise(() => {}) };
  for (const [what, more, pool2] of [["no connection to be had", {}, never], ["a reader that never answers", { readers: { ...readers, ledger: () => new Promise(() => {}) } }, null]]) {
    if (pool2) pen.__setPoolForTest(pool2);
    try {
      const t = performance.now(), took = await mod.takePrints(WHO, { nowMs: NOW, clone, readers, withinMs: 150, ...more });
      assert.ok(performance.now() - t < 1_500, `${what}: ${Math.round(performance.now() - t)} ms`);
      assert.deepEqual(await took.count(rows), { gave_up: 1 }, what);
    } finally { pen.__setPoolForTest(pool); }
  }
  let asked = 0;   // each reader slow, none of them too slow alone: what is left when the time is over is not begun
  const slow = Object.fromEntries(Object.entries({ ...readers, ballots: async () => [], claims: async () => "1|1" }).map(([k, f]) => [k, async (...a) => { asked += 1; await new Promise((r) => setTimeout(r, 120)); return f(...a); }]));
  const t = performance.now(), took = await mod.takePrints(WHO, { nowMs: NOW, clone, readers: slow, withinMs: 200 });
  assert.ok(performance.now() - t < 1_500); assert.deepEqual(await took.count(rows), { gave_up: 1 });
  await new Promise((r) => setTimeout(r, 400));
  assert.ok(asked < Object.keys(slow).length, `nothing new is begun once nobody waits (${asked} of ${Object.keys(slow).length})`);
  assert.equal(mod.PRINTS_WITHIN_MS, 1_000);
  for (const none of [{}, { DOORSTEP_PRINTS_WITHIN_MS: "" }, { DOORSTEP_PRINTS_WITHIN_MS: "0" }, { DOORSTEP_PRINTS_WITHIN_MS: "soon" }]) assert.equal(mod.printsWithin(none), 1_000, "the live limit, unless a test sets its own");
});

test("3 · one second is all, for both looks together: the second look has only what the first left over", async () => {
  mod.__forgetPrintsForTest();
  const rows = (d) => [{ handle: "wright", doorstep: d }], stub = { ...readers };
  await (await mod.takePrints(["wright"], { nowMs: NOW, clone, readers: stub })).count(rows(page()));
  let looks = 0;   // the first look is slow and comes in time; the second never answers
  const key = Object.keys(stub)[0], slow = { ...stub, [key]: async (...a) => { looks += 1; if (looks > 1) return new Promise(() => {}); await new Promise((r) => setTimeout(r, 450)); return stub[key](...a); } };
  const took = await mod.takePrints(["wright"], { nowMs: NOW, clone, readers: slow, withinMs: 600 });
  const t = performance.now(), out = await took.count(rows(page({ mail: { total: 2 } }))), second = performance.now() - t;
  assert.equal(looks, 2, "the page was in doubt, so the print was asked for again");
  assert.deepEqual([out.missed, out.unknown, out.unread], [0, 1, { again: 1 }]);
  assert.ok(second < 400, `what was left of the 600 ms, not 600 more: ${Math.round(second)} ms`);
});

test("3 · two bulk reads at once: the later one concludes nothing from the earlier, and the next one on its own does again", async () => {
  mod.__forgetPrintsForTest();
  const p = P({ day: "1" }, { wright: { mail: "a" } }), rows = (d) => [{ handle: "wright", doorstep: d }], stub = { ...readers };
  await count(page(), p);
  // both take their prints before a row lands; one composes before it and one after: the same print over two pages, and no fault of the print's
  const one = await mod.takePrints(["wright"], { nowMs: NOW, clone, readers: stub }), two = await mod.takePrints(["wright"], { nowMs: NOW, clone, readers: stub });
  const a = await one.count(rows(page())), b = await two.count(rows(page({ mail: { total: 2 } })));
  assert.equal(a.overlap, 0, "nobody remembered this resident since the first took its prints");
  assert.deepEqual([b.overlap, b.missed], [1, 0]);
  const c = await (await mod.takePrints(["wright"], { nowMs: NOW, clone, readers: stub })).count(rows(page({ mail: { total: 2 } })));
  assert.deepEqual([c.overlap, c.same], [0, 1]);
});

test("4 · a part that could not be read, and a page that says so, are remembered as nothing", async () => {
  mod.__forgetPrintsForTest();
  const p = P({ day: "1" }, { wright: { mail: "a" } }), gap = P({ day: "1" }, { wright: { mail: null } });
  await count(page(), p);
  const r = await count(page(), gap);
  assert.deepEqual([r.unknown, r.unread, r.same], [1, { mail: 1 }, 0]);
  assert.equal((await count(page(), p)).first, 1, "after an unknown one there is nothing to compare with");
  const said = await count(page({ stakes: { unavailable: "the record could not be read" } }), p);
  assert.deepEqual([said.not_kept, said.said], [1, { stakes: 1 }]);
  assert.equal((await count(page(), p)).first, 1, "the page that could not read is not what the next is measured by");
  assert.equal(mod.saysUnread({ next_steps: { steps: [], unread: ["the paper gaps (not read here)"] } }), false, "what a keyless page never reads is no failure");
  for (const bad of [{ posts: { unavailable: ["x"] } }, { stances: { set_downs_unavailable: "x" } }, { alerts_unread: [{ kind: "*" }] }, { a: [{ unavailable: "x" }] }]) assert.equal(mod.saysUnread(bad), true, JSON.stringify(bad));
  for (const fine of [{ posts: { unavailable: [] } }, { stakes: { unavailable: null } }]) assert.equal(mod.saysUnread(fine), false, JSON.stringify(fine));
});

test("4 · a store that does not answer is unknown in every part it holds, and throws nothing", async () => {
  const pen = await import("../src/world2-pen.mjs"), acts = await import("../src/world2-acts.mjs");
  const down = { connect: async () => { throw new Error("no answer"); }, query: async () => { throw new Error("no answer"); } };
  pen.__setPoolForTest(down); acts.__setPoolForTest(down);
  let got;
  try { got = await take(); } finally { pen.__setPoolForTest(pool); acts.__setPoolForTest(null); }
  for (const k of ["quests", "law", "windows", "marks", "registry"]) assert.equal(got.town[k], null, k);
  for (const k of ["index", "mail", "funding", "posts"]) assert.equal(got.of.get("wright")[k], null, k);
  assert.ok(got.town.crossing && got.town.day, "the clock needs no store");
});

test("[pin] the bulk door takes the prints before it composes a page", () => {
  const src = readFileSync(join(OFFICE_ROOT, "src", "server.mjs"), "utf8"), door = src.slice(src.indexOf('if (path === "/doorsteps") {'));
  const taken = door.indexOf("takePrints(handles"), after = door.indexOf("prints.then("), composed = door.indexOf("await doorstepBundle(handle");
  assert.ok(taken > 0 && taken < after && after < composed, "a row that lands while the pages are composed must not be in the print: the next pass would call the older page current");
});

// ── 5. at the door ──────────────────────────────────────────────────────────
async function office(more = {}) {
  const logs = tempDir("doorstep-prints-log-"), box = await freePort();
  const { child } = await bootOnFreePort((p) => spawn(process.execPath, [join(OFFICE_ROOT, "src", "server.mjs"), "--port", String(p)], {
    env: { ...process.env, ...IX.env, WORLD_GRAPH_NONE: "", ...rowsEnv({ meta: [], nodes: [], edges: [], events: [], geometryVersions: [], lintFindings: [] }, logs), TOWN_CLONE: TOWN ?? clone, WORLD_CLONE: repo, OFFICE_BOX_PORT: String(box), OFFICE_ACCESS_LOG_DIR: logs, OFFICE_READ_WORKERS: "1", ...more },
    stdio: ["ignore", "pipe", "pipe"] }), { probe: portOtherThan(box) });
  const lines = () => (existsSync(logs) ? readdirSync(logs) : []).flatMap((f) => readFileSync(join(logs, f), "utf8").split("\n")).filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((l) => l?.timing?.door === "doorsteps");
  return {
    ask: async (q) => { const n = lines().length; const text = await (await fetch(`http://127.0.0.1:${box}${q}`)).text();
      for (let i = 0; i < 100 && lines().length === n; i++) await new Promise((r) => setTimeout(r, 50)); return { text, line: lines().at(-1) }; },
    stop: async () => { if (child.exitCode === null) { const gone = new Promise((ok) => child.on("exit", ok)); child.kill(); await gone; } },
  };
}

test("5 · at the door: the same answer with and without it, the numbers on the line, no resident in them, and the switch", async (t) => {
  // one open stake in the store's copy, so the stakes can be read at all
  const sha = "c".repeat(40);
  await sql("INSERT INTO projection_heads (repo, sha, ingested_at) VALUES ('town', $1, now()) ON CONFLICT (repo) DO UPDATE SET sha = EXCLUDED.sha", [sha]);
  await sql("INSERT INTO escrow_projection (town_sha, mark, holder, household, own_household, n, weight_k) VALUES ($1, 'wright/a-bench', 'postmaster', 'p', 'e', 1, 1)", [sha]);
  // (a limit of this test's own: a fresh office's first fold of the stamp ledger can take longer than the live second on a busy machine, and this asks what is counted)
  const on = await office({ DOORSTEP_PRINTS_WITHIN_MS: "30000" }); t.after(on.stop);
  const off = await office({ DOORSTEP_PRINTS: "0" }); t.after(off.stop);
  const q = `/doorsteps?handles=${WHO.join(",")},nobody-lives-here`;
  const a = await on.ask(q), b = await on.ask(q), c = await off.ask(q);
  const rest = (x) => JSON.parse(x.text).doorsteps.map((r) => [r.handle, r.doorstep?.rev ?? null]);
  assert.deepEqual(rest(a), rest(c), "every doorstep is what it is without the count");
  const onPage = Object.keys(JSON.parse(a.text).doorsteps[0].doorstep), everybodys = new Set([...TOWN_WIDE_BLOCKS, "as_of", "rev"]);
  assert.deepEqual(onPage.filter((k) => !everybodys.has(k) && !(k in mod.PAGE_KEYS)), [], "every key of a real page is on the list of what stands for it");
  if (TOWN) assert.ok(onPage.includes("next_steps"), "and the day's quests are on it");
  const p = a.line.timing.prints, p2 = b.line.timing.prints;
  assert.ok(p && Number.isInteger(p.ms), "the line says what the prints cost");
  assert.equal(p.asked, 3, "the three who live here");
  assert.equal(p2.missed, 0);
  if (TOWN) assert.deepEqual([p.first, p2.same, p2.unread], [3, 3, {}], "asked twice of a town that stood still, every page and every print is the same: " + JSON.stringify([p, p2]));
  assert.equal(p2.first + p2.same + p2.moved + p2.wasted + p2.missed + p2.raced + p2.overlap + p2.unknown + p2.not_kept, 3, "each page is counted once: " + JSON.stringify(p2));
  assert.doesNotMatch(JSON.stringify(a.line.timing) + JSON.stringify(b.line.timing), /wright|limen|postmaster|ember/, "no resident and no house on the line");
  assert.equal(c.line.timing.prints, undefined, "switched off, nothing is counted");
  // and when the town does move: a housemate's post and a delivery, both on the page, both in the print
  await sql("UPDATE posts SET title = 'The gate sticks at dusk' WHERE id = 'wright/the-gate-sticks'"); await delivery("limen", "postmaster");
  const d = (await on.ask(q)).line.timing.prints;
  assert.equal(d.missed, 0);
  if (TOWN) assert.deepEqual([d.moved, d.wasted, d.parts, d.unexplained], [3, 0, { posts: 2, mail: 2 }, {}], "three pages moved, and the prints say why: " + JSON.stringify(d));
});
