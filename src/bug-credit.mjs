// bug-credit.mjs — WHOSE WORK EARNED THE STAGE (POS-649, a hotfix).
//
// bugs.mjs § AN EARNED STAGE IS CHECKED AGAINST ITS WORK holds the law and the
// link's kind. This file reads who wrote the linked work and judges it against
// the credit, before the act is written:
//
//   a comment, issue or PR   its GitHub author's ACCOUNT ID must be bound to the
//                            credited resident's household: the house whose
//                            accounts[] hold the id (the sign-in road,
//                            residency.mjs § houseForAccount), or the house of a
//                            handle pinned to the id (the `identities` view's
//                            gh_id). Never the login: a login is a label, and
//                            GitHub hands abandoned ones out again.
//   a letter                 its `from` is the credited resident, or a resident
//                            of the same household.
//   the bug's own post       (POS-1105) its reporter is the credited resident,
//                            or a resident of the same household, the letter's
//                            rule, when the post's own acts show its body or
//                            steps stand in the reporter's own words, each dated
//                            by the act that wrote it (§ ownPostEvidenceOf).
//   the founders             wright-starforge and keeminlee may credit only wright
//                            or keemin, and only they may credit them.
//   Starforge's Apps         the four Apps (bugs.mjs § HOUSE_APPS), by id AND
//                            login, credit wright only: an App's pull request
//                            earns fixed, and its issue comment diagnosed or
//                            briefed; nothing else (POS-867, POS-892, POS-931).
//
// NEVER PASS ON DOUBT. GitHub unreachable, an author bound to no house, a
// letter the store does not hold: each refuses, naming what could not be
// proven, and nothing is written. An advance is rare; a wrong mint is forever.
//
// ── THE READS ───────────────────────────────────────────────────────────────
//
// GitHub: ONE GET per advance (the comment, the issue or the pull), made BEFORE
// the write's transaction opens, so no store connection is held across the
// network (POS-370's lesson). The token is the box's read-only one,
// /srv/postmark-office/git-metrics-token (GITHUB_READ_TOKEN_FILE overrides
// it), and only to api.github.com itself; without one the read is keyless.
// GITHUB_API_URL is the test override the oauth dance and the pen already use.
//
// The store: the registry and the letter are read through the write's own
// client (registry-store.mjs § registryRowsVia), fresh on every advance rather
// than from the deriver's per-client memo, so a binding is judged as it stands.
//
// ── A CARRIED FIX, INSIDE THE FOUR WALLS (QUA-13, POS-2169) ──────────────────
//
// RULED (Darko, 2026-12-31, QUA-13/the-bug-catcher-may-record-a-carried-fix): "yes, with the four walls on the issue".
// When a resident's bug fix is brought in inside a bigger pull request of ours, the Bug Catcher may record and pay it
// without a founder. fixed LINKS THE RESIDENT'S OWN PULL REQUEST, closed and unmerged as a carried one is, and its
// author is who's credited, by the same judgeEarnedCredit as any fix. The stage guard (bug-stage-guard.mjs) accepts
// that closed original only when a merged carrier proves all four walls (§ carriedFixOf, below):
//
//   1. every commit of the resident's is in the carrier, making exactly the same change: each by git's stable
//      patch-id AND byte for byte in its changed lines, found among the carrier's commits by the same author name,
//      email and date (a carry takes the resident's commits over under their name; a commit made again is refused);
//   2. the carrier names each fix in an unbroken block of `carries: <repo>#<n>` lines from its body's very first line
//      down, nothing above or between them, so a hidden line can't claim credit (a line anywhere lower is plain text);
//   3. as before: the carrier is really merged, on the town's own repository, the original's; the checker's size comes
//      first (judgeAdvance: fixed names its size); the credit goes to the original's author, never the carrier's;
//   4. what the resident changed still stands when the carrier is merged: every line the resident's net change adds or
//      removes is in the carrier's net change, in order, within one of its hunks. The resident's own lines are
//      compared, not what stands around them, so a house line beside them passes (Office 1489), and a resident line
//      changed afterwards, or a change undone in whole or in part, refuses (Jetto's and Wright's fourth wall).
//      A line the resident removed stands only if the carrier doesn't add it back: a carrier that adds that line,
//      compared without whitespace, anywhere in the same file more often than the resident's own change does,
//      refuses, as "keep both" in a conflict does (POS-2169 FIX). The office can't tell a restored line from a house
//      line of the same text (a blank line, a lone `}`), so that carry too goes to a founder. One kept change proves
//      one: a line the resident adds or removes more than once must be in the carrier's net change as often, and each of
//      the resident's hunks, in order, takes carrier lines no earlier hunk took (first fit, within one carrier hunk), so a
//      second ordered change undone or reversed while the first stands refuses; a shape first fit can't untangle goes to a founder.
//
// THE CARRIER IS FOUND, BOUNDED: GitHub's search for a merged pull request on the original's repository whose body says
// "carries: <repo>#<n>", one page of at most CARRIER_CANDIDATES, each candidate read and its leading block judged
// exactly; more candidates than that, or more than one carrier that proves the walls, refuses. Search finds nothing
// for a while after a merge (its index lags): that is a refusal to ask again, never a pass.
//
// NEVER PASS ON DOUBT, as everywhere here: GitHub unreachable, a diff it won't serve or that isn't the stated count, a
// commit list longer than one page, a merge commit or binary change in the resident's work: each refuses, naming it,
// and a founder records it by hand (force past the guard, as today). The reads all stay before the write's
// transaction. A body can be edited after the merge and the act keeps no copy of it: the stated limit, as before. The
// advance records which carrier proved it (fields.carrier), so shipped proves THAT carrier's merge is in the release.
//
// THE RULE THIS REPLACES (POS-912 W2, POS-867): fixed linked the merged carrier, whose body's FIRST LINE named ONE
// carried pull request, and the two WHOLE net diffs had to agree. It fixed neither named case (Office 1489 adds house
// commits, Office 1761 bundles four fixes) and is gone: a merged pull request linked at fixed credits its own author.
// Its safety walls stay: byte-exact comparison, a merged carrier on its own repository, the author judged as any, no
// pass on doubt, and only a founder corrects a payment.

import { readFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { refuse, ACT_POST, ACT_AMEND_POST } from "./events.mjs";
import { registryRowsVia } from "./registry-store.mjs";
import { registryFromRows, pinsFromRows } from "./registry-rows.mjs";
import { resolveHouse, VIA } from "./household-deriver.mjs";
import { BUG_CLASS, EARNED_BY, FOUNDER_ACCOUNTS, FOUNDER_HANDLES, HOUSE_APPS, STATE_FIXED } from "./bugs.mjs";

export const GITHUB_READ_TOKEN_FILE = "/srv/postmark-office/git-metrics-token";
const GITHUB_API = "https://api.github.com";
const READ_TIMEOUT_MS = 8000;
/** The one handle Starforge's own Apps earn a stage for (bugs.mjs § HOUSE_APPS). */
const HOUSE_APP_CREDIT = "wright";

const githubPath = (ref) =>
  ref.kind === "comment" ? `/repos/postmark-town/${ref.repo}/issues/comments/${ref.comment}`
    : ref.kind === "issue" ? `/repos/postmark-town/${ref.repo}/issues/${ref.number}`
      : `/repos/postmark-town/${ref.repo}/pulls/${ref.number}`;

function readToken(env) {
  try { return readFileSync(env.GITHUB_READ_TOKEN_FILE ?? GITHUB_READ_TOKEN_FILE, "utf8").trim() || null; }
  catch { return null; }
}

/**
 * Who wrote the linked work on GitHub: `{ id, login }`, or a refusal. `j` is
 * judgeAdvance's answer; a stage that links no GitHub work answers null.
 */
export async function githubAuthorOf(j, { env = process.env, fetchImpl = fetch } = {}) {
  const ref = j?.earned;
  if (!ref || ref.kind === "letter" || ref.kind === "post") return null;
  const api = String(env.GITHUB_API_URL ?? GITHUB_API).replace(/\/+$/, "");
  const token = api === GITHUB_API ? readToken(env) : null;
  const plain = { accept: "application/vnd.github+json", "user-agent": "postmark-office", "x-github-api-version": "2022-11-28" };
  const headers = { ...plain, ...(token ? { authorization: `Bearer ${token}` } : {}) };
  const cannot = refuse(503, `GitHub could not be read, so the office cannot prove who wrote ${j.link}`,
    `nothing was written: the office never pays a stage on doubt — ask again shortly`, { field: "link" });
  let res, body;
  let tokenRefused = false;
  // A refused token is named, so an expired one is found at its first refusal (review-649 § 4).
  const tokenWas = () => refuse(503, `the office's GitHub read token was refused, and the keyless retry could not read ${j.link} either, so the office cannot prove who wrote it`,
    "nothing was written: renew the token (/srv/postmark-office/git-metrics-token), or ask again shortly", { field: "link" });
  try {
    const url = `${api}${githubPath(ref)}`;
    res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
    // A refused token (expired or revoked: review-649 § 4) would refuse every
    // linked advance. The repos are public, so the one retry is keyless.
    if (token && res.status === 401) {
      tokenRefused = true;
      res = await fetchImpl(url, { headers: plain, signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
    }
    if (res.status === 404 || res.status === 410)
      throw refuse(422, `${j.link} is not on GitHub`, `${EARNED_BY[j.to]} — link the work as GitHub shows it`, { field: "link" });
    if (!res.ok) throw cannot;
    body = await res.json();
  } catch (e) {
    if (e?.code === 422) throw e;
    throw tokenRefused ? tokenWas() : cannot;
  }
  if (ref.kind === "comment") {
    const want = `/repos/postmark-town/${ref.repo}/issues/${ref.number}`.toLowerCase();
    if (!String(body?.issue_url ?? "").toLowerCase().endsWith(want))
      throw refuse(422, `comment ${ref.comment} is not on ${ref.repo}#${ref.number}`, `${EARNED_BY[j.to]} — link the comment from the issue it sits on`, { field: "link" });
  }
  const id = body?.user?.id;
  if (!Number.isSafeInteger(id)) throw cannot;
  // An issue link GitHub answers as a PR is a PR (its issues API serves both).
  // A CARRIED FIX (above) links the resident's own pull request, so its author is the PR's own; the stage guard proved the carry.
  return { id, login: String(body.user.login ?? ""), pull: ref.kind === "pull" || Boolean(body?.pull_request) };
}

// ── the carry: the leading block, the carrier found, and the four walls ──────

export const CARRY_HOW = 'a fix brought in inside a bigger pull request links the resident\'s own pull request, closed as a carried one is: it is accepted when a merged pull request on the same repository names it in the unbroken block of "carries: <repo>#<n>" lines that opens its body, every one of the resident\'s commits is in it making exactly the same change (patch-id and byte for byte), and every line the resident changed still stands in its merged change; anything else a founder records by hand';
const NO_DOUBT = "nothing was written: the office never pays a stage on doubt — ask again shortly, or a founder records it by hand";
/** The one form that declares: the whole line, a repo, and a number with no leading zero. */
const DECLARATION = /^carries: ([A-Za-z0-9_-][A-Za-z0-9._-]*)#([1-9][0-9]{0,8})$/;
const SHA_RE = /^[0-9a-f]{40}$/;
const PATCH_ID_TIMEOUT_MS = 10_000;
/** The bound on discovery: one page of search results, each read; more refuses. */
export const CARRIER_CANDIDATES = 10;
/** The bound on the commit proof: one page of each pull request's commits. */
export const CARRY_COMMITS_MAX = 100;

// A HIDDEN DECLARATION DOESN'T COUNT (Wright, settled 2026-11-05 19:57:03Z, answer 2, and POS-867's first line):
// nothing stands above a body's first line, so nothing can hide it. QUA-13's second wall keeps that and lets one
// carrier name several fixes: the block runs from the first line down, one declaration a line, and ends at the first
// line that isn't one, whole. A blank line, prose or markup ends it; a declaration below that is plain text. A body
// that opens with a line ending has an empty block, so a leading blank line isn't skipped.
const linesOf = (text) => String(text ?? "").split(/\r\n|\r|\n/);

/**
 * The pull requests a body's leading block declares, `[{ repo, number }]` (empty when its first line isn't a
 * declaration, whole), or the refusal. `ref` is the pull request the body is on: each declaration names its own
 * repository (`office` names postmark-office), never itself, and never the same pull request twice.
 */
export function leadingCarriesOf(text, ref) {
  const name = `${ref.repo}#${ref.number}`;
  const bad = (defect) => refuse(422, defect, CARRY_HOW, { field: "link" });
  const own = ref.repo.toLowerCase();
  const out = [];
  for (const line of linesOf(text)) {
    const m = DECLARATION.exec(line);
    if (!m) break;
    if (m[1].toLowerCase() !== own && `postmark-${m[1].toLowerCase()}` !== own)
      throw bad(`${name} declares it carries ${m[1]}#${m[2]}, and a carrier carries pull requests on its own repository, ${ref.repo}`);
    const number = Number(m[2]);
    if (number === ref.number) throw bad(`${name} declares it carries itself`);
    if (out.some((o) => o.number === number)) throw bad(`${name} declares ${ref.repo}#${number} twice`);
    out.push({ repo: ref.repo, number });
  }
  return out;
}

/** A repository's short name in a declaration: postmark-office → office. */
const shortOf = (repo) => repo.replace(/^postmark-/i, "");

/**
 * THE FOUR WALLS (§ A CARRIED FIX, above), for a fixed link to a closed, unmerged pull request: the merged carrier
 * that proves them, `{ ref, link, sha, commits }` (its merge commit and how many of the resident's commits it holds),
 * or the refusal. `original` is that pull request's ref, `pr` its JSON as the stage guard read it.
 */
export async function carriedFixOf(original, pr, ctx) {
  const name = `${original.repo}#${original.number}`;
  const why = (defect) => refuse(422, defect, CARRY_HOW, { field: "link" });
  const doubt = (defect) => refuse(503, defect, NO_DOUBT, { field: "link" });
  if (leadingCarriesOf(pr?.body, original).length)
    throw why(`${name} declares carries of its own, and a carried pull request is never carried again`);
  // ── discovery: merged pull requests on the same repository whose body names this one ──
  const q = `repo:postmark-town/${original.repo} is:pr is:merged "carries: ${shortOf(original.repo)}#${original.number}"`;
  const found = await githubGet(`/search/issues?q=${encodeURIComponent(q)}&per_page=${CARRIER_CANDIDATES}`, ctx);
  if (found?.status !== 200 || !Array.isArray(found.body?.items) || !Number.isSafeInteger(found.body?.total_count))
    throw doubt(`GitHub's search could not be read, so the office cannot find the pull request that carries ${name}`);
  if (found.body.total_count > CARRIER_CANDIDATES)
    throw why(`more than ${CARRIER_CANDIDATES} merged pull requests mention carrying ${name}, more than the office reads`);
  // ── wall 2 and wall 3's merge: each candidate is read, and judged by its own leading block ──
  const carriers = [];
  for (const item of found.body.items) {
    const n = item?.number;
    if (!Number.isSafeInteger(n) || n === original.number) continue;
    const got = await githubGet(`/repos/postmark-town/${original.repo}/pulls/${n}`, ctx);
    if (!got || got.status !== 200) throw doubt(`GitHub could not show ${original.repo}#${n}, which may carry ${name}`);
    const c = got.body;
    if (c?.merged !== true || !SHA_RE.test(String(c?.merge_commit_sha ?? ""))) continue;
    if (String(c?.base?.repo?.full_name ?? "").toLowerCase() !== `postmark-town/${original.repo}`.toLowerCase()) continue;
    if (!leadingCarriesOf(c.body, { repo: original.repo, number: n }).some((o) => o.number === original.number)) continue;
    carriers.push(c);
  }
  if (!carriers.length)
    throw refuse(409, `fixed waits for the pull request that carries ${name}: it is closed without merging, and no merged pull request on ${original.repo} names it in the carries: block that opens its body (GitHub's search can lag a merge by minutes)`,
      `${CARRY_HOW}; or link the pull request that fixed it`, { field: "link" });
  if (carriers.length > 1)
    throw why(`${carriers.map((c) => `${original.repo}#${c.number}`).join(" and ")} each declare they carry ${name}, so the office can't tell which carried it`);
  const carrier = carriers[0];
  const via = `${original.repo}#${carrier.number}`;
  const said = { carrier: via, carried: name };
  // ── wall 1: every one of the resident's commits, the same change, in the carrier ──
  const mine = await commitsOf(name, original.repo, pr, said, ctx);
  const theirs = await commitsOf(via, original.repo, carrier, said, ctx);
  const used = new Set();
  for (const c of mine) {
    if ((c.parents ?? []).length !== 1) throw why(`${name}'s commit ${c.sha.slice(0, 9)} is a merge, which the office does not compare, so the carry can't be checked`);
    const change = await commitChangeOf(name, original.repo, c.sha, said, ctx);
    if (!change.files.length) throw why(`${name}'s commit ${c.sha.slice(0, 9)} changes nothing, so there is no change to find in ${via}`);
    let match = null;
    for (const k of theirs) {
      if (used.has(k.sha) || (k.parents ?? []).length !== 1 || !sameAuthor(c, k)) continue;
      const other = await commitChangeOf(via, original.repo, k.sha, said, ctx);
      if (await sameChange(change, other, said)) { match = k; break; }
    }
    if (!match)
      throw why(`${name}'s commit ${c.sha.slice(0, 9)} is not in ${via} making exactly the same change (looked for under its own author, name, email and date, then by patch-id and byte for byte): altered, made again or left out`);
    used.add(match.sha);
  }
  // ── wall 4: what the resident changed still stands in the carrier's merged change ──
  const net = await netDiffOf(name, original.repo, pr, said, ctx);
  const held = await netDiffOf(via, original.repo, carrier, said, ctx);
  if (!net.files.length) throw why(`${name}'s diff changes nothing, so there is no patch to carry`);
  for (const f of net.files) {
    const g = held.files.find((x) => x.path === f.path);
    const gone = !g ? null : f.hunks.findIndex((h) => !g.hunks.some((k) => isSubsequence(h, k)));
    if (!g || gone !== -1)
      throw why(`${via} does not keep what ${name} changed in ${f.path}${g ? ` (its change at hunk ${gone + 1})` : ""}: a line of the resident's was changed afterwards, or the change was undone in whole or in part`);
    // ONE CHANGE PROVES ONE CHANGE: each hunk is found on its own, so a line the resident adds or removes more than once
    // must be in the carrier's net change as often (byte for byte, with its mark), or one undone hides behind one kept.
    const short = [...new Set(f.hunks.flat())].find((l) => timesOf(g.hunks, l) < timesOf(f.hunks, l));
    if (short !== undefined)
      throw why(`${via} keeps ${timesOf(g.hunks, short)} of the ${timesOf(f.hunks, short)} times ${name} ${short[0] === "+" ? "adds" : "removes"} a line in ${f.path} ("${quoted(short)}"): one of those changes was undone, and one that stands can't prove two`);
    // A removal still stands only if the carrier doesn't add that line back: anywhere in the file, whitespace aside,
    // more often than the resident's own change adds it. A house line of the same text can't be told from it.
    const back = [...new Set(f.hunks.flat().filter((l) => l[0] === "-").map(bareLine))]
      .find((k) => addsOf(g.hunks, k) > addsOf(f.hunks, k));
    if (back !== undefined) {
      const line = f.hunks.flat().find((l) => l[0] === "-" && bareLine(l) === back);
      throw why(`${via} adds back in ${f.path} a line ${name} removed ("${quoted(line)}"), so the removal can't be shown to stand: the change was undone in part, or the house adds the same line, whitespace aside, elsewhere in the file`);
    }
    // EACH CHANGE ITS OWN LINES: the resident's hunks, in order, each take carrier line occurrences no earlier hunk took, in
    // order within one carrier hunk, so one ordered occurrence can't stand for two changes while the other is reversed. The
    // match is greedy (first fit): a shape it can't untangle refuses, and a founder records it.
    const taken = g.hunks.map((k) => k.map(() => false));
    const alone = f.hunks.findIndex((h) => !g.hunks.some((k, i) => takeInOrder(h, k, taken[i])));
    if (alone !== -1)
      throw why(`${via} keeps ${name}'s change in ${f.path} at hunk ${alone + 1} only in lines another of its changes there already accounts for: one of those changes was undone or reordered, and one that stands can't prove two`);
  }
  return { ref: via, link: `https://github.com/postmark-town/${original.repo}/pull/${carrier.number}`, sha: carrier.merge_commit_sha, commits: mine.length };
}

/** The same commit author: name, email and date, as a carry that takes the resident's commits over keeps them. */
const sameAuthor = (a, b) => {
  const x = a?.commit?.author, y = b?.commit?.author;
  return Boolean(x && y && x.name && x.email && x.date && x.name === y.name && x.email === y.email && x.date === y.date);
};

/** A diff line's text without its +/- mark or any whitespace: what a line put back is compared by. */
const bareLine = (l) => l.slice(1).replace(/\s+/g, "");
/** How many lines the hunks add whose bare text is `k`. */
const addsOf = (hunks, k) => hunks.reduce((n, h) => n + h.filter((l) => l[0] === "+" && bareLine(l) === k).length, 0);
/** How many times the hunks hold exactly `line` (its mark and bytes). */
const timesOf = (hunks, line) => hunks.reduce((n, h) => n + h.filter((l) => l === line).length, 0);
/** A diff line for a refusal: its text, trimmed and cut at 60 characters. */
const quoted = (l) => { const t = l.slice(1).trim(); return t.length > 60 ? `${t.slice(0, 60)}…` : t; };

/** Is `small` (lines) in `big` (lines), in order? One hunk of the resident's within one of the carrier's. */
const isSubsequence = (small, big) => {
  let i = 0;
  for (const line of big) if (i < small.length && line === small[i]) i++;
  return i === small.length;
};

/** Is `small` in `big`, in order, over lines `used` doesn't hold yet? If so they are marked used and it answers true; else nothing is marked. */
const takeInOrder = (small, big, used) => {
  const at = [];
  for (let j = 0; j < big.length && at.length < small.length; j++) if (!used[j] && big[j] === small[at.length]) at.push(j);
  if (at.length < small.length) return false;
  for (const j of at) used[j] = true;
  return true;
};

/** One pull request's commits, as GitHub lists them, bounded to one page and held to the count its JSON states; or the refusal. */
async function commitsOf(name, repo, pr, { carrier, carried }, ctx) {
  const n = pr?.commits;
  if (!Number.isSafeInteger(n) || n < 1)
    throw refuse(503, `GitHub could not say how many commits ${name} has, so the office cannot prove ${carrier} carries ${carried}`, NO_DOUBT, { field: "link" });
  if (n > CARRY_COMMITS_MAX)
    throw refuse(422, `${name} has ${n} commits, more than the ${CARRY_COMMITS_MAX} the office compares, so the carry can't be checked`, CARRY_HOW, { field: "link" });
  const got = await githubGet(`/repos/postmark-town/${repo}/pulls/${pr.number}/commits?per_page=${CARRY_COMMITS_MAX}`, ctx);
  const list = got?.status === 200 && Array.isArray(got.body) ? got.body : null;
  if (!list || list.length !== n || list.some((c) => !SHA_RE.test(String(c?.sha ?? ""))))
    throw refuse(503, `GitHub could not list ${name}'s commits, so the office cannot prove ${carrier} carries ${carried}`, NO_DOUBT, { field: "link" });
  return list;
}

const commitChanges = new WeakMap();   // ctx -> Map(sha -> change): a carrier commit is read once per advance
/** One commit's change as git writes it (its diff, parsed by changesOf), held to the counts GitHub states for it; or the refusal. */
async function commitChangeOf(name, repo, sha, { carrier, carried }, ctx) {
  let memo = commitChanges.get(ctx);
  if (!memo) commitChanges.set(ctx, (memo = new Map()));
  if (memo.has(sha)) return memo.get(sha);
  const cannot = () => refuse(503, `GitHub could not serve ${name}'s commit ${sha.slice(0, 9)}, so the office cannot prove ${carrier} carries ${carried}`, NO_DOUBT, { field: "link" });
  const meta = await githubGet(`/repos/postmark-town/${repo}/commits/${sha}`, ctx);
  const diff = await githubGet(`/repos/postmark-town/${repo}/commits/${sha}`, { ...ctx, diff: true });
  if (meta?.status !== 200 || diff?.status !== 200 || !Buffer.isBuffer(diff.body)) throw cannot();
  const want = { files: Array.isArray(meta.body?.files) ? meta.body.files.length : null, add: meta.body?.stats?.additions, del: meta.body?.stats?.deletions };
  if (!Number.isSafeInteger(want.files) || !Number.isSafeInteger(want.add) || !Number.isSafeInteger(want.del)) throw cannot();
  const files = changesOf(diff.body.toString("latin1"), `${name}'s commit ${sha.slice(0, 9)}`);
  const have = { files: files.length, add: files.reduce((s, f) => s + f.add, 0), del: files.reduce((s, f) => s + f.del, 0) };
  if (have.files !== want.files || have.add !== want.add || have.del !== want.del)
    throw refuse(422, `${name}'s commit ${sha.slice(0, 9)} diff (${have.files} files, +${have.add} −${have.del}) is not the commit's own (${want.files} files, +${want.add} −${want.del}): cut short, so the carry can't be checked`, CARRY_HOW, { field: "link" });
  const change = { bytes: diff.body, files };
  memo.set(sha, change);
  return change;
}

/** Exactly the same change: git's stable patch-id, then every file's header and changed lines byte for byte (whitespace counted). */
async function sameChange(a, b, { carrier, carried }) {
  if (a.files.length !== b.files.length || a.files.some((f, i) => f.path !== b.files[i].path || f.id !== b.files[i].id || f.changed !== b.files[i].changed)) return false;
  try { return (await patchIdOf(a.bytes)) === (await patchIdOf(b.bytes)); }
  catch { throw refuse(503, `the office could not compute a patch-id, so it cannot prove ${carrier} carries ${carried}`, NO_DOUBT, { field: "link" }); }
}

const files = (n) => `${Number.isSafeInteger(n) ? n : "?"} ${n === 1 ? "file" : "files"}`;
const num = (n) => (Number.isSafeInteger(n) ? n : "?");

/**
 * One PR's net diff at the base and head commits its own JSON names, read as
 * bytes and parsed (changesOf), and held to the counts GitHub states for the
 * PR: `{ bytes, files }`, or the refusal.
 */
async function netDiffOf(name, repo, pr, { carrier, carried }, ctx) {
  const base = String(pr?.base?.sha ?? ""), head = String(pr?.head?.sha ?? "");
  if (!SHA_RE.test(base) || !SHA_RE.test(head))
    throw refuse(503, `GitHub could not show ${name}'s commits, so the office cannot prove ${carrier} carries ${carried}`, NO_DOUBT, { field: "link" });
  const got = await githubGet(`/repos/postmark-town/${repo}/compare/${base}...${head}`, { ...ctx, diff: true });
  if (got?.status !== 200 || !Buffer.isBuffer(got.body))
    throw refuse(503, `GitHub could not serve ${name}'s diff (too large, unreadable or GitHub down), so the office cannot prove ${carrier} carries ${carried}`, NO_DOUBT, { field: "link" });
  const parsed = changesOf(got.body.toString("latin1"), name);
  const have = { files: parsed.length, add: 0, del: 0 };
  for (const f of parsed) { have.add += f.add; have.del += f.del; }
  const want = { files: pr.changed_files, add: pr.additions, del: pr.deletions };
  if (have.files !== want.files || have.add !== want.add || have.del !== want.del)
    throw refuse(422, `${name}'s diff (${files(have.files)}, +${have.add} −${have.del}) is not the pull request's own (${files(want.files)}, +${num(want.add)} −${num(want.del)}): cut short, or against another base, so the carry can't be checked`,
      CARRY_HOW, { field: "link" });
  return { bytes: got.body, files: parsed };
}

/**
 * A net diff as git writes it, per file: `{ path, id, changed, hunks, add, del }`, where
 * `id` is its ---/+++ and new/deleted-file lines and `changed` its added, removed
 * and no-newline lines, hunk by hunk, byte for byte (the text is read as latin1,
 * one char a byte); `hunks` is each hunk's added and removed lines alone, in order
 * (the fourth wall's resident lines, QUA-13). The index line and each hunk's @@ line (its line numbers and
 * section heading) are left out, as patch-id leaves them. A binary, rename, copy or mode change, a path git would
 * quote, a hunk that is not its header's length, or any line it does not read
 * refuses.
 */
function changesOf(text, name) {
  const out = [];
  const holds = (what, path) => refuse(422, `${name}'s diff holds ${what} (${path}), which the office does not compare, so the carry can't be checked`, CARRY_HOW, { field: "link" });
  let file = null, left = null;   // left: the hunk's lines still owed, { old, new }
  const close = () => {
    if (left && (left.old > 0 || left.new > 0))
      throw refuse(422, `${name}'s diff has a hunk shorter than its header in ${file.path}: cut short, so the carry can't be checked`, CARRY_HOW, { field: "link" });
    left = null;
  };
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      if (file) close();
      const m = /^diff --git a\/(\S+) b\/(\S+)$/.exec(line);
      if (!m) throw holds("a path the office does not read", line.slice("diff --git ".length, 100));
      file = { path: m[1], head: [], changed: [], hunks: [], add: 0, del: 0 };
      out.push(file);
      continue;
    }
    if (!file) throw holds("a line before its first file", "its start");
    let h;
    if ((h = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line))) {
      close();
      left = { old: h[1] === undefined ? 1 : Number(h[1]), new: h[2] === undefined ? 1 : Number(h[2]) };
      file.changed.push("@@");
      file.hunks.push([]);
      continue;
    }
    if (left) {
      const c = line[0];
      if (c === "\\") { file.changed.push(line); continue; }
      if (c === " " && left.old > 0 && left.new > 0) { left.old--; left.new--; continue; }
      if (c === "-" && left.old > 0) { left.old--; file.del++; file.changed.push(line); file.hunks.at(-1).push(line); continue; }
      if (c === "+" && left.new > 0) { left.new--; file.add++; file.changed.push(line); file.hunks.at(-1).push(line); continue; }
      throw holds("a line the office does not read", file.path);
    }
    if (/^index [0-9a-f]{7,64}\.\.[0-9a-f]{7,64}(?: 100644| 100755)?$/.test(line)) continue;
    if (/^(?:new|deleted) file mode 100(?:644|755)$/.test(line) || /^--- (?:a\/\S+|\/dev\/null)$/.test(line) || /^\+\+\+ (?:b\/\S+|\/dev\/null)$/.test(line)) {
      file.head.push(line);
      continue;
    }
    if (/^(?:Binary files |GIT binary patch)/.test(line)) throw holds("a binary change", file.path);
    if (/^(?:rename|copy) (?:from|to) |^(?:dis)?similarity index /.test(line)) throw holds("a rename or copy", file.path);
    if (/^(?:old|new) mode /.test(line)) throw holds("a mode change", file.path);
    throw holds("a line the office does not read", file.path);
  }
  if (file) close();
  return out.map((f) => ({ path: f.path, id: f.head.join("\n"), changed: f.changed.join("\n"), hunks: f.hunks, add: f.add, del: f.del }));
}

/**
 * git's stable patch-id of a diff's bytes, handed on stdin to a fixed command.
 * Anything but one 40-hex id rejects, so two diffs git can't identify never
 * agree by both answering nothing (measured, git 2.43.0: every parsed diff,
 * down to a bare `diff --git` line, gets an id).
 */
const patchIdOf = (bytes) => new Promise((resolve, reject) => {
  const git = execFile("git", ["patch-id", "--stable"], { encoding: "utf8", timeout: PATCH_ID_TIMEOUT_MS, windowsHide: true }, (err, out) => {
    const id = String(out ?? "").split(" ")[0];
    return err || !SHA_RE.test(id) ? reject(err ?? new Error("git patch-id gave no id")) : resolve(id);
  });
  git.stdin.on("error", () => {});
  git.stdin.end(bytes);
});

/**
 * One GET against the town's GitHub, for the stage guard (bug-stage-guard.mjs):
 * `{ status, body }` for any answer GitHub gives (404 included), or null when
 * it could not be read at all (no answer, a timeout, a rate limit, a 5xx, a
 * refused token with the keyless retry refused too). The same token, the same
 * keyless retry on a 401 and the same test override as githubAuthorOf.
 * `diff: true` asks for the text of a diff instead (application/vnd.github.diff),
 * and `body` is its bytes as GitHub sent them (a carried fix, § carriedFixOf).
 */
export async function githubGet(apiPath, { env = process.env, fetchImpl = fetch, diff = false } = {}) {
  const api = String(env.GITHUB_API_URL ?? GITHUB_API).replace(/\/+$/, "");
  const token = api === GITHUB_API ? readToken(env) : null;
  const plain = { accept: diff ? "application/vnd.github.diff" : "application/vnd.github+json", "user-agent": "postmark-office", "x-github-api-version": "2022-11-28" };
  const headers = { ...plain, ...(token ? { authorization: `Bearer ${token}` } : {}) };
  try {
    const url = `${api}${apiPath}`;
    let res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
    if (token && res.status === 401) res = await fetchImpl(url, { headers: plain, signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
    if (res.status === 404 || res.status === 410) return { status: 404, body: null };
    if (!res.ok) return null;
    return { status: res.status, body: diff ? Buffer.from(await res.arrayBuffer()) : await res.json() };
  } catch { return null; }
}

/** The household a handle stands in, as the act would be filed: `hh:<slug>`, else `solo:<handle>`. */
function keyOfHandle(handle, registry, pins) {
  const { slug } = resolveHouse(handle, registry, pins, { via: [VIA.RESIDENT, VIA.PIN] });
  return slug ? `hh:${slug}` : `solo:${handle}`;
}

/** Every household an account id is bound to: its house by accounts[], and the house of each handle pinned to it. */
export function householdsOfAccount(id, registry, pins) {
  const out = new Set();
  const { slug } = resolveHouse({ ghId: id }, registry, {}, { via: VIA.ACCOUNT });
  if (slug) out.add(`hh:${slug}`);
  for (const [handle, pin] of Object.entries(pins ?? {})) {
    if (pin?.id != null && Number(pin.id) === Number(id)) out.add(keyOfHandle(handle, registry, pins));
  }
  return out;
}

/**
 * Judge the credit against the work's author. Pure. `author` is
 * `{ gh: { id, login } }` or `{ letter: { id, from } }`; `registry` and `pins`
 * are the store's, folded. Throws the refusal, or returns nothing.
 */
export function judgeEarnedCredit({ to, credit, link, earned }, author, { registry, pins }) {
  const teach = EARNED_BY[to];
  const creditFounder = FOUNDER_HANDLES.includes(credit);
  if (author?.gh) {
    const { id, login } = author.gh;
    const who = `GitHub account ${login || "?"} (id ${id})`;
    // Starforge's own Apps (bugs.mjs § HOUSE_APPS): an App's PR earns wright fixed, its issue comment wright
    // diagnosed or briefed, and nothing else for anyone (POS-867; Wright, 2026-11-07 17:16:15Z).
    if (HOUSE_APPS.some((a) => a.bot_id === id && `${a.slug}[bot]` === login)) {
      const comment = earned?.kind === "comment" && !author.gh.pull;
      if (to === STATE_FIXED ? !author.gh.pull : !comment)
        throw refuse(422, `${link} was written by one of Starforge's own Apps, ${who}, and an App's pull request earns only fixed, and its issue comment only diagnosed or briefed`, teach, { field: "link" });
      if (credit !== HOUSE_APP_CREDIT)
        throw refuse(422, `${link} was written by one of Starforge's own Apps, ${who}, and an App's work credits only ${HOUSE_APP_CREDIT}`, teach, { field: "credit" });
      return;
    }
    const authorFounder = Object.hasOwn(FOUNDER_ACCOUNTS, String(id));
    // A founder's PR never earns diagnosed or briefed, for anyone (#3757's link).
    if (authorFounder && author.gh.pull && (to === "diagnosed" || to === "briefed"))
      throw refuse(422, `${link} is a founder's pull request (${who}), and a founder's pull request never earns ${to}`,
        `${teach} — the founders' own builds are paid at fixed`, { field: "link" });
    if (authorFounder && !creditFounder)
      throw refuse(422, `${link} was written by a founder's account, ${who}, and a founder's work credits only ${FOUNDER_HANDLES.join(" or ")}`, teach, { field: "credit" });
    if (!authorFounder && creditFounder)
      throw refuse(422, credit === HOUSE_APP_CREDIT
        ? `only a founder's account or one of Starforge's own Apps earns ${credit} ${to}, and ${link} was written by ${who}`
        : `only a founder's account earns ${credit} a stage, and ${link} was written by ${who}`, teach, { field: "credit" });
    if (authorFounder) return;
    const bound = householdsOfAccount(id, registry, pins);
    if (!bound.size)
      throw refuse(422, `${link} was written by ${who}, which is bound to no household here`,
        `${teach}, and the author's account must be bound by id to the credited resident's household, as at sign-in`, { field: "credit" });
    const want = keyOfHandle(credit, registry, pins);
    if (!bound.has(want))
      throw refuse(422, `${link} was written by ${who}, of ${[...bound].join(", ")}, and ${credit} stands in ${want}`,
        `${teach}: credit a resident of the author's household, or link ${credit}'s own work`, { field: "credit" });
    return;
  }
  // A letter, and the bug's own post (POS-1105): one rule, its writer or their household; a founder's credits only a founder.
  const sent = author?.letter ? { ...author.letter, noun: "letter", is: "is from", whose: "the letter's sender" }
    : author?.post ? { ...author.post, noun: "post", is: "was written by", whose: "its reporter" } : null;
  if (sent) {
    const { id, from, noun, is, whose } = sent;
    const fromFounder = FOUNDER_HANDLES.includes(from);
    if (fromFounder !== creditFounder)
      throw refuse(422, fromFounder
        ? `${noun} "${id}" ${is} ${from}, a founder, and a founder's work credits only ${FOUNDER_HANDLES.join(" or ")}`
        : `only a founder's own ${noun} earns ${credit} a stage, and ${noun} "${id}" ${is} ${from}`, teach, { field: "credit" });
    if (from === credit || fromFounder) return;
    const want = keyOfHandle(credit, registry, pins);
    const have = keyOfHandle(from, registry, pins);
    if (have !== want)
      throw refuse(422, `${noun} "${id}" ${is} ${from}, of ${have}, and ${credit} stands in ${want}`,
        `${teach}: credit ${whose} or a resident of their household`, { field: "credit" });
    return;
  }
  throw refuse(503, `the office could not prove who wrote ${link}`, "nothing was written: the office never pays a stage on doubt — ask again shortly", { field: "link" });
}

// ── THE BUG'S OWN POST (POS-1105) ───────────────────────────────────────────
//
// Wright's § 3b (CORE-105): "The cause has to be in the text the reporter
// wrote, dated by the act that wrote it." A report carries its words in two
// fields, the body and the steps, and the post's own acts say who last wrote
// EACH, and when (the review of #1167 at d1f298c2: one date for both named a
// cause by an act that wrote only the other field):
//   · the `post` act writes the body, and the steps when it sends them. Its
//     actor is the reporter; when a hand put it up on their behalf (`for`), it
//     names that `hand`, and the words are the hand's transcription.
//   · an `amend` writes only the fields its `changed` names. It is the
//     reporter's own when its actor is the reporter and it names no hand.
// So each field stands as written by the last act that wrote it: the reporter's
// own words, dated by that act, or a hand's, which are never counted as the
// reporter's. A hand's edit is not permanent: a field the reporter writes again
// is theirs from that act, and a hand's edit to one field leaves the other as
// it was. Title, issue and record are not the report's words, and an amend of
// them dates nothing. The receipt names each field's writer, act and date, and
// the checker judges which field, if either, names the cause. The office
// refuses only when neither field stands in the reporter's own words, or the
// acts are missing or cannot be read; nothing is written.
const OWN_TEXT = Object.freeze(["body", "steps"]);
const OWN_POST_HOW = (to) => `${EARNED_BY[to]} — the post's own link is earned by the words its reporter wrote: a body or steps a hand put up or last rewrote is not theirs, so link the letter or comment the reporter wrote`;
const NO_DOUBT_ACTS = "nothing was written: the office never pays a stage on doubt — ask again shortly";
const actPayload = (a) => (typeof a.payload === "string" ? JSON.parse(a.payload) : (a.payload ?? {}));
const was = (field) => (field === "steps" ? "were" : "was");

/**
 * Who last wrote each of the bug's own post's words, and when: `{ from, fields:
 * { body, steps? } }`, each `{ act, at, by, own }` (`own`: the reporter's own
 * words; `by`: the reporter, or the hand that wrote them), from the post's
 * `post` and `amend` acts, oldest first. Refuses when no field is the
 * reporter's own, or the acts are missing or unreadable. Pure. `to` is the stage
 * the link earns, for the refusals' teaching.
 */
export function ownPostEvidenceOf(id, acts, to = "diagnosed") {
  const how = OWN_POST_HOW(to);
  const mine = (acts ?? []).filter((a) => a.object === id);
  const posted = mine.find((a) => a.action === ACT_POST);
  if (!posted || !posted.actor)
    throw refuse(422, `the office holds no post act for "${id}", so it cannot show who wrote its words`, how, { field: "link" });
  const reporter = String(posted.actor);
  const fields = {};
  const wrote = (field, a, hand) => {
    const at = new Date(a.at);
    if (Number.isNaN(at.getTime()))
      throw refuse(503, `the office could not read when "${id}"'s ${field} was written (act ${a.id})`, NO_DOUBT_ACTS, { field: "link" });
    const own = !hand && String(a.actor) === reporter;
    fields[field] = { act: a.id, at: at.toISOString(), by: own ? reporter : String(hand ?? a.actor), own };
  };
  try {
    const p = actPayload(posted);
    wrote("body", posted, p.hand);
    if (p.fields?.steps !== undefined) wrote("steps", posted, p.hand);
    for (const a of mine.filter((x) => x.action === ACT_AMEND_POST)) {
      const q = actPayload(a);
      for (const field of (Array.isArray(q.changed) ? q.changed : []).filter((k) => OWN_TEXT.includes(k))) wrote(field, a, q.hand);
    }
  } catch (e) {
    if (e?.code === 422 || e?.code === 503) throw e;
    throw refuse(503, `the office could not read the acts of "${id}", so it cannot show who wrote its words`, NO_DOUBT_ACTS, { field: "link" });
  }
  if (!Object.values(fields).some((f) => f.own))
    throw refuse(422, `no word of "${id}"'s report stands as ${reporter}'s own: ${Object.entries(fields).map(([k, f]) => `its ${k} ${was(k)} last written by ${f.by}'s hand (act ${f.act})`).join(", and ")}`, how, { field: "link" });
  return { from: reporter, fields };
}

/** The receipt's words for the own post's evidence: each field's writer, act and date, and which are not the reporter's. */
export function ownWordsReceipt({ from, fields }) {
  const own = Object.entries(fields).filter(([, f]) => f.own).map(([k, f]) => `its ${k} written by act ${f.act} (${f.at})`);
  const not = Object.entries(fields).filter(([, f]) => !f.own).map(([k, f]) => `its ${k} ${was(k)} last written by ${f.by}'s hand (act ${f.act}, ${f.at}), so ${k === "steps" ? "they are" : "it is"} not ${from}'s and earn${k === "steps" ? "" : "s"} nothing`);
  return `, the report's own words by ${from}: ${own.join(", and ")}${not.length ? `; ${not.join("; ")}` : ""}`;
}

/**
 * The write's half: the registry, and a letter or the bug's own post's acts
 * when the link is one, read through the write's own client, then judged. `gh`
 * is githubAuthorOf's answer, read before the transaction opened. Answers the
 * own post's evidence, `{ from, fields }`, for the receipt; otherwise nothing.
 */
export async function judgeEarnedCreditVia(client, j, gh) {
  const rows = await registryRowsVia(client);
  const folded = { registry: registryFromRows(rows), pins: pinsFromRows(rows) };
  if (j.earned.kind === "post") {
    let acts;
    try {
      ({ rows: acts } = await client.query(
        "SELECT id, object, action, actor, at, payload FROM acts WHERE class = $1 AND object = ANY($2) AND action = ANY($3) ORDER BY id",
        [BUG_CLASS, [j.earned.id], [ACT_POST, ACT_AMEND_POST]]));
    } catch {
      throw refuse(503, `the office could not read the acts of "${j.earned.id}", so it cannot show who wrote its words`, "nothing was written: the office never pays a stage on doubt — ask again shortly", { field: "link" });
    }
    const ev = ownPostEvidenceOf(j.earned.id, acts, j.to);
    judgeEarnedCredit(j, { post: { id: j.earned.id, from: ev.from } }, folded);
    return ev;
  }
  // a carried fix links the resident's own PR (QUA-13), so it is judged as that PR's work, as any fix
  if (j.earned.kind !== "letter")
    return judgeEarnedCredit(j, gh ? { gh } : null, folded);
  const row = (await client.query("SELECT json FROM town_letters WHERE id = $1", [j.earned.id])).rows[0];
  const from = row ? JSON.parse(row.json)?.from : null;
  if (!from)
    throw refuse(422, `no letter "${j.earned.id}" in the town's mail`,
      `${EARNED_BY[j.to]} — a letter link is the letter's id, as town { read: "letter" } reads it`, { field: "link" });
  return judgeEarnedCredit(j, { letter: { id: j.earned.id, from: String(from) } }, folded);
}
