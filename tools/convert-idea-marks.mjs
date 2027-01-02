#!/usr/bin/env node
// convert-idea-marks.mjs — the Think Tank's idea marks become their authors' idea posts (POS-854). Run by an operator, on a chosen list.
//
//   node tools/convert-idea-marks.mjs --town <town-clone> --world <world-clone> --marks <list> [--ref <ref>] [--date YYYY-MM-DD]
//        [--out <file>]                                                the DRY RUN: writes nothing, needs no key; ends with
//                                                                      the manifest's digest and the one command that applies it
//   node tools/convert-idea-marks.mjs --town <town-clone> --world <world-clone> --marks <list> --ref <ref> --date YYYY-MM-DD
//        --apply --key <pem> --expect <digest> --receipt <file>
//
// THE LIST (POS-1899): --marks names a file with one mark id (`<by>/<slug>`) to a line; blank lines, and anything from a `#` on, are left
// out. Only those marks are carried; every other one stays as it stands, its stakes with it. Without a list the run is refused: there is no
// "all". An id that is no mark, no idea mark, already carried or there twice is refused by name, and then nothing is written at all.
//
//   env: WORLD2_PG_URL (or PG*) = the office's own store, which both runs read; TOWN_PUSH=1 makes the apply pull the
//   clone first and pushes what lands; STAMP_LINES=store records the landed lines in the store.
//
// Darko, 2026-11-16 22:44 EST: "Oh, yeah, no consent chase. And the idea, stakes carry over, exactly, like you said."
//
// WHAT IT DOES, in the order it does it (src/idea-mark-conversion.mjs holds the plan and the steps):
//   1. reads the standing idea marks from the world clone at --ref, through git (no checkout, nothing written), and keeps those on the list;
//   2. plans one post per mark: its title and id (the pen's own mint, never the mark's id), its provenance (the mark's
//      id, kind, date, author, the body's digest), and every stake standing on the mark, read from the stamp ledger;
//   3. PROVES THE CARRY CONSERVATIVE before one line is signed: for each staker one `world-unstake` out of the mark and
//      one `post-stake` into the post, the same n; every handle's liquid stamps and the whole of what is staked are
//      equal before and after, and both are printed. A plan that is not conservative is not printed as a plan;
//   4. drafts, for each author, the notice that tells them (and never sends it).
// The APPLY, under the town lock, runs steps 1 to 3 again and refuses unless the digest equals the reviewed one. Then it signs every stake's
// pair in ONE append, has the town's stamp-verify pass it, and puts the ledger back; creates each post (one act and one row, put up by the
// town's hand with the author as the actor, idempotent by the mark id on the row); writes the very bytes that passed, lands the commit, and
// writes the receipt.
//
// WHAT CAN BE KNOWN IS ASKED FIRST (POS-2138). The conversion can't be undone, so nothing it could have known stops it halfway. THE DRY RUN
// AND THE APPLY GO THROUGH ONE CHECK, whole, before the first write: every mark on the list (its class, its author on the roll, its title,
// text and id by the post step's own rules and the store's own ids), the carry's plan, and the ledger by the town's verifier. One failure,
// each named, and nothing is written. The apply then asks what only it is handed: the key (by signing, and verifying the ledger with the
// carry on it), the receipt's folder, and the switch, which the dry run says is still to be thrown. What is left can only be found by doing
// it: the store or the town's remote failing while the run writes. A run stopped by those is finished by the next.
//
// A STAKE PUT ON A MARK AFTER IT WAS CARRIED is named at the end of every run (LEFT). It moves only when its mark is on the list again, and
// never onto a finished post: then the mark is refused by name, and the stake stays on it for its staker to take back.
//
// WHAT IT NEVER DOES: withdraw a mark or touch the world (the world half does that at a crossing, naming the post),
// send a notice, mint or burn a stamp, or run from the tick (it refuses while OFFICE_KEEP is set, the keeper's own mark).
// A listed mark it cannot carry whole (a body over the post limit, a meep's, an author the roll does not hold) stops the run by name; it
// stays standing for a person to resolve, and the list goes on without it.

import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { importTownTool, townToolArgv } from "../src/town-tool.mjs";
import { readIdeaMarks, parseMarkList, marksNamed, chooseMarks, planConversion, manifestSha, SOURCE_NOTE } from "../src/idea-mark-conversion.mjs";
import { ledgerEntriesOf, carryApply, CONVERSION_VIA } from "../src/post-stake-engine.mjs";
import { IDEA_CLASS, IDEA_FINISHED, ideaPostsOn } from "../src/ideas.mjs";
import { townDate } from "./bug-stage-plan.mjs";
import { PEN_CALLERS } from "../src/pen-caller-labels.mjs"; // this tool's fixed pen caller name (POS-1697)

const LEDGER_REL = join("WHITE_PAGES", "stamp-ledger.md");
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const arg = (name, argv) => { const i = argv.indexOf(name); return i === -1 ? null : argv[i + 1]; };
const git = (repo, ...a) => spawnSync("git", ["-C", repo, ...a], { encoding: "utf8", maxBuffer: 1 << 28 });

/**
 * Is this run the keeping tick rather than an operator's? The reason in words, or null.
 *
 * THE TICK IS JUDGED BY ITS OWN MARK, NOT BY systemd'S (POS-1674). deploy/office-keep.sh exports OFFICE_KEEP=1 before any work, and
 * that is what says "this is the tick". INVOCATION_ID is not: systemd sets it on EVERY unit, the operator's own transient one included
 * (DEPLOY.md's `sudo systemd-run --uid=meepo -p EnvironmentFile=/etc/postmark-office.env … --pipe --wait`, the one route that hands an
 * operator tool the store without a hand touching the secret), so refusing on it refused the only way the apply could reach the store.
 * The id is left as systemd set it. Being allowed here is no permission past anything else: the apply still needs its key, the
 * reviewed digest, the store read, a receipt that does not exist yet, and the town lock (§ cli).
 */
export function scheduled(env) {
  if (env.OFFICE_KEEP) return "OFFICE_KEEP is set, so this is the keeping tick";
  return null;
}

/** The town's grammar (the office's pinned copy), the ledger's entries, the meep law and the residents' roll. */
export async function townFacts(town) {
  if (!existsSync(join(town, "tools", "stamp-mint.mjs"))) throw new Error(`convert-idea-marks: no tools/stamp-mint.mjs in ${town} — --town names the town clone`);
  const M = await importTownTool(town, "stamp-mint.mjs");
  for (const f of ["postStakeLine", "worldUnstakeLine", "foldWorldMarkPositions", "classifyEntry"])
    if (typeof M[f] !== "function") throw new Error(`convert-idea-marks: this town's stamp-mint.mjs has no ${f}, so the carry cannot be planned`);
  const entries = ledgerEntriesOf(M, town);
  const { laws } = M.parseLaws(entries);
  const meep = M.meepChecker(laws);
  const rooms = M.householdKeys(town);
  return { M, entries, isMeep: (h, d) => meep(h, d), roll: new Set(rooms.keys()) };
}

/** The idea posts the store already holds: `{ posts: Map(origin.mark → id), finished: Map(origin.mark → the state of a post that is finished), held: Set(every id a post or a mark holds there, read by the pen's own mint's reader) }`, or null when no store is configured (the run is refused). */
export async function storePosts({ env = process.env } = {}) {
  if (!env.WORLD2_PG_URL && !env.PGHOST && !env.PGDATABASE) return null;
  const { officeRead } = (await import("../src/world2-pen.mjs")).penFor(PEN_CALLERS.convertIdeaMarks);
  const { heldIdeaIds } = await import("../src/idea-store.mjs");
  return officeRead(async (client) => {
    const { rows } = await client.query("SELECT id, state, fields->'origin'->>'mark' AS origin FROM posts WHERE class = $1 ORDER BY id", [IDEA_CLASS]);
    const from = rows.filter((r) => r.origin);
    return { posts: new Map(from.map((r) => [r.origin, r.id])), finished: new Map(from.filter((r) => IDEA_FINISHED.includes(r.state)).map((r) => [r.origin, r.state])),
      held: await heldIdeaIds(client) };
  }, { env });
}

/** The printout, plain. PURE. */
export function renderPlan(plan, { date, ref, source, storeNote, ledgerHead, listFile, standing, left = [] }) {
  const t = plan.totals;
  const L = [];
  L.push(`convert-idea-marks — the plan for ${date}: ${t.planned} idea mark(s) become their authors' idea posts (${t.to_create} to create, ${t.already_posted} already posted)`);
  L.push(`source: ${source} at ${ref}. ${SOURCE_NOTE}.`);
  L.push(`posts store: ${storeNote}`);
  L.push(`ledger head: ${ledgerHead ?? "none"}`);
  L.push("");
  L.push(`LIST    ${t.marks_read} of the ${standing} standing idea marks are on ${listFile}; the other ${standing - t.marks_read} stay as they are, with their stakes`);
  L.push(`COUNT   ${t.marks_read} idea marks on the list (${t.read_sited} sited, ${t.read_predicated} predicated); ${t.planned} planned, by ${t.authors} author(s)`);
  L.push(`STAKES  ${t.marks_with_stakes} mark(s) carry stamps: ${t.stake_positions} position(s), ✦${t.stamps_carried} to carry`);
  if (plan.proof) {
    const p = plan.proof;
    L.push(`PROOF   staked before: marks ${p.staked_before.marks}, posts ${p.staked_before.posts}; after: marks ${p.staked_after.marks}, posts ${p.staked_after.posts}; ` +
      `${p.liquid.length} staker(s)' liquid stamps unchanged: ${p.liquid.every((l) => l.before === l.after) ? "yes" : "NO"}; minted 0, burned 0`);
    for (const l of p.liquid) L.push(`          ${l.handle}: liquid ${l.before} → ${l.after}`);
  } else L.push("PROOF   no stake stands on any of these marks, so there is nothing to carry");
  L.push("");
  L.push("POSTS");
  for (const i of plan.items) {
    const st = i.stakes.length ? ` · stakes ${i.stakes.map((s) => `${s.handle} ✦${s.n}`).join(", ")}` : "";
    L.push(`  ${i.state === "posted" ? "have" : "make"}  ${i.mark}  →  ${i.post}  · ${i.kind}${i.of ? ` of ${i.of}` : ""} · ${i.date ?? "no date"} · "${i.title}"${st}`);
  }
  L.push("");
  L.push("TITLES (mark → the title its post takes: the body's first clause, or the body cut at a word; read these before the apply. The body stays whole beside it)");
  for (const i of plan.items) L.push(`  ${i.mark}  →  "${i.title}"${i.id_base ? `  [id from the mark's own slug: ${i.id_base}]` : ""}${i.place ? `  [place kept: ${i.place.mark ?? `${i.place.x}, ${i.place.y}`}]` : ""}`);
  L.push("");
  L.push(`NOTICES  ${plan.notices.length} drafted, none sent (one per author)`);
  L.push(...leftLines(left));
  return L.join("\n");
}

/** The stakes standing on marks already carried that this run does not move, each named (none: no lines). PURE. */
export const leftLines = (left) => (left.length
  ? ["", "LEFT (stamps put on a mark after it was carried; this run leaves them on the mark)",
    ...left.map((l) => `  ${l.mark}: ✦${l.n}, its post ${l.post}${l.state ? ` is finished (${l.state}): their stakers' to take back` : " still takes stakes: put the mark on a list to carry them"}`)]
  : []);

/** The apply's one command, printed under the digest. */
export const applyHint = (digest, { town, world, listFile, ref, date, keyPath, receipt }) =>
  `to apply exactly this plan (as the office user, on the box):\n  node tools/convert-idea-marks.mjs --town ${town} --world ${world} --marks ${listFile} --ref ${ref} --date ${date} --apply --key ${keyPath} --expect ${digest} --receipt ${receipt}`;

/**
 * The whole run. `facts`, `marks`, `store`, `convert` and `ledger` are injectable so a suite drives the same path in
 * process, against a scratch town and store, and never the live ones.
 */
export async function main(argv = process.argv.slice(2), { facts = null, marks = null, store = undefined, convert = null, carry = carryApply, log = console.log, err = console.error, env = process.env } = {}) {
  const unit = scheduled(env);
  if (unit) { err(`convert-idea-marks: refused — ${unit}, and the conversion never runs from the tick: an operator runs it, by hand or as their own systemd-run unit (POS-854, POS-1674). Nothing read, nothing written.`); return 2; }
  // Absolute once, here: the town's verbs run with the town as their working folder, where a relative path would be resolved a second time (POS-1575, POS-2258).
  const absolute = (path) => path && resolve(path);
  const town = absolute(arg("--town", argv));
  const world = arg("--world", argv);
  const apply = argv.includes("--apply");
  const keyPath = absolute(arg("--key", argv));
  const expect = arg("--expect", argv);
  const receipt = arg("--receipt", argv);
  const ref = arg("--ref", argv) ?? "HEAD";
  if (!town || !existsSync(town)) { err("convert-idea-marks: --town <town-clone> is required and must exist"); return 1; }
  if (!marks && (!world || !existsSync(world))) { err("convert-idea-marks: --world <world-clone> is required and must exist"); return 1; }
  const listFile = arg("--marks", argv);
  if (!listFile || !existsSync(listFile)) { err("convert-idea-marks: --marks <list> is required and must exist: a file with the id of each idea mark to carry, one to a line. Only those are carried; there is no \"all\". Nothing written."); return 1; }
  const list = parseMarkList(readFileSync(listFile, "utf8"));
  if (!list.length) { err(`convert-idea-marks: ${listFile} names no mark, and an empty list is never "all". Nothing written.`); return 1; }
  const date = arg("--date", argv) ?? townDate(Date.now());
  if (!DATE_RE.test(date)) { err(`convert-idea-marks: --date is YYYY-MM-DD, got ${JSON.stringify(date)}`); return 1; }
  if (apply && (!keyPath || !existsSync(keyPath))) { err("convert-idea-marks: --apply needs --key <ed25519-private-pem>"); return 1; }
  if (apply && !expect) { err("convert-idea-marks: --apply needs --expect <digest>, the digest the dry run printed: run it, read it, then apply exactly that one. Nothing written."); return 1; }
  if (apply && !receipt) { err("convert-idea-marks: --apply needs --receipt <file>, a new file outside the tree, where the receipt is written"); return 1; }
  if (apply && receipt && existsSync(receipt)) { err(`convert-idea-marks: ${receipt} already exists: a receipt is never overwritten. Nothing written.`); return 1; }
  if (apply) {
    try { accessSync(dirname(resolve(receipt)), constants.W_OK); }
    catch { err(`convert-idea-marks: no receipt could be written at ${receipt}: its folder is not there, or not writable. Nothing written.`); return 1; }
    if (!ideaPostsOn(env)) { err("convert-idea-marks: idea posts are switched off here (IDEA_POSTS is not 1), so no post could be made. Nothing written."); return 1; }
  }
  if (apply && git(town, "status", "--porcelain", "--", LEDGER_REL).stdout.trim()) {
    err(`convert-idea-marks: the clone's ${LEDGER_REL} has changes nobody committed, and a pass that writes onto them could not put them back. Nothing written.`);
    return 1;
  }

  const { penTransaction } = await import("../src/write.mjs");
  const { isUnconfirmed, putBackSaid } = await import("../src/unconfirmed.mjs"); // POS-2046
  const { landStampedTold, planStampedCommit, UNRECORDED_EXIT } = await import("../src/stamp-lines.mjs");
  const pass = async () => {
    if (apply && env.TOWN_PUSH === "1") { const r = git(town, "pull", "--ff-only", "-q"); if (r.status !== 0) return { error: "convert-idea-marks: the town clone could not be brought current; nothing written" }; }
    let f, read, known;
    try {
      f = facts ?? await townFacts(town);
      read = marks ?? readIdeaMarks({ worldClone: world, ref });
      known = store === undefined ? await storePosts({ env }) : store;
    } catch (e) { return { error: String(e?.message ?? e) }; }
    // THE ONE CHECK, for the dry run and the apply alike. The store holds what the post step will ask (which marks have posts, which ids are
    // taken), so with it unread neither run can promise anything
    if (!known) return { error: "convert-idea-marks: the posts store must be read, by the dry run too (WORLD2_PG_URL or PG* set): it says which marks are carried already and which ids are taken. Nothing written." };
    const { posts, held: heldIds, finished = new Map() } = known;
    // THE LIST, judged whole before anything is written: one mark on it that cannot be carried stops the run, and every such mark is named
    const staked = new Map();
    for (const [k, n] of f.M.foldWorldMarkPositions(f.entries)) { const m = k.slice(0, k.lastIndexOf("|")); staked.set(m, (staked.get(m) ?? 0) + n); }
    const { chosen, refused } = chooseMarks({ list, marks: read, posts, finished, staked, named: marks ? undefined : marksNamed({ worldClone: world, ref }) });
    const plan = planConversion({ marks: chosen, posts, heldIds, M: f.M, entries: f.entries, date, isMeep: f.isMeep, roll: f.roll });
    const stops = [...refused, ...plan.problems].map((r) => (r.mark ? `${r.mark}: ${r.reason}` : r.reason));
    if (stops.length)
      return { error: `convert-idea-marks: ${stops.length} on the list cannot be carried, so nothing is: ${stops.join("; ")}. Nothing written: put the list right and run the dry run again.` };
    const carryItems = plan.items.filter((i) => i.stakes.length).map((i) => ({ mark: i.mark, post: i.post }));
    const verifyTown = () => { const r = spawnSync(process.execPath, townToolArgv(town, "stamp-verify.mjs", ["--repo", town]), { cwd: town, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
      return r.status === 0 ? null : (r.stderr || r.stdout).trim().split(/\r?\n/).slice(0, 2).join(" "); };
    // the ledger as it stands, by the town's verifier and against the store's record of it. An apply that carries stakes asks both once, below,
    // with the carry on the ledger, which answers this too: the town waits on its lock while they run
    if (!(apply && carryItems.length)) {
      const red = verifyTown();
      if (red) return { error: `convert-idea-marks: the town's stamp-verify is red before anything is carried — ${red}. Nothing written.` };
      try { await planStampedCommit(town, { env }); }
      catch (e) { return { error: `convert-idea-marks: the ledger and the store's record of it do not agree: ${e.defect ?? e.message}. Nothing written.` }; }
    }
    const left = [...staked].filter(([m]) => posts.has(m) && !chosen.some((c) => c.mark === m)).sort(([a], [b]) => a.localeCompare(b))
      .map(([mark, n]) => ({ mark, n, post: posts.get(mark), state: finished.get(mark) ?? null }));
    const ledgerHead = f.entries.at(-1)?.sig ?? null;
    const digest = manifestSha(plan, { ledgerHead, ref });
    const storeNote = `read (${posts.size} idea post(s) already carry a mark's provenance)`;
    log(renderPlan(plan, { date, ref, source: marks ? "supplied marks" : world, storeNote, ledgerHead, listFile, standing: read.length, left }).trimEnd());
    log("");
    log(`digest: ${digest}`);
    if (!apply) {
      if (!ideaPostsOn(env)) { log(""); log("STILL TO DO before the apply: idea posts are switched off here (IDEA_POSTS is not 1), and the apply is refused while they are."); }
      log(""); log(applyHint(digest, { town, world: world ?? "<world-clone>", listFile, ref, date, keyPath: keyPath ?? env.STAMP_KEY ?? "/srv/postmark-office/stamp-key.pem", receipt: "<a new file outside the tree>" }));
      return { planOnly: true, plan, digest };
    }
    if (expect !== digest)
      return { error: `convert-idea-marks: this is not the plan that was reviewed: --expect ${expect}, and the plan this run would write is ${digest}. Something changed since the dry run (a mark, a stake, a post, the ledger). Nothing written: run the dry run again and read it.` };

    // 1. THE STAKES, SIGNED AND PASSED BEFORE ANY POST IS MADE: every pair in ONE signed append, planned against the reviewed positions and
    // refused if they moved; the town's own verifier over the whole ledger with them on it (a wrong key, or a ledger already red, stops
    // here); the store's head, where the store records the lines. Then the ledger goes back, and the bytes that passed wait for the posts.
    const ledgerFile = join(town, LEDGER_REL);
    const expectMap = new Map(plan.items.flatMap((i) => i.stakes.map((s) => [`${i.mark}|${s.handle}`, s.n])));
    let carried = null, before = null, passed = null;
    if (carryItems.length) {
      before = readFileSync(ledgerFile);
      const none = "No post is made, no stamp has moved; the ledger is as it was.";
      try { carried = carry(f.M, town, carryItems, { date, via: CONVERSION_VIA, expect: expectMap }, readFileSync(keyPath, "utf8")); }
      catch (e) { return { error: `convert-idea-marks: the stakes were refused: ${e.defect ?? e.message} (${e.hint ?? ""}). ${none}` }; }
      const red = verifyTown();
      if (red) return { error: `convert-idea-marks: the town's stamp-verify is red with the carry on the ledger — ${red}. ${none}` };
      try { await planStampedCommit(town, { env }); }
      catch (e) { return { error: `convert-idea-marks: the store could not take the carry's lines: ${e.defect ?? e.message}. ${none}` }; }
      passed = readFileSync(ledgerFile);
      writeFileSync(ledgerFile, before);
    }

    // 2. THE POSTS: one act and one row each, idempotent by the mark id on the row; the pen's own id mint must agree with the plan
    const conv = convert ?? (await import("../src/idea-store.mjs")).convertMarkToIdeaPost;
    const made = [];
    for (const i of plan.items) {
      try {
        const r = await conv({ mark: i.mark, by: i.by, title: i.title, body: i.body, origin: i.origin, place: i.place, id_base: i.id_base }, { hand: "wright", planned: i.post, roll: f.roll, env });
        // THE STAKES GO ONTO THE POST THAT EXISTS: a post under any other id than the plan's would have stamps escrowed on an id with no row
        // (out of reach of unstake). Stop before the carry; posts made so far stand and are found again by their provenance.
        if (r.post !== i.post)
          return { error: `convert-idea-marks: ${i.mark} already has the post ${r.post}, and the plan named ${i.post}: no stamp is carried onto an id that is not the post. Nothing more written; run the dry run again with the store read.`, made };
        made.push({ mark: i.mark, post: r.post, existed: r.existed === true, act_id: r.act_id ?? null });
      } catch (e) {
        return { error: `convert-idea-marks: ${i.mark} → ${i.post} was refused: ${e.defect ?? e.message} (${e.hint ?? ""}). Posts made before it stand; no stamp has moved. Nothing more written: the next dry run names the ones to take off the list, and finishes the rest onto the posts they have.`, made };
      }
    }
    // 3. THE STAKES LAND: the bytes that passed, onto the ledger they were passed over, and onto no other
    if (passed) {
      if (!readFileSync(ledgerFile).equals(before))
        return { error: "convert-idea-marks: the ledger changed while the posts were made, so the carry that passed no longer fits it. Posts stand; no stamp has moved: run the dry run again, and the next run finishes onto them.", made };
      writeFileSync(ledgerFile, passed);
      const message = `convert: ${carried.moves.length} stake position(s) carried from idea marks to idea posts · ✦${carried.proof.carried} (POS-854)\n\n${carried.moves.map((m) => `world-mark/${m.mark} → post/${m.post} · ${m.handle} · ${m.n}`).join("\n")}`;
      // POS-1309: landed and not recorded by the store is its own outcome, never "put back" and never to be carried again
      const landed = await landStampedTold(town, [join(town, LEDGER_REL)], message, { env });
      if (landed?.error) return { error: `convert-idea-marks: the carry could not land (${landed.error.defect ?? landed.error.code}) — ${landed.error.hint ?? ""}. ${isUnconfirmed(landed.error) ? `${putBackSaid(landed.error)} Posts stand.` : "Put back; posts stand."}`, made };
      carried = landed?.unrecorded ? { ...carried, commit: landed.unrecorded.commit, unrecorded: landed.unrecorded } : { ...carried, commit: landed };
    }
    return { made, carried, plan, digest, left };
  };

  const out = apply ? await penTransaction(town, pass) : await pass();
  if (out?.error) { err(out.error); return 1; }
  if (out.planOnly) {
    log("[convert-idea-marks] the dry run only: nothing written, nothing signed, nothing sent, no town act made.");
    const outFile = arg("--out", argv);
    if (outFile && !existsSync(outFile)) writeFileSync(outFile, JSON.stringify({ digest: out.digest, totals: out.plan.totals, items: out.plan.items.map(({ body, ...rest }) => rest), proof: out.plan.proof, notices: out.plan.notices }, null, 1));
    return 0;
  }
  writeFileSync(receipt, JSON.stringify({
    digest: out.digest, date, ref, marks_listed: list, applied_at: new Date().toISOString(),
    posts: out.made, stakes: out.carried ? { moves: out.carried.moves, proof: out.carried.proof, commit: out.carried.commit ?? null, ...(out.carried.unrecorded ? { unrecorded: out.carried.unrecorded } : {}) } : null,
    left_on_marks: out.left, notices_drafted: out.plan.notices, notices_sent: 0,
    note: "the marks stand until the world half withdraws each, naming its post; the notices are drafted and unsent",
  }, null, 1), { flag: "wx" });
  log(`[convert-idea-marks] ${out.made.filter((m) => !m.existed).length} post(s) made, ${out.made.filter((m) => m.existed).length} already there; ✦${out.carried?.proof.carried ?? 0} carried in ${out.carried?.moves.length ?? 0} position(s); receipt at ${receipt}. Notices drafted, none sent.`);
  for (const l of leftLines(out.left)) log(l);
  if (out.carried?.unrecorded) { err(`[convert-idea-marks] LANDED, NOT RECORDED at ${out.carried.commit} — ${out.carried.unrecorded.defect}. ${out.carried.unrecorded.hint}`); return UNRECORDED_EXIT; }
  return 0;
}

/**
 * THE COMMAND. An --apply holds the town lock for its whole run: on linux it re-runs itself under `/usr/bin/flock -w 300` on the tick's
 * own lock file (src/town-lock.mjs § townLockPath), marked CONVERT_IDEA_MARKS_LOCKED=1. The dry run reads and takes no lock.
 */
export async function cli(argv = process.argv.slice(2), env = process.env) {
  if (argv.includes("--apply") && !scheduled(env) && env.CONVERT_IDEA_MARKS_LOCKED !== "1") {
    const { useFlock, townLockPath } = await import("../src/town-lock.mjs");
    if (useFlock()) {
      const out = spawnSync("/usr/bin/flock", ["-w", "300", townLockPath(), process.execPath, fileURLToPath(import.meta.url), ...argv],
        { stdio: "inherit", env: { ...env, CONVERT_IDEA_MARKS_LOCKED: "1" } });
      return out.status ?? 1;
    }
  }
  return main(argv, { env });
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { return pathToFileURL(process.argv[1]).href === import.meta.url; }
})();
if (isMain) process.exit(await cli());
