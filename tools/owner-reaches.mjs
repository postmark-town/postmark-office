#!/usr/bin/env node
// owner-reaches.mjs — the shared side and the World's side never reach into each other in more places than today (CORE-439).
//
// A REACH is one file importing another across the line: a file that tools/owners.txt names `shared` importing one it names
// `world`, or the other way. A file that is both, or `both?`, or has no line, is on neither side, so nothing it imports or is
// imported by is a reach. The names come from tools/owners.mjs (`parseList`, `ownerOf`): this tool keeps no list of its own.
//
// WHAT IS COUNTED. Every .mjs, .js and .cjs file outside test/, vendor/ and node_modules/, at a commit, read as text and never
// run. An import is `import … from "x"`, `export … from "x"`, `import "x"` and `import("x")` with a written string; a
// relative one is resolved like Node (the path as written, then .mjs, .js, /index.mjs, /index.js) to a file at that same
// commit. A written string's escapes are decoded as Node decodes them, and a written `import("x")` inside a template's `${}` is
// code and counts. A bare package, a `node:` module, an import whose path is computed (`import(pathToFileURL(…))`) and any
// `require(…)` are not reaches this tool can see: they are said in docs/owner-reaches.md. Comments and the insides of strings
// are not imports. A code file that can't be read stops the count; it is never read as empty.
//
// A PULL REQUEST is judged against where it started: the commit it branched from (the merge base of its base and head) and
// its head, both counted with the SAME list, the head's (a branch that has no list yet goes by this tool's own). A reach at the
// head that the base did not have is refused, whoever opened it, with the file and line, and what to do instead. One that
// goes away passes, and it can't come back, because the next pull request starts from a base without it. A renamed file keeps
// its reaches. A pull request that brings main or a train in only reports what it carries: its head is main or train/… in this
// repository, or it is the house's and its head carries work of main or another train that its base doesn't have (Git's answer,
// not its name). A reach that neither its base nor the branch it brings in had is new, and refused like any other.
//
// A NEW FILE WITHOUT A NAME (`ownerOf` says `by: "none"`: no line of its own, no folder's, and no file a test is named for) is
// refused with the line to add. A file in a named folder (`folder`) or a test named for a listed file (`test`) has its name. A
// resident's pull request is told, not refused: the house adds the line when it carries the work. Who opened it is GitHub's
// answer, never the description's.
//
// AN EXCEPTION: the reach, its reason written beside it in tools/owner-reach-exceptions.json, and a formal approval, at the exact
// head, by one of the leads who may grant it, and never by whoever opened the pull request (Jetto, 1 January 2027). Rivet for
// the shared side; where Rivet opened it, Jetto; one Jetto opened needs Rivet. The file alone grants nothing, and a pull request
// whose author GitHub doesn't name can be granted none.
//
// IT WATCHES FIRST. Until OWNER_REACHES_BLOCK is 1 it exits 0 whatever it finds, and says "would refuse" where it would.
//
//   REPO=postmark-town/postmark-office PR=<n> HEAD_SHA=<sha> BASE_SHA=<sha> GH_TOKEN=… node tools/owner-reaches.mjs
//   node tools/owner-reaches.mjs --base <sha> --head <sha> [--resident | --join] [--others <sha>,…] [--repo <dir>]   (no GitHub)
//   node tools/owner-reaches.mjs --at <sha> [--repo <dir>]                                         (the reaches at one commit)
//
// Exit 0: nothing new, or it only watches. 1: refused. 2: it could not tell. docs/owner-reaches.md says the rest.

import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { LIST, parseList, ownerOf } from "./owners.mjs";

export const EXCEPTIONS = "tools/owner-reach-exceptions.json";
/** Who may say yes to an exception: Backend's agent lead, and Jetto when Rivet is away; never on a pull request they opened. */
export const EXCEPTION_APPROVERS = Object.freeze(["rivet-starforge[bot]", "jetto-starforge[bot]"]);
const SIDE_WORD = { shared: "the shared side", world: "the World's side" };

// ── reading a file as data ──────────────────────────────────────────────────

const REGEX_AFTER_WORD = new Set(["return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield", "await"]);
const REGEX_AFTER_CHAR = "(,=:[!&|?{};+-*%<>~^";

const SIMPLE_ESCAPES = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", 0: "\0" };

/** The value of one escape in a string or template, starting at the backslash `s[j]`: `{ v, next, lines }`. Decodes what the
 *  language decodes (\x, \u, \u{}, the one-letter escapes, a line continuation) so that a written path reads as Node reads it.
 *  Only text is decoded; nothing is evaluated. Pure. */
function escapeAt(s, j) {
  const c = s[j + 1] ?? "";
  if (c === "\r" || c === "\n") { const next = c === "\r" && s[j + 2] === "\n" ? j + 3 : j + 2; return { v: "", next, lines: "\n" }; }
  if (c === "x" && /^[0-9a-f]{2}$/i.test(s.slice(j + 2, j + 4))) return { v: String.fromCharCode(parseInt(s.slice(j + 2, j + 4), 16)), next: j + 4, lines: "" };
  if (c === "u" && s[j + 2] === "{") {
    const end = s.indexOf("}", j + 3), hex = s.slice(j + 3, end);
    if (end > 0 && /^[0-9a-f]{1,6}$/i.test(hex) && parseInt(hex, 16) <= 0x10ffff) return { v: String.fromCodePoint(parseInt(hex, 16)), next: end + 1, lines: "" };
  }
  if (c === "u" && /^[0-9a-f]{4}$/i.test(s.slice(j + 2, j + 6))) return { v: String.fromCharCode(parseInt(s.slice(j + 2, j + 6), 16)), next: j + 6, lines: "" };
  return { v: SIMPLE_ESCAPES[c] ?? c, next: j + 2, lines: "" };
}

/** Blank a JavaScript source's comments and lift out its strings: `code` keeps the shape (same lines), each string or plain
 *  template is `\u0001<n>\u0002`, and `lits[n]` is its text (null for a template with `${}`). Pure. */
function lex(src, start = 0, inExpr = false) {
  const s = String(src), lits = [];
  let code = "", i = start, depth = 0, lastChar = "", lastWord = "";
  const put = (t) => { code += t; const m = /(\S)\s*$/.exec(t); if (m) lastChar = m[1]; };
  const nl = (t) => t.replace(/[^\n]/g, "");
  while (i < s.length) {
    const c = s[i], d = s[i + 1];
    if (inExpr && c === "}" && depth === 0) return { code, lits, end: i };
    if (c === "/" && d === "/") { const j = s.indexOf("\n", i); i = j < 0 ? s.length : j; continue; }
    if (c === "/" && d === "*") { const j = s.indexOf("*/", i + 2); const k = j < 0 ? s.length : j + 2; code += nl(s.slice(i, k)) || " "; i = k; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1, v = "", lines = "";
      while (j < s.length && s[j] !== c && s[j] !== "\n") {
        if (s[j] === "\\") { const e = escapeAt(s, j); v += e.v; lines += e.lines; j = e.next; } else v += s[j++];
      }
      lits.push(v); put(`\u0001${lits.length - 1}\u0002${lines}`); lastWord = ""; i = j + 1; continue;
    }
    if (c === "`") {
      // the template's own text is one literal (null when it has a `${}`); each `${}` is code, and its imports are kept, in
      // order and on their lines, after the template's mark
      const slot = lits.length;
      lits.push(null);
      let j = i + 1, v = "", plain = true, tail = "";
      while (j < s.length && s[j] !== "`") {
        if (s[j] === "\\") { const e = escapeAt(s, j); v += e.v; tail += e.lines; j = e.next; continue; }
        if (s[j] === "$" && s[j + 1] === "{") {
          plain = false;
          const inner = lex(s, j + 2, true), off = lits.length;
          lits.push(...inner.lits);
          tail += ` ${inner.code.replace(/\u0001(\d+)\u0002/g, (_, k) => `\u0001${Number(k) + off}\u0002`)} `;
          j = inner.end + 1;
          continue;
        }
        if (s[j] === "\n") tail += "\n";
        v += s[j++];
      }
      lits[slot] = plain ? v : null;
      put(`\u0001${slot}\u0002${tail}`); lastChar = "a"; lastWord = ""; i = j + 1; continue;
    }
    if (c === "/" && (lastChar === "" || REGEX_AFTER_CHAR.includes(lastChar) || REGEX_AFTER_WORD.has(lastWord))) {
      let j = i + 1, cls = false;
      while (j < s.length && s[j] !== "\n" && (cls || s[j] !== "/")) { if (s[j] === "\\") j++; else if (s[j] === "[") cls = true; else if (s[j] === "]") cls = false; j++; }
      while (/[a-z]/i.test(s[j + 1] ?? "")) j++;
      put(" /re/ "); lastChar = "/"; lastWord = "re"; i = j + 1; continue;
    }
    if (/[A-Za-z_$]/.test(c)) { const m = /^[A-Za-z_$][\w$]*/.exec(s.slice(i, i + 64)); put(m[0]); lastWord = m[0]; lastChar = "a"; i += m[0].length; continue; }
    if (inExpr && c === "{") depth++;
    if (inExpr && c === "}") depth--;
    code += c; if (!/\s/.test(c)) { lastChar = c; lastWord = ""; }
    i++;
  }
  return { code, lits, end: i };
}

const IMPORT_FORMS = [
  /(?<![.\w$])import\s*\(\s*\u0001(\d+)\u0002/g, // import("x")
  /(?<![.\w$])import\s*\u0001(\d+)\u0002/g, // import "x"
  /(?<![.\w$])(?:import|export)\b[^;\u0001]*?\bfrom\s*\u0001(\d+)\u0002/g, // import … from "x", export … from "x"
];

/** The modules a source imports, as written, each with the line it is on. Reads the text; runs nothing. Pure. */
export function specifiersOf(src) {
  const { code, lits } = lex(src);
  const seen = new Map();
  for (const re of IMPORT_FORMS) {
    for (const m of code.matchAll(re)) {
      const spec = lits[Number(m[1])];
      if (typeof spec !== "string" || !spec) continue;
      const line = code.slice(0, m.index + m[0].length).split("\n").length;
      if (!seen.has(spec) || seen.get(spec) > line) seen.set(spec, line);
    }
  }
  return [...seen].map(([spec, line]) => ({ spec, line })).sort((a, b) => a.line - b.line || a.spec.localeCompare(b.spec));
}

/** Where a relative import lands, like Node, among the paths `has` knows; null for a package, a `node:` module, or nothing there. Pure. */
export function resolveSpec(from, spec, has) {
  const bare = String(spec).replace(/[?#].*$/, "");
  if (!bare.startsWith("./") && !bare.startsWith("../")) return null;
  const at = posix.normalize(posix.join(posix.dirname(from), bare));
  if (at.startsWith("../") || at === "..") return null;
  for (const p of [at, `${at}.mjs`, `${at}.js`, `${at}/index.mjs`, `${at}/index.js`]) if (has(p)) return p;
  return null;
}

/** Is this path code the check reads? Tests, vendored copies and installed packages are not the Office's code. Pure. */
export const isCode = (p) => /\.(?:mjs|cjs|js)$/.test(p) && !/^(?:test|vendor)\//.test(p) && !/(?:^|\/)node_modules\//.test(p);

// ── the reaches at one commit ───────────────────────────────────────────────

/** Every reach across the line at one tree: `paths` is every file there, `read(path)` a code file's text. Sorted. Pure. */
export function reachesOf({ paths, read, list }) {
  const has = (p) => paths.has(p);
  const side = (p) => ownerOf(p, list).owner;
  const edges = [];
  for (const from of [...paths].filter(isCode).sort()) {
    const a = side(from);
    if (a !== "shared" && a !== "world") continue;
    const text = read(from);
    if (typeof text !== "string") throw new Error(`${from} could not be read, so its reaches can't be counted: nothing is counted from a partial tree`);
    for (const { spec, line } of specifiersOf(text)) {
      const to = resolveSpec(from, spec, has);
      if (!to || to === from) continue;
      const b = side(to);
      if ((b === "shared" || b === "world") && b !== a) edges.push({ from, to, line, way: `${a}→${b}` });
    }
  }
  const key = new Set();
  return edges.filter((e) => !key.has(`${e.from}\t${e.to}`) && key.add(`${e.from}\t${e.to}`));
}

/** How many reaches go each way. Pure. */
export const countOf = (edges) => ({ "shared→world": edges.filter((e) => e.way === "shared→world").length, "world→shared": edges.filter((e) => e.way === "world→shared").length });

// ── a pull request ──────────────────────────────────────────────────────────

/** Base against head. `renames` maps a base path to its head path, so a renamed file's reaches are not new. Pure. */
export function compare({ base, head, renames = new Map() }) {
  const moved = (p) => renames.get(p) ?? p;
  const was = new Set(base.map((e) => `${moved(e.from)}\t${moved(e.to)}`));
  const now = new Set(head.map((e) => `${e.from}\t${e.to}`));
  return {
    added: head.filter((e) => !was.has(`${e.from}\t${e.to}`)),
    removed: base.filter((e) => !now.has(`${moved(e.from)}\t${moved(e.to)}`)),
    counts: { base: countOf(base), head: countOf(head) },
  };
}

/** Who opened a pull request, from GitHub's own facts about it (never its description): "join" when its head is main or a train
 *  in this repository, "house" for the starforge seats and the repository's people, else "resident". A house pull request whose
 *  head carries another branch's work is a join too: `bringsIn` answers that from Git. Pure. */
export function kindOf(pr, repo) {
  const head = pr?.head ?? {};
  if (head.repo?.full_name === repo && (head.ref === "main" || /^train\//.test(head.ref ?? ""))) return "join";
  const u = pr?.user ?? {};
  if ((u.type === "Bot" && /-starforge\[bot\]$/.test(u.login ?? "")) || ["OWNER", "MEMBER", "COLLABORATOR"].includes(pr?.author_association)) return "house";
  return "resident";
}

/** The exception file's entries: `[{ from, to, reason }]`, a reason being words and not blank. A file that can't be read grants
 *  nothing and says so. Pure. */
export function readExceptions(text) {
  if (text == null) return { entries: [] };
  try {
    const j = JSON.parse(text);
    const entries = (Array.isArray(j?.exceptions) ? j.exceptions : []).filter((e) => typeof e?.from === "string" && typeof e?.to === "string" && typeof e?.reason === "string" && e.reason.trim().length >= 10);
    return { entries };
  } catch (e) { return { entries: [], error: `${EXCEPTIONS} is not JSON (${String(e.message).slice(0, 60)}), so it grants nothing` }; }
}

/** Who may grant an exception on a pull request `author` opened: the approvers, never the author. None when GitHub named no
 *  author, since then nobody can be shown not to be approving their own. Pure. */
export function eligibleFor(author, approvers = EXCEPTION_APPROVERS) {
  const a = String(author ?? "").trim().toLowerCase();
  return a ? approvers.filter((x) => x !== a) : [];
}

/** Which eligible lead said yes to this head commit: each one's newest review counts, and only a formal approval of exactly this
 *  commit. The pull request's author is never eligible, so an apparent self-approval grants nothing. null when none did. Pure. */
export function approvedBy(reviews, headSha, { author } = {}) {
  const eligible = eligibleFor(author);
  const latest = new Map();
  for (const r of [...(reviews ?? [])].sort((a, b) => String(a.submitted_at).localeCompare(String(b.submitted_at)))) {
    const who = String(r?.user?.login ?? "").toLowerCase();
    if (eligible.includes(who) && ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(r.state)) latest.set(who, r);
  }
  const yes = [...latest.values()].find((r) => r.state === "APPROVED" && r.commit_id === headSha);
  return yes ? yes.user.login : null;
}

const LEAD_NAME = { "rivet-starforge[bot]": "Rivet", "jetto-starforge[bot]": "Jetto" };

/** Whose approval an exception still waits for, in words. `eligible` is eligibleFor's answer, or null in a run that reads no
 *  GitHub. Pure. */
export function whoseYes(eligible, author) {
  if (eligible === null) return "an eligible lead's approval of this commit, which only a run on the pull request can read";
  if (!eligible.length) return "nobody's: GitHub didn't say who opened this pull request, so no exception can be granted";
  const names = eligible.map((x) => `${LEAD_NAME[x] ?? x} (${x})`);
  if (eligible.length === EXCEPTION_APPROVERS.length) return `${names[0]}'s approval of this commit, or ${names[1]}'s when Rivet is away`;
  return `${names.join(" or ")}'s approval of this commit: ${author} opened it, and nobody approves their own`;
}

/** The verdict. `cmp` from compare, `unnamed` the new files with no name, `kind` from kindOf, `exceptions` the head's entries,
 *  `approver` from approvedBy (null in a run that read no reviews), `waitFor` whoseYes' words for a reason still waiting. Pure. */
export function decide({ cmp, unnamed = [], kind = "house", carried = null, exceptions = [], approver = null, waitFor = whoseYes(null) }) {
  const join = kind === "join";
  const excused = [], grown = [], brought = [];
  for (const e of cmp.added) {
    // a join carries what the branch it brings in already had; with no such branch named (`carried` null) it carries all it adds
    if (join && (carried === null || carried.has(`${e.from}\t${e.to}`))) { brought.push(e); continue; }
    const x = exceptions.find((x) => x.from === e.from && x.to === e.to);
    if (x && approver) excused.push({ ...e, reason: x.reason, approver });
    else grown.push({ ...e, ...(x ? { waiting: true } : {}) });
  }
  const refuseNames = !join && kind !== "resident" && unnamed.length > 0;
  return { ok: !grown.length && !refuseNames, kind, grown, brought, excused, removed: cmp.removed, unnamed, refuseNames, waitFor, counts: cmp.counts };
}

const way = (w) => w === "shared→world" ? "the shared side reaches into the World's" : "the World's side reaches into the shared side";
const NAME_LINE = (p) => `add its line to ${LIST}: "shared ${p}", "world ${p}" or "both ${p}" (the top of that file says which is which)`;

/** What a person reads. Pure. */
export function words(v) {
  const c = v.counts, out = [];
  out.push(`shared→world ${c.base["shared→world"]} → ${c.head["shared→world"]} · world→shared ${c.base["world→shared"]} → ${c.head["world→shared"]}`);
  if (v.kind === "join") out.push("It brings main or a train in, so what it carries only reports: that was merged on its own branch. A reach neither branch had is still new.");
  for (const e of v.brought ?? []) out.push(`carried in: ${e.from}:${e.line} imports ${e.to} (${way(e.way)})`);
  for (const e of v.grown) {
    out.push(`NEW REACH: ${e.from}:${e.line} imports ${e.to} (${way(e.way)})`);
    if (e.waiting) out.push(`  ${EXCEPTIONS} gives a reason for it; it waits for ${v.waitFor}.`);
  }
  if (v.grown.length) {
    out.push("Instead: leave the import out and go through a file that is both, or move what is needed to the importing side.");
    out.push(`If a name is wrong, correct its line in ${LIST} (that needs both sides' yes). If this reach must stay, write it in ${EXCEPTIONS} with its reason; it then needs ${v.waitFor}.`);
  }
  for (const e of v.excused) out.push(`excepted: ${e.from} imports ${e.to}, approved by ${e.approver}: ${e.reason.slice(0, 160)}`);
  for (const e of v.removed) out.push(`gone: ${e.from} no longer imports ${e.to}; it can't come back without this check seeing it`);
  for (const p of v.unnamed) out.push(`${v.refuseNames ? "NO NAME" : "no name yet"}: ${p}: ${NAME_LINE(p)}${v.kind === "resident" ? ". The house adds it when it carries this work." : ""}`);
  return out;
}

// ── Git, read-only ──────────────────────────────────────────────────────────

function gitOut(repo, args, input) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith("GIT_")) delete env[k];
  env.GIT_NO_LAZY_FETCH = "1";
  return execFileSync("git", ["--no-optional-locks", "-C", repo, ...args], { input, maxBuffer: 1 << 30, env, stdio: ["pipe", "pipe", "pipe"] });
}

/** One commit's tree as the readers above take it: every path, and a reader for code files (read in one batch). */
//  A path may hold any byte but NUL, a line end included, so paths travel only NUL-framed (`ls-tree -z`) and the contents are
//  asked for by object id, one id to a line: no path is ever put on a newline-framed request. Every answer must name the id
//  that was asked, or nothing is counted: a shifted or missing blob throws, it never reads as an empty file.
export function treeAt(repo, sha) {
  const entries = gitOut(repo, ["ls-tree", "-r", "-z", sha]).toString("utf8").split("\0").filter(Boolean).map((e) => {
    const tab = e.indexOf("\t");
    const [, type, oid] = e.slice(0, tab).split(" ");
    return { path: e.slice(tab + 1), type, oid };
  });
  const paths = new Set(entries.map((e) => e.path));
  const oidOf = new Map(entries.filter((e) => e.type === "blob" && isCode(e.path)).map((e) => [e.path, e.oid]));
  const wanted = [...new Set(oidOf.values())];
  const blob = new Map();
  if (wanted.length) {
    const buf = gitOut(repo, ["cat-file", "--batch"], wanted.map((o) => `${o}\n`).join(""));
    let at = 0;
    for (const oid of wanted) {
      const nl = buf.indexOf(10, at);
      const [got, type, size] = (nl < 0 ? "" : buf.subarray(at, nl).toString("utf8")).split(" ");
      if (got !== oid || type !== "blob" || !/^\d+$/.test(size ?? "")) throw new Error(`git answered "${got} ${type}" where blob ${oid} was asked at ${sha.slice(0, 8)}: nothing is counted from a misread tree`);
      const n = Number(size);
      blob.set(oid, buf.subarray(nl + 1, nl + 1 + n).toString("utf8"));
      at = nl + 1 + n + 1;
    }
  }
  return { paths, read: (p) => (oidOf.has(p) ? blob.get(oidOf.get(p)) ?? null : null) };
}

const isAncestor = (repo, a, b) => { try { gitOut(repo, ["merge-base", "--is-ancestor", a, b]); return true; } catch { return false; } };

/** Does `head` bring in work of another branch (main or a train) that `base` doesn't have? `others` are those branches' tips.
 *  The newest commit the head shares with such a branch is then not in the base. A branch cut from a commit the base already
 *  holds brings nothing in. */
export function bringsIn(repo, { base, head, others }) {
  const carried = [];
  for (const t of others) {
    let shared;
    try { shared = gitOut(repo, ["merge-base", head, t]).toString("utf8").trim(); } catch { continue; }
    if (shared && !isAncestor(repo, shared, base)) carried.push(shared);
  }
  return carried; // the commits of the other branches that the head brings in; empty when it brings none
}

/** The tips of main and the trains this clone holds (remote-tracking refs), except the pull request's own base branch. */
export function otherTips(repo, baseRef) {
  const out = gitOut(repo, ["for-each-ref", "--format=%(refname:strip=3)%09%(objectname)", "refs/remotes/origin/main", "refs/remotes/origin/train/"]).toString("utf8");
  return out.split("\n").filter(Boolean).map((l) => l.split("\t")).filter(([name]) => name !== baseRef).map(([, sha]) => sha);
}

const showAt = (repo, sha, path) => { try { return gitOut(repo, ["show", `${sha}:${path}`]).toString("utf8"); } catch { return null; } };

/** The names: the head's list, or this tool's own when the head has none. */
function listAt(repo, head) {
  const text = showAt(repo, head, LIST);
  return { list: parseList(text ?? readFileSync(join(dirname(fileURLToPath(import.meta.url)), "owners.txt"), "utf8")), from: text == null ? "this tool's own list (the head has none)" : "the head's list" };
}

/** What a pull request changes: renamed paths (base → head) and the files it adds. */
function changesOf(repo, base, head) {
  const parts = gitOut(repo, ["diff", "--find-renames", "--name-status", "-z", base, head]).toString("utf8").split("\0").filter(Boolean);
  const renames = new Map(), added = [];
  for (let i = 0; i < parts.length;) {
    const st = parts[i++];
    if (/^[RC]/.test(st)) { const a = parts[i++], b = parts[i++]; if (st[0] === "R") renames.set(a, b); added.push(b); }
    else { const p = parts[i++]; if (st === "A") added.push(p); }
  }
  return { renames, added };
}

/** The whole reading of one pull request's two commits, with no GitHub at all. */
export function measure({ repo = ".", base, head, kind = "house", others = [], exceptionsText, approver = null, waitFor }) {
  const from = gitOut(repo, ["merge-base", base, head]).toString("utf8").trim();
  const { list, from: listFrom } = listAt(repo, head);
  // a resident's pull request is never a join; a join only reports the reaches the branch it brings in already had
  const brought = kind === "house" ? bringsIn(repo, { base, head, others }) : [];
  if (brought.length) kind = "join";
  // null: a head that IS main or a train carries everything it adds
  const carried = brought.length ? new Set(brought.flatMap((c) => reachesOf({ ...treeAt(repo, c), list }).map((e) => `${e.from}\t${e.to}`))) : null;
  const before = reachesOf({ ...treeAt(repo, from), list });
  const after = reachesOf({ ...treeAt(repo, head), list });
  const { renames, added } = changesOf(repo, from, head);
  const none = added.filter((p) => ownerOf(p, list).by === "none");
  const ex = readExceptions(exceptionsText === undefined ? showAt(repo, head, EXCEPTIONS) : exceptionsText);
  const v = decide({ cmp: compare({ base: before, head: after, renames }), unnamed: none, kind, carried, exceptions: ex.entries, approver, ...(waitFor ? { waitFor } : {}) });
  return { ...v, mergeBase: from, listFrom, exceptionsError: ex.error ?? null };
}

// ── the command ─────────────────────────────────────────────────────────────

function ghRead(path) {
  let out;
  try { out = execFileSync("gh", ["api", "--paginate", "--slurp", path], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] }); }
  catch (e) { throw new Error(`GitHub ${path.split("?")[0]}: ${String(e.stderr ?? e.message).trim().split("\n").at(-1)}`); }
  const pages = JSON.parse(out);
  return Array.isArray(pages[0]) ? pages.flat() : pages[0];
}

// What a log line must not carry raw: control characters, and the two line separators (named by code, never typed here).
const UNSAFE = new RegExp(`[\\x00-\\x1f\\x7f${String.fromCharCode(0x2028, 0x2029)}]`, "g");
const flag = (argv, name) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };

export async function run(argv = process.argv.slice(2), env = process.env, { gh = ghRead, log: say = console.log } = {}) {
  // a path may hold a line end, and GitHub takes a log line that begins with "::" for a command
  const log = (s) => say(String(s).replace(UNSAFE, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`));
  const repo = flag(argv, "repo") ?? env.REPO_DIR ?? ".";
  const blocks = env.OWNER_REACHES_BLOCK === "1";
  const watching = blocks ? "" : "watching only, nothing is refused yet. ";
  const sha = (s) => /^[0-9a-f]{40}$/.test(s ?? "");
  try {
    const atRef = flag(argv, "at");
    if (atRef) {
      const at = gitOut(repo, ["rev-parse", "--verify", `${atRef}^{commit}`]).toString("utf8").trim();
      const { list, from } = listAt(repo, at);
      const edges = reachesOf({ ...treeAt(repo, at), list });
      const c = countOf(edges);
      log(`owner-reaches: at ${at.slice(0, 8)} (${from}): shared→world ${c["shared→world"]} · world→shared ${c["world→shared"]}`);
      for (const e of edges) log(`  ${e.way} ${e.from}:${e.line} → ${e.to}`);
      return 0;
    }
    let base = flag(argv, "base"), head = flag(argv, "head"), kind, approver = null, waitFor, label, others = [];
    if (base || head) {
      if (!base || !head) { console.error("owner-reaches: --base and --head go together"); return 2; }
      kind = argv.includes("--join") ? "join" : argv.includes("--resident") ? "resident" : "house";
      others = (flag(argv, "others") ?? "").split(",").filter(Boolean);
      label = `${head.slice(0, 8)} against ${base.slice(0, 8)}, read locally (no exception is approved without GitHub)`;
    } else {
      const { REPO, PR, HEAD_SHA, BASE_SHA } = env;
      if (!REPO || !/^\d+$/.test(PR ?? "") || !sha(HEAD_SHA) || !sha(BASE_SHA)) { console.error("owner-reaches: REPO, PR, HEAD_SHA and BASE_SHA are required (or --base and --head, or --at)"); return 2; }
      const pr = gh(`repos/${REPO}/pulls/${PR}`);
      if (pr?.head?.sha !== HEAD_SHA) { log(`owner-reaches: ${watching}#${PR} moved on while it was read; its newer commit gets a check of its own.`); return blocks ? 1 : 0; }
      kind = kindOf(pr, REPO);
      others = otherTips(repo, pr.base?.ref);
      const author = pr.user?.login ?? null; // GitHub's own fact about who opened it
      approver = approvedBy(gh(`repos/${REPO}/pulls/${PR}/reviews?per_page=100`), HEAD_SHA, { author });
      waitFor = whoseYes(eligibleFor(author), author);
      base = BASE_SHA; head = HEAD_SHA;
      label = `#${PR} at ${HEAD_SHA.slice(0, 8)}`;
    }
    const v = measure({ repo, base, head, kind, others, approver, waitFor });
    log(`owner-reaches: ${watching}${v.ok ? (v.kind === "join" ? "reported" : "no new reach") : blocks ? "refused" : "would refuse"} · ${label} · from ${v.mergeBase.slice(0, 8)}, with ${v.listFrom}`);
    for (const line of words(v)) log(`  ${line}`);
    if (v.exceptionsError) log(`  ${v.exceptionsError}`);
    return blocks ? (v.ok ? 0 : 1) : 0;
  } catch (e) {
    log(`owner-reaches: ${watching}could not tell: ${e.message}`);
    return blocks ? 2 : 0;
  }
}

// ── entry guard ─────────────────────────────────────────────────────────────
// The realpath compare: a URL compare is false when the entry path reaches this
// file through a Windows junction, and the tool would exit 0 having done nothing.
const isMain = (() => {
  if (!process.argv[1]) return false;
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { return pathToFileURL(process.argv[1]).href === import.meta.url; }
})();
if (isMain) process.exitCode = await run();
