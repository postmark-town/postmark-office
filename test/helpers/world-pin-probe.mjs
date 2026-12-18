// world-pin-probe.mjs — drives every row-1 reach of marks-fold and consent against one World (POS-1078's falsifier).
//
//   WORLD_CLONE=<world> node test/helpers/world-pin-probe.mjs <world>
//
// Run as a child by test/world-pin-reaches.test.mjs, one process per state of the fixture World, so no
// module cache, memo or blessing carries from one state to the next. Each reach is driven through its own
// door or function, never through the loader directly, and answers one word on stdout's last line (JSON):
//   "stop:<file>"  the reach threw (or, for the fail-closed ones, logged) the World pin stop naming <file>;
//   "ran"          it loaded its engine and went on (a later failure of the fixture's own is "ran" too);
// plus what each fail-closed reach answered, so the test can tell a stop from an ordinary "off".

import { spawnSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const world = process.argv[2];
const out = {};
const src = (p) => import(new URL(`../../src/${p}`, import.meta.url).href);
// The stop's subject in a logged line: a file ("the World's tools/x.mjs is not the copy …") or the blessing that could not be held
// ("the World's refs/tags/settlement/S9: the blessing names …", Truey's R1 on #1281).
const stopOf = (text) => String(text).match(/the World's (\S+?)(?=:\s| is not the copy)/)?.[1] ?? null;
const { isWorldPinStop } = await src("world-tool.mjs");

// The loader's log (console.error) is how a fail-closed reach says the stop by name: collect it.
const logged = [];
const realError = console.error;
console.error = (...a) => { logged.push(a.join(" ")); };

async function drive(name, fn) {
  const before = logged.length;
  try { out[name] = { ...(await fn()), outcome: "ran" }; }
  catch (e) { out[name] = isWorldPinStop(e) ? { outcome: `stop:${e.file}` } : { outcome: "ran", error: String(e?.code ?? e?.name ?? e).slice(0, 60) }; }
  const said = logged.slice(before).find((l) => l.includes("[world-tool]"));
  if (said) out[name].logged = stopOf(said) ?? "?";
}

const pinsDir = process.env.WORLD_PINS_DIR;
const listing = (d) => { const o = []; const w = (x) => { for (const n of readdirSync(x)) { const p = join(x, n); statSync(p).isDirectory() ? w(p) : o.push(relative(d, p)); } }; if (d) w(d); return o.sort().join("\n"); };
const pinsBefore = listing(pinsDir);

// 1. the store fold (world2-fold.mjs § officeStoreFold): the blessing's marks-fold, before the store is asked
await drive("storeFold", async () => {
  const { officeStoreFold } = await src("world2-fold.mjs");
  await officeStoreFold({ p: null, repo: world, fileState: async () => null });
  return {};
});

// 2. the stance read's consent (world-stance.mjs § engineFirstCoverOrder, which worldForStances calls)
await drive("stance", async () => {
  const { engineFirstCoverOrder } = await src("world-stance.mjs");
  return { order: typeof (await engineFirstCoverOrder(world)) };
});

// 3. the parcel room's money gate (parcel-room.mjs § parcelLawBlessed): fails closed, so `live` and the log are the answer
await drive("parcelLaw", async () => {
  const { parcelLawBlessed } = await src("parcel-room.mjs");
  const r = await parcelLawBlessed(world);
  return { live: r.live };
});

// 4. the creature law's afforded actions (creatures.mjs § loadCreatureLaw): fails closed to afforded null
await drive("creatures", async () => {
  const { loadCreatureLaw } = await src("creatures.mjs");
  const law = await loadCreatureLaw({ repo: world });
  return { afforded: law?.afforded ? Object.keys(law.afforded).length : null, unavailable: law?.unavailable ? true : undefined };
});

// 5. the forecast's fold (world-branches.mjs § foldedStateAtRef): the pinned copy as a child, every path named
await drive("forecast", async () => {
  const { foldedStateAtRef } = await src("world-branches.mjs");
  const state = foldedStateAtRef(world, "refs/heads/main", { stakes: [] });
  return { marks: Array.isArray(state?.marks) ? state.marks.length : null };
});

// ROW 2, at the law the state blesses (its main): the settlement's own fold (world-settlement.mjs § settlementFoldInputs, whose
// engine is § lawEngineAt, which the snapshot's verify and the backfill read too), the served marks' label (§ firstCoverAt),
// the clearing's limit pass (world2/tools/parcel-cap.mjs § limitsAtClearing, at the store's law head) and the drain's framer
// (world-drain.mjs § fileFramer, at main, which the settlement printout and the crossing's write-down call).
const law = spawnSync("git", ["-C", world, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
await drive("settlementFold", async () => {
  const { settlementFoldInputs } = await src("world-settlement.mjs");
  await settlementFoldInputs(null, { id: "probe", digest: `probe-${law}`, law_sha: law }, { worldRepo: world, townRepo: null });
  return {};
});
await drive("firstCover", async () => {
  const { firstCoverAt } = await src("world-settlement.mjs");
  return { order: typeof (await firstCoverAt(world, law)) };
});
await drive("limits", async () => {
  const { limitsAtClearing } = await import(new URL("../../world2/tools/parcel-cap.mjs", import.meta.url).href);
  const q = { query: async (sql) => ({ rows: /projection_heads/.test(sql) ? [{ sha: law }] : [] }) };
  const r = await limitsAtClearing(q, { worldRepo: world, candidates: [] });
  return { checked: r.checked, why: r.checked ? undefined : String(r.reason).slice(0, 60) };
});
await drive("framer", async () => {
  const { fileFramer } = await src("world-drain.mjs");
  return { framer: typeof (await fileFramer(world)) };
});
// the printout's World verbs (world2/tools/settlement-printout.mjs § worldVerbsForPrintout: reparent-keep-world imports the
// World's marks-fold, and the printout writes onto world main with it; Truey's F3 on #1281), at the clone's HEAD
await drive("printoutVerbs", async () => {
  const { worldVerbsForPrintout } = await import(new URL("../../world2/tools/settlement-printout.mjs", import.meta.url).href);
  return { verbs: typeof (await worldVerbsForPrintout(world)).snapshotWorld };
});
// the backfill's proof engine (world2/tools/snapshot-backfill.mjs § readTag, at the tag's sha; Truey's F2 on #1281). Its engine
// is read first, so a run past it fails on this fixture's missing town for its own reasons: that is "ran".
await drive("backfill", async () => {
  const { readTag } = await import(new URL("../../world2/tools/snapshot-backfill.mjs", import.meta.url).href);
  await readTag({ W: world, T: world, base: world, tag_sha: law, town_sha: "0".repeat(40) });
  return {};
});

// 6. and 7. the doors' engine (world.mjs § engineImport): the parcel dial (foldConstants) and the spark place (sparkWorld)
const w = await src("world.mjs");
await drive("parcelDial", async () => ({ dial: (await w.parcelDial()).w }));
await drive("sparkPlace", async () => ({ place: typeof (await w.sparkRoomsPlace()) }));

out.wroteUnderPins = listing(pinsDir) !== pinsBefore;

// 8. the hydrate (world-hydrate.mjs, a script): its world-tools gate. Writes nothing: no --to-store, no --rows-out.
{
  // --ref blessed, as office-keep runs it (deploy/office-world-hydrate.sh), so the blessing's own guard (Truey's R1) is driven too
  const r = spawnSync(process.execPath, [join(ROOT, "src", "world-hydrate.mjs"), "--world", world, "--ref", "blessed", "--no-gexf", "--no-lints"],
    { cwd: ROOT, encoding: "utf8", env: { ...process.env, WORLD_CLONE: world }, timeout: 120000 });
  const refused = /GATE REFUSED world-tools/.test(r.stderr);
  const said = refused ? stopOf(r.stderr) : null;
  out.hydrate = { outcome: said ? `stop:${said}` : "ran", status: r.status, gate: refused ? "world-tools refused" : null };
}

// 9. the leave door (leave-exec.mjs, a child): last, since a leave that runs switches the World onto a draft branch
{
  const payload = JSON.stringify({ household: "probe-house", by: "probe-house", slug: "probe-mark", body: "x" });
  const r = spawnSync(process.execPath, [join(ROOT, "src", "leave-exec.mjs"), payload],
    { cwd: ROOT, encoding: "utf8", env: { ...process.env, WORLD_CLONE: world, TOWN_PUSH: "0" }, timeout: 120000 });
  const said = stopOf(r.stderr);
  out.leave = { outcome: said ? `stop:${said}` : "ran", status: r.status };
}

console.error = realError;
process.stdout.write(`\n${JSON.stringify(out)}\n`);
process.exit(0);
