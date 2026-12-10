// page-rows.mjs — the one pager for a list read (POS-732, Darko 2026-11-16 22:58:
// "paging unification ... We need to do this").
//
// THE PATTERN, one on every door: `limit` (default 20) and `offset` in;
// `total`, `shown`, `limit`, `offset`, `complete` and, while there is more,
// `next_offset` with `more_note` out. "Load another 20" is `{ offset: <next_offset> }`
// everywhere. The spelling is held by test/paged-reads-one-grammar.test.mjs, and
// which reads page is held by the classification table in the same test file.
//
// THE CEILING. A page is held under the connector's 10,000-byte text cap
// (household-read-page.mjs § PAGE_BYTES): a caller who asks for 20 rows of long
// ones gets the rows that fit, and `limit` says how many that was, so the
// answer never lies about its own page. A page always carries one row at least.

import { wholeNumber } from "./whole-number.mjs";
import { PAGE_BYTES, textBytes } from "./household-read-page.mjs";

/** The default page: a list read shows this many rows unless the caller asks for another number. */
export const PAGE_DEFAULT = 20;
/** The most rows one page may carry. */
export const PAGE_MAX = 200;

/**
 * One page of `all`, in the office's paged-read grammar, as `{ ...around, ...paging, [key]: page }`.
 * @param {any[]} all  every row, already in its order
 * @param {{ limit?: any, offset?: any }} asked  the caller's fields, as they arrived
 * @param {{ noun?: string, dflt?: number, max?: number, key?: string, around?: object, hold?: boolean }} [opt]
 *   `noun` words the more_note; `key` names the rows' field (default "rows"); `around` is the rest of the
 *   answer, which rides with the page and counts against the cap; `hold: false` skips the cap (a read whose
 *   rows are already small).
 */
export function pageRows(all, asked = {}, { noun = "row", dflt = PAGE_DEFAULT, max = PAGE_MAX, key = "rows", around = {}, hold = true } = {}) {
  const n = Math.min(Math.max(wholeNumber(asked.limit) || dflt, 1), max);
  const start = Math.max(wholeNumber(asked.offset) || 0, 0);
  let said = n; // the page size the answer names: the caller's, or what fit under the cap
  const answer = (page) => {
    const next = start + page.length;
    const complete = next >= all.length;
    const left = all.length - next;
    return {
      ...around, total: all.length, shown: page.length, limit: said, offset: start, complete,
      ...(complete ? {} : { next_offset: next, more_note: `${left} further ${noun}${left === 1 ? "" : "s"} — call again with offset: ${next}` }),
      [key]: page,
    };
  };
  let page = all.slice(start, start + n);
  if (hold) while (page.length > 1 && textBytes(answer(page)) > PAGE_BYTES) { page = page.slice(0, -1); said = page.length; }
  return answer(page);
}

/**
 * EVERY PAGE, FOR A READER THAT COUNTS THE WHOLE LIST (POS-732). The town's glance and the doorstep count open ballots and open notices
 * through the door's own read; once that read pages, a count off page one is a silent denominator. This follows `next_offset` until the
 * read says `complete`, through the same read, and answers the first page with `key` holding every row. A refusal on any page is the
 * answer; an answer with no pager fields (a stub, or a read answered whole) is returned as it came. A page that does not move forward
 * ends the walk rather than looping.
 * @param {(asked: { limit: number, offset: number }) => Promise<any>} read  one page of the read, at the asked fields
 * @param {string} key  the rows' field
 */
export async function readAllPages(read, key) {
  const first = await read({ limit: PAGE_MAX, offset: 0 });
  if (!first || first.error || !Array.isArray(first[key]) || first.complete !== false) return first;
  const rows = [...first[key]];
  let at = first;
  while (at.complete === false && Number.isInteger(at.next_offset) && at.next_offset > (at.offset ?? -1)) {
    at = await read({ limit: PAGE_MAX, offset: at.next_offset });
    if (!at || at.error || !Array.isArray(at[key])) return at;
    rows.push(...at[key]);
  }
  return { ...first, [key]: rows, shown: rows.length, complete: at.complete !== false };
}
