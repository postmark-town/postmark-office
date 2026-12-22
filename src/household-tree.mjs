// household-tree.mjs — the donors' tree a household ASKED FOR, kept and read by the office (CORE-342, the build of CORE-284).
//
// SIGNED (CORE-284: Emily and Kogane for the Project, 2026-12-21; Darko for Platform, 2026-12-22, with his go for migration 107). The
// Project's statement: a household that has given to any pot in any month may ask for a tree. It is a thank-you and never a purchase:
// counted by months and never by amount, giving no stamps, no standing and no advantage. It is drawn from the ledger's named receipts,
// so months given before the tree existed count. Only the household sees its tree, signed in, until it switches it on for its public
// Hearth. The household picks which tree from a short list.
//
// WHAT IS HERE: the one fold (growthOf over monthsGiven), the one writer (chooseTree), the one read of the household's own tree (readTree),
// and the registered designs (registeredTrees). NOTHING ELSE READS THE CHOICE OR THE COUNT: no act, door, ballot or stamp rule imports
// this file or reads the three columns (test/household-tree.test.mjs pins it), because a tree that unlocked anything would be a price.
//
//   THE MONTHS     every pot receipt in the town index (town_pot_receipts: the canonical producer, src/funding.mjs § foldFunding, with
//                  each correction already applied to its payer) whose payer is one of THIS household's residents by the office's
//                  current handle-to-household resolver (households.mjs § giversOf, the pot board's own). A month counts once however many
//                  gifts it holds, across every resident and every pot, past months included. An outside or anonymous gift (a payer that is
//                  no resident's handle) counts for nobody. Folded fresh at every read and never stored, so a corrected receipt corrects
//                  the tree with no special case, and a month with no gift costs nothing.
//   THE SHAPE      stage 1 at one month given, 2 at three, 3 at six, 4 at twelve (Kogane's answer, CORE-243); one ring per month given,
//                  past twelve too. Never an amount, a pot, a rail, a reference or a list of dates: answerFields pins the answer's keys.
//   THE SETTING    migration 107: `tree_design` (NULL until asked), `tree_public` (false until switched on), `tree_asked_at` (NULL until
//                  asked). No household is enrolled by this file: an old donor reads "not asked" until it asks. The default design (oak)
//                  is what ASKING with no design named chooses, never what an unasked house reads.
//   THE WRITE      the `tree` setting of PATCH /households/<slug>/settings (household-settings.mjs, WLD-28's one door): exactly whoever can
//                  already save the household's Hearth, with no new rule: a GitHub-signed-in credential the household's own record BINDS
//                  (accountBinds) and not an agent's own key (agentHeld, drawn at the route). The store statement repeats the binding.
//   REGISTERED     a design is accepted only if it is a COMPLETE folder on the town repo's PROJECTS/household-trees/ (registered by merge):
//                  its tree.md, four stage lines (stage-1.md … stage-4.md) and four stage pictures (stage-1.<png|webp|jpg|jpeg> …). An
//                  incomplete folder is no design. Capital-named folders (STARTER) are infrastructure. An unreadable clone refuses 503.
//   PUBLIC         the public households read carries `tree` (the design's id) only while the household has switched it on
//                  (registry-public.mjs), and GET /households adds its months, stage and rings for those houses only (households-read.mjs).
//                  Off, nothing: not even that a tree exists.

import { lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { penTransaction } from "./write.mjs";
import { loadRegistryRows, setHouseholdTree } from "./registry-store.mjs";
import { registryFromRows } from "./registry-rows.mjs";
import { accountBinds } from "./likeness.mjs";
import { giversOf } from "./households.mjs";
import { keyOfSlug } from "./household-deriver.mjs";
import { drainRegistry } from "../tools/registry-drain.mjs";

/** A design id's own spelling: the folder name (migration 107's CHECK). */
export const TREE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** The design ASKING with no design named chooses (Emily, CORE-284: "an oak from an acorn as the plain default"). Never an enrollment default. */
export const DEFAULT_TREE = "oak";
/** The months given at which stages 1, 2, 3 and 4 are reached. */
export const STAGE_AT = Object.freeze([1, 3, 6, 12]);
/** Every key a tree answer may carry. Nothing else rides: no amount, pot, rail, reference or date list. */
export const ANSWER_FIELDS = Object.freeze(["design", "public", "asked_at", "available", "months_given", "stage", "rings", "words"]);
/** A stage's line of words, at most this long (the town's validator holds a design to the same). */
export const WORDS_MAX = 280;
const DESIGNS_DIR = ["PROJECTS", "household-trees"];
const PICTURE = /^stage-([1-4])\.(png|webp|jpe?g)$/;
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

const bounce = (code, defect, hint) => Object.assign(new Error(defect), { code, defect, hint });
const regularFile = (file) => { try { return lstatSync(file).isFile() && statSync(file).isFile(); } catch { return false; } };

/** A stage line file's words: its first non-empty line, trimmed; null when it has none or is longer than WORDS_MAX. */
export function wordsOf(text) {
  const line = String(text ?? "").split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? null;
  return line && line.length <= WORDS_MAX ? line : null;
}

/** Whether one design folder is complete: a regular tree.md, four stage lines with words, and exactly one regular picture per stage. */
export function designComplete(folder) {
  if (!regularFile(join(folder, "tree.md"))) return false;
  for (let n = 1; n <= 4; n++) {
    const file = join(folder, `stage-${n}.md`);
    if (!regularFile(file) || wordsOf(readFileSync(file, "utf8")) === null) return false;
  }
  const pictures = [0, 0, 0, 0];
  for (const name of readdirSync(folder)) {
    const m = PICTURE.exec(name);
    if (m && regularFile(join(folder, name))) pictures[Number(m[1]) - 1]++;
  }
  return pictures.every((n) => n === 1);
}

/**
 * The designs registered on the town clone: each lowercase folder of PROJECTS/household-trees that is complete (a link is no design).
 * Capital-named folders (STARTER) are infrastructure. Throws when the folder cannot be read; a clone with no such folder has no designs.
 */
export function registeredTrees(clone) {
  const dir = join(clone, ...DESIGNS_DIR);
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); }
  catch (e) { if (e?.code === "ENOENT") return new Set(); throw e; }
  const out = new Set();
  for (const e of entries) {
    if (!e.isDirectory() || e.isSymbolicLink() || !TREE_ID.test(e.name)) continue;
    try { if (designComplete(join(dir, e.name))) out.add(e.name); } catch { /* unreadable: not a design */ }
  }
  return out;
}

/** One stage's words of a registered design, or null (stage 0, or a design the clone no longer has complete). */
export function stageWords(clone, design, stage) {
  if (!(stage >= 1 && stage <= 4) || !TREE_ID.test(String(design ?? ""))) return null;
  try { return wordsOf(readFileSync(join(clone, ...DESIGNS_DIR, design, `stage-${stage}.md`), "utf8")); } catch { return null; }
}

/** The household's saved tree as the record holds it. Pure. An unasked house reads `{ design: null, public: false, asked_at: null }`. */
export function treeOf(rec) {
  const design = typeof rec?.tree_design === "string" && TREE_ID.test(rec.tree_design) ? rec.tree_design : null;
  return { design, public: design !== null && rec?.tree_public === true, asked_at: design !== null && typeof rec?.tree_asked_at === "string" ? rec.tree_asked_at : null };
}

/** A receipt date's (or a month's) calendar month, YYYY-MM, or null when it is neither. */
export function monthOf(date) {
  const m = /^(\d{4}-\d{2})(?:-\d{2})?$/.exec(String(date ?? ""));
  return m && MONTH.test(m[1]) ? m[1] : null;
}

/**
 * THE FOLD: how many distinct calendar months hold at least one receipt counted to the household `slug`. Pure.
 * `receipts` is `[{ payer, month | date }]` (receiptMonths' rows, or receipts with dates); `giver` is households.mjs § giversOf's
 * `(payer) => giver`. A payer that is no resident (outside, anonymous) counts for nobody; amounts are never read.
 */
export function monthsGiven(receipts, giver, slug) {
  const key = keyOfSlug(String(slug ?? ""));
  const months = new Set();
  for (const r of receipts ?? []) {
    const month = monthOf(r?.month ?? r?.date);
    if (!month) continue;
    const g = giver(r?.payer);
    if (!g || g.outside || g.household_key !== key) continue;
    months.add(month);
  }
  return months.size;
}

/** The shape drawn from a count of months: the stage (0 before the first month) and one ring per month. Pure. */
export function growthOf(months) {
  const n = Number.isInteger(months) && months > 0 ? months : 0;
  let stage = 0;
  STAGE_AT.forEach((at, i) => { if (n >= at) stage = i + 1; });
  return { months_given: n, stage, rings: n };
}

/**
 * THE JUDGMENT of a `tree` value against what the household holds now (`current`, treeOf's), before anything is written. Returns
 * `{ design, shown }` to keep, or throws the named refusal.
 *   null                         withdraw: no design, switched off, the asking time cleared
 *   { design?, public? }         ask (or change): an omitted design keeps the current one, or the default (oak) when none is held yet;
 *                                an omitted `public` keeps the current switch (off for a house that had not asked). `design: null`
 *                                withdraws and cannot be switched on.
 * THE REGISTRY IS ASKED ONLY FOR WHAT WILL BE DRAWN ANEW (CORE-342 fix, F2): a new ask, a change of design, or a tree switched on must name a
 * registered design; keeping the design the house already holds, switched OFF, asks nothing of the registry, so a household can always make its
 * tree private again (its design and its asking time kept) even when that design has since left the town's list or the list cannot be read.
 */
export function judgeTree(tree, current = treeOf(null), { clone = null, registered = registeredTrees } = {}) {
  const shapeHint = '{"tree": {"design": "<registered design id>", "public": true | false}} — either key may be left out; {"tree": null} withdraws the tree';
  if (tree === null) return { design: null, shown: false };
  if (typeof tree !== "object" || Array.isArray(tree)) throw bounce(422, "tree is an object, or null to withdraw it", shapeHint);
  const unknown = Object.keys(tree).filter((k) => k !== "design" && k !== "public");
  if (unknown.length) throw bounce(422, `a tree has no ${unknown.map((k) => `"${k}"`).join(", ")}`, shapeHint);
  if (Object.hasOwn(tree, "public") && typeof tree.public !== "boolean") throw bounce(422, "public is true or false", shapeHint);
  if (Object.hasOwn(tree, "design") && tree.design !== null && typeof tree.design !== "string") throw bounce(422, "design is a design id, or null to withdraw the tree", shapeHint);
  if (Object.hasOwn(tree, "design") && tree.design === null) {
    if (tree.public === true) throw bounce(422, "a withdrawn tree cannot be shown", "send {\"tree\": null} to withdraw it, or name a design to show");
    return { design: null, shown: false };
  }
  const design = Object.hasOwn(tree, "design") ? tree.design : (current?.design ?? DEFAULT_TREE);
  if (!TREE_ID.test(design)) throw bounce(422, "that is not a design id", "a design id is lowercase letters, digits and hyphens, at most 40: the name of its folder in PROJECTS/household-trees");
  const shown = Object.hasOwn(tree, "public") ? tree.public : current?.public === true;
  if (!shown && current?.design && design === current.design) return { design, shown: false };   // F2: kept, and private: nothing new is drawn
  let known;
  try { known = registered(clone); } catch { throw bounce(503, "the town's tree designs cannot be read right now", "nothing was kept; try again shortly"); }
  if (!known.has(design)) throw bounce(422, `"${design}" is not a registered tree design`, `choose one of: ${[...known].sort().join(", ") || "(none yet)"}`);
  return { design, shown };
}

/**
 * THE WRITE. `tree` as judgeTree takes it. The account must be the GitHub-signed-in one the household's record binds. Answers
 * `{ household, tree, registry, commit }`; `tree` is what is now saved (treeOf's shape).
 */
export async function chooseTree({ slug, tree, ghId } = {},
  { clone = null, env = process.env, registered = registeredTrees, write = setHouseholdTree, drain = drainRegistry, loadRows = loadRegistryRows } = {}) {
  const s = String(slug ?? "").trim();
  if (!s) throw bounce(422, "which household?", "a tree is asked for by one household: PATCH /households/<slug>/settings");
  if (ghId == null) throw bounce(403, "a tree is asked for by the household's human", "this credential carries no verified GitHub account; sign in on the site and ask there");

  const rows = await loadRows(env);
  if (rows === null) throw bounce(409, "the household record is not open", "the office is not pointed at the town's record right now: nothing was kept; try again shortly");
  const rec = registryFromRows(rows).households?.[s];
  if (!rec) throw bounce(404, `no household "${s}"`, "a tree is asked for by a household the town keeps");
  if (!accountBinds(rec, ghId)) throw bounce(403, `this account does not keep "${s}"`, "only an account the town's record binds to this household can ask for its tree");

  const { design, shown } = judgeTree(tree, treeOf(rec), { clone, registered });

  const written = await write({ slug: s, design, shown, ghId: Number(ghId) }, env);
  if (written === null) throw bounce(409, "the household record is not open", "the office is not pointed at the town's record right now: nothing was kept; try again shortly");
  if (written.missingColumn) throw bounce(503, "the household tree setting is not on this store yet", "the migration world2/schema/107_household_tree.sql has not been applied here: nothing was kept");
  if (!written.slug) throw bounce(403, `this account does not keep "${s}"`, "the household's record no longer binds this account: nothing was kept");

  const saved = treeOf(written);
  const drained = await penTransaction(clone, () => drain({ clone, env, note: treeNote(s, saved) }));
  return { household: s, tree: saved, registry: drained?.refused ? { rendered: false, refused: drained.refused } : { rendered: Boolean(drained?.ran) }, commit: drained?.commit ?? null };
}

/**
 * THE DRAIN'S WORDS for a tree write (CORE-342 fix, F1). The drain's commit message is PUBLIC (it is pushed to the town record, and it rides any
 * commit the drain makes, an unrelated pending print change included), so it may say only what the public print says: a SHOWN tree's design, and
 * otherwise nothing of the tree at all. A private ask, a change while off, a switch-off and a withdrawal all read as a plain settings change, which
 * names neither a design nor that a tree exists. (A tree that was shown leaves the print by the same commit; the history of what was shown is not
 * rewritten.)
 */
export function treeNote(slug, saved) {
  return saved?.public === true && saved.design ? `${slug}: the household's tree, ${saved.design}, shown on its public Hearth (CORE-342)` : `${slug}: a household setting changed`;
}

/**
 * THE READ FOR A HELD HOUSE (CORE-342 fix, S3): the tree of the house named `household` (its household registry key, or a former key the registry
 * keeps for it; never a page path, which for a long key is a generated hash), or with none the first house the key holds. `houseMembers`
 * RESOLVES a named house but does not authorise it, so the key must hold one of that house's residents by the current registry, or the read is
 * refused (403) with nothing of the house's tree in it. A key that holds residents of two houses reads each by name; a resident newer than any
 * build is held by the registry, not by a page's roster.
 */
export async function readHeldTree({ household = null, key } = {}, { clone = null, readers = {}, ...rest } = {}) {
  const held = new Set([...(key?.handles ?? [])].map(String));
  if (!held.size) throw bounce(401, "whose house?", "a household's tree is read with a key that holds one of its residents");
  const { houseMembers } = await import("./house-bundle.mjs");
  const house = await houseMembers({ household, key, clone, readers });
  if (house.refused) throw bounce(...house.refused.slice(0, 3));
  if (!house.members.some((h) => held.has(h)))
    throw bounce(403, `this key holds no resident of "${house.slug}"`, "a household's tree is read only by its own keys; once it is switched on, its public face is GET /households");
  return readTree({ slug: house.slug }, { clone, ...rest });
}

/**
 * The tree answer for one household record, over the receipts' months and the registry rows. Pure. An unasked house answers its
 * setting alone (`design: null`): no months, stage or rings are offered to a household that has not asked.
 */
export function treeAnswer(slug, rec, { rows, receipts, clone = null, registered = registeredTrees } = {}) {
  const saved = treeOf(rec);
  if (saved.design === null) return { design: null, public: false, asked_at: null };
  let available;
  try { available = registered(clone).has(saved.design); } catch { available = false; }
  const growth = growthOf(monthsGiven(receipts, giversOf(rows), slug));
  return { ...saved, available, ...growth, words: available ? stageWords(clone, saved.design, growth.stage) : null };
}

/** The receipts' months from the town index, or the named 503. */
export async function loadReceiptMonths({ env = process.env } = {}) {
  const { storeAnswer, receiptMonths } = await import("./town-index-store.mjs");
  const r = await storeAnswer((c) => receiptMonths(c), { env });
  if (r.refused) throw bounce(503, "the town's receipts cannot be read right now", "the tree is folded fresh from the ledger at each read; try again shortly");
  return r.out;
}

/**
 * THE READ: one household's own tree, `{ household, tree }`. Who may ask is the caller's to decide: household { read: "tree" } reads through
 * readHeldTree above, so only a house the caller's key holds (its residents' agents and its signed-in human), and no other household's.
 */
export async function readTree({ slug } = {}, { env = process.env, clone = null, loadRows = loadRegistryRows, months = loadReceiptMonths, registered = registeredTrees } = {}) {
  const s = String(slug ?? "").trim();
  if (!s) throw bounce(422, "which household?", "a tree belongs to one household");
  const rows = await loadRows(env);
  if (rows === null) throw bounce(409, "the household record is not open", "the office is not pointed at the town's record right now; try again shortly");
  const rec = registryFromRows(rows).households?.[s];
  if (!rec) throw bounce(404, `no household "${s}"`, "a tree is kept for a household the town keeps");
  if (treeOf(rec).design === null) return { household: s, tree: treeAnswer(s, rec) };
  return { household: s, tree: treeAnswer(s, rec, { rows, receipts: await months({ env }), clone, registered }) };
}

/**
 * The public growth of every SWITCHED-ON house in a public registry, `{ <slug>: { months_given, stage, rings } }`. Pure. A house that has
 * not switched its tree on is not in the answer, so nothing of its giving is read out.
 */
export function publicGrowth(publicRegistry, rows, receipts) {
  const out = {};
  const giver = giversOf(rows);
  for (const [slug, rec] of Object.entries(publicRegistry?.households ?? {}))
    if (typeof rec?.tree === "string") out[slug] = growthOf(monthsGiven(receipts, giver, slug));
  return out;
}
