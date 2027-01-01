// post-search.mjs — the posts read's word search (POS-1146; POS-2210).
//
// `q` on town { read: "posts" } (and its twin GET /posts?q=) keeps the posts whose words the reader can already read hold
// every word of q: each post's title, and its body where the read carries one (a bug's, an idea's, a ballot's; a report's
// `about` and body, read with its own key). q is split on white space; a post matches when EVERY word appears somewhere in
// those texts, ignoring case (plain substrings: "door" finds "doorstep"). It narrows before the page is cut, so `total`
// counts what matched and later pages carry the rest; `counts_by_state` keeps counting the whole class. A search that finds
// nothing says so: an empty list with `q_note`, never the refusal an unreadable record gets.
import { refuse } from "./events.mjs";

/** The longest q the read takes, in characters. */
export const Q_MAX = 200;

/**
 * The words of `fields.q`, or null when there is no q (absent, null or ""). Anything else that is not a string, a q
 * longer than Q_MAX, or one of white space alone is a 422 naming the field.
 */
export function judgeQ(fields) {
  const q = fields?.q;
  if (q === undefined || q === null || q === "") return null;
  if (typeof q !== "string") throw refuse(422, "q is the words to look for, as text", 'q: "door refuses" — a post\'s title and body together must hold every word', { field: "q" });
  if (q.length > Q_MAX) throw refuse(422, `q is at most ${Q_MAX} characters (this one is ${q.length})`, "look for a few words of the title or body, not the whole text", { field: "q" });
  const words = [...new Set(q.toLowerCase().split(/\s+/).filter(Boolean))];
  if (!words.length) throw refuse(422, "q names no word", 'q: "door refuses" — a post\'s title and body together must hold every word', { field: "q" });
  return words;
}

/** True when every word appears in one of `texts` (ignoring case). Texts that are not strings count as empty. */
export function holdsEveryWord(words, ...texts) {
  const hay = texts.map((t) => (typeof t === "string" ? t.toLowerCase() : "")).join("\n");
  return words.every((w) => hay.includes(w));
}

/** The answer's sentence when q matched nothing: found nothing, as opposed to could not read. */
export const qNoneNote = (noun, q, where = "its title and body together") => `no ${noun} holds every word of q "${q}" in ${where}: nothing was found (the record was read)`;

/** A page's walk-on sentence when q narrowed it: the next call carries the same q. */
export const qMoreNote = (noun, q) => (left, next) => `${left} further ${noun}${left === 1 ? "" : "s"} matching q — call again with offset: ${next} and the same q: "${q}"`;
