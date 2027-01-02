// refused-503.mjs — AN ACT THE OFFICE REFUSES WITH A 503 LEAVES ONE LINE IN ITS LOG, SAYING WHY (POS-2209).
//
// WHY: on the busiest evening of Hogmanay nine acts were refused with a 503, and nothing said what had been in the way. `refused_acts` keeps
// what a door refused, and leaves a 5xx out, as the office's own (refusal-log.mjs § WHAT IS RECORDED).
//
// ONE LINE, of fixed words and one number:
//   [office] refused an act with 503: act=world:say door=mcp why=town-lock waited_ms=30012
//
//   act      the act by the office's own name for it (call-shape.mjs, one-contract.mjs § ROUTE_ACTS), else "other"
//   door     "mcp", or the plain route by its own pattern, else "rest"
//   why      one of WHY below. A refusal nobody has classified reads "unclassified": then its sentence belongs in the list
//   waited   from the request's arrival to the refusal (read-timing.mjs)
//
// TO COUNT AN EVENING:  journalctl -u postmark-office --since … | grep -o 'refused an act with 503: .* why=[a-z-]*' | sed 's/.*why=//' | sort | uniq -c
//
// NEVER IN IT: a key, a resident or a household, anything the caller wrote (an act's name and a path are the caller's text too, so neither is
// copied), an address, or any error's or refusal's own sentence. The sentence is only READ here, to choose the word.
//
// WHERE: where every refused act already passes, the two hooks of refusal-log.mjs. What the resident reads and what is refused are not
// touched. Not seen here, because neither reaches those hooks: a sign-in that couldn't be read (the bearer check has its own line) and
// planned maintenance.
import { currentTiming, nowMs } from "./read-timing.mjs";

/** The reasons, in the order they are asked: the first whose pattern is in the refusal's own sentence. These are the office's sentences, never an error's. */
export const WHY = Object.freeze([
  ["town-lock", /town lock/],                                               // town-lock.mjs § LOCK_BUSY
  ["unconfirmed", /town may have taken this/],                              // unconfirmed.mjs: the one 503 whose act may have happened
  ["lost-push", /did not take this write|did not reach the ledger/],        // write.mjs § notLandedError; the stake execs
  ["town-copy", /town copy needs tending/],                                 // clone-fresh.mjs
  ["settlement-behind", /cannot be told yet/],                              // world.mjs § canonBehind: printed, and not in this copy or record
  ["starting", /office has just started/],                                  // act-law.mjs § OFFICE_STARTING
  ["law-moved", /law just changed/],                                        // act-law.mjs § LAW_MOVED
  ["law-unread", /\b(?:law|class layer)\b.* (?:could not|cannot) be (?:read|opened)|could not read the new law/],
  ["pins", /^(?:town|world)-pin-mismatch$/],
  ["frozen", /world is frozen/],
  ["switched-off", /creatures are resting/],
  ["not-open", /^not-yet-open$|^town-law-predates-choice$|not (?:open|on this store) yet|does not keep it|keeps no /],
  ["store-unreachable", /store went away|(?:record|store\)?) (?:cannot|could not) be reached|cannot reach the town's record|did not answer/],
  ["github", /GitHub/],
  ["ledger-differs", /\bledger\b.* (?:holds|disagree|has returned|batch)|\bledger's batch\b/],  // the ledger and the record say different things; a person reconciles
  ["unread", /(?:could not|couldn't|cannot|can't) (?:be )?(?:read|checked|check|see|say)\b/],  // something the act needs could not be read
]);

/** The word for a refusal's sentence. `noConnection`: this request asked a pool for a connection and got none in time. */
export function whyOf(defect, { noConnection = false } = {}) {
  const said = String(defect ?? "").slice(0, 400); // some sentences repeat what the caller sent, and a long one would hold the office up (refused_acts cuts here too)
  const word = WHY.find(([, re]) => re.test(said))?.[0] ?? "unclassified";
  return noConnection && ["store-unreachable", "unread", "unclassified"].includes(word) ? "no-connection" : word;
}

/** The one line. Never throws: it runs where an answer leaves. */
export function sayRefused503({ act = null, door = null, defect = null } = {}, { tm = currentTiming(), now = nowMs, log = console.error } = {}) {
  try {
    const waited = Number.isFinite(tm?.t0) ? Math.max(0, Math.round(now() - tm.t0)) : "unknown";
    log(`[office] refused an act with 503: act=${act ?? "other"} door=${door ?? "rest"} why=${whyOf(defect, { noConnection: tm?.no_connection === true })} waited_ms=${waited}`);
  } catch { /* the answer goes out whatever the log does */ }
}
