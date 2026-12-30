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
// Two things that tool doesn't do, and this does: it asks for any claim on the five, and it takes the candle's lock
// (world2/tools/candle-lock.mjs) before it reads the open window, so it never writes in the middle of a clearing.
//
//   node tools/town-moon-rocks.mjs --dry-run --world-repo <full World clone> --sha <commit> [--office <release>]
//   node tools/town-moon-rocks.mjs --apply   --world-repo <full World clone> --sha <commit> [--office <release>]
//
// --sha is a commit on World main that holds the five. --office is the Office release whose code it uses, by default the
// one this file is in, so the file can also stand beside a release. It connects as PGHOST/PGDATABASE/PGUSER/PGPASSWORD
// say, and needs the store's owner (backfill-register.mjs says why). A lane never runs --apply on the live store.

import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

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

const HELD_ROWS = "SELECT slug, status FROM marks WHERE slug = ANY($1) ORDER BY slug";
const HELD_CLAIMS = "SELECT slug, status FROM claims WHERE slug = ANY($1) OR geometry->>'slug' = ANY($1) ORDER BY slug, status";
const inStore = async (client) => storeRefusal((await client.query(HELD_ROWS, [SLUGS])).rows, (await client.query(HELD_CLAIMS, [SLUGS])).rows);

/**
 * Plan the five, and with `apply` write them, all or none. `office(path)` imports a module of the release. → `{ refusal }`, or
 * `{ window, plan, left, written }`. For tests: `authors` (their own World's commit), and
 * `beforeWrite`, which runs after the plan and before the transaction.
 */
export async function run(client, { office, worldRepo, sha, apply = false, authors = AUTHORS_COMMIT, beforeWrite = null }) {
  const git = (...a) => execFileSync("git", ["-C", worldRepo, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const tryGit = (...a) => { try { return git(...a); } catch { return null; } };
  const commit = tryGit("rev-parse", "--verify", "-q", `${sha}^{commit}`);
  if (!commit) return { refusal: `${worldRepo} has no commit ${sha}` };
  if (git("rev-parse", "--is-shallow-repository") === "true") return { refusal: `${worldRepo} is a shallow clone: the authors' commit is read from its history` };
  if (tryGit("merge-base", "--is-ancestor", commit, "main") == null) return { refusal: `${sha} is not on ${worldRepo}'s main` };
  const text = textRefusal((path) => tryGit("rev-parse", "--verify", "-q", `${commit}:${path}`));
  if (text) return { refusal: text };

  const { preflightAndPlan, applyBackfill, privilegeProbe, privilegeRefusal } = await office("world2/tools/backfill-register.mjs");
  const { DOOR_SHARES_THE_CANDLE } = await office("world2/tools/candle-lock.mjs");
  const openWindow = async () => (await client.query("SELECT id, law_sha, town_sha FROM windows WHERE status = 'open' ORDER BY id")).rows;
  const windows = await openWindow();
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
  if (!apply) return { window: Number(windows[0].id), commit, plan, left, written: 0, ...(may ? { would_refuse: may } : {}) };
  if (may) return { refusal: may };

  if (beforeWrite) await beforeWrite();
  await client.query("BEGIN");
  try {
    // the candle's lock, as every door takes it: a clearing that is running finishes first, and none starts until COMMIT
    await client.query(DOOR_SHARES_THE_CANDLE);
    const [open, ...more] = await openWindow(), now = await inStore(client);
    const stop = now ?? (!open || more.length ? "the store no longer has one open window" : null);
    if (stop) { await client.query("ROLLBACK"); return { refusal: stop }; }
    const { materialized } = await applyBackfill(client, plan, { windowId: Number(open.id) });
    if (materialized !== ROCKS.length) throw new Error(`${materialized} rows were filed, not ${ROCKS.length}`);
    await client.query("COMMIT");
    return { window: Number(open.id), commit, plan, left, written: materialized };
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; }
}

const argOf = (argv, n) => { const i = argv.indexOf(n); return i === -1 ? null : argv[i + 1] ?? null; };

async function main(argv) {
  const DRY = argv.includes("--dry-run"), APPLY = argv.includes("--apply");
  if (DRY === APPLY) { console.error("town-moon-rocks: pass exactly one of --dry-run or --apply"); return 2; }
  const worldRepo = argOf(argv, "--world-repo"), sha = argOf(argv, "--sha");
  if (!worldRepo || !sha) { console.error("town-moon-rocks: --world-repo <full World clone> and --sha <a commit on World main that holds the five> are required"); return 2; }
  const root = resolve(argOf(argv, "--office") ?? join(dirname(fileURLToPath(import.meta.url)), ".."));
  if (!existsSync(join(root, "world2", "tools", "backfill-register.mjs"))) { console.error(`town-moon-rocks: ${root} is not an Office release (--office <release>)`); return 2; }
  if (!process.env.PGDATABASE || !process.env.PGUSER) { console.error("town-moon-rocks: name the store with PGHOST, PGDATABASE, PGUSER and PGPASSWORD: the store's owner"); return 2; }
  const { default: pg } = await import(pathToFileURL(createRequire(join(root, "package.json")).resolve("pg")).href);
  const client = new pg.Client();
  await client.connect();
  try {
    const { rows: [who] } = await client.query("SELECT current_user::text AS u, current_database()::text AS db");
    console.log(`town-moon-rocks (POS-1881), ${DRY ? "dry run" : "APPLY"}: ${who.u}@${who.db}, the Office at ${root}`);
    const r = await run(client, { office: (p) => import(pathToFileURL(join(root, p)).href), worldRepo: resolve(worldRepo), sha, apply: APPLY });
    if (r.refusal) { console.log(`  REFUSED, nothing written: ${r.refusal}`); return 1; }
    console.log(`  the World at ${r.commit.slice(0, 12)} holds the five byte for byte as #574 wrote them; the store has no row and no claim of any`);
    for (const a of r.plan.adds) {
      const m = a.mark;
      console.log(`  ${DRY ? "would write" : "wrote"} ${a.slug}\n    a locked claim in window ${r.window} and its row: ${m.kind}, by ${m.owner} (${m.household}), at ${m.geometry.at.x},${m.geometry.at.y}, ${m.geometry.extent.w} × ${m.geometry.extent.h}, dated ${m.data?.date}, no stamps, from World ${a.commit.sha}\n    ${JSON.stringify(m.body)}`);
    }
    if (r.left.length) console.log(`  left alone, ${r.left.length} other mark(s) World main has and the store doesn't: ${r.left.join(", ")}`);
    if (r.would_refuse) console.log(`  an --apply on this connection would refuse: ${r.would_refuse}`);
    console.log(DRY ? "  nothing was written" : `  ${r.written} written. The next settlement seals and prints them, and adds the line "tier: constitution" to each file, as it does for every town mark it prints`);
    return 0;
  } finally { await client.end(); }
}

const invoked = (() => { try { return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (invoked) main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(`town-moon-rocks: ${e?.message ?? e}`); process.exit(1); });
