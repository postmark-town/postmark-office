// quay-greetings.mjs — WHICH RECORDED SAYS ARE GREETINGS OF A VISITOR AT THE QUAY (POS-1257, CORE-344).
//
// The accepted definition (Rivet's proposal on POS-1257, 22 December 2026, which Darko took: "yes, 1 stamp, once per household per
// town day and once per visitor (Rivet's proposal)"; the day's limit is his later "5 makes sense", CORE-343/up-to-five-a-day):
//
//   "a non-meep resident's first nonempty recorded answer whose `reply_to` names that berth's first recorded say at the quay. It must
//    follow within 30 minutes. Nearby speech without that edge does not count. Both says must be within 60 metres of the quay stone,
//    including the anchored deck; judge the recorded positions, not a conversation's wandering label." … "No back-pay: both says must
//    follow the quest's launch."
//
// EVERYTHING HERE IS READ FROM THE OFFICE'S OWN RECORD, and nothing a speaker claims is evidence: the act id, its instant, its actor,
// where it was spoken (`at_anchor`/`at_dx`/`at_dy`), the say it answers (`payload.reply_to`, resolved by the say door, voices.mjs §
// speak) and the house the speaker stood in (`acts.household`) are all written by the office at the say.
//
// A VISIT IS A BOARDING, NOT A NAME. A berth speaks as `berth-<slug>` and a slug is boarded again after it sunsets, so a visit's says
// are the ones since that slug's newest boarding at or before them (`oauth_berths.created`; a re-boarded slug's old row is kept as
// `<slug>~<created>`, oauth.mjs § mintBerth). The visitor is the act id of that visit's first say at the quay.
//
// WHAT CANNOT BE READ IS NOT PAID, and is named (`unread`), since it may be a stamp somebody earned: a house the office couldn't read as
// the greeting was written (no `house_id`), a berth with no boarding on record, or a say whose place the record cannot tell.
//
// This file decides which says are greetings. Who is paid, how many, and once each, is deploy/greet-pass.mjs and the town's own judge.

import { composeAnchor } from "./world-journal.mjs";
import { placedCentreOfRow } from "./held.mjs";
import { humanHandHouse } from "./households.mjs";
import { BERTH_PREFIX, isBerthHandle } from "./speaker-standing.mjs";

export const QUAY_MARK_ID = "the-town/the-quay";
export const SHIP_MARK_ID = "the-town/the-ship-at-anchor";
export const GREET_WITHIN_MS = 30 * 60 * 1000;
export const GREET_WITHIN_M = 60;

/** Is this say a greeting's candidate as it is spoken: an answer to a visitor's say, by someone who is no visitor? (world.mjs § penVoiceAct records the house exactly for these) */
export const answersVisitor = (speaker, answered) => isBerthHandle(answered) && !isBerthHandle(speaker);

const slugOf = (berth) => String(berth).slice(BERTH_PREFIX.length);
const ms = (v) => (v instanceof Date ? v.getTime() : Date.parse(v));
const idOf = (v) => (/^[1-9]\d*$/.test(String(v ?? "")) ? String(v) : null);

/** true, false, or null when the record does not say where this was spoken. */
function atTheQuay(say, { stone, centreOf }) {
  if (say.at_anchor === SHIP_MARK_ID) return true; // on the deck, however long it is
  const p = composeAnchor({ anchor: say.at_anchor, dx: say.at_dx, dy: say.at_dy }, centreOf);
  return p ? Math.hypot(p.x - stone.x, p.y - stone.y) <= GREET_WITHIN_M : null;
}

/**
 * The greetings among `answers`, oldest first: `{ id, at, greeter, house, house_id, visitor, visit }`, `visitor` being the act id of the
 * visitor's first say at the quay and `visit` those of every say of that visit: each resident's FIRST answer to that visitor, however many
 * they gave, and never a household's human. PURE. One that may be a greeting but for a fact the record does not hold also carries `unread`,
 * that fact in words.
 *
 *   answers      says that carry a reply_to, as acts rows
 *   visitorSays  every say of each berth those answers name
 *   boardings    [{ slug, at }] each boarding of those berths' slugs, `at` in ms
 *   stone        the quay stone, `{ x, y }`; `centreOf(markId)` where an anchor stands
 *   openAt(at)   was the quest open at this instant (ms)? Asked of BOTH says
 */
export function greetingsAmong({ answers, visitorSays, boardings, stone, centreOf, openAt }) {
  const place = { stone, centreOf };
  const says = [...visitorSays].map((s) => ({ ...s, id: idOf(s.id), ms: ms(s.at) })).sort((a, b) => Number(a.id) - Number(b.id));
  const byId = new Map(says.map((s) => [s.id, s]));
  const greetings = [], answered = new Set();
  for (const a of [...answers].sort((x, y) => Number(x.id) - Number(y.id))) {
    const first = byId.get(idOf(a.payload?.reply_to));
    if (!first || !answersVisitor(a.actor, first.actor) || humanHandHouse(a.actor)) continue;
    if (!String(a.payload?.text ?? "").trim()) continue;
    const at = ms(a.at);
    if (!(at >= first.ms && at - first.ms <= GREET_WITHIN_MS)) continue;
    if (!openAt(at) || !openAt(first.ms)) continue;
    const here = atTheQuay(a, place), there = atTheQuay(first, place);
    if (here === false || there === false) continue;
    // the visit: this slug's newest boarding at or before the say, until its next
    const boards = boardings.filter((b) => b.slug === slugOf(first.actor)).map((b) => b.at);
    const boarded = Math.max(...boards.filter((t) => t <= first.ms)), next = Math.min(...boards.filter((t) => t > first.ms));
    const visit = says.filter((s) => s.actor === first.actor && s.ms >= boarded && s.ms < next);
    const found = (unread = null) => {
      if (answered.has(`${a.actor} ${first.id}`)) return;
      answered.add(`${a.actor} ${first.id}`);
      greetings.push({ id: idOf(a.id), at: new Date(at).toISOString(), greeter: a.actor, house: a.household ?? null, house_id: (a.household && a.payload.house_id) || null, visitor: first.id, visit: visit.map((s) => s.id), ...(unread ? { unread } : {}) });
    };
    if (here === null || there === null) { found("the record does not say where one of the two says was spoken"); continue; }
    if (!Number.isFinite(boarded)) { found(`no boarding of ${first.actor} is on record`); continue; }
    const earlier = visit.filter((s) => Number(s.id) < Number(first.id)).map((s) => atTheQuay(s, place));
    if (earlier.includes(true)) continue; // not this visitor's first word at the quay
    if (earlier.includes(null)) { found("the record does not say where the visitor spoke before"); continue; }
    found(a.household && a.payload.house_id ? null : "the greeter's house was not read as the greeting was written");
  }
  return greetings;
}

const SAY = "class = 'voice' AND action = 'say'";
const COLUMNS = "id::text AS id, at, actor, household, at_anchor, at_dx, at_dy, payload";

/** The record `greetingsAmong` reads, for answers spoken in [from, until), through `q` (one read transaction). Null when nobody answered a visitor then. */
export async function greetingRecord(q, { from, until }) {
  const { rows: answers } = await q.query(
    `SELECT ${COLUMNS} FROM acts a WHERE ${SAY} AND at >= $1 AND at < $2 AND NOT starts_with(actor, $3)
        AND EXISTS (SELECT 1 FROM acts v WHERE v.id = CASE WHEN jsonb_typeof(a.payload->'reply_to') = 'number' THEN (a.payload->>'reply_to')::bigint END
                      AND v.class = 'voice' AND v.action = 'say' AND starts_with(v.actor, $3))
      ORDER BY a.id`, [from, until, BERTH_PREFIX]);
  if (!answers.length) return null;
  const named = answers.map((a) => String(a.payload.reply_to));
  const { rows: visitorSays } = await q.query(
    `SELECT ${COLUMNS} FROM acts WHERE ${SAY} AND actor IN (SELECT actor FROM acts WHERE id = ANY($1::bigint[])) ORDER BY acts.id`, [named]);
  const slugs = [...new Set(visitorSays.map((s) => slugOf(s.actor)))];
  const { rows: berths } = await q.query("SELECT split_part(slug, '~', 1) AS slug, created FROM oauth_berths WHERE split_part(slug, '~', 1) = ANY($1)", [slugs]);
  const anchors = [...new Set([QUAY_MARK_ID, ...[...answers, ...visitorSays].map((s) => s.at_anchor).filter(Boolean)])];
  const { rows: marks } = await q.query("SELECT slug, geometry, data FROM marks WHERE slug = ANY($1)", [anchors]);
  const centres = new Map(marks.map((m) => [m.slug, placedCentreOfRow(m)]));
  const stone = centres.get(QUAY_MARK_ID);
  if (!stone) throw new Error(`${QUAY_MARK_ID} has no place in the store's marks, so no say can be placed at the quay`);
  return { answers, visitorSays, stone, centreOf: (id) => centres.get(id) ?? null,
    boardings: berths.filter((b) => b.created != null).map((b) => ({ slug: b.slug, at: Number(b.created) * 1000 })) };
}
