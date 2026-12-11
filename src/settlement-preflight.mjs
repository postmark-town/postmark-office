// settlement-preflight.mjs — A SAVED REMOVAL'S TOWN RETURNS, CHECKED AGAINST THE WORLD'S OWN VERDICT BEFORE ANY STAMPS GO BACK (POS-1292).
//
// THE RULING. Darko, 2026-11-30, POS-1292/a: "Serious means it can't be undone: a settlement about to pay stamps back on a mark
// it shouldn't be removing. That blocks, before the seal." "Everything else warns, and we fix it." Wright, settled the same day:
// "For each removal that would pay stamps back, the settlement's saved decision is checked against the World's own keep-or-return
// verdict, rebuilt from the same frozen header and the pinned law, alongside the dry printout. A disagreement on a funded removal
// blocks before the seal. Where that verdict cannot be rebuilt or measured, it warns and escalates and does not refuse."
//
// WHAT THIS ANSWERS, AND WHAT IT DOES NOT. For one saved, unsealed decision (095 § 4), the World's verdict is the clearing's own
// question asked again over that decision's frozen header: world-settlement.mjs § settlementTakesAway with `decide`, whose
// `town_targets` are what the clearing saved as `town_returns` when it decided. The header is the one the dry printout rehearses
// and the seal will copy (settlement-printout.mjs § savedHeader): its frozen mark versions (by marks_digest), its words at the
// seal, its register at its town position, and the engine at its law_sha. Nothing here reads today's World, today's stances or the
// saved returns as their own oracle. The comparison is by mark: every mark the saved returns would take away (each return's
// mark and the subtree it names) that the verdict's returns do not take away is a mark the World KEEPS.
//
// Whether such a mark is FUNDED is not answered here: stamps are read where they move, by the town's return exec under the town
// flock and every mark's lock, at the call (town-return-exec.mjs § the kept marks), so a stake that arrives after this preview
// is counted by the same read that would pay it. This file only names the marks to check.
//
// Three answers, `{ status, ... }`:
//   agrees       the saved returns take away exactly what the verdict does (or less: a return the verdict makes and the saved
//                decision does not is named in `missing`, a warning, never a refusal)
//   disagrees    `keeps`: the marks the saved returns would take away and the verdict keeps. Funded: the exec refuses and the
//                seal blocks. Unfunded: nothing pays back on them, so it is a warning (POS-1292/a point 2)
//   unmeasured   the verdict could not be rebuilt (`why`): a warning and an escalation, never a new refusal

import { settlementTakesAway } from "./world-settlement.mjs";

const parse = (v) => (typeof v === "string" ? JSON.parse(v) : v);
const marksOf = (returns) => new Set((returns ?? []).flatMap((r) => [String(r.mark), ...(r.leaving ?? []).map(String)]));

/** Saved returns against the verdict's: `{ keeps, missing }`, each a sorted list of marks. PURE. */
export function compareReturns(saved, verdict) {
  const [s, v] = [marksOf(saved), marksOf(verdict)];
  return { keeps: [...s].filter((m) => !v.has(m)).sort(), missing: [...v].filter((m) => !s.has(m)).sort() };
}

/**
 * One saved decision's preflight. `d` is its settlement_decisions row (window_id, settlement, header, town_returns, decided_at);
 * `q` the clearing pen's query. `worldRepo` holds the engine at the header's law_sha; `townRepo` the town at its town_sha (for a
 * header with a register). `takesAway` and `headerOf` are injectable. Never throws: an answer it cannot give is `unmeasured`.
 */
export async function preflightDecision(q, d, { worldRepo, townRepo = null, takesAway = settlementTakesAway, headerOf = null } = {}) {
  const at = { settlement: Number(d.settlement), window: Number(d.window_id) };
  const saved = parse(d.town_returns) ?? [];
  if (!saved.length) return { ...at, status: "agrees", keeps: [], missing: [] };
  if (!worldRepo) return { ...at, status: "unmeasured", why: "no World repository to rebuild the verdict in (no --world-repo), so the saved returns were not checked" };
  let verdict;
  try {
    const header = headerOf ? headerOf(d) : (await import("../world2/tools/settlement-printout.mjs")).savedHeader(d);
    const t = await takesAway({ query: q }, { ...header, settlement: Number(d.settlement) }, { worldRepo, townRepo, decide: true });
    if (!Array.isArray(t?.town_targets)) throw new Error("the settlement's fold named no town returns");
    verdict = t.town_targets;
  } catch (e) {
    return { ...at, status: "unmeasured", why: `the World's verdict could not be rebuilt from S${at.settlement}'s frozen header: ${String(e?.message ?? e).split("\n")[0].slice(0, 240)}` };
  }
  const { keeps, missing } = compareReturns(saved, verdict);
  return { ...at, status: keeps.length ? "disagrees" : "agrees", keeps, missing };
}

/** The words a preflight answer says on the seal's answer, for a person (and the escalation). PURE. */
export function preflightWords(p, { funded = null, dry = false } = {}) {
  const S = `S${p.settlement} (window ${p.window})`;
  if (p.status === "disagrees" && dry)
    return `dry: ${S} takes away ${p.keeps.join(", ")}, which the World's own verdict, rebuilt from its frozen header and pinned law, keeps; a real crossing reads the stamps on ${p.keeps.length === 1 ? "it" : "them"} when it pays, and blocks before the seal if any stand (POS-1292/a)`;
  if (p.status === "unmeasured")
    return `could not measure: ${S}'s town returns were not checked against the World's own verdict, so they pay as decided — ${p.why}. A person reads it (POS-1292/a: a warning, not a refusal)`;
  if (p.status === "disagrees" && funded)
    return `BLOCKED, a funded wrong removal: ${S} would pay stamps back on ${Object.entries(funded).map(([m, n]) => `${m} (${n}✦)`).join(", ")}, which the World's own verdict, rebuilt from its frozen header and pinned law, keeps. Nothing was paid back and nothing is sealed for it or after it; the decision stands as saved, and a person reads it (POS-1292/a)`;
  if (p.status === "disagrees")
    return `warning: ${S} takes away ${p.keeps.join(", ")}, which the World's own verdict, rebuilt from its frozen header and pinned law, keeps; no stamps stand on ${p.keeps.length === 1 ? "it" : "them"}, so nothing pays back, and the settlement goes on (POS-1292/a: we fix it)`;
  if (p.missing?.length)
    return `warning: the World's own verdict for ${S} also returns ${p.missing.join(", ")}, which its saved decision does not; nothing extra is paid (POS-1292/a: we fix it)`;
  return null;
}
