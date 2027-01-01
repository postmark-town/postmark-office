// qua-13-carried-fix.test.mjs — the Bug Catcher records and pays a carried fix, inside the four walls (QUA-13, POS-2169).
//
//   node --test test/qua-13-carried-fix.test.mjs
//
// RULED (Darko, 2026-12-31, QUA-13/the-bug-catcher-may-record-a-carried-fix): "yes, with the four walls on the issue".
// When a resident's bug fix is brought in inside a bigger pull request of ours, the Bug Catcher may record and pay it
// without a founder. fixed links the RESIDENT'S OWN pull request, closed without merging; the stage guard accepts it only
// when a merged carrier proves all four walls (src/bug-credit.mjs § carriedFixOf):
//
//   1. every commit of the resident's is in the carrier, making exactly the same change;
//   2. the carrier names each fix at its very top, an unbroken block of `carries:` lines, nothing above or between;
//   3. as now: the carrier is merged on the town's own repository, the checker's size comes first, the credit goes to
//      whoever wrote the fix, never the carrier;
//   4. what the resident changed still stands when the carrier is merged, the resident's own lines compared, not what
//      stands around them.
//
// THE FOURTH WALL'S FOUR CASES (Jetto's note on QUA-13): untouched (accepted); a house line added beside it (accepted:
// Office 1489 is one); one resident line changed afterwards (refused); all of it undone (refused); and, Wright's word,
// partly undone (refused). Each other wall is broken on its own below (W1, W2, W3). A refusal writes no act, so the stage
// pass has nothing to pay; a carry that proves its walls pays the resident once, by the stage pass, never the carrier.
//
// Every pull request, commit and diff here is INVENTED. GitHub is a local stub (GITHUB_API_URL): a pull request's JSON,
// its commits, each commit's JSON and diff (the same path, told apart by the Accept header as GitHub tells them), the net
// diff at a pull request's base and head, the search, and the release tag. The store is the acts-pen stub, as in
// bug-post.test.mjs: this proves which acts the pen writes and what the stage pass makes of them, nothing about Postgres.
//
// THE FLIPS: make carriedFixOf return without the commit proof and W1's cases go red; read the block as the first line
// only and W2's bundle (the fix named fourth, Office 1761's shape) reds; drop the merged check and W3's unmerged carrier
// pays; compare whole hunks (context included) instead of the resident's lines and the house-line case reds; drop the
// fourth wall and the changed, undone and partly undone cases pay.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { installActsPen, uninstallActsPen, RECORD_ON } from "./acts-pen-stub.mjs";

Object.assign(process.env, RECORD_ON);
const { postAtTown, advanceAtTown } = await import("../src/events-store.mjs");
const { postsAtOffice } = await import("../src/town-posts.mjs");
const { dryRun } = await import("../world2/tools/events-rebuild.mjs");
const { planStages } = await import("../tools/bug-stage-plan.mjs");
const { CARRIER_CANDIDATES, CARRY_HOW } = await import("../src/bug-credit.mjs");

const NOW = Date.now();
const WRIGHT = { household: "starforge", handles: new Set(["wright"]) };
const ERRANT = { household: "errant", handles: new Set(["errant"]) };
const KEEMIN = { household: "starforge", handles: new Set(["keemin"]) };
const BUGCATCHER = { household: "starforge", handles: new Set(["bugcatcher"]) };

const GH_ACCOUNT = Object.freeze({
  harbor: { id: 1001, login: "harbor-human" },
  finn: { id: 1002, login: "finn-gh" },
  wright: { id: 306351151, login: "wright-starforge" },
  rivetApp: { id: 340608403, login: "rivet-starforge[bot]" },
});
const ACCOUNT_OF = { errant: "harbor", ada: "harbor", finn: "finn", wright: "wright" };
const HOUSES = [
  { slug: "the-harbor", ord: 1, residents: ["errant", "ada"], accounts: [GH_ACCOUNT.harbor] },
  { slug: "starforge", ord: 3, residents: ["wright", "mari"], accounts: [] },
];
const PINS = [{ handle: "finn", login: "finn-gh", gh_id: 1002 }];
const ROLL = new Set(["wright", "keemin", "errant", "ada", "finn", "mari", "bugcatcher"]);
const at = { now: NOW, roll: ROLL };

// ── GitHub, stubbed ──────────────────────────────────────────────────────────
// path -> { status, body } (JSON), { status, text } (a diff), or both (a commit: JSON, or its diff when asked for one)
const GITHUB = new Map();
const github = createServer((req, res) => {
  res.shouldKeepAlive = false;
  const hit = GITHUB.get(req.url) ?? { status: 404, body: { message: "Not Found" } };
  const wantsDiff = String(req.headers.accept ?? "").includes("diff");
  if (hit.text !== undefined && (wantsDiff || hit.body === undefined)) {
    res.writeHead(hit.status, { "content-type": "text/plain; charset=utf-8" }); res.end(hit.text); return;
  }
  res.writeHead(hit.status, { "content-type": "application/json" });
  res.end(JSON.stringify(hit.body ?? { message: "Not Found" }));
});
await new Promise((ok) => github.listen(0, "127.0.0.1", ok));
const GITHUB_UP = `http://127.0.0.1:${github.address().port}`;
process.env.GITHUB_API_URL = GITHUB_UP;
github.unref();

const REPO = "postmark-office";
const API = `/repos/postmark-town/${REPO}`;
const userOf = (who) => GH_ACCOUNT[ACCOUNT_OF[who] ?? who];
const sha = (what) => createHash("sha1").update(String(what)).digest("hex");
const pullLink = (n) => `https://github.com/postmark-town/${REPO}/pull/${n}`;
let ghSeq = 7000;
function comment(who) {
  const id = ++ghSeq;
  GITHUB.set(`/repos/postmark-town/postmark/issues/comments/${id}`,
    { status: 200, body: { id, issue_url: "https://api.github.com/repos/postmark-town/postmark/issues/3500", user: userOf(who) } });
  return `https://github.com/postmark-town/postmark/issues/3500#issuecomment-${id}`;
}

// ── invented diffs ───────────────────────────────────────────────────────────
/** One file's diff: `lines` are its hunk body (" ", "-", "+" prefixed), at line `at`. */
function fileDiff(path, lines, { at: line = 1, index = "1111111..2222222", created = false } = {}) {
  const old = lines.filter((l) => l[0] !== "+").length, neu = lines.filter((l) => l[0] !== "-").length;
  return [
    `diff --git a/${path} b/${path}`,
    ...(created ? ["new file mode 100644", "index 0000000..3333333", "--- /dev/null"] : [`index ${index} 100644`, `--- a/${path}`]),
    `+++ b/${path}`,
    created ? `@@ -0,0 +1${neu === 1 ? "" : `,${neu}`} @@` : `@@ -${line},${old} +${line},${neu} @@`,
    ...lines,
  ].join("\n") + "\n";
}
/** The resident's fix: greet()'s text, and a line beside it. */
const RESIDENT = [" export function greet() {", '-  const text = "hello";', '+  const text = "a b";', "+  const loud = text.toUpperCase();", "   return text;"];
const residentDiff = (opts) => fileDiff("src/greeting.mjs", RESIDENT, opts);
/** A house change beside the fix, in another file. */
const HOUSE_FILE = fileDiff("src/farewell.mjs", ['+export const bye = "bye";'], { created: true });
const countsOf = (diff) => {
  const lines = diff.split("\n");
  return { files: lines.filter((l) => l.startsWith("diff --git ")).length,
    add: lines.filter((l) => l.startsWith("+") && !l.startsWith("+++ ")).length,
    del: lines.filter((l) => l.startsWith("-") && !l.startsWith("--- ")).length };
};

// ── the carry, served ────────────────────────────────────────────────────────
const ADA_AUTHOR = { name: "ada", email: "1001+harbor-human@users.noreply.github.com", date: "2026-12-11T04:04:49Z" };
const HOUSE_AUTHOR = { name: "rivet-starforge[bot]", email: "340608403+rivet-starforge[bot]@users.noreply.github.com", date: "2026-12-15T02:42:12Z" };
/** A commit, served: its JSON (stats, files, parents) and its diff. Its list entry. */
function commitOf(id, diff, author, { parents = 1 } = {}) {
  const s = sha(`commit:${id}`);
  const c = countsOf(diff);
  GITHUB.set(`${API}/commits/${s}`, { status: 200, text: diff,
    body: { sha: s, stats: { additions: c.add, deletions: c.del }, files: Array.from({ length: c.files }, (_, i) => ({ filename: `f${i}` })) } });
  return { sha: s, parents: Array.from({ length: parents }, (_, i) => ({ sha: sha(`parent:${id}:${i}`) })), commit: { author, message: id } };
}
/** A pull request, served: its JSON, its commits and its net diff at its base and head. */
function pullOf(n, { who, merged, body = "", commits, net, repo = REPO }) {
  const base = sha(`base:${n}`), head = sha(`head:${n}`);
  const c = countsOf(net);
  GITHUB.set(`${API}/pulls/${n}`, { status: 200, body: { number: n, user: userOf(who), draft: false, state: "closed", merged,
    merge_commit_sha: merged ? sha(`merge:${n}`) : null, body, commits: commits.length,
    base: { sha: base, repo: { full_name: `postmark-town/${repo}` } }, head: { sha: head },
    changed_files: c.files, additions: c.add, deletions: c.del } });
  GITHUB.set(`${API}/pulls/${n}/commits?per_page=100`, { status: 200, body: commits });
  GITHUB.set(`${API}/compare/${base}...${head}`, { status: 200, text: net });
  return { n, link: pullLink(n), ref: `${REPO}#${n}`, merge: sha(`merge:${n}`) };
}
const searchPath = (n) => `/search/issues?q=${encodeURIComponent(`repo:postmark-town/${REPO} is:pr is:merged "carries: office#${n}"`)}&per_page=${CARRIER_CANDIDATES}`;
const found = (n, items, total = items.length) => GITHUB.set(searchPath(n), { status: 200, body: { total_count: total, items: items.map((number) => ({ number })) } });

/**
 * A carried fix, served: ada's own pull request `n` (closed, unmerged; one commit unless `mine` says), and the house's
 * merged carrier `n + 1` naming it in its leading block, holding ada's commits (as taken over: other SHAs, the same
 * author) beside a house commit. Every piece can be changed to break one wall.
 */
function carry(n, {
  mine = [["c1", residentDiff()]],
  theirs = null,
  carrierBody = `carries: office#${n}\n\nThis afternoon's set: the harbor's fix, carried.`,
  carrierNet = residentDiff({ at: 7, index: "6666666..2222222" }) + HOUSE_FILE,
  carrierMerged = true, carrierRepo = REPO, search = true, carrierWho = "rivetApp",
} = {}) {
  const myCommits = mine.map(([id, diff, author = ADA_AUTHOR]) => commitOf(`${n}:${id}`, diff, author));
  const original = pullOf(n, { who: "ada", merged: false, body: "Fixes the greeting.", commits: myCommits, net: mine.map(([, d]) => d).join("") });
  const carried = theirs ?? mine.map(([id, diff, author = ADA_AUTHOR]) => [`${id}'`, diff, author]);
  const carrierCommits = [...carried.map(([id, diff, author = ADA_AUTHOR]) => commitOf(`${n + 1}:${id}`, diff, author)),
    commitOf(`${n + 1}:house`, HOUSE_FILE, HOUSE_AUTHOR)];
  const carrier = pullOf(n + 1, { who: carrierWho, merged: carrierMerged, body: carrierBody, commits: carrierCommits, net: carrierNet, repo: carrierRepo });
  if (search) found(n, [n + 1]);
  return { original, carrier };
}

// ── the posts table, in memory (bug-post.test.mjs § bugTables, the queries a bug's advance asks) ──
function bugTables() {
  const posts = new Map();
  const PC = ["id", "class", "title", "body", "author", "household", "place_mark", "place_x", "place_y",
    "starts", "ends", "state", "fields", "revised", "posted_act", "last_act"];
  const asJson = (v) => (typeof v === "string" ? JSON.parse(v) : v);
  const copy = (r) => ({ ...r, fields: { ...r.fields } });
  const byClass = (cls) => [...posts.values()].filter((r) => r.class === cls).sort((a, b) => a.id.localeCompare(b.id)).map(copy);
  const also = [
    [/^INSERT INTO posts/i, (q, p) => {
      const r = Object.fromEntries(PC.map((k, i) => [k, p[i]]));
      r.fields = asJson(r.fields);
      posts.set(p[0], r);
      return { rows: [], rowCount: 1 };
    }],
    [/^UPDATE posts SET/i, (q, p) => {
      const r = posts.get(p[0]);
      Object.assign(r, { title: p[1], body: p[2], place_mark: p[3], place_x: p[4], place_y: p[5],
        starts: p[6], ends: p[7], state: p[8], fields: asJson(p[9]), revised: p[10], last_act: p[11] });
      return { rows: [], rowCount: 1 };
    }],
    [/FROM posts WHERE id = \$1 AND class = \$2$/i, (q, p) => {
      const r = posts.get(p[0]);
      const hit = r && r.class === p[1];
      return { rows: hit ? [copy(r)] : [], rowCount: hit ? 1 : 0 };
    }],
    [/^SELECT id, state, ends FROM posts WHERE id LIKE \$1$/i, (q, p) => {
      const pre = p[0].replace(/%$/, "");
      const rows = [...posts.values()].filter((r) => r.id.startsWith(pre)).map((r) => ({ id: r.id, state: r.state, ends: r.ends }));
      return { rows, rowCount: rows.length };
    }],
    [/^SELECT id, class, title, author, household, starts, ends, fields, state, last_act(?:, body)? FROM posts WHERE class = \$1 ORDER BY id$/i, (q, p) => {
      const rows = byClass(p[0]);
      return { rows, rowCount: rows.length };
    }],
    [/^SELECT post, handle, state FROM responses WHERE post = ANY\(\$1\) ORDER BY post, handle$/i, () => ({ rows: [], rowCount: 0 })],
    [/^SELECT \* FROM posts WHERE class = \$1 ORDER BY id$/i, (q, p) => { const rows = byClass(p[0]); return { rows, rowCount: rows.length }; }],
    [/^SELECT \* FROM responses WHERE kind = \$1 ORDER BY post, handle$/i, () => ({ rows: [], rowCount: 0 })],
    [/^SELECT to_regclass\('stamp_lines'\) IS NOT NULL AS ok$/i, () => ({ rows: [{ ok: true }], rowCount: 1 })],
    [/^SELECT seq, seal FROM stamp_lines ORDER BY seq DESC LIMIT 1$/i, () => ({ rows: [], rowCount: 0 })],
    [/^SELECT id FROM posts WHERE id = \$1 AND class = \$2 FOR UPDATE$/i, (q, p) => {
      const r = posts.get(p[0]);
      const hit = r && r.class === p[1];
      return { rows: hit ? [{ id: r.id }] : [], rowCount: hit ? 1 : 0 };
    }],
  ];
  return { posts, also };
}
function setup() {
  const t = bugTables();
  process.env.GITHUB_API_URL = GITHUB_UP;
  const pen = installActsPen({ households: HOUSES, pins: PINS, also: t.also });
  return { ...t, pen };
}
test.afterEach(() => uninstallActsPen());

const BUG = { class: "bug", title: "The greeting is wrong", body: "The office greets everyone with hello, and it should not." };
const ID = "errant/the-greeting-is-wrong";
const LADDER = ["reported", "confirmed", "reproduced", "diagnosed", "briefed", "fixed", "shipped"];
async function toBriefed() {
  await postAtTown(BUG, ERRANT, at);
  for (const s of ["confirmed", "reproduced"]) await advanceAtTown({ post: ID, skip: s, reason: "no one earned it in this test" }, WRIGHT, at);
  await advanceAtTown({ post: ID, to: "diagnosed", credit: "ada", link: comment("ada") }, WRIGHT, at);
  await advanceAtTown({ post: ID, to: "briefed", credit: "ada", grade: "light", link: comment("ada") }, WRIGHT, at);
}
const FIX = (over = {}) => ({ post: ID, to: "fixed", credit: "ada", size: "M", critter: "Greeting Gnat", ...over });
/** What the stage pass owes for fixed, from the acts alone: [[handle, n]]. */
const owedFixed = (pen) => planStages({ acts: pen.rows(), houseOf: (h) => ({ ada: "the-harbor", errant: "the-harbor", wright: "starforge" })[h] ?? null, isMeep: () => false })
  .filter((r) => r.stage === "fixed" && r.owed).map((r) => [r.handle, r.n]);

/** One fixed advance by the Bug Catcher on a fresh bug standing briefed: "ok", or "<code> <defect>", with the act count and the stage pass checked. */
async function verdict(link, over = {}, hand = BUGCATCHER) {
  const { pen, posts } = setup();
  await toBriefed();
  const n = pen.rows().length;
  try {
    const ok = await advanceAtTown(FIX({ link, ...over }), hand, at);
    assert.deepEqual(owedFixed(pen), [[ok.credit, 25]], "a carry that proves its walls owes its credit once");
    return { says: "ok", ok, pen, posts };
  } catch (e) {
    assert.equal(pen.rows().length, n, `a refused fixed wrote an act: ${e.defect}`);
    assert.equal(posts.get(ID).state, "briefed");
    assert.deepEqual(owedFixed(pen), [], "a refusal pays nothing");
    return { says: `${e.code} ${e.defect}`, e };
  }
}

// ── the carry that proves its walls, end to end ──────────────────────────────

test("a carried fix inside the four walls is recorded by the Bug Catcher, credits the resident's own author, keeps its carrier, pays her once, and shipped proves the carrier's merge", async () => {
  const { original, carrier } = carry(9100);
  const { says, ok, pen, posts } = await verdict(original.link);
  assert.equal(says, "ok");
  assert.deepEqual([ok.stage, ok.credit, ok.link, ok.stamps], ["fixed", "ada", original.link, 25]);
  assert.match(ok.receipt, new RegExp(`fixed points at ${esc(original.link)}; ${esc(original.link)} was closed without merging, and ${esc(carrier.ref)} carries it: `
    + `it names it in the carries: block that opens its body, was merged on its repository as ${carrier.merge.slice(0, 9)}, holds its commit making exactly the same change`));
  assert.match(ok.receipt, /ada's credit was judged against its own author, GitHub account harbor-human \(id 1001\)/);
  assert.match(ok.receipt, /Limits: everything was read live from GitHub at this advance/);
  const post = posts.get(ID);
  assert.deepEqual([post.state, post.fields.links.fixed, post.fields.carrier], ["fixed", original.link, carrier.link]);
  const act = JSON.parse(pen.rows().at(-1).payload);
  assert.deepEqual([act.credit, act.fields.links.fixed, act.fields.carrier, act.hand], ["ada", original.link, carrier.link, "bugcatcher"]);
  // the stage pass pays ada, never the carrier's author, once: a second fixed is refused, the first stands
  assert.deepEqual(owedFixed(pen), [["ada", 25]]);
  await assert.rejects(advanceAtTown(FIX({ link: original.link }), BUGCATCHER, at), (e) => e.code === 409 && /already stands fixed/.test(e.defect));
  assert.deepEqual(owedFixed(pen), [["ada", 25]]);
  // shipped proves the CARRIER's merge is in the tag: the resident's own pull request never merged
  const tag = "release/2027-w01";
  GITHUB.set(`${API}/git/ref/tags/${tag}`, { status: 200, body: { ref: `refs/tags/${tag}` } });
  GITHUB.set(`${API}/compare/${carrier.merge}...refs/tags/${tag}?per_page=1`, { status: 200, body: { status: "ahead" } });
  const ship = await advanceAtTown({ post: ID, to: "shipped", link: `https://github.com/postmark-town/${REPO}/releases/tag/${tag}` }, BUGCATCHER, at);
  assert.equal(ship.stage, "shipped");
  const out = await dryRun(pen);
  assert.equal(out.equal, true, out.drift.join("\n"));
});

test("shipped waits for a tag that holds the carrier's merge, and says whose merge it looked for", async () => {
  const { original, carrier } = carry(9110);
  const { says, pen } = await verdict(original.link);
  assert.equal(says, "ok");
  const tag = "release/2027-w02";
  GITHUB.set(`${API}/git/ref/tags/${tag}`, { status: 200, body: { ref: `refs/tags/${tag}` } });
  GITHUB.set(`${API}/compare/${carrier.merge}...refs/tags/${tag}?per_page=1`, { status: 200, body: { status: "diverged" } });
  const n = pen.rows().length;
  await assert.rejects(advanceAtTown({ post: ID, to: "shipped", link: `https://github.com/postmark-town/${REPO}/releases/tag/${tag}` }, BUGCATCHER, at),
    (e) => e.code === 409 && e.defect === `${tag} does not hold ${original.ref}'s merge (${carrier.merge.slice(0, 9)}, by its carrier ${carrier.ref})`);
  assert.equal(pen.rows().length, n);
});

// ── wall 4: the four cases, and Wright's "partly" ────────────────────────────

test("wall 4 · untouched, and a house line added beside the resident's lines (Office 1489's shape): both accepted", async () => {
  assert.equal((await verdict(carry(9200).original.link)).says, "ok", "untouched");
  const beside = fileDiff("src/greeting.mjs", [...RESIDENT.slice(0, 4), "+  // the house's note, right under the resident's lines", RESIDENT[4]], { at: 7 });
  assert.equal((await verdict(carry(9210, { carrierNet: beside + HOUSE_FILE }).original.link)).says, "ok", "a house line beside it");
});

test("wall 4 · a resident line changed afterwards, the change wholly undone, or partly undone: each refused, naming the file, and nothing written or paid", async () => {
  const changed = fileDiff("src/greeting.mjs", [RESIDENT[0], RESIDENT[1], '+  const text = "a  b";', RESIDENT[3], RESIDENT[4]], { at: 7 });
  const partly = fileDiff("src/greeting.mjs", [RESIDENT[0], RESIDENT[1], RESIDENT[2], RESIDENT[4]], { at: 7 });
  for (const [what, net] of [["changed afterwards", changed + HOUSE_FILE], ["wholly undone", HOUSE_FILE], ["partly undone", partly + HOUSE_FILE]]) {
    const { original, carrier } = carry(9220 + 10 * ["changed afterwards", "wholly undone", "partly undone"].indexOf(what), { carrierNet: net });
    const { says } = await verdict(original.link);
    assert.equal(says, `422 ${carrier.ref} does not keep what ${original.ref} changed in src/greeting.mjs${what === "wholly undone" ? "" : " (its change at hunk 1)"}: a line of the resident's was changed afterwards, or the change was undone in whole or in part`, what);
  }
});

test("wall 4 · a resident's removal the carrier puts back, one or two lines lower in its hunk, in another hunk, or indented deeper: each refused, nothing written or paid; the resident's own move of a line is accepted", async () => {
  const HELLO = '+  const text = "hello";';
  const oneLower = fileDiff("src/greeting.mjs", [...RESIDENT.slice(0, 4), HELLO, RESIDENT[4]], { at: 7 });
  const twoLower = fileDiff("src/greeting.mjs", [...RESIDENT, HELLO, " }"], { at: 7 });
  const apart = residentDiff({ at: 7 }) + ["@@ -40,2 +42,3 @@", " function later() {", HELLO, " }"].join("\n") + "\n";
  const deeper = fileDiff("src/greeting.mjs", [...RESIDENT, " if (late) {", '+      const  text = "hello";', " }"], { at: 7 });
  let n = 9260;
  for (const [what, net] of [["one line lower", oneLower], ["two lines lower", twoLower], ["in another hunk", apart], ["indented deeper", deeper]]) {
    const { original, carrier } = carry((n += 2), { carrierNet: net + HOUSE_FILE });
    const { says } = await verdict(original.link);
    assert.equal(says, `422 ${carrier.ref} adds back in src/greeting.mjs a line ${original.ref} removed ("const text = "hello";"), so the removal can't be shown to stand: `
      + "the change was undone in part, or the house adds the same line, whitespace aside, elsewhere in the file", what);
  }
  // the resident itself removes the line and writes it again lower: kept as it made it; one more copy by the house is not
  const MOVED = [...RESIDENT, " }", " export function wave() {", HELLO, "   return 1;"];
  const moved = [["c1", fileDiff("src/greeting.mjs", MOVED)]];
  assert.equal((await verdict(carry(9280, { mine: moved, carrierNet: fileDiff("src/greeting.mjs", MOVED, { at: 7 }) + HOUSE_FILE }).original.link)).says, "ok", "its own move");
  const again = fileDiff("src/greeting.mjs", [...MOVED, HELLO], { at: 7 });
  assert.match((await verdict(carry(9282, { mine: moved, carrierNet: again + HOUSE_FILE }).original.link)).says, /^422 postmark-office#9283 adds back in src\/greeting\.mjs a line postmark-office#9282 removed/, "one copy more");
});

/** One file's diff of several hunks, each `[line, lines]`, its headers counted as git writes them. */
function hunksDiff(path, hunks, index = "1111111..2222222") {
  let shift = 0;
  const body = hunks.flatMap(([at, lines]) => {
    const old = lines.filter((l) => l[0] !== "+").length, neu = lines.filter((l) => l[0] !== "-").length;
    const head = `@@ -${at},${old} +${at + shift},${neu} @@`;
    shift += neu - old;
    return [head, ...lines];
  });
  return [`diff --git a/${path} b/${path}`, `index ${index} 100644`, `--- a/${path}`, `+++ b/${path}`, ...body].join("\n") + "\n";
}

test("wall 4 · one kept change proves one: the resident removes, or adds, the same line in two hunks, and the carrier undoes one of them in place: refused, nothing written or paid; both kept, with a house line beside, accepted", async () => {
  const NOTE = "+  // the house's note, beside the resident's line";
  const cases = {
    removes: { mark: "-", line: "  unsafe();", first: [[3, ["   check();", "-  unsafe();", "   open();"]], [20, ["   check();", "-  unsafe();", "   close();"]]] },
    adds: { mark: "+", line: "  audit();", first: [[3, ["   check();", "+  audit();", "   open();"]], [20, ["   check();", "+  audit();", "   close();"]]] },
  };
  let n = 9288;
  for (const [what, { line, first }] of Object.entries(cases)) {
    const mine = [["c1", hunksDiff("src/guard.mjs", first)]];
    // both kept, the house's note written right beside the first: accepted
    const [[at1, h1], [at2, h2]] = first;
    const kept = hunksDiff("src/guard.mjs", [[at1 + 4, [...h1.slice(0, 2), NOTE, h1[2]]], [at2 + 4, h2]], "6666666..2222222");
    assert.equal((await verdict(carry((n += 2), { mine, carrierNet: kept + HOUSE_FILE }).original.link)).says, "ok", `${what}: both kept`);
    // the second undone in place: the carrier's net change holds the line once, and both resident hunks would find it
    const once = hunksDiff("src/guard.mjs", [[at1 + 4, h1]], "6666666..2222222");
    const { original, carrier } = carry((n += 2), { mine, carrierNet: once + HOUSE_FILE });
    const { says } = await verdict(original.link);
    assert.equal(says, `422 ${carrier.ref} keeps 1 of the 2 times ${original.ref} ${what} a line in src/guard.mjs ("${line.trim()}"): one of those changes was undone, and one that stands can't prove two`, `${what}: one undone`);
  }
});

test("wall 4 · each change its own lines: the resident adds one(); two(); in two separated hunks, the carrier reverses only the second pair: refused, nothing written or paid; both pairs in order, a house line between the first, accepted", async () => {
  const PAIR = ["+  one();", "+  two();"];
  const first = [[3, ["   start();", ...PAIR, "   mid();"]], [20, ["   later();", ...PAIR, "   end();"]]];
  const mine = [["c1", hunksDiff("src/order.mjs", first)]];
  // both pairs kept in order, the house's line between the first pair's two: accepted
  const kept = hunksDiff("src/order.mjs", [[7, ["   start();", PAIR[0], "+  // the house's note, between them", PAIR[1], "   mid();"]], [25, first[1][1]]], "6666666..2222222");
  assert.equal((await verdict(carry(9296, { mine, carrierNet: kept + HOUSE_FILE }).original.link)).says, "ok", "both pairs in order");
  // the second pair reversed: every line is there as often as the resident wrote it, and both resident hunks would find the
  // first pair in order; but the first pair can stand for only one of them
  const reversed = hunksDiff("src/order.mjs", [[7, first[0][1]], [24, ["   later();", PAIR[1], PAIR[0], "   end();"]]], "6666666..2222222");
  const { original, carrier } = carry(9298, { mine, carrierNet: reversed + HOUSE_FILE });
  const { says } = await verdict(original.link);
  assert.equal(says, `422 ${carrier.ref} keeps ${original.ref}'s change in src/order.mjs at hunk 2 only in lines another of its changes there already accounts for: one of those changes was undone or reordered, and one that stands can't prove two`);
});

// ── wall 1: every commit, the same change ────────────────────────────────────

test("wall 1 · a resident commit altered on the way (\"ab\" for \"a b\", one patch-id), made again under another date, left out, on a changed context line, or matched twice to one carried commit: refused; two commits, both carried, accepted", async () => {
  const ab = fileDiff("src/greeting.mjs", [RESIDENT[0], RESIDENT[1], '+  const text = "ab";', RESIDENT[3], RESIDENT[4]]);
  const cases = {
    altered: { theirs: [["c1'", ab]] },
    "made again": { theirs: [["c1'", residentDiff(), { ...ADA_AUTHOR, date: "2026-12-15T09:00:00Z" }]] },
    "left out": { theirs: [] },
    // the same added and removed lines on a changed context line: the bytes agree, the patch-id doesn't (Finding 2)
    "context changed": { theirs: [["c1'", fileDiff("src/greeting.mjs", [" export function greet(name) {", ...RESIDENT.slice(1)])]] },
    // two identical resident commits against one carried: each must match a carrier commit of its own (Finding 2)
    twice: { mine: [["c1", residentDiff()], ["c2", residentDiff()]], theirs: [["c1'", residentDiff()]], stuck: "c2" },
  };
  let n = 9300;
  for (const [what, { stuck = "c1", ...over }] of Object.entries(cases)) {
    const { original, carrier } = carry((n += 10), over);
    const c1 = sha(`commit:${original.n}:${stuck}`).slice(0, 9);
    assert.equal((await verdict(original.link)).says,
      `422 ${original.ref}'s commit ${c1} is not in ${carrier.ref} making exactly the same change (looked for under its own author, name, email and date, then by patch-id and byte for byte): altered, made again or left out`, what);
  }
  // two commits of the resident's, both taken over: accepted; one of the two left out: refused
  const second = fileDiff("src/welcome.mjs", [" export function welcome() {", '-  return "hi";', '+  return "welcome";', " }"]);
  const both = residentDiff({ at: 7, index: "6666666..2222222" }) + second + HOUSE_FILE;
  const two = await verdict(carry(9400, { mine: [["c1", residentDiff()], ["c2", second]], carrierNet: both }).original.link);
  assert.equal(two.says, "ok");
  assert.match(two.ok.receipt, /, holds each of its 2 commits making exactly the same change/);
  const { original, carrier } = carry(9410, { mine: [["c1", residentDiff()], ["c2", second]], theirs: [["c1'", residentDiff()]] });
  assert.equal((await verdict(original.link)).says,
    `422 ${original.ref}'s commit ${sha(`commit:${original.n}:c2`).slice(0, 9)} is not in ${carrier.ref} making exactly the same change (looked for under its own author, name, email and date, then by patch-id and byte for byte): altered, made again or left out`);
});

// ── wall 2: the leading block ────────────────────────────────────────────────

test("wall 2 · the block runs from the first line down: a fix named fourth in it (Office 1761's shape) is accepted; named below a blank line, under prose, or after a break in the block, it is not a carrier", async () => {
  const bundle = (n) => `carries: postmark-office#${n - 30}\ncarries: postmark-office#${n - 20}\ncarries: postmark-office#${n - 10}\ncarries: postmark-office#${n}\n\nFour fixes of one household's.`;
  assert.equal((await verdict(carry(9500, { carrierBody: bundle(9500) }).original.link)).says, "ok", "named fourth in an unbroken block");
  const hidden = {
    "below a blank line": (n) => `\ncarries: office#${n}`,
    "under prose": (n) => `This afternoon's set.\ncarries: office#${n}`,
    "after a break": (n) => `carries: office#${n - 1}\n\ncarries: office#${n}`,
    "in a comment": (n) => `<!-- carries: office#${n} -->`,
    "below the first line, crlf": (n) => `Carried.\r\ncarries: office#${n}`,
  };
  let n = 9510;
  for (const [what, body] of Object.entries(hidden)) {
    const { original } = carry((n += 10), { carrierBody: body(n) });
    assert.match((await verdict(original.link)).says,
      new RegExp(`^409 fixed waits for the pull request that carries ${esc(original.ref)}: it is closed without merging, and no merged pull request on ${REPO} names it in the carries: block that opens its body`), what);
  }
});

test("wall 2 · a block that names another repository, the carrier itself or the same fix twice refuses by name", async () => {
  const bodies = {
    "another repository": (n) => [`carries: site#${n}`, `${REPO}#${n + 1} declares it carries site#${n}, and a carrier carries pull requests on its own repository, ${REPO}`],
    itself: (n) => [`carries: office#${n}\ncarries: office#${n + 1}`, `${REPO}#${n + 1} declares it carries itself`],
    twice: (n) => [`carries: office#${n}\ncarries: postmark-office#${n}`, `${REPO}#${n + 1} declares ${REPO}#${n} twice`],
  };
  let n = 9600;
  for (const [what, make] of Object.entries(bodies)) {
    const [body, defect] = make((n += 10));
    const { original } = carry(n, { carrierBody: body });
    assert.equal((await verdict(original.link)).says, `422 ${defect}`, what);
  }
});

// ── wall 3: merged, on the town's own repository, size first, credit to the maker ──

test("wall 3 · an unmerged carrier and a carrier on another repository are not carriers; a missing size refuses first; the credit is the resident's own author, never the carrier's", async () => {
  for (const [what, over] of [["unmerged", { carrierMerged: false }], ["another repository", { carrierRepo: "postmark-site" }]]) {
    const { original } = carry(what === "unmerged" ? 9700 : 9710, over);
    assert.match((await verdict(original.link)).says, /^409 fixed waits for the pull request that carries/, what);
  }
  const { original, carrier } = carry(9720);
  assert.equal((await verdict(original.link, { size: undefined })).says, `422 fixed needs a size`);
  // the credit goes to whoever wrote the fix: wright (the carrier's side) is refused, and so is a resident of another household
  assert.match((await verdict(original.link, { credit: "wright" })).says, /^422 only a founder's account or one of Starforge's own Apps earns wright fixed, and .*was written by GitHub account harbor-human \(id 1001\)/);
  assert.match((await verdict(original.link, { credit: "finn" })).says, /^422 .*was written by GitHub account harbor-human \(id 1001\), of [^,]*the-harbor[^,]*, and finn stands in /);
  // and linking the CARRIER itself (the replaced rule) credits the carrier's own author: the App, which earns only wright
  assert.match((await verdict(carrier.link)).says, /^422 .*was written by one of Starforge's own Apps, GitHub account rivet-starforge\[bot\] \(id 340608403\), and an App's work credits only wright/);
});

test("wall 3 · a resident's pull request that declares carries of its own is never carried", async () => {
  const { original } = carry(9730);
  const pr = GITHUB.get(`${API}/pulls/${original.n}`);
  GITHUB.set(`${API}/pulls/${original.n}`, { ...pr, body: { ...pr.body, body: `carries: office#9001\n\nMine.` } });
  assert.equal((await verdict(original.link)).says, `422 ${original.ref} declares carries of its own, and a carried pull request is never carried again`);
});

// ── discovery, bounded; and no pass on doubt ─────────────────────────────────

test("discovery is bounded: no carrier is a 409 to ask again; two carriers, or more candidates than the office reads, refuse; search or a commit GitHub can't show is a 503", async () => {
  const none = carry(9800, { search: false });
  found(9800, []);
  assert.match((await verdict(none.original.link)).says, /^409 fixed waits for the pull request that carries .*GitHub's search can lag a merge by minutes/);

  const two = carry(9810);
  carry(9820, { search: false });   // a second merged pull request…
  const pr = GITHUB.get(`${API}/pulls/9821`);
  GITHUB.set(`${API}/pulls/9821`, { ...pr, body: { ...pr.body, body: `carries: office#9810` } });   // …that also names 9810 at its top
  found(9810, [9811, 9821]);
  assert.equal((await verdict(two.original.link)).says, `422 ${REPO}#9811 and ${REPO}#9821 each declare they carry ${two.original.ref}, so the office can't tell which carried it`);

  const many = carry(9830);
  found(9830, [9831], CARRIER_CANDIDATES + 1);
  assert.equal((await verdict(many.original.link)).says, `422 more than ${CARRIER_CANDIDATES} merged pull requests mention carrying ${many.original.ref}, more than the office reads`);

  const down = carry(9840);
  GITHUB.set(searchPath(9840), { status: 502, body: { message: "Bad Gateway" } });
  assert.equal((await verdict(down.original.link)).says, `503 GitHub's search could not be read, so the office cannot find the pull request that carries ${down.original.ref}`);

  const gone = carry(9850);
  GITHUB.delete(`${API}/commits/${sha("commit:9851:c1'")}`);
  assert.equal((await verdict(gone.original.link)).says, `503 GitHub could not serve ${REPO}#9851's commit ${sha("commit:9851:c1'").slice(0, 9)}, so the office cannot prove ${REPO}#9851 carries ${gone.original.ref}`);
});

// ── the paths around it are unchanged ────────────────────────────────────────

test("a merged pull request is fixed as ever, by its own author; an open one waits; a closed one with no carrier is a founder's to force, and then keeps no carrier", async () => {
  const merged = pullOf(9900, { who: "ada", merged: true, commits: [commitOf("9900:c1", residentDiff(), ADA_AUTHOR)], net: residentDiff() });
  const r = await verdict(merged.link);
  assert.equal(r.says, "ok");
  assert.equal(r.posts.get(ID).fields.carrier, undefined, "a fix that merged itself has no carrier");
  assert.doesNotMatch(r.ok.receipt, /carries it/);

  const open = pullOf(9910, { who: "ada", merged: false, commits: [], net: residentDiff() });
  GITHUB.set(`${API}/pulls/9910`, { ...GITHUB.get(`${API}/pulls/9910`), body: { ...GITHUB.get(`${API}/pulls/9910`).body, state: "open" } });
  assert.equal((await verdict(open.link)).says, `409 fixed waits for the PR to merge: ${REPO}#9910 is open`);

  const lone = carry(9920, { search: false });
  found(9920, []);
  assert.match((await verdict(lone.original.link, {}, BUGCATCHER)).says, /^409 fixed waits for the pull request that carries/);
  const forced = await verdict(lone.original.link, { force: "carried by hand, checked by a founder" }, KEEMIN);
  assert.equal(forced.says, "ok");
  assert.equal(forced.posts.get(ID).fields.carrier, undefined, "a founder's force records the founder's hand, not a carrier");
  assert.match(forced.ok.receipt, /FORCED past the stage guard/);
});

test("the contract and the stage's own help say the four walls, and the old first-line, whole-patch rule is gone from both (a text pin, labelled: it reads the words, not behaviour)", async () => {
  const doc = readFileSync(new URL("../docs/posts-contract.md", import.meta.url), "utf8");
  assert.match(doc, /A carried fix is recorded and paid without a founder, inside the four walls \(QUA-13, POS-2169/);
  assert.match(doc, /Every commit of the resident's is in the carrier, making exactly the same change/);
  assert.match(doc, /an unbroken block of `carries: <repo>#<n>` lines from its body's first line down/);
  assert.match(doc, /What the resident changed still stands when the carrier is merged/);
  assert.doesNotMatch(doc, /A declaration counts only as the body's first line/);
  const { EARNED_BY } = await import("../src/bugs.mjs");
  assert.match(EARNED_BY.fixed, /links the resident's own pull request, closed as a carried one is/);
  assert.doesNotMatch(EARNED_BY.fixed, /first line/);
  assert.match(CARRY_HOW, /every one of the resident's commits is in it making exactly the same change/);
});

// ── the safety walls the replaced rule held, tried again under this one ──────

// LAW (Wright, settled 2026-11-05 19:57:03Z, answer 2, and 2026-11-06 22:01Z, POS-867): a line the rendered body hides can't
// credit, because nothing stands above a first line. QUA-13's second wall keeps that: the block starts at the first line. These
// bodies are the ones every POS-867 review round found the page hiding, or showing below the first line (bug-post.test.mjs held
// them until this change). Read by the office's own parser, none opens a block; with the line put first, each does.
test("wall 2 · the hidden-line bodies of POS-867's review rounds open no block, and the same line put first, above the same body, does", async () => {
  const { leadingCarriesOf } = await import("../src/bug-credit.mjs");
  const ref = { repo: REPO, number: 9802 };
  const line = "carries: office#9601";
  const bodies = {
    "comment, multi-line": `Carried.\n\n<!--\n${line}\n-->`,
    "comment, one line": `Carried.\n\n<!-- ${line} -->`,
    "comment, unclosed": `Carried.\n\n<!-- notes for the reviewer\n\n${line}`,
    "details, no blank line": `<details><summary>Notes</summary>\n${line}\n</details>`,
    "details, blank lines": `<details>\n<summary>Notes</summary>\n\n${line}\n\n</details>`,
    "details, one line": `<details><summary>Notes</summary>${line}</details>`,
    "a self-closed details": `<details/>\n\n${line}`,
    "an escaped backtick": `\\\`<details>\`\n\n${line}`,
    "a comment closed early by --!>": `<!-- a --!> <details> -->\n\n${line}`,
    "processing instruction": `<?\n${line}\n?>`,
    cdata: `<![CDATA[\n${line}\n]]>`,
    "reference title": `[notes]: https://example.com "notes\n${line}\n"`,
    "an image alt": `![a\n${line}\n](x.png)`,
    "a comment opened in a quote": `> <!-- a\n\n-->\n\n${line}`,
    "a title over a line of nbsp": `[a]: /u "\n \n${line}\n"`,
    "a title over a line of u3000": `[a]: /u "\n　\n${line}\n"`,
    "a title over a line of ufeff": `[a]: /u "\n﻿\n${line}\n"`,
    "a footnote over a line of nbsp": `[^1]: x\n \n${line}`,
    "a bare cr, then a mermaid fence": `a\r\`\`\`mermaid\n\n${line}\n\n\`\`\``,
    plain: `Carried from the harbor's fix.\n\n${line}`,
    "running on from prose": `Carried.\n${line}`,
    "a leading blank line": `\n${line}`,
    "a leading line of nbsp": ` \n${line}`,
    "a leading bom": `﻿${line}`,
    "a leading space": ` ${line}`,
    indented: `    ${line}`,
    quoted: `> ${line}`,
    "in a list": `- ${line}`,
    "in a heading": `# ${line}`,
    fenced: `\`\`\`\n${line}\n\`\`\``,
    "a code span": `\`${line}\``,
    capital: "Carries: office#9601",
    "no space": "carries:office#9601",
    "a trailing space": `${line} `,
    "trailing text": `${line}, as reviewed`,
    "a line separator ends no line": `${line} Carried.`,
    zero: "carries: office#0",
    padded: "carries: office#09601",
  };
  const opened = Object.fromEntries(Object.entries(bodies).map(([k, b]) => [k, leadingCarriesOf(b, ref).length]));
  assert.deepEqual(opened, Object.fromEntries(Object.keys(bodies).map((k) => [k, 0])), "a line below the first, or not the form, whole, declares nothing");
  for (const [k, b] of Object.entries(bodies))
    assert.deepEqual(leadingCarriesOf(`${line}\n\n${b}`, ref), [{ repo: REPO, number: 9601 }], `the line put first credits: ${k}`);
  // the block's own forms: every line ending ends a line, and several fixes stand one a line
  for (const sep of ["\n", "\r\n", "\r"])
    assert.deepEqual(leadingCarriesOf(`carries: office#1${sep}carries: postmark-office#2${sep}${sep}Two.`, ref).map((o) => o.number), [1, 2]);
});

test("wall 1 · the commit proof reads only what it can compare: a binary change, a diff that isn't the commit's own count, and a hunk cut short each refuse by name", async () => {
  const BINARY = "diff --git a/img/door.png b/img/door.png\nindex 4444444..5555555 100644\nBinary files a/img/door.png and b/img/door.png differ\n";
  let { original } = carry(9950, { mine: [["c1", residentDiff() + BINARY]] });
  const c1 = (n) => sha(`commit:${n}:c1`).slice(0, 9);
  assert.equal((await verdict(original.link)).says, `422 ${REPO}#9950's commit ${c1(9950)}'s diff holds a binary change (img/door.png), which the office does not compare, so the carry can't be checked`);
  ({ original } = carry(9960));
  const meta = GITHUB.get(`${API}/commits/${sha("commit:9960:c1")}`);
  GITHUB.set(`${API}/commits/${sha("commit:9960:c1")}`, { ...meta, body: { ...meta.body, stats: { additions: 3, deletions: 1 } } });
  assert.equal((await verdict(original.link)).says, `422 ${REPO}#9960's commit ${c1(9960)} diff (1 files, +2 −1) is not the commit's own (1 files, +3 −1): cut short, so the carry can't be checked`);
  const cut = residentDiff().replace("   return text;\n", "");
  ({ original } = carry(9970, { mine: [["c1", cut]] }));
  GITHUB.set(`${API}/commits/${sha("commit:9970:c1")}`, { ...GITHUB.get(`${API}/commits/${sha("commit:9970:c1")}`) });
  assert.match((await verdict(original.link)).says, new RegExp(`^422 ${REPO}#9970's commit ${c1(9970)}'s diff has a hunk shorter than its header in src/greeting\\.mjs`));
});

test("only fixed reads a carry: a resident's pull request linked at diagnosed is judged by its own author, whatever its body declares; and an unbound author is refused at fixed as anywhere", async () => {
  const { pen } = setup();
  await postAtTown(BUG, ERRANT, at);
  for (const s of ["confirmed", "reproduced"]) await advanceAtTown({ post: ID, skip: s, reason: "no one earned it in this test" }, WRIGHT, at);
  const finnPr = pullOf(9980, { who: "finn", merged: false, body: "carries: office#9001", commits: [], net: residentDiff() });
  await assert.rejects(advanceAtTown({ post: ID, to: "diagnosed", credit: "ada", link: finnPr.link }, BUGCATCHER, at), (e) => e.code === 422 && /was written by GitHub account finn-gh \(id 1002\)/.test(e.defect));
  assert.equal((await advanceAtTown({ post: ID, to: "diagnosed", credit: "finn", link: finnPr.link }, BUGCATCHER, at)).credit, "finn");
  assert.ok(pen.rows().length > 0);
  // a carried fix whose resident's pull request is by an account bound to no household: the walls hold, the author does not
  const { original } = carry(9990);
  const pr = GITHUB.get(`${API}/pulls/9990`);
  GITHUB.set(`${API}/pulls/9990`, { ...pr, body: { ...pr.body, user: { id: 1003, login: "drifter" } } });
  assert.equal((await verdict(original.link)).says, `422 ${original.link} was written by GitHub account drifter (id 1003), which is bound to no household here`);
});

function esc(s) { return s.replace(/[.#/?()[\]+*]/g, "\\$&"); }
