// pos1146-post-word-search.test.mjs — look for a post by its words before filing another (POS-1146; POS-2210).
//
//   node --test test/pos1146-post-word-search.test.mjs
//
// `q` on town { read: "posts" } (and GET /posts?q=) keeps the posts whose title and body together (the body where the read
// carries one) hold every word of q, ignoring case, before the page is cut. THE STORE IS A JS STUB (`acts-pen-stub.mjs`), as in
// pos854-idea-post-reads.test.mjs: it proves what the read makes of the rows, nothing about Postgres. The private report's
// search, over real row policies, is in pos757-reports.test.mjs § POS-1146. Synthetic handles and posts throughout.

import test from "node:test";
import assert from "node:assert/strict";
import { installActsPen, uninstallActsPen, RECORD_ON } from "./acts-pen-stub.mjs";

Object.assign(process.env, RECORD_ON, { IDEA_POSTS: "1" });
const { postsAtOffice, POSTS_PARAMS, unknownPostsParam } = await import("../src/town-posts.mjs");
const { judgeQ, holdsEveryWord, Q_MAX } = await import("../src/post-search.mjs");
const { resetChainMemo } = await import("../src/post-history.mjs");
const { callTool, TOOLS } = await import("../src/mcp.mjs");

const NOW = Date.parse("2026-12-20T12:00:00Z");
const HOUSES = [{ slug: "the-harbor", ord: 1, residents: ["ana", "bo"] }];

function tables() {
  const posts = new Map();
  const copy = (r) => ({ ...r, fields: { ...r.fields } });
  const byClass = (cls) => [...posts.values()].filter((r) => r.class === cls).sort((a, b) => a.id.localeCompare(b.id)).map(copy);
  const also = [
    [/^SELECT id, class, title, author, household, starts, ends, fields, state, last_act(?:, body)? FROM posts WHERE class = \$1 ORDER BY id$/i, (q, p) => { const rows = byClass(p[0]); return { rows, rowCount: rows.length }; }],
    [/^SELECT id, body FROM posts WHERE id = ANY\(\$1\) AND class = \$2$/i, (q, p) => { const rows = [...posts.values()].filter((r) => p[0].includes(r.id) && r.class === p[1]).map((r) => ({ id: r.id, body: r.body })); return { rows, rowCount: rows.length }; }],
    [/^SELECT post, handle, state FROM responses WHERE post = ANY\(\$1\) ORDER BY post, handle$/i, () => ({ rows: [], rowCount: 0 })],
    [/^SELECT post, handle, kind, state, fields FROM responses WHERE post = ANY\(\$1\) AND kind = ANY\(\$2\) ORDER BY post, handle$/i, () => ({ rows: [], rowCount: 0 })],
    [/^SELECT to_regclass\('stamp_lines'\) IS NOT NULL AS ok$/i, () => ({ rows: [{ ok: true }], rowCount: 1 })],
    [/^SELECT seq, seal FROM stamp_lines ORDER BY seq DESC LIMIT 1$/i, () => ({ rows: [], rowCount: 0 })],
  ];
  return { posts, also };
}
let t;
function setup() { resetChainMemo(); t = tables(); installActsPen({ households: HOUSES, also: t.also }); return t; }
test.afterEach(() => uninstallActsPen());

function seed(cls, id, { title, body = "", state = cls === "bug" ? "reported" : "posted", fields = {} } = {}) {
  t.posts.set(id, { id, class: cls, title, body, author: id.split("/")[0], household: "hh:the-harbor", place_mark: null, place_x: null, place_y: null,
    starts: null, ends: null, state, fields, revised: 0, posted_act: 1, last_act: 1 });
}
const NO_BACKING = async () => ({ escrow: new Map(), holders: new Map() });
const read = (fields, opts = {}) => postsAtOffice(fields, { now: NOW, backing: NO_BACKING, tank: () => null, ...opts });
const ids = (r) => r.posts.map((p) => p.id);
const refused = async (p, code, re) => assert.rejects(p, (e) => { assert.equal(e.code, code, JSON.stringify(e)); if (re) assert.match(e.defect, re); return true; });

// ── the words ────────────────────────────────────────────────────────────────

test("judgeQ: absent is no search; words are split on white space, lowercased and kept once; a bad q is a 422 naming the field", () => {
  assert.equal(judgeQ({}), null);
  assert.equal(judgeQ({ q: "" }), null);
  assert.equal(judgeQ({ q: null }), null);
  assert.deepEqual(judgeQ({ q: "  Door   REFUSES door " }), ["door", "refuses"]);
  for (const bad of [42, ["door"], { w: 1 }, true]) assert.throws(() => judgeQ({ q: bad }), (e) => e.code === 422 && e.field === "q", JSON.stringify(bad));
  assert.throws(() => judgeQ({ q: "   " }), (e) => e.code === 422 && /names no word/.test(e.defect));
  assert.throws(() => judgeQ({ q: "x".repeat(Q_MAX + 1) }), (e) => e.code === 422 && /at most 200/.test(e.defect));
  assert.deepEqual(judgeQ({ q: "x".repeat(Q_MAX) }), ["x".repeat(Q_MAX)]);
  assert.equal(holdsEveryWord(["door", "refuses"], "The Door", "it refuses a key"), true, "words may sit in different texts");
  assert.equal(holdsEveryWord(["door", "refuses"], "The Door", null), false, "every word, not any");
  assert.equal(holdsEveryWord(["door"], "the doorstep"), true, "a plain substring");
});

// ── the bug list ─────────────────────────────────────────────────────────────

test("a bug is found by a word of its title, or of its body; the search is every word, ignoring case", async () => {
  setup();
  seed("bug", "ana/door-refuses-key", { title: "The front door refuses my key", body: "It answers 403." });
  seed("bug", "bo/map-blank", { title: "The map is blank", body: "After the DOOR opens, the map draws nothing." });
  seed("bug", "ana/stamps-wrong", { title: "Stamps counted twice", body: "The ledger shows two lines." });
  assert.deepEqual(ids(await read({ class: "bug", q: "refuses" })), ["ana/door-refuses-key"], "a title word");
  assert.deepEqual(ids(await read({ class: "bug", q: "ledger" })), ["ana/stamps-wrong"], "a body word");
  assert.deepEqual(ids(await read({ class: "bug", q: "door" })).sort(), ["ana/door-refuses-key", "bo/map-blank"], "title in one, body in the other, either case");
  assert.deepEqual(ids(await read({ class: "bug", q: "door map" })), ["bo/map-blank"], "every word must appear");
  const r = await read({ class: "bug", q: "Door Map" });
  assert.equal(r.q, "Door Map", "the answer echoes q");
  assert.equal(r.total, 1, "total counts the matches");
  assert.deepEqual(Object.values(r.counts_by_state).reduce((a, b) => a + b, 0), 3, "counts_by_state still counts the whole class");
});

test("a later page carries the matches the first did not, and its more_note asks for the same q", async () => {
  setup();
  for (let i = 1; i <= 5; i++) seed("bug", `ana/lamp-${i}`, { title: `Lamp flickers ${i}` });
  for (let i = 1; i <= 5; i++) seed("bug", `bo/other-${i}`, { title: `Something else ${i}` });
  const first = await read({ class: "bug", q: "lamp", limit: 2 });
  assert.equal(first.total, 5);
  assert.equal(first.shown, 2);
  assert.equal(first.next_offset, 2);
  assert.match(first.more_note, /3 further bugs matching q — call again with offset: 2 and the same q: "lamp"/);
  const rest = [];
  for (let off = 2; off < 5; off += 2) rest.push(...ids(await read({ class: "bug", q: "lamp", limit: 2, offset: off })));
  assert.deepEqual([...ids(first), ...rest].sort(), [1, 2, 3, 4, 5].map((i) => `ana/lamp-${i}`), "the pages walk the matched set only");
  // the plain REST list (whole) pages the bug class with its own sentence, q carried too
  const whole = await read({ class: "bug", q: "lamp", limit: 2 }, { whole: true });
  assert.match(whole.more_note, /call again with offset: 2 and the same q: "lamp"/);
  // FALSIFIER: the same offset without q walks the whole class, not the matches
  assert.equal((await read({ class: "bug", limit: 2, offset: 2 })).total, 10);
});

test("q combines with state and sort; nothing found is an empty list that says so, not a refusal", async () => {
  setup();
  seed("bug", "ana/door-a", { title: "Door one", state: "reported" });
  seed("bug", "ana/door-b", { title: "Door two", state: "confirmed" });
  seed("bug", "bo/window", { title: "Window", state: "confirmed" });
  assert.deepEqual(ids(await read({ class: "bug", q: "door", state: "confirmed" })), ["ana/door-b"], "state and q together");
  assert.deepEqual(ids(await read({ class: "bug", q: "door", stage: "reported" })), ["ana/door-a"], "the alias too");
  assert.equal((await read({ class: "bug", q: "door", sort: "recent" })).total, 2, "sort reorders the matches");
  const none = await read({ class: "bug", q: "chimney" });
  assert.deepEqual(none.posts, []);
  assert.equal(none.total, 0);
  assert.match(none.q_note, /no bug holds every word of q "chimney" in its title and body together: nothing was found \(the record was read\)/);
  assert.equal(none.unavailable, (await read({ class: "bug" })).unavailable, "found nothing adds no could-not-read: the answer's unavailable is the bare read's");
  assert.equal((await read({ class: "bug", q: "door" })).q_note, undefined, "a search that finds something carries no q_note");
});

test("a record that cannot be read is still the 503 with q, never an empty search", async () => {
  resetChainMemo();
  installActsPen({ households: HOUSES, also: [[/FROM posts WHERE class = \$1/i, () => { throw new Error("the record is down"); }]] });
  await refused(read({ class: "bug", q: "door" }), 503, /the record cannot be read/);
});

test("a bare call is unchanged by the search: no q, no q_note, the same rows and counts", async () => {
  setup();
  seed("bug", "ana/door-a", { title: "Door one" });
  seed("bug", "bo/window", { title: "Window" });
  const bare = await read({ class: "bug" });
  assert.equal(bare.q, undefined);
  assert.equal(bare.q_note, undefined);
  assert.deepEqual(ids(bare).sort(), ["ana/door-a", "bo/window"]);
  assert.deepEqual(ids(await read({ class: "bug", q: "" })).sort(), ids(bare).sort(), "an empty q is no search, as an empty state is no filter");
  const one = await read({ class: "bug", post: "ana/door-a" });
  assert.equal(one.post.id, "ana/door-a", "direct lookup as before");
});

test("q with post is a 422 (the one opens a post, the other searches the list); a malformed q is a 422, before the record is read", async () => {
  setup();
  seed("bug", "ana/door-a", { title: "Door one" });
  await refused(read({ class: "bug", post: "ana/door-a", q: "door" }), 422, /q searches the list, and post opens one post/);
  await refused(read({ class: "bug", q: 7 }), 422, /q is the words to look for/);
  await refused(read({ class: "bug", q: "  " }), 422, /names no word/);
  await refused(read({ class: "report", q: "door" }), 403, /private/);   // the public read still refuses a report, q or not
});

// ── the idea list: its body is read from the idea extras ─────────────────────

test("an idea is found by a word of its body, which the idea read carries from its own row", async () => {
  setup();
  seed("idea", "ana/garden", { title: "A shared garden", body: "Plant lamp-flowers along the quay." });
  seed("idea", "bo/bell", { title: "A town bell", body: "Ring it at noon." });
  assert.deepEqual(ids(await read({ class: "idea", q: "quay" })), ["ana/garden"]);
  assert.deepEqual(ids(await read({ class: "idea", q: "BELL noon" })), ["bo/bell"]);
});

// ── the doors: MCP schema and card, and the HTTP parameter ───────────────────

test("the doors carry q: the read_posts schema, its description, the HTTP parameter list, and the MCP call", async () => {
  const tool = TOOLS.find((x) => x.name === "read_posts");
  assert.equal(tool.inputSchema.properties.q?.type, "string");
  assert.match(tool.inputSchema.properties.q.description, /EVERY word, ignoring case/);
  assert.match(tool.description, /q: "door refuses" \} looks for a post by its words before you file another: its title and body together hold every word/);
  assert.match(tool.inputSchema.properties.q.description, /title and body together hold EVERY word.*a word may be in either/, "the words may sit across the two texts, as holdsEveryWord reads them");
  // the explain row for the number q narrows says so (explain: "posts.total")
  const { explainRow } = await import("../src/read-grammar.mjs");
  assert.match(explainRow("town", "posts.total")?.what ?? "", /its state filter and its q/, "explain: \"posts.total\" names q beside the state filter");
  assert.match(explainRow("town", "posts.counts_by_state")?.what ?? "", /never narrowed by a state filter or by q/);
  const viaDoor = await callTool("town", { explain: "posts.total" }, { key: null });
  assert.match(JSON.stringify(viaDoor), /its state filter and its q/, "and the town door's explain answers it");
  assert.ok(POSTS_PARAMS.includes("q"));
  assert.equal(unknownPostsParam(["class", "q"]), null, "GET /posts?q= is not a 400");
  const { readFileSync } = await import("node:fs");
  assert.match(readFileSync(new URL("../src/server.mjs", import.meta.url), "utf8"), /postsAtOffice\(\{ class: cls, post, limit, offset, state: stateQ, stage: stageQ, sort: sortQ, q \}/, "the HTTP route hands q on");
  assert.match(readFileSync(new URL("../src/town-apex.mjs", import.meta.url), "utf8"), /sort\?: \\"recent\\" \| \\"staked\\", q\? \}/, "the town card names q");
  setup();
  seed("bug", "ana/door-a", { title: "Door one" });
  seed("bug", "bo/window", { title: "Window" });
  const r = await callTool("read_posts", { class: "bug", q: "door" }, { key: null });
  assert.deepEqual(r.posts.map((p) => p.id), ["ana/door-a"], "the flat MCP tool narrows by q");
  const viaTown = await callTool("town", { read: "posts", args: { class: "bug", q: "window" } }, { key: null });
  assert.deepEqual((viaTown.result ?? viaTown).posts.map((p) => p.id), ["bo/window"], "and so does the town door");
  const bad = await callTool("read_posts", { class: "bug", q: 7 }, { key: null });
  assert.equal(bad.error, "bounce");
  assert.equal(bad.code, 422);
});
