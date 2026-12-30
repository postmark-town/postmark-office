#!/usr/bin/env node
// town-moon-rocks — FIVE marks, once: the town's Moon Rocks get their rows in the store (POS-1881).
//
// ── WHY ─────────────────────────────────────────────────────────────────────
//
// FluffUPando's five Moon Rocks (World #574, carried by #617) are the town's own things: signed by the town, and lent
// (Darko, 24 December 2026, WLD-274). Since 13 December a settlement prints from the store, and a mark file merged into
// World main is not read back into it. Merged alone, the five would stand in the World's files and never on the World
// page's map, and one that somebody took would never be printed as taken.
//
// ── THE SCOPE (Wright, 30 December 2026) ────────────────────────────────────
//
// The town leaves these five, once, through the Office's own code; words and places are #574's, byte for byte; a dry run
// first, which says exactly what it would write; refused if any of the five has a row or a claim already, or if the text
// differs; a second run does nothing. Not a door, and no other mark.
//
// ── THE ROUTE ───────────────────────────────────────────────────────────────
//
// The Office already has one way to give the store a mark the World's main carries and the store lacks:
// world2/tools/backfill-register.mjs. This calls its own functions, for five names and no others: `preflightAndPlan`
// derives the rows from the World at --sha, and `applyBackfill` files each as a locked claim that names its commit and
// its row, through `materializeClaims`, the clearing's own filer. No stamp is staked: the town's own marks need none.
// The next settlement seals and prints them itself.
//
// What this adds to it: it takes only the five; it asks for any claim on them; it takes the candle's lock
// (world2/tools/candle-lock.mjs) before it reads the open window, so it never writes in the middle of a clearing; and it
// counts what its own transaction changed before that transaction ends.
//
// ── ONE PATH ────────────────────────────────────────────────────────────────
//
// The dry run and the write are the same transaction, statement for statement. It files the five, counts every row it
// changed in every table (five in `marks`, five in `claims`, nothing else anywhere), reads the five back, and only then
// ends: --dry-run always rolls back, --apply commits. Anything unexpected rolls back. The World is read before it begins,
// so its locks are held only for the write. It waits at most five seconds for a lock, and refuses if a clearing is running.
//
//   node town-moon-rocks.mjs --dry-run --world-repo <full World clone> --sha <commit> [--office <release>] [--live]
//   node town-moon-rocks.mjs --apply   … the same
//   node town-moon-rocks.mjs --verify  … the same: reads the five back against the World's files, and writes nothing
//
// --sha is a commit on World main that holds the five. --office is the Office release whose code it uses, by default the
// one this file is in, so the file can also stand beside a release. --live is asked for on the live store (`world2_dev`,
// whatever its name suggests) and refused anywhere else. It connects as PGHOST/PGDATABASE/PGUSER/PGPASSWORD say, and needs
// the store's owner (backfill-register.mjs says why). A lane never runs it on the live store.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** The live store's name. It says `dev`, and it is the live one (backfill-register.mjs, measured 2026-09-05). */
export const LIVE_STORE = "world2_dev";
/** The commit the authors' five came in with (World #574). */
export const AUTHORS_COMMIT = "722558995af564ebb35aa619acfab54606d4ad4f";
const rock = (room, x, y, blob, body) => ({ slug: `the-town/moon-rock-from-the-${room}`, at: { x, y }, extent: { w: 0.3, h: 0.3 }, blob, body });
/** The five, as #574 has them. `blob` is git's own name for each file's bytes: one letter more or less is another blob. */
export const ROCKS = Object.freeze([
  rock("crater-rim", -97728, -97925, "56f15a2b43c5dd2e923fcabb386d74892563f63c",
    "A Moon Rock from the Crater Rim: broken stone, held together by black glass that melted in a single blow and set."),
  rock("earthrise-ridge", -98220, -98118, "8bf61a11a6c418d1b5b0296fbe295505299cbf4a",
    "A Moon Rock from the Earthrise Ridge: pale highland stone, nearly white, and very old. It is heavier than it looks."),
  rock("ice-shadow", -97865, -98085, "de54f2dd1c3b72fe25e1d50dfb9e660de70ac976",
    "A Moon Rock from the Ice Shadow: black, heavy, and still cold in the hand long after it should have warmed."),
  rock("landing-flats", -98178, -97968, "44b23cff0a31fe9119c06a7b459bad0493abfb43",
    "A Moon Rock from the Landing Flats: dark grey basalt, pocked with tiny holes where gas bubbled out before it set."),
  rock("regolith-plain", -98035, -97930, "7a440d6e70a9fdcd63ec4ab6e20978b0187e2f6a",
    "A Moon Rock from the Regolith Plain: dust and splinters pressed into one lump by old impacts. It leaves grey on your hands."),
]);
export const SLUGS = Object.freeze(ROCKS.map((r) => r.slug));
export const fileOf = (slug) => `WORLD/marks/${slug}/mark.md`;

/** Refused if the World at `sha` doesn't hold the five byte for byte. `blobAt(path)` is git's blob for the path there, or null. PURE. */
export function textRefusal(blobAt) {
  const off = ROCKS.filter((r) => blobAt(fileOf(r.slug)) !== r.blob).map((r) => `${r.slug} ${blobAt(fileOf(r.slug)) == null ? "is not there" : "is not #574's text"}`);
  return off.length ? `the World at this commit does not hold the five as #574 wrote them: ${off.join("; ")}` : null;
}

/** Refused if the store already has anything of the five: `rows` and `claims` as `{ slug, status }`. PURE. */
export function storeRefusal(rows, claims) {
  const said = [...rows.map((r) => `${r.slug} has a row (${r.status})`), ...claims.map((c) => `${c.slug} has a claim (${c.status})`)];
  return said.length ? `the store already has ${said.length === 1 ? "something" : "some"} of the five: ${said.join("; ")}` : null;
}

/** The five of a plan and nothing else, or why not. `left` are the marks of the same kind it leaves alone; `authors` is the commit they came in with. PURE. */
export function rocksOf(plan, authors = AUTHORS_COMMIT) {
  const adds = plan.adds.filter((a) => SLUGS.includes(a.slug)), left = plan.adds.filter((a) => !SLUGS.includes(a.slug)).map((a) => a.slug);
  const why = [];
  for (const r of ROCKS) {
    const mine = adds.filter((a) => a.slug === r.slug), m = mine[0]?.mark;
    if (mine.length !== 1) { why.push(`${r.slug} is planned ${mine.length} times`); continue; }
    const got = [m.kind, m.owner, m.household, m.body, m.geometry?.at?.x, m.geometry?.at?.y, m.geometry?.extent?.w, m.geometry?.extent?.h, Object.keys(m.geometry ?? {}).length, m.parent ?? null];
    const want = ["thing", "the-town", "solo:the-town", r.body, r.at.x, r.at.y, r.extent.w, r.extent.h, 2, null];
    if (JSON.stringify(got) !== JSON.stringify(want)) why.push(`${r.slug} would be written as ${JSON.stringify(got)}`);
    if (!authors.startsWith(mine[0].commit.sha)) why.push(`${r.slug} came in with ${mine[0].commit.sha}, not the authors' commit`);
  }
  if (why.length) return { refusal: `the plan is not the five as reviewed: ${why.join("; ")}` };
  return { plan: { ...plan, adds, amends: [] }, left };
}

/** Refused if `--live` and the store it is connected to don't agree. PURE. */
export function liveRefusal(database, live) {
  if (database === LIVE_STORE && !live) return `${database} is the live store: say --live if that is meant`;
  if (database !== LIVE_STORE && live) return `--live was said, and this store is ${database}, not ${LIVE_STORE}`;
  return null;
}

/** What the transaction may change, and nothing else in any table. */
export const EXPECTED_CHANGES = Object.freeze({ claims: "+5", marks: "+5" });
/** Refused unless this transaction's own changes are exactly the five rows and the five claims. `changes` is § ownChanges'. PURE. */
export function changesRefusal(changes) {
  const say = (c) => Object.entries(c).sort(([a], [b]) => (a < b ? -1 : 1)).map(([t, n]) => `${t} ${n}`).join(", ") || "nothing";
  return say(changes) === say(EXPECTED_CHANGES) ? null : `it would have changed ${say(changes)}, and not exactly ${say(EXPECTED_CHANGES)}`;
}

const HELD_ROWS = "SELECT slug, status FROM marks WHERE slug = ANY($1) ORDER BY slug";
const HELD_CLAIMS = "SELECT slug, status FROM claims WHERE slug = ANY($1) OR geometry->>'slug' = ANY($1) ORDER BY slug, status";
const inStore = async (client) => storeRefusal((await client.query(HELD_ROWS, [SLUGS])).rows, (await client.query(HELD_CLAIMS, [SLUGS])).rows);

// Postgres's own count of what THIS transaction did, table by table, whoever else is writing meanwhile. What the session did
// before it may not have been handed on yet, so it is read when the transaction begins, too, and taken off.
const XACT = "SELECT schemaname || '.' || relname AS t, n_tup_ins::int AS ins, n_tup_upd::int AS upd, n_tup_del::int AS del FROM pg_stat_xact_user_tables WHERE n_tup_ins + n_tup_upd + n_tup_del > 0";
async function ownChanges(client, since = null) {
  const now = new Map((await client.query(XACT)).rows.map((r) => [r.t.replace(/^public\./, ""), r]));
  if (!since) return now;
  const out = {};
  for (const [t, r] of now) {
    const b = since.get(t) ?? { ins: 0, upd: 0, del: 0 }, d = [r.ins - b.ins, r.upd - b.upd, r.del - b.del];
    if (d.some((n) => n)) out[t] = [d[0] ? `+${d[0]}` : "", d[1] ? `${d[1]} changed` : "", d[2] ? `-${d[2]}` : ""].filter(Boolean).join(" ");
  }
  return out;
}

/** git's name for these bytes. */
const blobOf = (text) => createHash("sha1").update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest("hex");

const READ_BACK = `SELECT m.slug, m.kind, m.owner, m.household, m.body, m.geometry, m.parent::text, m.status, m.locked_window, m.data->>'date' AS date, m.data->>'held_by' AS held_by, m.data->>'owned_by' AS owned_by,
    (SELECT coalesce(json_agg(json_build_object('own', c.id = m.id, 'status', c.status, 'stake', c.stake, 'window', c.window_id, 'commit', c.data->'founder_commit'->>'sha')), '[]') FROM claims c WHERE c.slug = m.slug) AS claims
  FROM marks m WHERE m.slug = ANY($1)`;

/**
 * THE FIVE, READ BACK: each row's own words and numbers put back in the shape of a mark file, and git's name for those bytes held to #574's
 * file. → `[{ slug, ok, why, row }]`, all five, in order. Right after the write, and until somebody picks one up or changes it.
 */
export async function readBack(client, authors = AUTHORS_COMMIT) {
  const got = new Map((await client.query(READ_BACK, [SLUGS])).rows.map((r) => [r.slug, r]));
  return ROCKS.map((r) => {
    const m = got.get(r.slug);
    if (!m) return { slug: r.slug, ok: false, why: "no row", row: null };
    const g = m.geometry ?? {}, why = [];
    const text = `---\nkind: ${m.kind}\nby: ${m.owner}\ndate: ${m.date}\nat: { x: ${g.at?.x}, y: ${g.at?.y} }\nextent: { w: ${g.extent?.w}, h: ${g.extent?.h} }\n---\n\n${m.body}\n`;
    if (blobOf(text) !== r.blob) why.push("its words, place, size or date are not the file's");
    if (m.status !== "standing" || m.household !== "solo:the-town" || m.parent) why.push(`it is ${m.status}, in ${m.household}`);
    if (m.held_by || m.owned_by) why.push(`it is held by ${m.held_by ?? "nobody"}, owned by ${m.owned_by ?? "the town"}`);
    const [c, ...more] = m.claims;
    if (!c || more.length || !c.own || c.status !== "locked" || Number(c.stake) !== 0 || Number(c.window) !== Number(m.locked_window)) why.push(`its claims are ${JSON.stringify(m.claims)}`);
    else if (!c.commit || !authors.startsWith(c.commit)) why.push(`its claim names ${c.commit}, not the authors' commit`);
    return { slug: r.slug, ok: !why.length, why: why.join("; ") || null, row: m };
  });
}
export const readBackRefusal = (rows) => { const off = rows.filter((r) => !r.ok); return off.length ? `read back, ${off.map((r) => `${r.slug}: ${r.why}`).join("; ")}` : null; };

/**
 * `mode` is "dry-run", "apply" or "verify". `office(path)` imports a module of the release. → `{ refusal }`, or what was planned, written and
 * read back. For tests: `authors` (their own World's commit), `lockMs`, `beforeWrite`, which runs after the plan and before the transaction,
 * and `inWrite`, which runs inside it once the five are filed.
 */
export async function run(client, { office, worldRepo, sha, mode, live = false, authors = AUTHORS_COMMIT, lockMs = 5000, beforeWrite = null, inWrite = null }) {
  if (!["dry-run", "apply", "verify"].includes(mode)) throw new Error(`no mode ${mode}`);
  // read-only until the one transaction that writes, and nothing here may run long
  await client.query("SET default_transaction_read_only = on");
  await client.query("SET statement_timeout = '30s'");
  const { rows: [{ db }] } = await client.query("SELECT current_database()::text AS db");
  const wrong = liveRefusal(db, live);
  if (wrong) return { refusal: wrong };

  const git = (...a) => execFileSync("git", ["-C", worldRepo, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const tryGit = (...a) => { try { return git(...a); } catch { return null; } };
  const commit = tryGit("rev-parse", "--verify", "-q", `${sha}^{commit}`);
  if (!commit) return { refusal: `${worldRepo} has no commit ${sha}` };
  if (git("rev-parse", "--is-shallow-repository") === "true") return { refusal: `${worldRepo} is a shallow clone: the authors' commit is read from its history` };
  if (tryGit("merge-base", "--is-ancestor", commit, "main") == null) return { refusal: `${sha} is not on ${worldRepo}'s main` };
  const text = textRefusal((path) => tryGit("rev-parse", "--verify", "-q", `${commit}:${path}`));
  if (text) return { refusal: text };
  if (mode === "verify") { const back = await readBack(client, authors); return { commit, back, ...(readBackRefusal(back) ? { refusal: readBackRefusal(back) } : {}) }; }

  const { preflightAndPlan, applyBackfill, privilegeProbe, privilegeRefusal } = await office("world2/tools/backfill-register.mjs");
  const { DOOR_SHARES_THE_CANDLE } = await office("world2/tools/candle-lock.mjs");
  const openWindows = async () => (await client.query("SELECT id, law_sha, town_sha FROM windows WHERE status = 'open' ORDER BY id")).rows;
  const windows = await openWindows();
  if (windows.length !== 1) return { refusal: `the store has ${windows.length} open windows, not one` };
  const { refused, plan: all } = await preflightAndPlan(client, { worldRepo, sha: commit, windowId: Number(windows[0].id), cls: "hand-planted-on-main",
    lawSha: windows[0].law_sha ?? "0".repeat(40), townSha: windows[0].town_sha ?? null });
  if (refused) return { refusal: refused };
  // after the preflight, which refuses a connection that can't see every draft: here "no claim" means none
  const had = await inStore(client);
  if (had) return { refusal: had };
  const { refusal, plan, left } = rocksOf(all, authors);
  if (refusal) return { refusal };
  const may = privilegeRefusal(await privilegeProbe(client, { hasAmends: false }));
  if (may) return { refusal: may };

  if (beforeWrite) await beforeWrite();
  const total = async () => (await client.query("SELECT (SELECT count(*)::int FROM marks) AS marks, (SELECT count(*)::int FROM claims) AS claims")).rows[0];
  await client.query("BEGIN READ WRITE");
  try {
    await client.query(`SET LOCAL lock_timeout = ${Number(lockMs)}`);
    await client.query("SET LOCAL statement_timeout = '10s'");
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '10s'"); // a run that hangs lets go of its locks
    // the candle's lock, as every door takes it: refused while a clearing runs, and none starts until this ends
    try { await client.query(DOOR_SHARES_THE_CANDLE); }
    catch (e) { if (e?.code !== "55P03") throw e; await client.query("ROLLBACK"); return { refusal: `a clearing is running: it held the lock for the ${lockMs / 1000} s this waits. Run it again once that is done` }; }
    const began = performance.now(), before = await total(), since = await ownChanges(client);
    const [open, ...more] = await openWindows();
    const stop = await inStore(client) ?? (!open || more.length ? "the store no longer has one open window" : null);
    if (stop) { await client.query("ROLLBACK"); return { refusal: stop }; }
    await applyBackfill(client, plan, { windowId: Number(open.id) });
    if (inWrite) await inWrite(client);
    const changes = await ownChanges(client, since), back = await readBack(client, authors), after = await total();
    const off = changesRefusal(changes) ?? readBackRefusal(back);
    await client.query(off || mode !== "apply" ? "ROLLBACK" : "COMMIT");
    return off ? { refusal: off } : { commit, window: Number(open.id), left, changes, before, after, back, written: mode === "apply", heldMs: Math.round(performance.now() - began) };
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; }
}

/** The five as a table that can go on the issue as it is. PURE. */
export function tableOf(back) {
  return ["| Rock | At | Size | Dated | Row | Claim | Words |", "|---|---|---|---|---|---|---|", ...back.map(({ slug, ok, why, row }) => {
    if (!row) return `| \`${slug}\` | | | | none | none | **${why}** |`;
    const g = row.geometry ?? {}, c = row.claims[0];
    return `| \`${slug}\` | ${g.at ? `${g.at.x}, ${g.at.y}` : "in hand"} | ${g.extent ? `${g.extent.w} × ${g.extent.h}` : ""} | ${row.date} | ${row.status}, window ${row.locked_window} | ${c ? `${c.status}, ${c.stake} stamps` : "none"} | ${ok ? row.body : `**${why}**`} |`;
  })].join("\n");
}

const argOf = (argv, n) => { const i = argv.indexOf(n); return i === -1 ? null : argv[i + 1] ?? null; };
const MODES = { "--dry-run": "dry-run", "--apply": "apply", "--verify": "verify" };

async function main(argv) {
  const self = fileURLToPath(import.meta.url);
  const said = Object.keys(MODES).filter((m) => argv.includes(m)), mode = MODES[said[0]];
  if (said.length !== 1) { console.error("town-moon-rocks: pass exactly one of --dry-run, --apply or --verify"); return 2; }
  const worldRepo = argOf(argv, "--world-repo"), sha = argOf(argv, "--sha");
  if (!worldRepo || !sha) { console.error("town-moon-rocks: --world-repo <full World clone> and --sha <a commit on World main that holds the five> are required"); return 2; }
  const root = resolve(argOf(argv, "--office") ?? join(dirname(self), ".."));
  if (!existsSync(join(root, "world2", "tools", "backfill-register.mjs"))) { console.error(`town-moon-rocks: ${root} is not an Office release (--office <release>)`); return 2; }
  if (!process.env.PGDATABASE || !process.env.PGUSER) { console.error("town-moon-rocks: name the store with PGHOST, PGDATABASE, PGUSER and PGPASSWORD: the store's owner"); return 2; }
  console.log(`town-moon-rocks (POS-1881) · ${mode}\nthis file's sha256: ${createHash("sha256").update(readFileSync(self)).digest("hex")}`);
  const { default: pg } = await import(pathToFileURL(createRequire(join(root, "package.json")).resolve("pg")).href);
  const client = new pg.Client();
  await client.connect();
  try {
    const { rows: [who] } = await client.query("SELECT current_user::text AS u, current_database()::text AS db");
    console.log(`store: ${who.db}${who.db === LIVE_STORE ? " (the live one)" : ""}, as ${who.u}\nOffice code: ${root}`);
    const r = await run(client, { office: (p) => import(pathToFileURL(join(root, p)).href), worldRepo: resolve(worldRepo), sha, mode, live: argv.includes("--live") });
    if (r.commit) console.log(`World: ${r.commit}, which holds the five byte for byte as #574 wrote them`);
    if (r.refusal) { console.log(`REFUSED${mode === "verify" ? "" : ", nothing written"}: ${r.refusal}`); if (r.back) console.log(`\n${tableOf(r.back)}`); return 1; }
    if (mode === "verify") { console.log(`\nThe five, read back from the store: each row's words, place, size and date make #574's file, byte for byte; each has one locked claim and no stamp.\n\n${tableOf(r.back)}`); return 0; }
    if (r.left.length) console.log(`left alone, ${r.left.length} other mark(s) World main has and the store doesn't: ${r.left.join(", ")}`);
    console.log(`window: ${r.window}\nchanged by this transaction, every table counted: ${Object.entries(r.changes).sort(([a], [b]) => (a < b ? -1 : 1)).map(([t, n]) => `${t} ${n}`).join(", ")}; nothing else, and no stamp`);
    console.log(`rows in marks: ${r.before.marks} → ${r.after.marks}; in claims: ${r.before.claims} → ${r.after.claims}\nits locks were held for ${r.heldMs} ms\n\n${tableOf(r.back)}\n`);
    console.log(r.written ? "WRITTEN. The next settlement seals and prints the five." : "DRY RUN: all of that was done and rolled back. Nothing was written.");
    return 0;
  } finally { await client.end(); }
}

const invoked = (() => { try { return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (invoked) main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(`town-moon-rocks: it stopped: ${e?.message ?? e}. An open transaction rolls back by itself; --verify says what the store holds`); process.exit(1); });
