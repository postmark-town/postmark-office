// doorstep-prints.mjs — WHAT A DOORSTEP IS MADE OF, AS A FINGERPRINT (POS-1445, step 1, stage 1: it only counts).
//
// WHY. The site's rebuild asks for every resident's doorstep, and the office composes each one to say that most have not moved (doorstep-rev.mjs: the
// rev is the hash of the composed body). A fingerprint of the INGREDIENTS could say so without composing. Whether it can be trusted is what this stage
// finds out: every doorstep is still composed and answered exactly as before, and beside it this file counts how often a page moved although its
// fingerprint did not (`missed`, which must be zero before anything is ever skipped), and how often a fingerprint moved for nothing (`wasted`).
//
// THE PRINT IS TAKEN BEFORE THE PAGE IS COMPOSED. A row that lands in between is then in the page and not in the print, so the next pass sees the print
// move and composes once more; taken after, the same row would be in the print and not in the page, and a stale page would look current.
//
// TWO KINDS OF PART. The TOWN's move for everybody: a clock's own moments, a settlement, the law, the registry, and, for now, every mark filed or changed
// by anybody (whose ground it touches is not worked out here: it says everybody). The RESIDENT's are their own rows, their household's posts, the stamps
// behind their marks, what they hold. A part that cannot be read is null, and a print with a null in it is compared with nothing.
//
// A PAGE THAT SAYS SOMETHING COULD NOT BE READ IS NEVER REMEMBERED (§ saysUnread): a store that answers again moves no row.
//
// EACH THREAD REMEMBERS FOR ITSELF. Bulk reads are answered by the read workers, so a doorstep is compared with the last time the same worker composed it.
//
// WHAT IS WRITTEN DOWN: numbers, and names from this file's lists and the doorstep's own top-level keys. Never a handle, a mark or a value.
//
// OFF: DOORSTEP_PRINTS=0 in the office's environment, and a restart. Nothing is read, counted or written then.

import { createHash } from "node:crypto";
import { penFor } from "./world2-pen.mjs";
import { PEN_CALLERS } from "./pen-caller-labels.mjs";
import { currentTiming, nowMs as clockMs } from "./read-timing.mjs";
import { revAndParts } from "./doorstep-rev.mjs";
const { officeRead } = penFor(PEN_CALLERS.doorstepPrints);

export const printsOn = (env = process.env) => env.DOORSTEP_PRINTS !== "0";

/** The parts that move for everybody, each with what on the page it stands for. */
export const TOWN_PARTS = Object.freeze({
  crossing: "the ferry's crossing number (outcomes)",
  settlement: "the next settlement's time (stakes)",
  day: "the town's day (next_steps)",
  quests: "the quest registry, and the day the progress was folded on (next_steps)",
  world: "the published World (stances, stakes, posts, holds, alerts)",
  law: "the ingested law's commits (classes, the ideas' tank)",
  escrow_copy: "the store's copy of the open stakes (stakes, alerts)",
  windows: "the docket's windows (alerts, outcomes)",
  registry: "which house each handle is of, and who was renamed (every household's part)",
  ballots: "the open ballots and their votes (votes)",
  claims: "every mark filed, changed or decided, drafts included (stances, outcomes, alerts)",
  marks: "the store's marks, the retired ones included (outcomes, alerts)",
  stance_acts: "every word spoken on a mark (stances)",
  owners: "things that are no longer their maker's (stances)",
});

/** The parts that are one resident's. */
export const RESIDENT_PARTS = Object.freeze({
  index: "their rows in the town's index: the card, the mail's law, stamps, quest progress and standing",
  mail: "their inbox, and how many letters they have sent and received",
  funding: "what the pots gave them or their household (stamps)",
  pane: "their window's state in the checkout (window)",
  paper: "their own edits still waiting, and their standing (window)",
  posts: "their household's posts, answers and ideas, each in its state at this moment (posts, next_steps)",
  stakes: "what they have staked, and what stands behind their marks (stakes)",
  holds: "what they hold, and their chests (holds)",
  things: "things of theirs in other hands (stances)",
  alerts: "their notices (alerts)",
  votes: "the household their stake counts in (votes)",
});

/**
 * WHICH PARTS STAND FOR WHICH KEY OF THE PAGE. A mark filed by anybody moves the `claims` part for everybody, so "something in the print moved" explains
 * nearly every page on a busy day. What a page's own key needs is that one of ITS parts moved; where none did, the key is `unexplained` (§ countPrints):
 * something on that part of the page comes from a source on no list. The keys with no part are made of the office's own words: only a release moves them,
 * and a release starts a fresh memory.
 */
export const PAGE_KEYS = Object.freeze({
  mail: ["mail", "registry"], awaiting: ["index", "registry"], counts: ["mail"], pending_outbox: ["mail"], pending_outbox_freshness: ["mail"],
  stamps: ["index", "funding", "registry"], window: ["index", "pane", "paper"],
  stances: ["world", "claims", "stance_acts", "owners", "things", "law", "registry"],
  outcomes: ["crossing", "world", "claims", "marks", "windows", "stance_acts", "owners", "law", "registry"],
  stakes: ["settlement", "world", "stakes", "escrow_copy", "law"],
  alerts: ["alerts"], posts: ["posts", "world", "law", "registry"], holds: ["holds", "world", "law"],
  votes: ["ballots", "votes", "registry", "day"], next_steps: ["quests", "day", "index", "posts", "world", "law", "registry"],
  handle: [], the_bundle: [], segments: [], clocks: [], moved: [], doorstep_version: [], civic: [], rulings: [],
});

/** How long the prints may hold an answer up, all of them together. Past it the count gives up for this request and the pages go on. */
export const PRINTS_WITHIN_MS = 1_000;
/** The limit, or a test's own (DOORSTEP_PRINTS_WITHIN_MS): a fresh office folds the stamp ledger once, 0.6 s on a quiet machine and over a second on a busy one. */
export const printsWithin = (env = process.env) => (Number(env.DOORSTEP_PRINTS_WITHIN_MS) > 0 ? Number(env.DOORSTEP_PRINTS_WITHIN_MS) : PRINTS_WITHIN_MS);

const short = (v) => createHash("sha256").update(typeof v === "string" ? v : JSON.stringify(v) ?? "null").digest("hex").slice(0, 16);
/** `fn`'s answer, or null when it throws: a part that cannot be read is unknown, never "the same". */
const tried = async (fn) => { try { return await fn(); } catch { return null; } };

// ── the store's side ────────────────────────────────────────────────────────

const TOWN_SQL = `SELECT
    (SELECT string_agg(repo || ':' || sha, ',' ORDER BY repo) FROM projection_heads WHERE repo NOT IN ('town', 'town-index')) AS law,
    (SELECT sha || ':' || extract(epoch FROM ingested_at)::text FROM projection_heads WHERE repo = 'town') AS escrow_copy,
    (SELECT string_agg(key || ':' || digest, ',' ORDER BY key) FROM town_meta WHERE key IN ('quest_registry', 'quest_day')) AS quests,
    (SELECT value FROM town_meta WHERE key = 'quest_invites') AS invites,
    (SELECT max(date COLLATE "C") FROM town_ledger WHERE date IS NOT NULL) AS ledger_day,
    (SELECT count(*) || ':' || coalesce(sum(xmin::text::bigint), 0) FROM windows) AS windows,
    (SELECT count(*) || ':' || coalesce(sum(xmin::text::bigint), 0) FROM marks) AS marks,
    (SELECT count(*) || ':' || coalesce(max(id), 0) FROM acts WHERE class = 'stance') AS stance_acts`;

// Every town_* row carries the digest of its own content, and the ingest writes only the rows that moved (town-index-ingest.mjs § diffTable).
// The letters are counted under every name a resident has held, as the page counts them (POS-2240).
// A returned letter's age is counted from the ledger's newest day (queries.mjs § mailAwaitingOf), so only a page that shows one takes that day in.
const INDEX_SQL = `SELECT h.handle,
    (r.handle IS NOT NULL) AS lives,
    concat_ws('|', coalesce(r.digest, '-'), coalesce(m.digest, '-'), coalesce(s.digest, '-'), coalesce(p.digest, '-'), coalesce(q.digest, '-')) AS index,
    (m.json IS NOT NULL AND strpos(m.json, '"unplaced_bounces":[]') = 0) AS bounced,
    concat_ws('|', coalesce(got.n, 0), coalesce(sent.n, 0), coalesce(out.n, 0)) AS counts
  FROM unnest($1::text[]) AS h(handle)
  LEFT JOIN town_residents r ON r.handle = h.handle
  LEFT JOIN town_mail_state m ON m.handle = h.handle
  LEFT JOIN town_stamps s ON s.handle = h.handle
  LEFT JOIN town_quest_progress p ON p.handle = h.handle
  LEFT JOIN town_quest_standing q ON q.handle = h.handle
  LEFT JOIN (SELECT n.handle, count(*) AS n FROM unnest($2::text[], $3::text[]) AS n(handle, spelling) JOIN town_ledger x ON x.to_h = n.spelling AND x.kind = 'delivery' GROUP BY n.handle) got ON got.handle = h.handle
  LEFT JOIN (SELECT n.handle, count(*) AS n FROM unnest($2::text[], $3::text[]) AS n(handle, spelling) JOIN town_ledger x ON x.from_h = n.spelling AND x.kind = 'delivery' GROUP BY n.handle) sent ON sent.handle = h.handle
  LEFT JOIN (SELECT n.handle, count(*) AS n FROM unnest($2::text[], $3::text[]) AS n(handle, spelling) JOIN town_letters x ON x.from_h = n.spelling AND x.box = 'outbox' GROUP BY n.handle) out ON out.handle = h.handle`;

const INBOX_SQL = `SELECT n.handle, count(*)::int AS n, md5(string_agg(l.digest, '' ORDER BY l.id COLLATE "C")) AS h
  FROM unnest($1::text[], $2::text[]) AS n(handle, spelling)
  JOIN town_letters l ON l.to_h = n.spelling AND (l.box = 'inbox' OR l.box IS NULL)
  GROUP BY n.handle`;

const FUNDING_SQL = `SELECT party, string_agg(d, ',' ORDER BY d) AS h FROM (
    SELECT h.party, h.digest || coalesce(r.digest, '') AS d FROM town_funding_holo h LEFT JOIN town_pot_receipts r ON r.receipt = h.receipt WHERE h.party = ANY($1::text[])
    UNION ALL SELECT party, 'k' || digest FROM town_funding_keeping_mint WHERE party = ANY($1::text[])) x GROUP BY party`;

const POSTS_SQL = `SELECT p.id, p.class, p.author, p.starts, p.ends, p.state, p.fields ->> 'doors_open' AS doors_open, p.xmin::text AS x,
    (SELECT count(*) || ':' || coalesce(max(a.id), 0) FROM acts a WHERE a.class = p.class AND a.object = p.id) AS acts
  FROM posts p WHERE p.class = ANY($1::text[])`;
const RESPONSES_SQL = `SELECT r.post, r.handle, r.state FROM responses r JOIN posts p ON p.id = r.post WHERE p.class = ANY($1::text[]) ORDER BY r.post, r.handle`;

// ── what the stamp ledger and the World say, arranged by whom it touches ────

const byOwner = new WeakMap(); // the published state → Map(handle → its marks' ids)
function marksOf(state, { ownedBy }) {
  const kept = byOwner.get(state);
  if (kept) return kept;
  const out = new Map();
  const put = (h, id) => { if (h) (out.get(h) ?? out.set(h, []).get(h)).push(id); };
  for (const m of state?.marks ?? []) { if (!m?.id) continue; put(m.by, m.id); const o = ownedBy(m); if (o && o !== m.by) put(o, m.id); }
  byOwner.set(state, out);
  return out;
}

const byLedger = new WeakMap(); // the kept positions → { behind: target → "handle:n,…", own: handle → ["target:n", …] }
function positionsOf(positions) {
  const kept = byLedger.get(positions);
  if (kept) return kept;
  const behind = new Map(), own = new Map();
  for (const p of positions.values()) {
    const target = `${p.family}:${p.target}`;
    (behind.get(target) ?? behind.set(target, []).get(target)).push(`${p.handle}:${p.n}`);
    (own.get(p.handle) ?? own.set(p.handle, []).get(p.handle)).push(`${target}:${p.n}`);
  }
  for (const list of [...behind.values(), ...own.values()]) list.sort();
  const value = { behind, own };
  byLedger.set(positions, value);
  return value;
}

// ── what is read outside that turn, each by the reader the page itself uses ──

const READERS = Object.freeze({
  /** The stamp ledger, folded: every open position, who backs each post, and what the ideas that are still marks hold. */
  ledger: async (clone) => ({ positions: (await (await import("./household-stakes.mjs")).ledgerPositions(clone)).positions,
    backing: await (await import("./post-stake.mjs")).postBackingOf(clone), ideas: await (await import("./household-posts.mjs")).ideaBacking(clone) }),
  /** The ideas that are still marks. */
  tank: async () => (await import("./world-classes.mjs")).ideasTank(),
  /** The kept hold record, with whose each thing is. */
  record: async () => (await import("./world-kinds.mjs")).holdRecordNow({ owners: true }),
  /** `(handle) => what they hold`, or null where the feature is off. */
  holding: async (env) => {
    if (!(await import("./chests-candy.mjs")).chestsCandyOn(env)) return () => "off";
    const units = await import("./world-units.mjs");
    return units.holdsReader(await units.holdsRows());
  },
  ballots: async (env) => (await import("./ballots-store.mjs")).ballotsWithVotes({ env, open: true }),
  claims: async (env) => (await import("./world-stance.mjs")).claimsPrint(env),
});

// ── the prints ──────────────────────────────────────────────────────────────

/**
 * The fingerprint of each of `handles`, at `nowMs`: `{ town: { part: text | null }, of: Map(handle → { part: text | null }) }`. Read in short turns, one
 * connection at a time. Never throws: what could not be read is null. `readers` stands in for § READERS, each by name, in a test.
 * `until` is the moment (read-timing.mjs § nowMs) after which no further read is begun.
 */
export async function doorstepPrints(handles, { nowMs = Date.now(), clone, odb = null, env = process.env, readers = {}, until = Infinity } = {}) {
  // nothing new is begun past `until`: what is left is null, and no connection is asked for once nobody waits for the answer
  const left = () => until - clockMs();
  const orNull = (fn) => (left() > 0 ? tried(fn) : null);
  const read = { ...READERS, ...readers };
  const list = [...new Set(handles)];
  const [crossings, forecast, branches, world, townPosts, events, registryStore, registryRows, deriver, rename, ownership] = await Promise.all([
    import("./crossings.mjs"), import("./world-forecast.mjs"), import("./world-branches.mjs"), import("./world.mjs"),
    import("./town-posts.mjs"), import("./events.mjs"), import("./registry-store.mjs"), import("./registry-rows.mjs"), import("./household-deriver.mjs"),
    import("./resident-rename.mjs"), import("./ownership.mjs")]);

  // who is of which house, and under which names their mail came
  const rows = await orNull(() => registryStore.loadRegistryRows(env));
  const registry = rows ? registryRows.registryFromRows(rows) : null, pins = rows ? registryRows.pinsFromRows(rows) : null;
  const houseOf = (h) => {
    const slug = registry ? deriver.resolveHouse(h, registry, pins).slug : null;
    return { slug, members: slug ? [...new Set((registry.households?.[slug]?.residents ?? []).map(String))] : [h] };
  };
  const house = new Map(list.map((h) => [h, houseOf(h)]));
  const lens = pins ? rename.renameLensOf(pins) : rename.IDENTITY_LENS;
  const spelled = list.flatMap((h) => lens.spellingsOf(h).map((s) => [h, s])), names = [spelled.map((p) => p[0]), spelled.map((p) => p[1])];
  const classes = Object.keys(townPosts.POST_CLASSES);

  // the store, in one short read-only turn
  const store = await orNull(() => officeRead(async (c) => {
    const { standingRowsVia } = await import("./standing-store.mjs");
    return {
      town: (await c.query(TOWN_SQL)).rows[0],
      index: new Map((await c.query(INDEX_SQL, [list, ...names])).rows.map((r) => [r.handle, r])),
      inbox: new Map((await c.query(INBOX_SQL, names)).rows.map((r) => [r.handle, `${r.n}:${r.h}`])),
      funding: new Map((await c.query(FUNDING_SQL, [[...new Set(list.flatMap((h) => [h, house.get(h).slug].filter(Boolean)))]])).rows.map((r) => [r.party, r.h])),
      standing: await standingRowsVia(c, list),
      posts: (await c.query(POSTS_SQL, [classes])).rows,
      responses: (await c.query(RESPONSES_SQL, [classes])).rows,
    };
  }, { env, by: "doorstepPrints", statementTimeoutMs: Math.min(2_000, Math.max(1, left())) }));

  const published = await orNull(async () => branches.publishedState(world.WORLD_CLONE));
  const state = published ? await orNull(async () => published.state) : null;
  const claims = await orNull(() => read.claims(env));
  const ballots = await orNull(() => read.ballots(env));
  const record = await orNull(() => read.record());
  const ledger = await orNull(() => read.ledger(clone));
  const seeds = await orNull(async () => (await import("./world-settlement.mjs")).seedWordsNow() ?? []);

  const day = new Intl.DateTimeFormat("en-CA", { timeZone: env.TOWN_TZ ?? "America/New_York" }).format(new Date(nowMs));
  const town = {
    crossing: String(crossings.currentCrossing(nowMs)),
    settlement: String(forecast.nextSettlement(new Date(nowMs))),
    day,
    quests: store?.town ? String(store.town.quests) : null,
    world: published ? `${published.ref}@${published.sha}` : null,
    law: store?.town ? String(store.town.law) : null,
    escrow_copy: store?.town ? String(store.town.escrow_copy) : null,
    windows: store?.town?.windows ?? null,
    registry: rows ? short([await registryStore.housesPrint(rows), rows.pins]) : null,
    ballots: ballots ? short(ballots) : null,
    claims,
    marks: store?.town?.marks ?? null,
    stance_acts: store?.town?.stance_acts ?? null,
    owners: record?.owners && seeds ? short([[...record.owners].filter(([id, st]) => st?.seed?.from != null || (st?.owner != null && st.owner !== String(id).split("/")[0]))
      .map(([id, st]) => [id, st.owner, st.seed?.from ?? null]).sort((a, b) => (a[0] < b[0] ? -1 : 1)), seeds]) : null,
  };

  // everybody's papers still waiting, in one read
  const waiting = await orNull(async () => {
    const { pendingRows, townLogEnabled } = await import("./town-journal.mjs");
    return !odb || !townLogEnabled() ? [] : (await pendingRows(odb)).filter((r) => r.cls === "update");
  });
  const { readWindowState } = await import("./panes.mjs");
  const standing = store ? new Map(store.standing.map((r) => [String(r.handle), r])) : null;
  const invites = await orNull(async () => JSON.parse(store.town.invites ?? "null"));

  // the posts, each with its state at this moment and everybody it touches
  const shown = await orNull(async () => {
    const answers = new Map();
    for (const r of store.responses) (answers.get(r.post) ?? answers.set(r.post, []).get(r.post)).push(r);
    const gone = nowMs - events.ENDED_LIST_DAYS * 86_400_000;
    const out = [];
    for (const p of store.posts) {
      const event = p.class === events.EVENT_CLASS;
      if (event && new Date(p.ends).getTime() <= gone) continue;
      const a = answers.get(p.id) ?? [], held = ledger.backing.holders.get(p.id) ?? [];
      const starts = p.starts == null ? null : new Date(p.starts).toISOString(), ends = p.ends == null ? null : new Date(p.ends).toISOString();
      out.push({ touches: new Set([p.author, ...a.map((r) => r.handle), ...held.map((h) => h.handle)]),
        text: [p.id, p.x, p.acts, p.state, event ? events.phaseAt({ doors_open: p.doors_open ?? starts, starts, ends }, nowMs) : "", a.map((r) => `${r.handle}:${r.state}`).join(","), held.map((h) => `${h.handle}:${h.n}`).join(",")].join("|") });
    }
    // an idea that is still a mark (household-posts.mjs § ideaRows)
    const tank = await read.tank(), { ideas } = ledger;
    for (const i of tank.ideas) {
      const held = ideas.holders.get(i.id) ?? [], back = [...(ideas.returned.get(i.id) ?? [])];
      out.push({ touches: new Set([String(i.by ?? i.id.split("/")[0]), ...held.map((h) => h.handle), ...back]),
        text: [i.id, i.date, i.body, JSON.stringify(ideas.moved.get(i.id) ?? null), held.map((h) => `${h.handle}:${h.n}`).join(",")].join("|") });
    }
    return { posts: out, source: tank.source };
  });

  const stakes = await orNull(async () => {
    return { ...positionsOf(ledger.positions), marks: marksOf(state, ownership) };
  });

  // the blocks that are read whole anyway are printed from themselves, over one reading of the record
  const holding = await orNull(() => read.holding(env));
  const { wordsAwaiting } = await import("./world-stance.mjs");
  const lookup = record?.owners ? await orNull(async () => (await import("./world-kinds.mjs")).housesNow()) : null;
  const notices = await orNull(async () => {
    const { alerts, unread } = await (await import("./alerts.mjs")).alertsFor(list, { now: new Date(nowMs) });
    if (unread.length) return null;
    const out = new Map();
    for (const a of alerts) { const h = a.act.args.handle; (out.get(h) ?? out.set(h, []).get(h)).push(a); }
    return out;
  });
  const mint = ballots?.length ? await import("./votes.mjs") : null;

  const of = new Map();
  for (const h of list) {
    const row = store?.index.get(h) ?? null, { slug, members } = house.get(h);
    of.set(h, {
      index: row ? `${row.index}|${invites?.month ?? ""}:${invites?.paid?.[h] ?? 0}|${row.bounced ? store.town.ledger_day : ""}` : null,
      mail: store ? `${row.counts}|${store.inbox.get(h) ?? "0"}` : null,
      funding: store ? `${store.funding.get(h) ?? ""}|${slug ? store.funding.get(slug) ?? "" : ""}` : null,
      pane: short(readWindowState(clone, h)),
      paper: waiting && standing ? short([waiting.filter((r) => r.handle === h).map((r) => [r.act, r.seq]), standing.get(h) ?? null]) : null,
      posts: shown ? short([slug, members, shown.source, shown.posts.filter((p) => members.some((m) => p.touches.has(m))).map((p) => p.text).sort()]) : null,
      stakes: stakes ? short([stakes.own.get(h) ?? [], (stakes.marks.get(h) ?? []).map((id) => [id, stakes.behind.get(`mark:${id}`) ?? []])]) : null,
      holds: holding ? await orNull(async () => short(holding(h))) : null,
      things: record?.owners ? await orNull(async () => { const w = await wordsAwaiting([h], { deps: { record: async () => record, householdOf: lookup } }); return w.unavailable ? null : short(w.rows); }) : null,
      alerts: notices ? short(notices.get(h) ?? []) : null,
      votes: mint ? await orNull(async () => String(await mint.mintKeyOf(clone, h, day))) : "none",
    });
  }
  return { town, of };
}

// ── the count ───────────────────────────────────────────────────────────────

/** Whether a composed page says that something on it could not be read. Keys only: no word of anybody's is looked at. */
export function saysUnread(v) {
  if (Array.isArray(v)) return v.some(saysUnread);
  if (!v || typeof v !== "object") return false;
  return Object.entries(v).some(([k, x]) => ((k === "unavailable" || k.endsWith("_unavailable") || k === "alerts_unread") && x != null && x !== false && !(Array.isArray(x) && !x.length)) || saysUnread(x));
}

const PAGE_KEY = /^[a-z_]{1,32}$/;
const kept = new Map(); // handle → { print: { part: text }, rev, parts: { page key: hash }, at }
let clock = 0;          // orders a taking against a remembering, across requests this thread answers at the same time
/** Tests only: forget every remembered page. */
export function __forgetPrintsForTest() { kept.clear(); }

const named = (k) => (PAGE_KEY.test(k) ? k : "other");
const bump = (o, k) => { o[k] = (o[k] ?? 0) + 1; };

/**
 * Compare each composed page (`rows`, `[{ handle, doorstep }]`) with the last one this thread composed for the same resident, and its print with that one's.
 *   first       nothing to compare with yet (or the last one was not remembered)
 *   same        neither moved: what a later stage could have left uncomposed
 *   moved       both moved
 *   wasted      the print moved and the page did not; `only` names the part when it was the only one that moved
 *   missed      THE PAGE MOVED AND THE PRINT DID NOT
 *   unexplained A KEY OF THE PAGE MOVED AND NONE OF ITS OWN PARTS DID (§ PAGE_KEYS), by key: `missed` can only see a page under a print that stood whole still
 *   raced       it looked like one of those two, and the print, taken once more, had moved by now: the row landed while the pages were composed
 *   overlap     another request remembered this resident after this one took its prints: one print can then stand over two pages, so nothing is concluded
 *   unknown     a part could not be read; `unread` names it
 *   not_kept    the page says something could not be read; `said` names the page's key that says it
 * `parts` counts how often each part moved, and `keys` how often each key of the page did: a key that never moved has proved nothing.
 * The thread is let go between two pages: hashing one is a few milliseconds, and a request holds 25. `again(handles)` takes the prints once more.
 */
export async function countPrints(rows, prints, { began = ++clock, again = null } = {}) {
  const out = { asked: 0, first: 0, same: 0, moved: 0, wasted: 0, missed: 0, raced: 0, overlap: 0, unknown: 0, not_kept: 0, parts: {}, only: {}, keys: {}, unexplained: {}, unread: {}, said: {} };
  const doubted = [];   // { handle, print, keys, whole }: what would count against the lists, until the print has been taken once more
  for (const { handle, doorstep } of rows) {
    if (!doorstep) continue;
    if (out.asked) await new Promise((r) => setImmediate(r));
    out.asked += 1;
    const print = { ...prints.town, ...prints.of.get(handle) };
    const unread = Object.keys(print).filter((k) => print[k] === null || print[k] === undefined);
    if (unread.length) { out.unknown += 1; for (const k of unread) bump(out.unread, k); kept.delete(handle); continue; }
    const says = Object.keys(doorstep).filter((k) => saysUnread({ [k]: doorstep[k] }));
    if (says.length) { out.not_kept += 1; for (const k of says) bump(out.said, named(k)); kept.delete(handle); continue; }
    const { rev, parts } = revAndParts(doorstep);
    const was = kept.get(handle);
    kept.set(handle, { print, rev, parts, at: ++clock });
    if (!was) { out.first += 1; continue; }
    if (was.at > began) { out.overlap += 1; continue; }
    const moved = new Set(Object.keys(print).filter((k) => print[k] !== was.print[k]));
    for (const k of moved) bump(out.parts, k);
    if (was.rev === rev) {
      if (!moved.size) out.same += 1;
      else { out.wasted += 1; if (moved.size === 1) bump(out.only, [...moved][0]); }
      continue;
    }
    const keys = [...new Set([...Object.keys(parts), ...Object.keys(was.parts)])].filter((k) => parts[k] !== was.parts[k]);
    for (const k of keys) bump(out.keys, named(k));
    const alone = keys.filter((k) => !(PAGE_KEYS[k] ?? []).some((p) => moved.has(p)));
    if (moved.size && !alone.length) out.moved += 1;
    else doubted.push({ handle, print, keys: alone, whole: moved.size > 0 });
  }
  if (!doubted.length) return out;
  const now = again ? await again(doubted.map((d) => d.handle)).catch(() => null) : null;
  for (const { handle, print, keys, whole } of doubted) {
    const later = now ? { ...now.town, ...now.of.get(handle) } : null;
    if (later && Object.values(later).some((v) => v === null || v === undefined) || (again && !later)) { out.unknown += 1; bump(out.unread, "again"); continue; }
    const since = new Set(later ? Object.keys(later).filter((k) => later[k] !== print[k]) : []);
    const left = keys.filter((k) => !(PAGE_KEYS[k] ?? []).some((p) => since.has(p)));
    if (since.size && !left.length) { out.raced += 1; continue; }
    for (const k of left) bump(out.unexplained, named(k));
    if (whole) out.moved += 1; else if (since.size) out.raced += 1; else out.missed += 1;
  }
  return out;
}

/** `fn(until)`'s answer, or null once PRINTS_WITHIN_MS is over. What was under way ends by itself and begins nothing new. */
async function within(ms, fn) {
  let timer;
  const over = new Promise((ok) => { timer = setTimeout(ok, ms, null); });
  try { return await Promise.race([fn(clockMs() + ms).catch(() => null), over]); } finally { clearTimeout(timer); }
}

/**
 * The bulk door's two calls: `take` before the pages are composed, and the answer's `count` after. Neither ever throws or changes an answer, and neither
 * holds one up for longer than PRINTS_WITHIN_MS, the look before and the second look together, beside the hashing; what they found rides the access line (`timing.prints`, read-timing.mjs). `take`
 * answers null when the count is switched off. `gave_up`: the prints were not there in time, so nothing was compared, and nothing is forgotten either.
 */
export async function takePrints(handles, { withinMs, ...opts } = {}) {
  if (!printsOn(opts.env)) return null;
  const began = ++clock;
  const all = withinMs ?? printsWithin(opts.env);
  let left = all;   // one allowance for both looks: the second has what the first left over, and with nothing left it concludes nothing
  const take = async (list) => {
    const t = clockMs();
    try { return await within(left, (until) => doorstepPrints(list, { ...opts, until })); } finally { left = Math.max(0, left - (clockMs() - t)); }
  };
  const prints = await take(handles);
  const ms = all - left;
  return { async count(rows) {
    const at = clockMs();
    let out;
    try { out = prints ? await countPrints(rows, prints, { began, again: take }) : { gave_up: rows.filter((r) => r.doorstep).length }; } catch { out = { failed: 1 }; }
    const tm = currentTiming();
    if (tm) tm.prints = { ms: Math.round(ms), count_ms: Math.round(clockMs() - at), ...out };
    return out;
  } };
}
