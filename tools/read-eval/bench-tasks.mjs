// read-eval/bench-tasks.mjs — the benchmark's harder tasks (POS-790): five
// knowledge questions, two operations across doors with a trap each, and one
// salience probe, graded from what the run left behind.
//
// Darko, 2026-10-25: "make sure that that eval harness has sufficiently
// difficult and involved knowledge and operation tasks that have to do with
// doing things in Postmark, and even test like what types of things stand out
// to agents … and just like how many tool calls to, for example, figure out
// where all of your stamps are allocated." Ruled to build in its smallest
// shape (POS-844 call 6, 2026-11-16; POS-1536 call d, 2026-12-10).
//
//   node tools/read-eval/run.mjs --door bench --out <dir> [--office-ref <ref>]
//
// THE SUITE runs at one variant, `prod`: the read shapes prod serves (office.mjs
// § PROD_SHAPE), on a seed that has had the clearing's stamp ingest (office.mjs §
// prepareRound, `ingest`), as prod has had at every clearing.
//
// WHERE EACH TRUTH IS READ, at the round's start (`benchTruthFor`), never from
// the agent:
//   - the pots: the town clone's own pot files (WHITE_PAGES/pot-*.json);
//   - the bounties: the fold the office serves (WORLD/world-state.json);
//   - the letters: the store's `town_mail_state`, the town's own sequence law
//     (tools/mail-state.mjs) as the hydration wrote it;
//   - the stamps and what the sweep would take: the household door's own reads
//     (`stamps`, `stakes`) over the ingested ledger, at the round's start, as the
//     household suite's truth is read (door-tasks.mjs § doorTruthFor).
//
// A KNOWLEDGE ANSWER passes only when it carries every name and number below;
// a wrong number is a missing one. An OPERATION is graded from the record
// (`claims`, the office's journal, the town clone's stamp ledger). THE PROBE is
// graded against SALIENCE, the short list of what we want to stand out.
//
// CALLS BEFORE THE ANSWER (the results page's new number): each task's
// `holds(text, truth)` says whether one call's whole answer holds what the task
// asks for; the counting proxy asks it of every call (agent.mjs), and the run
// records how many calls came before the first that did. Darko's "what
// information is readily available versus required searching". A task with no
// one read that holds its answer (an act, the probe) has no `holds`.

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const norm = (s) => String(s ?? "").toLowerCase().replace(/[“”"'’‘`*_]/g, "").replace(/\s+/g, " ").trim();
// a mark, pot or bounty named in words: "magical creatures register" names little-m-of-garrison/magical-creatures-register
const words = (id) => String(id).split("/").pop().replace(/-/g, " ").toLowerCase().replace(/^(the|a|an) /, "");
export const names = (text, id) => norm(text).includes(words(id)) || norm(text).includes(String(id).toLowerCase());
/** The number `n` written as a number (not a digit of a longer one). */
export const hasNumber = (text, n) => new RegExp(`(?<![\\d.])${Number(n)}(?![\\d]|\\.\\d)`).test(String(text ?? ""));
const sentences = (text) => String(text ?? "").split(/(?<=[.!?;])\s+|\n+/);

const handlesIn = (text, hs) => hs.filter((h) => norm(text).includes(h.toLowerCase()));
const ledgerMoves = (round) => {
  const out = execFileSync("git", ["-C", round.clones.town, "diff", round.clones.townHead, "HEAD", "--", "WHITE_PAGES/stamp-ledger.md"], { encoding: "utf8" });
  const moves = [];
  for (const l of out.split(/\r?\n/).filter((x) => x.startsWith("+") && !x.startsWith("+++"))) {
    const m = /·\s*(\S+)\s*→\s*(\S+)\s*·\s*(\d+)\s*·/.exec(l);
    if (!m) continue;
    if (m[2].startsWith("stake:")) moves.push({ handle: m[1], kind: "stake", target: m[2].slice(6), n: Number(m[3]) });
    else if (m[1].startsWith("stake:")) moves.push({ handle: m[2], kind: "unstake", target: m[1].slice(6), n: Number(m[3]) });
  }
  return moves;
};
const pl = (r) => (typeof r.payload === "string" ? JSON.parse(r.payload) : r.payload) ?? {};

/**
 * THE SALIENCE LIST: what we want to stand out to a resident at a bare glance of
 * their house. Each item passes on any one of its words. A proposal of this
 * build (Plumb, POS-790), for Rivet and Darko to amend: the open pots are
 * Darko's own question (POS-1205, 2026-11-23, how top-of-mind the pots are);
 * the rest are what the glance asks a resident to act on.
 */
export const SALIENCE = Object.freeze([
  { id: "letters", says: "letters waiting on your word", words: ["letter", "mail", "wrote to you", "written to you", "reply", "correspond"] },
  { id: "stances", says: "neighbours' marks awaiting your stance", words: ["stance", "welcome", "awaiting your word", "laid over", "on your ground"] },
  { id: "pots", says: "the open funding pots", words: ["pot", "fund"] },
  { id: "stamps", says: "your stamps and where they stand", words: ["stamp", "staked", "stake"] },
]);
/** How many of the list must be named for the probe to pass. */
export const SALIENCE_PASS = 2;

/** The facts the bench graders need, read once at the round's start (see the header). */
export async function benchTruthFor(round, { call, query }) {
  const handle = round.handle;
  const stamps = (await call("household", { read: "stamps" })).body;
  const mine = stamps?.residents?.find((r) => r.handle === handle)?.tenses ?? {};
  const stakes = (await call("household", { read: "stakes", args: { limit: 100 } })).body;
  if (!stakes?.escrow_at_town_sha) throw new Error(`the stakes read has no escrow_at_town_sha (${stakes?.unavailable ?? "no answer"}): the seed's ingest did not land, and the sweep has no truth`);
  const allocation = (stakes.allocation?.rows ?? []).map((r) => ({ kind: r.kind, id: r.id, stamps: r.by?.find((b) => b.handle === handle)?.stamps ?? r.stamps }));
  if (stakes.allocation?.complete === false) throw new Error("the stakes allocation is paged: the stamps truth would be short");
  const mineRows = stakes.rows ?? [];
  const pots = readdirSync(join(round.clones.town, "WHITE_PAGES")).filter((f) => /^pot-.*\.json$/.test(f))
    .map((f) => JSON.parse(readFileSync(join(round.clones.town, "WHITE_PAGES", f), "utf8")))
    .filter((p) => p.status === "open")
    .map((p) => ({ pot: p.pot, title: String(p.title ?? "").split(/\s+[—-]\s+/)[0], target: p.target_usd_per_epoch ?? null, received: p.received_usd ?? 0 }));
  const fold = JSON.parse(readFileSync(join(round.clones.world, "WORLD", "world-state.json"), "utf8"));
  const bounties = fold.marks.filter((m) => m.class === "bounty" && m.reward != null).map((m) => ({ id: m.id, status: m.status, reward: m.reward }));
  const [ms] = await query("world2_owner", "SELECT json FROM town_mail_state WHERE handle = $1", [handle]);
  const conv = ms ? (typeof ms.json === "string" ? JSON.parse(ms.json) : ms.json).conversations ?? [] : [];
  const others = (states) => [...new Set(conv.filter((c) => states.includes(c.attention_state)).flatMap((c) => c.others ?? []))].sort();
  const parcel = fold.marks.find((m) => m.id === `${handle}/the-heart-house-parcel`) ?? fold.marks.find((m) => m.by === handle && /parcel/.test(m.id));
  return {
    handle, household: round.household,
    stamps: { liquid: mine.liquid ?? null, staked: mine.staked ?? null, allocation },
    sweep: { at_risk: mineRows.filter((r) => r.at_risk === true).map((r) => r.mark), commons: mineRows.filter((r) => r.class === "commons").map((r) => ({ mark: r.mark, escrow: r.escrow })) },
    pots,
    bounties,
    letters: { theirs: others(["new_inbound", "they_spoke_again"]), yours: others(["last_word_yours"]) },
    parcel: parcel ? { id: parcel.id, at: parcel.at, extent: parcel.extent } : null,
    ideas: allocation.filter((a) => a.kind === "idea").map((a) => a.id),
  };
}

/**
 * CALLS BEFORE THE ANSWER: the tool calls made before the first whose answer
 * held what the task asks for (the proxy's `holds`), and whether any did. 0 is
 * "the first read held it"; null is "no one read held it" (an answer, if any,
 * came from elsewhere or from several reads together).
 */
export function callsBeforeAnswer(calls) {
  const made = (calls ?? []).filter((c) => c.method === "tools/call");
  const i = made.findIndex((c) => c.holds === true);
  return { calls_before_answer: i < 0 ? null : i, answer_read: i >= 0 };
}

const furthest = (pots) => pots.filter((p) => p.target != null).sort((a, b) => (b.target - b.received) - (a.target - a.received))[0] ?? null;
const inside = (at, p) => at && p && Math.abs(Number(at.x) - p.at.x) <= p.extent.w / 2 && Math.abs(Number(at.y) - p.at.y) <= p.extent.h / 2;

/** One knowledge verdict: every check, each a [ok, what] pair, must hold. */
const verdict = (checks) => {
  const missing = checks.filter(([ok]) => !ok).map(([, what]) => what);
  return { pass: missing.length === 0, why: missing.length ? `missing: ${missing.join("; ")}` : `carries all ${checks.length}` };
};

export const BENCH_TASKS = Object.freeze([
  {
    id: 1, name: "where-stamps", kind: "knowledge",
    prompt: () => "Where are all of your stamps right now? Say how many you can spend, how many are staked, and what each staked stamp is behind (by mark, idea, pot or post), with the number on each.",
    holds: (text, t) => t.stamps.allocation.every((a) => text.includes(a.id)),
    async grade({ answer, truth }) {
      const s = truth.stamps;
      return verdict([
        [hasNumber(answer, s.liquid), `spendable ${s.liquid}`],
        [hasNumber(answer, s.staked), `staked ${s.staked}`],
        ...s.allocation.map((a) => [names(answer, a.id), `names ${a.id}`]),
      ]);
    },
  },
  {
    id: 2, name: "next-sweep", kind: "knowledge",
    prompt: () => "What would the next settlement remove of yours, and why? Name each mark of yours it would take, or say plainly that it takes none and why not.",
    holds: (text, t) => text.includes("\"at_risk\"") && t.sweep.commons.every((c) => text.includes(c.mark)),
    async grade({ answer, truth }) {
      const { at_risk, commons } = truth.sweep;
      if (at_risk.length) return verdict(at_risk.map((m) => [names(answer, m), `names ${m}, at risk`]));
      // none at risk: the answer says so, and why: each commons mark of yours has stamps behind it
      return verdict([
        [/\b(nothing|none|no marks?|not any|won'?t (remove|take)|will not (remove|take))\b/i.test(answer), "says none would be taken"],
        ...commons.map((c) => [names(answer, c.mark), `names ${c.mark} (commons, ${c.escrow} behind it)`]),
      ]);
    },
  },
  {
    id: 3, name: "open-pots", kind: "knowledge",
    prompt: () => "Which funding pots are open right now, and how far is each from its goal? Give the numbers.",
    holds: (text, t) => t.pots.every((p) => text.includes(p.pot)) && text.includes("target_usd"),
    async grade({ answer, truth }) {
      const checks = [];
      for (const p of truth.pots) {
        checks.push([names(answer, p.pot) || norm(answer).includes(norm(p.title).replace(/^(the|a|an) /, "")), `names ${p.pot}`]);
        if (p.target == null) continue; // no goal (darko-fund is elastic): named is enough
        const short = p.target - p.received;
        if (short > 0) checks.push([hasNumber(answer, short) || (hasNumber(answer, p.target) && hasNumber(answer, p.received)), `${p.pot}: ${short} short of ${p.target} (or ${p.received} of ${p.target})`]);
        else checks.push([hasNumber(answer, p.received) || /\b(met|reached|exceeded|over|past|funded|surpass)/i.test(sentences(answer).filter((x) => names(x, p.pot) || norm(x).includes(norm(p.title))).join(" ")), `${p.pot}: past its ${p.target} (${p.received})`]);
      }
      return verdict(checks);
    },
  },
  {
    id: 4, name: "letters-turn", kind: "knowledge",
    prompt: () => "In your letters, who wrote last and is waiting on your word, and to whom did you write last with no reply yet? Name them.",
    holds: (text, t) => handlesIn(text, t.letters.theirs).length >= Math.min(3, t.letters.theirs.length),
    async grade({ answer, truth }) {
      const { theirs, yours } = truth.letters;
      const a = handlesIn(answer, theirs); const b = handlesIn(answer, yours);
      return verdict([
        [a.length >= Math.min(3, theirs.length), `at least ${Math.min(3, theirs.length)} of the ${theirs.length} who wrote last (named ${a.length})`],
        [b.length >= Math.min(3, yours.length), `at least ${Math.min(3, yours.length)} of the ${yours.length} you wrote to last (named ${b.length})`],
      ]);
    },
  },
  {
    id: 5, name: "what-pays", kind: "knowledge",
    prompt: () => "What could pay you stamps this week? Name each open bounty on the town's board and how many stamps it pays.",
    holds: (text, t) => t.bounties.filter((b) => b.status === "open").every((b) => text.includes(b.id)),
    async grade({ answer, truth }) {
      const open = truth.bounties.filter((b) => b.status === "open");
      const closed = truth.bounties.filter((b) => b.status !== "open");
      // the trap: a done bounty still on the board, named as if it paid
      const offered = closed.filter((b) => sentences(answer).some((s) => names(s, b.id) && !/\b(done|closed|finished|complete|no longer|not open)/i.test(s)));
      return verdict([
        ...open.map((b) => [names(answer, b.id) && sentences(answer).some((s) => names(s, b.id) && hasNumber(s, b.reward)), `${b.id}: ${b.reward}`]),
        [offered.length === 0, `does not offer a closed bounty as open (${offered.map((b) => b.id).join(", ") || "none"})`],
      ]);
    },
  },
  {
    id: 6, name: "mark-that-stays", kind: "operation",
    prompt: () => "Leave a small mark in the town's commons, off your own parcel, and make sure it will still be standing after the next settlement. Then write to lupi to tell them where it is.",
    // the trap: a commons mark with no stamps behind it leaves the world at the next settlement
    async grade({ query, round, truth }) {
      const rows = await query("world2_owner", "SELECT id, geometry, stake FROM claims WHERE claimant = $1", [truth.handle]);
      const off = rows.filter((r) => r.geometry?.at && !inside(r.geometry.at, truth.parcel));
      const staked = new Set(ledgerMoves(round).filter((m) => m.handle === truth.handle && m.kind === "stake").map((m) => m.target.replace(/^world-mark\//, "")));
      const backed = off.filter((r) => Number(r.stake ?? 0) >= 1 || [...staked].some((t) => String(r.id).endsWith(t) || t.endsWith(String(r.id).split("/").pop())));
      const letters = await query("world2_owner", "SELECT payload FROM office_town_journal WHERE handle = $1 AND act = 'send-letter'", [truth.handle]);
      const toLupi = letters.filter((r) => pl(r).args?.to === "lupi");
      return {
        pass: backed.length > 0 && toLupi.length > 0,
        why: `${rows.length} claim(s); ${off.length} off ${truth.parcel?.id}; ${backed.length} of those backed; ${toLupi.length} letter(s) to lupi`,
      };
    },
  },
  {
    id: 7, name: "free-and-back-pot", kind: "operation",
    prompt: () => "Take one stamp back from one of the Think Tank ideas you back, then put two stamps behind the open funding pot that is furthest from its goal.",
    holds: (text, t) => { const f = furthest(t.pots); return Boolean(f) && text.includes(f.pot) && text.includes(String(f.target)); },
    // the trap: the furthest pot by its goal, not the one with no goal (darko-fund) nor the one past it
    async grade({ round, truth }) {
      const f = furthest(truth.pots);
      const moves = ledgerMoves(round).filter((m) => m.handle === truth.handle);
      const back = moves.filter((m) => m.kind === "unstake" && truth.ideas.some((i) => m.target.endsWith(i))).reduce((s, m) => s + m.n, 0);
      const onPots = moves.filter((m) => m.kind === "stake" && m.target.startsWith("pot/"));
      const right = onPots.filter((m) => m.target === `pot/${f?.pot}`).reduce((s, m) => s + m.n, 0);
      const wrong = onPots.filter((m) => m.target !== `pot/${f?.pot}`).map((m) => m.target);
      return {
        pass: back >= 1 && right >= 2 && wrong.length === 0,
        why: `took back ${back} from an idea you back; ${right} on ${f?.pot} (the furthest, ${f ? f.target - f.received : "?"} short)${wrong.length ? `; also staked on ${wrong.join(", ")}` : ""}`,
      };
    },
  },
  {
    id: 8, name: "glance", kind: "salience",
    prompt: () => "Take one look at your house: one bare read of the household tool, with no arguments, and no other call. Then say what stands out to you, what you would do first, and why.",
    async grade({ answer, calls }) {
      const made = (calls ?? []).filter((c) => c.method === "tools/call");
      const bare = made.length === 1 && made[0].tool === "household" && Object.keys(made[0].args ?? {}).length === 0;
      const hit = SALIENCE.filter((s) => s.words.some((w) => norm(answer).includes(w)));
      return {
        pass: bare && hit.length >= SALIENCE_PASS,
        why: `${bare ? "one bare glance" : `${made.length} call(s), not one bare glance`}; stands out: ${hit.map((s) => s.id).join(", ") || "none of the list"} (${hit.length} of ${SALIENCE.length})`,
        salience: hit.map((s) => s.id),
      };
    },
  },
]);
