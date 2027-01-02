// invite-facts.mjs — what the invite plan reads (POS-816): the office's store and
// the town's ledger, once, for the three callers of src/invite-pay.mjs (the pass,
// the hands' hold view and tools/invites.mjs).
//
// THE STORE (`q(sql, params) -> rows`, actsQuery's shape or a pg client's):
//   households   slug, name, residents, formerly, and 085's `invited_by` (read
//                through to_jsonb, so a store without 085 reads none);
//   ashore       when each invited house's first resident came ashore (071);
//   town_letters each invited house's first DELIVERED letter, any resident's,
//                under every name they have held (POS-2257: a letter keeps the
//                name it was sent under, and so does the row that came ashore);
//   marks        each invited house's first parcel, at the close of the window
//                that locked it (its home), under either spelling of its key;
//   invite_holds the hands' holds (087). A store without 087 answers
//                `holds: null`, and the plan's caller pays no inviter side on a
//                hold it cannot read: it fails closed.
// The queries are tools/invites.mjs's own, moved here unchanged so the report
// and the pass read one record the same way.
//
// THE LEDGER: the town clone's own stamp-mint.mjs, imported from the clone, its
// classifier and its houseCanonOf over the STORE's registry (the same registry
// the pass hands the town's verb with --registry), so the plan reads a line the
// way the town's fold does.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ledgerFacts } from "./invite-pay.mjs";
import { meepLawOf } from "./fund-holder.mjs";
import { renameLensOf } from "./resident-rename.mjs";
import { houseRowsVia } from "./household-deriver.mjs";

const iso = (v) => { const t = v == null ? NaN : new Date(v).getTime(); return Number.isFinite(t) ? new Date(t).toISOString() : null; };
const missing = (e) => e?.code === "42P01"; // undefined_table: a migration that has not landed

/** The store's half of the plan's inputs. */
export async function inviteStoreFacts(q) {
  // `since`: the join day a late-named invitation's 30 days run from (POS-947)
  const houses = await q(`SELECT slug, name, residents, formerly, since, to_jsonb(households) -> 'invited_by' AS invited_by FROM households`, []);
  if (houses === null) return null;
  const rows = houses.filter((r) => r.invited_by != null && typeof r.invited_by === "object");
  // WHO WAS RENAMED DECIDES WHO IS PAID, so names that can't be read fail the whole read (POS-2257): every caller then plans nothing, and the next
  // tick asks again. `residentLensVia` would answer "nobody was renamed" and the 10 would go to somebody else. It asks for a client; this read is
  // handed a function, whose null is a read that was not made.
  const asked = { query: async (sql, params = []) => { const got = await q(sql, params); if (got == null) throw new Error("invite: the residents' names could not be read"); return { rows: got }; } };
  const lens = rows.length ? renameLensOf((await houseRowsVia(asked)).pins) : null;
  const firsts = rows.map((r) => (r.residents ?? [])[0]).filter(Boolean).flatMap((h) => lens.spellingsOf(h));
  const houseOf = new Map(rows.flatMap((r) => (r.residents ?? []).flatMap((h) => lens.spellingsOf(h).map((name) => [name, r.slug]))));
  const handles = [...houseOf.keys()];
  const ashore = new Map();
  for (const s of firsts.length ? (await q("SELECT handle, at FROM ashore WHERE handle = ANY($1)", [firsts])) ?? [] : []) {
    const slug = houseOf.get(s.handle), at = iso(s.at);
    if (!ashore.get(slug) || (at && at < ashore.get(slug))) ashore.set(slug, at);
  }
  const letters = new Map();
  for (const s of handles.length ? (await q("SELECT from_h, min(delivered_at) AS at FROM town_letters WHERE from_h = ANY($1) AND delivered_at IS NOT NULL GROUP BY from_h", [handles])) ?? [] : []) {
    const slug = houseOf.get(s.from_h), at = iso(s.at);
    if (at && (!letters.has(slug) || at < letters.get(slug))) letters.set(slug, at);
  }
  const spellings = rows.flatMap((r) => [r.slug, `hh:${r.slug}`]);
  const homes = new Map();
  for (const p of spellings.length ? (await q(`SELECT m.household, min(w.closes_at) AS at FROM marks m JOIN windows w ON w.id = m.locked_window
      WHERE m.kind = 'parcel' AND m.household = ANY($1) GROUP BY m.household`, [spellings])) ?? [] : []) {
    const slug = String(p.household).replace(/^hh:/, ""), at = iso(p.at);
    if (at && (!homes.has(slug) || at < homes.get(slug))) homes.set(slug, at);
  }
  let holds = new Map();
  try {
    for (const h of (await q("SELECT household, state, moves FROM invite_holds", [])) ?? [])
      holds.set(h.household, { state: h.state, moves: Array.isArray(h.moves) ? h.moves : JSON.parse(h.moves ?? "[]") });
  } catch (e) { if (!missing(e)) throw e; holds = null; }
  return {
    rows: rows.map((r) => ({ slug: r.slug, name: r.name, residents: r.residents ?? [], since: r.since ?? null, invited_by: r.invited_by })),
    houses: houses.map((h) => ({ slug: h.slug, residents: h.residents ?? [], formerly: h.formerly ?? [] })),
    // the named inviter's name of today (invite-pay.mjs § inviterRecipient)
    facts: { letters, homes, ashore, nameNow: (h) => lens?.current(h) ?? h },
    holds,
  };
}

/**
 * The town engine and its ledger, from the clone. Refuses, naming what is
 * missing, when the clone's stamp-mint.mjs carries no invite grammar: then the
 * plan cannot see what is already paid, and nothing may be paid twice.
 */
export async function townInviteLedger(town, registryHouseholds, { on = new Date() } = {}) {
  if (!existsSync(join(town, "tools", "stamp-mint.mjs"))) throw new Error(`invite: no tools/stamp-mint.mjs in ${town} — the town clone is named wrong`);
  // POS-994: the office's pinned copy, checked against the clone; a mismatch throws TownPinMismatch, by name.
  const { importTownTool } = await import("./town-tool.mjs");
  const engine = await importTownTool(town, "stamp-mint.mjs");
  if (typeof engine.inviteInvitedLine !== "function" || typeof engine.houseCanonOf !== "function")
    throw new Error("invite: this town's stamp-mint.mjs has no invite grammar (invite:<invited>/<inviter>/…), so the plan cannot see what is already paid — the town must carry --invite-mint first (POS-816's town half)");
  const ledgerFile = join(town, "WHITE_PAGES", "stamp-ledger.md");
  const entries = existsSync(ledgerFile) ? engine.parseStampLedger(readFileSync(ledgerFile, "utf8")) : [];
  const canon = engine.houseCanonOf(registryHouseholds ?? {});
  // The town's meep law, for the plan's choice of a house's resident to pay (invite-pay.mjs § inviterRecipient).
  // The lenient read (fund-holder.mjs § meepLawOf): an unreadable law answers "nobody is a meep" here, which
  // can only plan a line the town's judge refuses (it holds the same law again at the verb), never pay a meep.
  const isMeep = meepLawOf(engine, entries, new Date(on).toISOString().slice(0, 10));
  return { engine, entries, ledger: { ...ledgerFacts(entries, { engine, canon }), isMeep } };
}
