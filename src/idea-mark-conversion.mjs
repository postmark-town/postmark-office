// idea-mark-conversion.mjs — THE THINK TANK'S IDEA MARKS BECOME THEIR AUTHORS' IDEA POSTS (POS-854).
//
// Darko, 2026-11-16 22:44 EST: "Oh, yeah, no consent chase. And the idea, stakes carry over, exactly,
// like you said." Each standing resident idea mark becomes its author's own idea post, keeping where it came
// from (the mark's id, date, body and author); the author is told; and the escrow on the mark moves to the
// post with each staker's position intact. The mark's withdrawal is the world half's (Bevel's, at a crossing).
//
// This file is the PLAN and the STEPS, pure over what they are handed; the operator tool
// (tools/convert-idea-marks.mjs) is what reads the world and the ledger and what runs them.
//
// ── WHAT IT NEVER DOES ──────────────────────────────────────────────────────
//   · it does not withdraw a mark, edit the world or touch a class node (the world half);
//   · it does not write as the author: the post is put up by the town's hand (the `for` path's own shape:
//     the author is the actor, and the act's payload names `hand`), so it is no fresh creative act of theirs;
//   · it does not mint, burn or lose a stamp: the carry is `world-unstake` + `post-stake` pairs, planned and
//     proved conservative before one line is signed (post-stake-engine.mjs § planCarry);
//   · it does not send the notice. It drafts it.
//
// ── ONE ID, MINTED ONCE ─────────────────────────────────────────────────────
// A post's id is minted by the pen's own rule, the same function for the plan and the step (ideas.mjs § ideaIdFromTitle: `<author>/<slug>`
// from the title, `-2`, `-3` while held, never one a mark holds), over the same ids (idea-store.mjs § heldIdeaIds), never the mark's id (the mark stands until the world half
// withdraws it, and a stake is keyed by id). The plan names the id; the step REFUSES to create any other, and
// a rerun finds the post by its provenance (`fields.origin.mark`), never by minting again.

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

import { slugFromTitle, TITLE_MAX } from "./events.mjs";
import { BODY_MAX, ideaIdFromTitle, judgeIdeaText } from "./ideas.mjs";
import { judgeHandleField } from "./bugs.mjs";
import { planCarry, CONVERSION_VIA } from "./post-stake-engine.mjs";

export const SOURCE_NOTE = "marks standing at the world clone's ref: every WORLD/marks/**/mark.md whose frontmatter says `class: idea` and kind sited or predicated (the class mark `the-town/idea` declares the class and is not an idea)";

/** Which provenance the post carries: the mark it was, as it stood. `date` is the mark's own, never the conversion's. */
export const originOf = (m) => ({
  mark: m.mark, kind: m.kind, date: m.date ?? null, author: m.by,
  ...(m.of ? { of: m.of } : {}),
  ...(m.at ? { at: m.at } : {}), ...(m.extent ? { extent: m.extent } : {}),   // where a sited idea stood
  body_sha256: createHash("sha256").update(m.body, "utf8").digest("hex"),
});

const git = (clone, ...a) => execFileSync("git", ["-C", clone, ...a], { encoding: "utf8", maxBuffer: 1 << 28 });

/** The frontmatter of a mark file, as the flat `key: value` lines its keys are; `body` is what follows the fence. */
export function parseMarkFile(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(String(text));
  if (!m) return null;
  const get = (k) => (new RegExp(`^${k}:[ \\t]*(.*)$`, "m").exec(m[1])?.[1] ?? "").trim();
  const pair = (k, a, b) => { const x = new RegExp(`^${k}:[ \\t]*\\{[ \\t]*${a}:[ \\t]*(-?\\d+(?:\\.\\d+)?)[ \\t]*,[ \\t]*${b}:[ \\t]*(-?\\d+(?:\\.\\d+)?)[ \\t]*\\}`, "m").exec(m[1]); return x ? [Number(x[1]), Number(x[2])] : null; };
  const at = pair("at", "x", "y"), extent = pair("extent", "w", "h");
  return { class: get("class"), kind: get("kind"), by: get("by"), date: get("date"), body: m[2].replace(/^\s+|\s+$/g, ""),
    ...(at ? { at: { x: at[0], y: at[1] } } : {}), ...(extent ? { extent: { w: extent[0], h: extent[1] } } : {}) };
}

/**
 * Every standing idea mark at `ref` of a world clone, read through git so the clone's checkout (sparse, and
 * whatever branch it sits on) is not consulted: `[{ mark, by, kind, date, body, of?, path }]`, ordered by
 * path. The mark's id is `<by>/<its own slug>`, the id a stake on it is keyed by. The class mark is left out.
 * Writes nothing.
 */
export function readIdeaMarks({ worldClone, ref = "HEAD" }) {
  const listed = git(worldClone, "grep", "-l", "-E", "^class:[ \\t]*idea[ \\t]*$", ref, "--", "WORLD/marks").split("\n").filter(Boolean);
  const out = [];
  for (const line of listed.sort()) {
    const path = line.slice(line.indexOf(":") + 1);
    const f = parseMarkFile(git(worldClone, "show", `${ref}:${path}`));
    if (!f || f.class !== "idea" || (f.kind !== "sited" && f.kind !== "predicated")) continue;   // the class mark is kind: class
    const dirs = path.split("/").slice(2, -1);   // WORLD/marks/<dirs…>/mark.md
    const slug = dirs.at(-1);
    // A predicated idea is an idea ABOUT the mark it stands under: that parent's id is its own author and folder
    // (`<by of the parent's mark.md>/<the parent's folder>`), read from the parent's file. A parent this read cannot
    // find is named by its path, said so, never guessed.
    let of = null;
    if (f.kind === "predicated") {
      const parentDirs = dirs.slice(0, -1);
      const shown = spawnSync("git", ["-C", worldClone, "show", `${ref}:WORLD/marks/${parentDirs.join("/")}/mark.md`], { encoding: "utf8", maxBuffer: 1 << 24 });
      const parent = shown.status === 0 ? parseMarkFile(shown.stdout) : null;
      of = parent?.by ? `${parent.by}/${parentDirs.at(-1)}` : `path:${parentDirs.join("/")}`;
    }
    out.push({ mark: `${f.by}/${slug}`, by: f.by, kind: f.kind, date: f.date || null, body: f.body, path, ...(of ? { of } : {}),
      ...(f.at ? { at: f.at } : {}), ...(f.extent ? { extent: f.extent } : {}) });
  }
  return out;
}

// ── THE CHOSEN LIST (POS-1899) ──────────────────────────────────────────────
// More than half of the standing idea marks are thoughts that wish for nothing, and Darko's rulings on POS-854 carry only the ideas. So the
// run is handed the ids to carry, and every other mark stays exactly as it stands, its stakes with it.

/** The ids a list file names, in its order: one to a line; a blank line, and anything from a `#` on, is left out. PURE. */
export const parseMarkList = (text) => String(text).replace(/^\uFEFF/, "").split(/\r?\n/).map((l) => l.replace(/#.*$/, "").trim()).filter(Boolean);

/** `(id) → every mark that answers to it at `ref`, whatever its class`: an id is a mark's author and its last folder, so two folders can hold one. */
export function marksNamed({ worldClone, ref = "HEAD" }) {
  let paths = null;
  return (id) => {
    paths ??= git(worldClone, "-c", "core.quotePath=false", "ls-tree", "-r", "--name-only", ref, "--", "WORLD/marks").split("\n");
    const i = id.indexOf("/");
    const [by, slug] = [id.slice(0, i), id.slice(i + 1)];
    return paths.filter((p) => p.endsWith(`/${slug}/mark.md`)).map((p) => parseMarkFile(git(worldClone, "show", `${ref}:${p}`))).filter((f) => f?.by === by);
  };
}

/**
 * The marks the list names, in the reader's order (so the list's own order changes nothing), and every id on it that is refused, by name:
 * written twice, already carried, its post finished, two marks under one id (whatever their class: the stakes are kept by id, so nobody
 * could say whose they are), not an idea mark, or no mark at all. PURE over what it is handed. One refusal stops the whole run
 * (tools/convert-idea-marks.mjs), before anything is written.
 *
 * ALREADY CARRIED is a mark whose post exists and that holds no stamps. A post whose mark still holds some is a run that stopped between
 * making the posts and moving the stamps: it is let through, and the run finishes it onto the post that exists. Unless that post is
 * FINISHED since (`finished`: mark id → the post's state): a finished idea takes no stake at the door (post-stake.mjs), and none here.
 */
export function chooseMarks({ list, marks, posts = new Map(), finished = new Map(), staked = new Set(), named = () => [] }) {
  const byId = new Map();
  for (const m of marks) byId.set(m.mark, [...(byId.get(m.mark) ?? []), m]);
  const refused = [];
  const wanted = new Set(), good = new Set();
  for (const id of list) {
    const why = (reason) => refused.push({ mark: id, reason });
    if (wanted.has(id)) { why("it is on the list twice"); continue; }
    wanted.add(id);
    if (posts.has(id) && !staked.has(id)) { why(`it is already carried: it is the post ${posts.get(id)}, and no stamp is left on the mark`); continue; }
    if (finished.has(id)) { why(`its post ${posts.get(id)} is finished (${finished.get(id)}), and a finished idea takes no stake: the stamps on the mark are their stakers' to take back`); continue; }
    const found = byId.get(id) ?? [];
    const all = named(id);
    if (Math.max(found.length, all.length) > 1) { why("two marks answer to this id, so neither the list nor the stakes say which"); continue; }
    if (found.length) { good.add(id); continue; }
    const [other] = all;
    why(other ? `it is not an idea mark (its kind is ${other.kind || "unsaid"}, its class ${other.class || "unsaid"})` : "no mark stands under this id");
  }
  return { chosen: marks.filter((m) => good.has(m.mark)), refused };
}

/**
 * The title an idea mark's post takes: the body's first clause (up to the first `: ; — . ! ?`, the record's own
 * convention for a claim's value, world.mjs § firstClauseOf) when it fits a title, else the body cut at a word
 * and ended with "…". It is never the slug and never the author's words rewritten: the body stands whole beside it.
 * One line, at most TITLE_MAX characters. Empty only when the body is.
 */
export function titleFor(m) {
  const text = String(m.body ?? "").replace(/\s+/g, " ").trim();
  const cut = text.search(/[:;—.!?]/);
  const clause = (cut === -1 ? text : text.slice(0, cut)).trim();
  if (clause && clause.length <= TITLE_MAX) return clause;
  const room = text.slice(0, TITLE_MAX - 1);
  const at = room.lastIndexOf(" ");
  return `${(at > TITLE_MAX / 2 ? room.slice(0, at) : room).trimEnd()}…`;
}

/**
 * THE PLAN. Inputs, all read by the caller and none written here:
 *   marks      readIdeaMarks' rows
 *   posts      Map of an existing post's origin.mark → its id (a rerun finds its own posts), and
 *   heldIds    every id a post or a mark holds in the store (the id mint refuses these)
 *   M          the office's pinned town grammar (stamp-mint); entries the ledger's entries
 *   isMeep     (handle, date) → bool: a meep's idea is the town's own and is not converted here
 *   roll       the residents' roll, a Set of handles: an author it does not hold gets no post (null: not judged here)
 * Returns `{ items, totals, proof, notices, problems }`. `items[i].state` is "new" (no post yet), "posted" (its
 * post exists) and, per ledger position, what remains to carry. A mark that cannot be represented losslessly
 * (a body over the limit, no title, an id that will not mint), or that the post's own step would refuse (POS-2138: its
 * author, its title and its text are judged here by that step's own judges), is a `problems` row and is NOT planned.
 * The tool stops on any such row before it writes.
 */
export function planConversion({ marks, posts = new Map(), heldIds = new Set(), M, entries, date, isMeep = () => false, roll = null }) {
  const positions = M.foldWorldMarkPositions(entries);
  const held = new Set(heldIds);
  const problems = [];
  const items = [];
  const seen = new Set();
  for (const m of marks) {
    const why = (reason) => problems.push({ mark: m.mark, by: m.by, reason });
    if (seen.has(m.mark)) { why(`two idea marks answer to ${m.mark}`); continue; }
    seen.add(m.mark);
    if (!m.by) { why("the mark names no author"); continue; }
    if (isMeep(m.by, date)) { why(`${m.by} is a meep: a meep's idea is not a resident's own work, and the town settles it by hand`); continue; }
    if (!m.body) { why("the mark has no body"); continue; }
    if (m.body.length > BODY_MAX) { why(`the body is ${m.body.length} characters and a post's is at most ${BODY_MAX}: not cut, not summarised`); continue; }
    const title = titleFor(m);
    if (!title) { why("no title can be drawn from the body"); continue; }
    try { if (roll) judgeHandleField("author", m.by, roll); judgeIdeaText({ title, body: m.body }); }   // idea-store.mjs § convertMarkToIdeaPost asks both again
    catch (e) { if (!e?.defect) throw e; why(e.defect); continue; }   // a refusal is named; a fault is no verdict on the mark, and stops the run as itself
    let post = posts.get(m.mark) ?? null;
    const existing = post != null;
    // A title with no letters or digits in the town's alphabet (a Chinese body, say) mints no slug: the id then
    // takes the mark's OWN slug as its base (an explicit override, named on the item as `id_base`), and `-2` where
    // that id is taken, which the mark itself holds until the world half withdraws it. The title and body stay the author's words.
    const ownSlug = m.mark.split("/")[1];
    const idBase = slugFromTitle(title) ? null : ownSlug;
    if (!post) {
      try { post = ideaIdFromTitle(m.by, title, held, idBase); }
      catch (e) { if (!e?.defect) throw e; why(e.defect); continue; }
      if (post === m.mark) { why("its post would take the mark's own id, because the store does not hold this mark"); continue; }
      held.add(post);
    }
    const stakes = [];
    for (const [k, n] of positions) {
      const i = k.lastIndexOf("|");
      if (k.slice(0, i) === m.mark) stakes.push({ handle: k.slice(i + 1), n });
    }
    stakes.sort((a, b) => a.handle.localeCompare(b.handle));
    // Where it stood rides the post's own place: a sited idea's `at`, a predicated idea's mark (when the parent is a mark id, not a path).
    const place = m.at ? { x: m.at.x, y: m.at.y } : (m.of && !m.of.startsWith("path:") ? { mark: m.of } : null);
    items.push({ mark: m.mark, by: m.by, kind: m.kind, date: m.date, ...(m.of ? { of: m.of } : {}), title, body: m.body, post,
      ...(idBase ? { id_base: idBase } : {}), ...(place ? { place } : {}),
      state: existing ? "posted" : "new", origin: originOf(m), stakes });
  }
  // the carry is planned over every item that still has a stake on its mark, as one conservative whole
  const carryItems = items.filter((i) => i.stakes.length).map((i) => ({ mark: i.mark, post: i.post }));
  let carry = { lines: [], moves: [], proof: null };
  if (carryItems.length) {
    try { carry = planCarry(M, entries, carryItems, { date, via: CONVERSION_VIA }); }
    catch (e) { problems.push({ mark: null, by: null, reason: `the carry is refused: ${e.defect ?? "it could not be planned"} (${e.hint ?? ""})` }); }
  }
  const totals = {
    marks_read: marks.length,
    read_sited: marks.filter((m) => m.kind === "sited").length,
    read_predicated: marks.filter((m) => m.kind === "predicated").length,
    planned: items.length,
    already_posted: items.filter((i) => i.state === "posted").length,
    to_create: items.filter((i) => i.state === "new").length,
    unplanned: problems.length,
    marks_with_stakes: carryItems.length,
    stake_positions: carry.moves.length,
    stamps_carried: carry.moves.reduce((a, m) => a + m.n, 0),
    authors: new Set(items.map((i) => i.by)).size,
  };
  return { items, totals, proof: carry.proof, lines: carry.lines, notices: draftNotices(items), problems };
}

/** One notice per author, drafted and never sent: what became of their ideas, and that their stamps went with them. */
export function draftNotices(items) {
  const by = new Map();
  for (const i of items) by.set(i.by, [...(by.get(i.by) ?? []), i]);
  return [...by].sort(([a], [b]) => a.localeCompare(b)).map(([to, mine]) => {
    const lines = mine.map((i) => {
      const staked = i.stakes.reduce((a, s) => a + s.n, 0);
      return `- "${i.title}" (it stood as ${i.mark}${i.date ? `, put up ${String(i.date).slice(0, 10)}` : ""}) is now your idea post ${i.post}.${i.place ? " Where it stood is kept on the post." : ""}${staked ? ` The ✦${staked} staked behind it moved with it, each staker's part as it was.` : ""}`;
    });
    return { to, subject: mine.length === 1 ? "Your idea is now a post" : `Your ${mine.length} ideas are now posts`,
      body: [`The Think Tank's ideas are posts now, and an idea you put up as a mark is carried across to your own post, with where it came from kept on it (its mark id, its date, your words as you wrote them).`, "", ...lines, "",
        `Nothing is asked of you. The post is yours as the mark was: you may amend it, and anyone may stake it, sign up to build a part, or follow it. Its stamps are in the ledger as before.`].join("\n") };
  });
}

/** A stable digest of what a reviewer read: the apply refuses unless it recomputes the same one. */
export function manifestSha(plan, { ledgerHead = null, ref = null } = {}) {
  const core = { ledgerHead, ref, items: plan.items.map(({ mark, by, kind, date, of, title, post, stakes, origin, place, id_base }) => ({ mark, by, kind, date, of: of ?? null, title, post, stakes, place: place ?? null, id_base: id_base ?? null, body_sha256: origin.body_sha256 })), problems: plan.problems };
  return createHash("sha256").update(JSON.stringify(core), "utf8").digest("hex");
}
