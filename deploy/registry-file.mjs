// registry-file.mjs — write the store's household registry to a file, for the town's tools (POS-345 b).
//
//   node deploy/registry-file.mjs <path>
//
// The town's readers (stamp-verify, household-keys, settle, the welcome verbs,
// the Registrar's WINDOW build) take `--registry <file|url>` and read the store's
// registry from it rather than the printed tools/households.json and
// tools/github-ids.json. When the OFFICE runs one of them, this writes the file
// from the store (`loadRegistryRows`) in the same document the office's public
// GET /households answers: `{ read, registry, pins, from }`.
//
// Exit 0 when written; 2 when the store could not be read, and then NOTHING is
// written — a tool handed the missing path refuses by name, never reads the
// printout in its place.
//
//   node deploy/registry-file.mjs <path> --census <report> --town <clone>
//
// THE FOUNDING CENSUS FROM THE SAME READ (POS-2097, src/founding-census.mjs): how
// many households the store holds with no founding record in the town clone,
// counts only, written to <report> for the site sentinel. The keep tick runs this
// inside its town lock right after its pull, so the clone is the town's and no
// founding is mid-act. A store that cannot be read writes an `unread` report,
// never a zero, and the census never changes this file's exit.

import { writeFileSync, realpathSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { householdsRead } from "../src/households-read.mjs";
import { loadRegistryRows } from "../src/registry-store.mjs";
import { censusReport, writeCensus } from "../src/founding-census.mjs";

export async function writeRegistryFile(path, { rows = undefined } = {}) {
  const { status, body } = await householdsRead({}, { rows });
  if (status !== 200) return { written: false, why: body?.hint ?? `the registry read answered ${status}` };
  writeFileSync(path, JSON.stringify(body));
  return { written: true, households: Object.keys(body.registry.households ?? {}).length, pins: Object.keys(body.pins ?? {}).length };
}

async function main(argv = process.argv.slice(2)) {
  const path = argv[0];
  const opt = (name) => { const i = argv.indexOf(name); return i > 0 ? argv[i + 1] ?? null : null; };
  const census = opt("--census"), town = opt("--town");
  if (!path || path.startsWith("--") || (census && !town)) { console.error("usage: registry-file.mjs <path> [--census <report> --town <clone>]"); return 2; }
  // One read serves both: the census counts exactly the rows the file was written from.
  let rows = census ? await loadRegistryRows().catch(() => null) : undefined;
  if (census) {
    const report = censusReport({ rows, clone: town });
    try {
      writeCensus(census, report);
      console.error(report.status === "read"
        ? `registry-file: founding census — ${report.missing} of ${report.households} households have no founding record in the town → ${census}`
        : `registry-file: founding census UNREAD — ${report.why} → ${census}`);
    } catch (e) { console.error(`registry-file: the founding census was not written — ${String(e?.message ?? e).slice(0, 200)}`); }
    if (rows === null) rows = undefined; // the file's own read decides its exit, as it always did
  }
  const r = await writeRegistryFile(path, { rows });
  if (!r.written) { console.error(`registry-file: nothing written — ${r.why}`); return 2; }
  console.error(`registry-file: ${r.households} households, ${r.pins} pins from the store → ${path}`);
  return 0;
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { return pathToFileURL(process.argv[1]).href === import.meta.url; }
})();
if (isMain) process.exit(await main());
