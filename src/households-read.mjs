// households-read.mjs — GET /households: the household registry, as the store holds it (POS-345).
//
// Darko's ruling, 2026-10-04: git can be written to, the store reads git, the
// store is the record, and every reader reads the store. The town's
// tools/households.json and tools/github-ids.json are the store's PRINTOUT
// (tools/registry-drain.mjs), and readers that cannot reach Postgres — the
// town's tools and CI, the site's build, the PR witness (POS-348) — read them
// as if they were the record. This is the read those readers take instead.
//
// ── THE CONTRACT (stable; POS-348 and the town's --registry readers build on it) ──
//
//   GET /households            public, no key
//   GET /households?h=a,b      only what those handles touch (see below)
//
//   200 {
//     read: "households",
//     registry: { schema_version, note, households: { <slug>: { … } } }   tools/households.json's shape
//     pins:     { <handle>: { login, id, pinned?, … } }                  tools/github-ids.json's shape
//     handles?: [a, b]                                                    present only when ?h= was asked
//     trees?:   { <slug>: { months_given, stage, rings } }               present only when an answered house switched its tree on
//     from: "the registry store"
//   }
//   503 { error, defect, hint }    the office could not read the store; nothing is guessed in its place
//   422 { … }                      a malformed ?h=
//
// `registry` and `pins` are the PUBLIC face of the objects the drain renders
// tools/households.json and tools/github-ids.json from (`registryFromRows`,
// `pinsFromRows`), cut by the same named list the printout is cut by
// (src/registry-public.mjs; POS-394, then POS-726): the same houses and pins in
// the same order, each carrying only the keys named public, at every level. A
// house's private `human` is not among them, and neither is any key nobody has
// named. So this answer is what the drain would print from the same rows; the
// store and the fold still hold what neither shows.
//
// `?h=a,b` (comma-separated resident handles, at most 50): `pins` keeps only
// those handles' pins, and `registry.households` keeps only the houses those
// handles stand in — by the one deriver (`household-deriver.mjs § resolveHouse`),
// the same walk every office resolver uses. A handle no house holds and no pin
// names contributes nothing; it is not an error. The registry's own top-level
// keys (`schema_version`, `note`) always ride.
//
// `trees` (CORE-342, the donors' tree) is the ONE part of this answer the drain never prints, and it sits BESIDE `registry`, so
// `registry` stays exactly the printout. A house that has switched its tree on carries `tree` (the design's id) in `registry` like
// any public key (src/registry-public.mjs); its growth (months given, stage, rings) is folded fresh from the ledger's named receipts
// at this read (src/household-tree.mjs), because a print would be stale by the next gift. Signed (CORE-284, Platform's plan): "The
// public households read carries the tree only when the household has switched it on; otherwise it says nothing, not even that a tree
// exists." So only switched-on houses among those answered are in it, never an amount, pot, rail or date, and with none it is absent.
// When the receipts cannot be read it is absent too (the registry still answers; a reader draws no growth rather than a guessed one).

import { loadRegistryRows } from "./registry-store.mjs";
import { registryFromRows, pinsFromRows } from "./registry-rows.mjs";
import { resolveHouse } from "./household-deriver.mjs";
import { publicRegistry, publicPins } from "./registry-public.mjs";
import { publicGrowth, loadReceiptMonths } from "./household-tree.mjs";

const HANDLE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
export const MAX_HANDLES = 50;

/** Pure: the registry and pins narrowed to what `handles` touch. */
export function narrowTo(registry, pins, handles) {
  const keep = new Set(handles);
  const outPins = {};
  for (const [h, p] of Object.entries(pins ?? {})) if (keep.has(h)) outPins[h] = p;
  const slugs = new Set();
  for (const h of handles) {
    const { slug } = resolveHouse(h, registry, pins);
    if (slug) slugs.add(slug);
  }
  const houses = {};
  for (const [slug, rec] of Object.entries(registry?.households ?? {})) if (slugs.has(slug)) houses[slug] = rec;
  const { households: _all, ...meta } = registry ?? {};
  return { registry: { ...meta, households: houses }, pins: outPins };
}

/** Parse `?h=`; `{ handles }`, `{ bad }`, or `{}` when absent. */
export function parseHandles(raw) {
  if (raw == null) return {};
  const handles = [...new Set(String(raw).split(",").map((s) => s.trim()).filter(Boolean))];
  if (!handles.length) return { bad: "h= names no handle — pass h=<handle>[,<handle>…], or leave it off for the whole registry" };
  if (handles.length > MAX_HANDLES) return { bad: `h= names ${handles.length} handles; at most ${MAX_HANDLES} per read — leave it off for the whole registry` };
  const wrong = handles.find((h) => !HANDLE.test(h));
  if (wrong) return { bad: `h= carries "${wrong.slice(0, 80)}", which is not a resident handle` };
  return { handles };
}

/**
 * The read. `rows` is injectable for the suite; otherwise the store is asked.
 * Answers `{ status, body }`.
 */
export async function householdsRead(query = {}, { rows: given, months = null } = {}) {
  const asked = parseHandles(query.h);
  if (asked.bad) return { status: 422, body: { error: "bounce", defect: "a malformed h=", hint: asked.bad } };
  let rows;
  try { rows = given === undefined ? await loadRegistryRows() : given; } catch { rows = null; }
  if (!rows) return { status: 503, body: { error: "bounce", defect: "the office cannot read the household registry",
    hint: "the registry store did not answer, so nothing is guessed in its place — the town's printed tools/households.json and tools/github-ids.json are not the record. Try again shortly." } };
  let registry = registryFromRows(rows);
  let pins = pinsFromRows(rows);
  // Narrow on the PRIVATE fold (its resolution is the deriver's, unchanged), then
  // show the public face of whatever is left.
  if (asked.handles) ({ registry, pins } = narrowTo(registry, pins, asked.handles));
  registry = publicRegistry(registry);
  pins = publicPins(pins);
  const trees = await switchedOnTrees(registry, rows, months);
  return { status: 200, body: { read: "households", registry, pins, ...(asked.handles ? { handles: asked.handles } : {}), ...(trees ? { trees } : {}), from: "the registry store" } };
}

/** CORE-342: the growth of the answered houses that switched their tree on, or null (none did, or the receipts could not be read). */
async function switchedOnTrees(registry, rows, months) {
  if (!Object.values(registry?.households ?? {}).some((rec) => typeof rec?.tree === "string")) return null;
  let receipts;
  try { receipts = await (months ?? loadReceiptMonths)({}); } catch { return null; }
  return publicGrowth(registry, rows, receipts);
}
