// makers-own-words.mjs — A MARK THAT HAS LEFT THE WORLD, ASKED FOR BY ITS NAME (POS-1927).
//
// RULED (Darko, 2027-01-01, POS-1927/only-the-maker-in-private: "yes, only you"): its maker may still read the words of a mark they took out
// of the World themselves, with a key that acts for them; nobody else may. Everybody else is told what they are told of a mark that never was,
// so the answer does not say that there was one; nor does it say that there was none, since the World's public record still shows it
// (Wright, 2027-01-01): "no mark stands under this name" (mark-receipt.mjs § NONE_STANDS). What a holder keeps of a thing in their hands (POS-1805) is left-the-world.mjs's and stays.
//
// WHO TOOK IT OUT is read off the record, and it has to show the maker's own hand and no other. The mark's row says it left by the withdrawal's
// door (`retired_cause`); the maker withdrew it while it was in the World (`was_published`); and no withdrawal of this name ever gave a cause. One
// the town's repair door files is written in the maker's name too, and says why (`cause.repair`), as does one that followed from somebody's taking a
// set-down unit back (world.mjs § journalWithdraw). EVER, and not only the last one: a maker can withdraw it too, before the settlement or as a
// draft long after it, and neither makes the taking-down theirs. So a name the town once took down is not read back here, whatever was left
// under it later; that errs towards telling nobody.

import { LAST_WORLD_SQL } from "./held.mjs";
import { WITHDRAW_RETIRE_CAUSE } from "./claim-effects.mjs";

/** `$1`, a mark's whole id: its newest standing or else retired row, and whether its withdrawals are its maker's own. No row: the store never had it. */
export const DEPARTED_SQL = `SELECT m.status, m.retired_cause,
    (SELECT bool_or(a.actor = split_part($1, '/', 1) AND a.payload->>'was_published' = 'true') AND NOT bool_or(coalesce(a.payload ? 'cause', false))
       FROM acts a WHERE a.action = 'withdraw' AND a.object = $1) AS by_own_hand
  FROM marks m WHERE m.slug = $1 ORDER BY (m.status = 'standing') DESC, m.retired_window DESC NULLS LAST LIMIT 1`;

/** Has this mark left the World, and was it its maker who took it out? PURE, over § DEPARTED_SQL's row. */
export const departedFrom = (row) => ({ left: row?.status === "retired", by_its_maker: row?.status === "retired" && row.retired_cause === WITHDRAW_RETIRE_CAUSE && row.by_own_hand === true });

/** What a name's receipt can say while the mark is on its way (back) in: then it is no departed mark, and the receipt stands as it is. */
const ON_ITS_WAY = new Set(["draft", "pending", "held_review"]);

/**
 * `null` when this is no mark that has left (the caller's answer stands), else `{ words }`: § goneRow's name, last published words and why, for
 * the key that acts for its maker where the maker took it out, and null for everybody else. `query(sql, params)` answers rows, or null unread.
 */
export async function departed(id, key, receipt, { query }) {
  const at = String(id).indexOf("/");
  if (at < 1 || ON_ITS_WAY.has(receipt?.status)) return null;
  const row = (await query(DEPARTED_SQL, [String(id)]))?.[0] ?? null;
  const { left, by_its_maker } = departedFrom(row);
  if (!left) return null;
  if (!by_its_maker || key?.handles?.has?.(String(id).slice(0, at)) !== true) return { words: null };
  const [[last = null] = [], { goneRow }, { prettyName }] = await Promise.all([query(LAST_WORLD_SQL, [[String(id)]]), import("./left-the-world.mjs"), import("./world-find.mjs")]);
  return { words: last ? goneRow(String(id), last, prettyName) : null }; // no World ever had it: it was not taken out of one
}

/** The receipt for those who may know: which settlement carried it, and that the World does not hold it now (world2-serve.mjs § twinReceipt). */
export async function carriedAndGone(id) {
  const [{ twinReceipt }, { actsQuery }] = await Promise.all([import("./world2-serve.mjs"), import("./world2-acts.mjs")]);
  const r = await twinReceipt({ query: async (sql, params) => ({ rows: (await actsQuery(sql, params)) ?? [] }) }, String(id), { standing: false });
  return r?.status === "locked" && /the world does not hold/.test(r.says) ? r : null; // any other word would promise a settlement that is long past
}

/** The sentence beside them. */
export const MAKERS_NOTE = "You took it out of the World. Its words are still yours to read here, and only yours: whoever else asks is told that no mark stands under that name. To bring it back, leave it again.";
