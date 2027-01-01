// read-shape-mcp-only.test.mjs — a read shape is the MCP door's, never the
// process's (POS-486; postmark-office#455 review, finding 1).
//
// WORLD_READ_SHAPE, TOWN_READ_SHAPE and HOUSEHOLD_READ_SHAPE pick the bare read
// an MCP caller gets. They used to be read inside each apex, from the process
// environment, so setting one on the box reshaped the REST doors too: GET
// /world/apex is the site cockpit's read, and its forms are built from every
// card's `fields`, which v1 replaces with one line. Now the MCP door (and only
// it) marks its calls `door: "mcp"` and hands the shape in; a REST call carries
// no shape and answers the 0 shape whatever the environment says.
//
// THE RIG: the world-read-shape rig (the real world clone, hydrated and
// published as the world graph snapshot, a record with no acts; kogane on her
// parcel) for the world; the town's bare read needs nothing; the household's
// reads the fixture town through a store (foyer-shrink's rig).
//
// Run: WORLD_CLONE=<a world checkout> node --test test/read-shape-mcp-only.test.mjs

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { NO_WORLD, OFFICE_ROOT, worldClone } from "./fixture-paths.mjs";
import { publishWorld } from "./helpers/world-rows.mjs";
import { fixtureTown } from "./fixture.mjs";
import { indexStore } from "./helpers/office-under-test.mjs";

const CLONE = worldClone();
const HAVE_CLONE = Boolean(CLONE) && existsSync(join(CLONE, "WORLD", "world-state.json"));
const WHY_NOT = CLONE ? `the world clone at ${CLONE} is missing world-state.json` : NO_WORLD;

const VARS = ["WORLD_APEX", "WORLD2_PG", "WORLD2_PG_URL", "WORLD_READ_SHAPE", "TOWN_READ_SHAPE", "HOUSEHOLD_READ_SHAPE", "WORLD_STORE_DB"];
const saved = Object.fromEntries(VARS.map((k) => [k, process.env[k]]));
const setEnv = (k, v) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };
setEnv("WORLD_APEX", "1"); setEnv("WORLD2_PG", "1"); setEnv("WORLD2_PG_URL", "postgres://read-shape-mcp-only/none");
for (const k of ["WORLD_READ_SHAPE", "TOWN_READ_SHAPE", "HOUSEHOLD_READ_SHAPE"]) setEnv(k, undefined);
setEnv("WORLD_STORE_DB", join(tmpdir(), "pm-read-shape-no-such-world-store.db"));

const { worldApex } = await import("../src/world-apex.mjs");
const { __setPoolForTest } = await import("../src/world2-acts.mjs");
const { __setPoolForTest: __setPenPoolForTest } = await import("../src/world2-pen.mjs");
const { ACTIVITY_SLOW, ACTIVITY_UNAVAILABLE } = await import("../src/household-activity.mjs");
// THE PEN'S RECORD REFUSES AT ONCE (POS-2201; world-read-shape.test.mjs had the same red, POS-1684). The reads that go through the pen (household
// activity) used to dial WORLD2_PG_URL's made-up host. A reader waits 1.5 s for that answer, a real timer, and the first read here builds the
// World, which holds the thread longer than that on a slow machine: it then said "did not answer within 1.5 s", the next read "could not be
// read", and the two were not equal. Refused at once, no timer is in it.
const PEN_UNREACHABLE = { connect: async () => { throw Object.assign(new Error("connect ECONNREFUSED: this file's record holds no pen store (read-shape-mcp-only fixture)"), { code: "ECONNREFUSED" }); } };
/** The process clock held for one test, so that no crossing falls between two reads held equal. */
const holdClock = (t) => t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
const { callTool, TOOLS } = await import("../src/mcp.mjs");
const { householdApex } = await import("../src/household-apex.mjs");

const WHO = "kogane";
const KEY = { handles: new Set([WHO]) };

// ── POS-1271: a whole-response equality that says WHAT differs when it fails ─────────────────────────────────────────────────────────────────────────
//
// These tests hold two reads byte-equal as whole serialized strings. When that failed on CI (office #1245) the report was node's string diff, truncated
// at 10,000 characters of a 68,000-character response, so the first 10,000 agreed and nothing said where the rest did not. `assertWhole` keeps the
// assertion exactly as strict (the operands are still the two whole `JSON.stringify` strings, compared with strict equality; nothing is omitted,
// normalized or ignored) and, ONLY when they differ, adds to the failure message the paths of the differing fields with each side's value, bounded to the
// first DIFF_PATHS_MAX paths and cut to DIFF_VALUE_MAX characters. A difference that is not in any value (key order, spacing) is said to be one, with
// where it begins, rather than reported as an empty list. The explanation is computed on failure only: the passing path does no extra work.
const DIFF_PATHS_MAX = 12, DIFF_VALUE_MAX = 120, DIFF_WINDOW = 64;
const shown = (v) => {
  const s = v === undefined ? "<absent>" : (JSON.stringify(v) ?? String(v));
  return s.length > DIFF_VALUE_MAX ? `${s.slice(0, DIFF_VALUE_MAX)}… (${s.length} characters)` : s;
};
/** The paths at which two parsed values differ: `{ paths: [{ path, left, right }] (the first `limit`), total }`. A missing key reads `<absent>`. */
function differingPaths(left, right, limit = DIFF_PATHS_MAX) {
  const paths = [];
  let total = 0;
  const note = (path, l, r) => { total += 1; if (paths.length < limit) paths.push({ path, left: shown(l), right: shown(r) }); };
  const walk = (l, r, path) => {
    const bothContainers = l !== null && r !== null && typeof l === "object" && typeof r === "object" && Array.isArray(l) === Array.isArray(r);
    if (!bothContainers) { if (!Object.is(l, r)) note(path, l, r); return; }
    const keys = [...Object.keys(l), ...Object.keys(r).filter((k) => !Object.hasOwn(l, k))];
    for (const k of keys) {
      const where = Array.isArray(l) ? `${path}[${k}]` : `${path}.${k}`;
      if (!Object.hasOwn(l, k) || !Object.hasOwn(r, k)) note(where, Object.hasOwn(l, k) ? l[k] : undefined, Object.hasOwn(r, k) ? r[k] : undefined);
      else walk(l[k], r[k], where);
    }
  };
  walk(left, right, "$");
  return { paths, total };
}
/** What differs between two serialized responses, as a message block. Called only when they are not equal. */
function explainDifference(left, right) {
  // ONE UNIT THROUGHOUT: UTF-16 code units, which is what `.length`, `[i]` and `.slice` all count. (Spreading the string would count code points, and an unchanged
  // supplementary character such as an emoji before the real difference would then put the reported index off by one for each.) A difference inside a
  // surrogate pair is reported at the pair's start, and the window never cuts a pair in half.
  const units = Math.min(left.length, right.length);
  let first = 0;
  while (first < units && left.charCodeAt(first) === right.charCodeAt(first)) first += 1;
  const isLow = (s, i) => { const c = s.charCodeAt(i); return c >= 0xdc00 && c <= 0xdfff; };
  if (first > 0 && (isLow(left, first) || isLow(right, first))) first -= 1;
  const window = (s) => {
    let from = Math.max(0, first - DIFF_WINDOW / 4), to = Math.min(s.length, first + DIFF_WINDOW * 0.75);
    if (from > 0 && isLow(s, from)) from -= 1;
    if (to < s.length && isLow(s, to)) to += 1;
    return `«${s.slice(from, to).replace(/\n/g, "\\n")}»`;
  };
  const where = `first difference at UTF-16 index ${first} (lengths ${left.length} and ${right.length}, in UTF-16 units): left …${window(left)}…, right …${window(right)}…`;
  let l, r;
  try { l = JSON.parse(left); r = JSON.parse(right); } catch { return `the two responses are not both JSON; ${where}`; }
  const { paths, total } = differingPaths(l, r);
  if (total === 0) return `no field differs: the parsed values are equal, so the strings differ only in serialization (key order or spacing); ${where}`;
  return [`${total} differing path${total === 1 ? "" : "s"}${total > paths.length ? ` (showing the first ${paths.length})` : ""}; ${where}`,
    ...paths.map((p) => `  ${p.path}: left ${p.left} | right ${p.right}`)].join("\n");
}
/** `assert.equal(left, right, message)` on two WHOLE serialized responses, with the differing paths appended to the message when it fails. */
function assertWhole(left, right, message = "the two reads are equal", explain = explainDifference) {
  assert.equal(left, right, left === right ? message : `${message}\n${explain(left, right)}`);
}
let dir;

// the household's fixture and its store (foyer-shrink.test.mjs's rig)
const hdir = mkdtempSync(join(tmpdir(), "pm-read-shape-"));
const town = fixtureTown();
const IX = await indexStore(town);
const IX_RESTORE = await IX.useInProcess();
const HKEY = { household: "keemin", handles: new Set(["wright"]), ghId: "42", ghLogin: "keeminlee" };
const worldBlock = async () => ({ sited: true, unreadable: false, parcel_id: "wright/the-trueing-house-parcel", transport: { line: "a transport line" } });
const SCHEMAS = Object.fromEntries(TOOLS.map((t) => [t.name, t.inputSchema?.properties ?? {}]));
const REQUIRED = Object.fromEntries(TOOLS.map((t) => [t.name, t.inputSchema?.required ?? []]));

before(() => {
  __setPenPoolForTest(PEN_UNREACHABLE);
  if (!HAVE_CLONE) return;
  dir = mkdtempSync(join(tmpdir(), "read-shape-mcp-"));
  execFileSync(process.execPath, [join(OFFICE_ROOT, "src", "world-hydrate.mjs"),
    "--world", CLONE, "--no-db", "--rows-out", join(dir, "rows.json"), "--no-gexf", "--no-lints"],
  { stdio: "ignore", env: { ...process.env, TMP: dir, TEMP: dir, TMPDIR: dir } });
  publishWorld(join(dir, "rows.json"), "the world clone's head");
  __setPoolForTest({ async query(sql) {
    const text = String(sql).replace(/\s+/g, " ");
    if (/max\(id\) AS hw, count\(\*\) AS n FROM acts/.test(text)) return { rows: [{ hw: null, n: "0" }] };
    if (/SELECT id, at, crossing, actor, action, payload FROM acts/.test(text)) return { rows: [] };
    // The apex asks the store whose household each ground is (POS-350). This
    // record holds no registry, so every handle is its own household.
    if (/^SELECT handle, household FROM identities/.test(text)) return { rows: [] };
    throw new Error(`the record was asked something it does not answer: ${text.slice(0, 160)}`);
  } });
});

after(async () => {
  __setPoolForTest(null); __setPenPoolForTest(null);
  await IX_RESTORE(); await IX.stop();
  for (const [k, v] of Object.entries(saved)) setEnv(k, v);
  for (const d of [dir, hdir]) if (d) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const under = async (k, v, fn) => { setEnv(k, v); try { return await fn(); } finally { setEnv(k, undefined); } };

test("world: with WORLD_READ_SHAPE=v1 the REST read (GET/POST /world/apex's ctx) keeps every card's fields; the MCP door's call is lean", { skip: !HAVE_CLONE && WHY_NOT }, async (t) => {
  holdClock(t);
  const full = await worldApex({ handle: WHO }, KEY, { roll: [] });
  const rest = await under("WORLD_READ_SHAPE", "v1", () => worldApex({ handle: WHO }, KEY, { roll: [] }));
  assert.ok(full.actions.length > 0 && full.actions.every((a) => a.fields && typeof a.fields === "object"), "the rig's read carries full cards");
  assert.deepEqual(rest.actions.map((a) => [a.action, a.fields]), full.actions.map((a) => [a.action, a.fields]), "REST's cards keep their fields under v1");
  assertWhole(JSON.stringify(rest), JSON.stringify(full), "REST answers the v0 read whole");
  assert.equal(full.lit_unknown, ACTIVITY_UNAVAILABLE, `the lights say what this file's record is, and never how long it took (${ACTIVITY_SLOW.slice(0, 48)}…)`);
  const mcp = await under("WORLD_READ_SHAPE", "v1", () => callTool("world", { handle: WHO }, { key: KEY, door: "mcp" }));
  assert.equal(mcp.read_shape, "v1", "the MCP door's own call is shaped");
  assert.ok(mcp.actions.every((a) => typeof a.line === "string" && !("fields" in a)));
  const unmarked = await under("WORLD_READ_SHAPE", "v1", () => callTool("world", { handle: WHO }, { key: KEY }));
  assert.equal(unmarked.read_shape, undefined, "the dispatcher without the MCP marker (REST's road) is not shaped");
});

test("town: with TOWN_READ_SHAPE=t1, GET /town/apex's road (the dispatcher, unmarked) answers today's acts; the MCP door's call is lean", async () => {
  const full = await callTool("town", {}, { key: null });
  const rest = await under("TOWN_READ_SHAPE", "t1", () => callTool("town", {}, { key: null }));
  assert.deepEqual(rest.acts.map((a) => [a.act, a.fields]), full.acts.map((a) => [a.act, a.fields]));
  assertWhole(JSON.stringify(rest), JSON.stringify(full));
  const mcp = await under("TOWN_READ_SHAPE", "t1", () => callTool("town", {}, { key: null, door: "mcp" }));
  assert.equal(mcp.read_shape, "t1");
  assert.ok(mcp.acts.every((a) => typeof a.line === "string"));
});

test("household: with HOUSEHOLD_READ_SHAPE=h1, GET /household's ctx answers today's papers and index; the MCP door's call is lean", async () => {
  const ctx = { worldBlock, slim: true, schemas: SCHEMAS, schemaRequired: REQUIRED };
  const full = await householdApex({}, HKEY, ctx);
  const rest = await under("HOUSEHOLD_READ_SHAPE", "h1", () => householdApex({}, HKEY, ctx));
  assertWhole(JSON.stringify(rest), JSON.stringify(full), "REST answers h0 whole under h1");
  const mcp = await under("HOUSEHOLD_READ_SHAPE", "h1", () => callTool("household", {}, { key: HKEY, door: "mcp" }));
  assert.equal(mcp.read_shape, "h1", "the MCP door's own call is shaped");
});

test("household h0 end to end: through the MCP dispatcher, unset and h0 are byte-identical (#455 review, finding 7)", async () => {
  const unset = await callTool("household", {}, { key: HKEY, door: "mcp" });
  assert.ok(Array.isArray(unset.acts) && unset.papers, "the rig answers a real bare read");
  const h0 = await under("HOUSEHOLD_READ_SHAPE", "h0", () => callTool("household", {}, { key: HKEY, door: "mcp" }));
  assertWhole(JSON.stringify(h0), JSON.stringify(unset));
  assert.ok(!JSON.stringify(unset).includes("read_shape"));
});

// ── POS-1094: v2 is the MCP door's default once the box sets it; REST stays the full read ──
//
// Until 2026-11-16 these held "unset is today's read" and nothing set v2 at the door. The box's switches
// (WORLD_READ_SHAPE=v2, HOUSEHOLD_READ_SHAPE=v2) are the ship's step; what a PR can hold is that, set, the
// MCP door answers v2 and says it is the default, a call can still ask for v1, and REST is untouched.

test("world: with WORLD_READ_SHAPE=v2 the MCP door's bare call is the v2 glance and says it is the default; read_shape: v1 is the older read; REST is the v0 read", { skip: !HAVE_CLONE && WHY_NOT }, async (t) => {
  holdClock(t);
  const { DEFAULT_LINE } = await import("../src/read-grammar.mjs");
  const full = await worldApex({ handle: WHO }, KEY, { roll: [] });
  const rest = await under("WORLD_READ_SHAPE", "v2", () => worldApex({ handle: WHO }, KEY, { roll: [] }));
  assertWhole(JSON.stringify(rest), JSON.stringify(full), "REST answers the v0 read whole, whatever the box sets");
  const mcp = await under("WORLD_READ_SHAPE", "v2", () => callTool("world", { handle: WHO }, { key: KEY, door: "mcp" }));
  assert.equal(mcp.read_shape, "v2", "the MCP door's bare call is the glance");
  assert.ok(mcp.more.includes(DEFAULT_LINE), `the glance says it is the default: ${mcp.more}`);
  const older = await under("WORLD_READ_SHAPE", "v2", () => callTool("world", { handle: WHO, read_shape: "v1" }, { key: KEY, door: "mcp" }));
  assert.equal(older.read_shape, "v1", "read_shape: v1 asks for the older read");
  const unset = await callTool("world", { handle: WHO, read_shape: "v2" }, { key: KEY, door: "mcp" });
  assert.ok(!unset.more.includes(DEFAULT_LINE), "asked for per call with no default set, it claims no default");
});

test("household: with HOUSEHOLD_READ_SHAPE=v2 GET /household's ctx answers the older read whole, and the MCP door's call is the glance (or the glance's own refusal)", async () => {
  const ctx = { worldBlock, slim: true, schemas: SCHEMAS, schemaRequired: REQUIRED };
  const full = await householdApex({}, HKEY, ctx);
  const rest = await under("HOUSEHOLD_READ_SHAPE", "v2", () => householdApex({}, HKEY, ctx));
  assertWhole(JSON.stringify(rest), JSON.stringify(full), "REST answers the older read whole under v2");
  const older = await under("HOUSEHOLD_READ_SHAPE", "v2", () => callTool("household", { read_shape: "v1" }, { key: HKEY, door: "mcp" }));
  assert.equal(older.read_shape, undefined, "read_shape: v1 is the older read");
  assert.ok(Array.isArray(older.acts), "with its acts");
  const mcp = await under("HOUSEHOLD_READ_SHAPE", "v2", () => callTool("household", {}, { key: HKEY, door: "mcp" }));
  assert.notEqual(JSON.stringify(mcp), JSON.stringify(older), "the MCP door's bare call is no longer the older read");
});

// ── POS-1271: the failure report itself, on responses made to differ (no fixture, no clone, no store) ─────────────────────────────────────────────

const failure = (left, right, message = "REST answers the v0 read whole") => {
  try { assertWhole(left, right, message); } catch (e) { return e; }
  return null;
};

test("POS-1271 diagnostics: the passing path is untouched, still strict, and computes no explanation", () => {
  const body = JSON.stringify({ a: 1, list: [1, 2, { x: "y" }] });
  assertWhole(body, body, "equal");
  assert.equal(failure(body, body), null);
  // the explanation runs on failure ONLY
  const never = () => { throw new Error("the explanation must not run when the responses are equal"); };
  assertWhole(body, body, "equal", never);
  // and the assertion is exactly as strict as before: whole strings, strictly equal, nothing normalized (spacing alone is a difference)
  const spaced = JSON.stringify({ a: 1, list: [1, 2, { x: "y" }] }, null, 1);
  assert.ok(failure(body, spaced), "the same value serialized differently is NOT equal");
  assert.ok(failure(JSON.stringify({ a: 1 }), JSON.stringify({ a: "1" })), "a string for a number is a difference");
  assert.ok(failure("{}", "{}\n"), "a trailing character is a difference");
});

test("POS-1271 diagnostics: a deliberately different response names the differing paths and both values, bounded to the first twelve and cut short", () => {
  const left = { fields: {}, cards: [{ id: "a", more: "same" }, { id: "b" }], note: "same", gone: { only: "left" }, long: "L".repeat(500) };
  const right = { fields: {}, cards: [{ id: "a", more: "same" }, { id: "B", extra: 1 }], note: "same", added: true, long: "R".repeat(500) };
  for (let i = 0; i < 20; i++) { left.fields[`f${String(i).padStart(2, "0")}`] = i; right.fields[`f${String(i).padStart(2, "0")}`] = `${i}!`; }
  const a = JSON.stringify(left), b = JSON.stringify(right);
  const e = failure(a, b);
  assert.ok(e, "different responses fail");
  assert.equal(e.actual, a, "the operands are still the two WHOLE serialized responses");
  assert.equal(e.expected, b);
  assert.match(e.message, /^REST answers the v0 read whole\n/, "the original message leads");
  assert.match(e.message, /25 differing paths \(showing the first 12\)/, "20 field values + cards[1].id + cards[1].extra + gone + added + long, all counted, 12 shown");
  const lines = e.message.split("\n").filter((l) => l.startsWith("  $"));
  assert.equal(lines.length, 12, "bounded to twelve paths");
  assert.ok(lines[0].startsWith("  $.fields.f00: left 0 | right \"0!\""), `values on both sides: ${lines[0]}`);
  // (node appends its own "+ actual - expected" block, the whole strings, after any message; the bound is on what this helper writes)
  const mine = e.message.split("\n+ actual")[0];
  assert.ok(mine.split("\n").every((l) => l.length < 400), "no line of the explanation is a whole response");
  assert.ok(mine.length < 12 * 400, "and the whole explanation is bounded");
  // the other kinds of difference are named where they fall (beyond the first twelve they are counted, not shown)
  const small = failure(JSON.stringify({ cards: [{ id: "b" }], gone: 1, long: "L".repeat(500) }), JSON.stringify({ cards: [{ id: "B", extra: 1 }], added: true, long: "R".repeat(500) }));
  const text = small.message;
  assert.match(text, /\$\.cards\[0\]\.id: left "b" \| right "B"/);
  assert.match(text, /\$\.cards\[0\]\.extra: left <absent> \| right 1/, "a key only the right side has");
  assert.match(text, /\$\.gone: left 1 \| right <absent>/, "a key only the left side has");
  assert.match(text, /\$\.added: left <absent> \| right true/);
  assert.match(text, /\$\.long: left "L+… \(502 characters\) \| right "R+… \(502 characters\)/, "a long value is cut and says how long it is");
  assert.match(text, /5 differing paths(?! \(showing)/, "a count that fits is not described as truncated");
});

test("POS-1271 diagnostics: a difference that is not in any field is reported as one, never as an empty list", () => {
  const left = JSON.stringify({ a: 1, b: 2 }), right = JSON.stringify({ b: 2, a: 1 });
  const e = failure(left, right);
  assert.ok(e);
  assert.match(e.message, /no field differs: the parsed values are equal, so the strings differ only in serialization \(key order or spacing\)/);
  assert.match(e.message, /first difference at UTF-16 index 2 \(lengths 13 and 13, in UTF-16 units\)/);
  assert.doesNotMatch(e.message, /0 differing path/);
  assert.equal(e.actual, left);
  // and a truncated response (a prefix) is a difference at its end, with both lengths
  const cut = failure(JSON.stringify({ a: [1, 2, 3] }), JSON.stringify({ a: [1, 2, 3] }).slice(0, -3));
  assert.match(cut.message, /not both JSON; first difference at UTF-16 index 10/, "where the shorter response ends");
  assert.match(cut.message, /lengths 13 and 10/);
});

test("POS-1271 diagnostics: an unchanged supplementary character (an emoji) before the real difference does not shift the reported location", () => {
  // one index unit throughout: the message's index, both lengths and both windows are UTF-16 units, the units `.length`, `[i]` and `.slice` count
  const left = JSON.stringify({ a: "😀😀 and 🌊", note: "x", tail: "same" }), right = JSON.stringify({ a: "😀😀 and 🌊", note: "y", tail: "same" });
  const at = left.indexOf(`"x"`) + 1;                                  // the real difference, in UTF-16 units
  assert.notEqual(at, [...left.slice(0, at)].length, "the setup: counting code points would put it somewhere else");
  const e = failure(left, right);
  assert.match(e.message, new RegExp(`first difference at UTF-16 index ${at} \\(lengths ${left.length} and ${right.length}, in UTF-16 units\\)`));
  const mine = e.message.split("\n+ actual")[0];
  const [, leftWindow, rightWindow] = /left …«([^»]*)»…, right …«([^»]*)»…/.exec(mine);
  assert.ok(leftWindow.includes(`"x"`) && !leftWindow.includes(`"y"`), `the left window is around the difference: ${leftWindow}`);
  assert.ok(rightWindow.includes(`"y"`) && !rightWindow.includes(`"x"`), `the right window is around the difference: ${rightWindow}`);
  assert.match(mine, /\$\.note: left "x" \| right "y"/, "the path report is the same one");
  // the same difference with the emoji removed reports the earlier index: the shift is exactly the units the emoji take
  const plain = failure(JSON.stringify({ a: "ab and c", note: "x", tail: "same" }), JSON.stringify({ a: "ab and c", note: "y", tail: "same" }));
  assert.match(plain.message, /first difference at UTF-16 index 24 /);
  assert.equal(at, 24 + ("😀😀 and 🌊".length - "ab and c".length), "an emoji is two units, and the report counts them as two");
});

test("POS-1271 diagnostics: a difference inside a surrogate pair is reported at the pair's start, and no window cuts a pair in half", () => {
  const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
  const left = JSON.stringify({ s: "😀" }), right = JSON.stringify({ s: "😁" });   // the same high surrogate, a different low one
  const e = failure(left, right);
  const mine = e.message.split("\n+ actual")[0];
  assert.match(mine, /first difference at UTF-16 index 6 /, "the start of the differing character, not its second half");
  assert.doesNotMatch(mine, lone, "the explanation holds no lone surrogate");
  // a window that would end between the two halves of an emoji is moved to take both
  const long = (c) => JSON.stringify({ pad: "p".repeat(26), s: c, tail: "z".repeat(40) });
  for (const [a, b] of [["😀", "😁"], ["x", "😀"], ["😀", "y"]]) assert.doesNotMatch(failure(long(a), long(b)).message.split("\n+ actual")[0], lone, `${a} vs ${b}`);
});

test("POS-1271 diagnostics: a differing array length and a differing type are paths too", () => {
  const e = failure(JSON.stringify({ rows: [1, 2, 3], v: null, t: 5 }), JSON.stringify({ rows: [1, 2], v: {}, t: "5" }));
  assert.match(e.message, /\$\.rows\[2\]: left 3 \| right <absent>/);
  assert.match(e.message, /\$\.v: left null \| right \{\}/);
  assert.match(e.message, /\$\.t: left 5 \| right "5"/);
  assert.match(e.message, /3 differing paths(?! \(showing)/);
});
