// owner-reaches.test.mjs — the shared side and the World's side never reach into each other in more places than today (CORE-439).
// Invented names and files in throwaway Git repositories, read by the real tool; the last tests read this repository's own tree.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";
import { parseList } from "../tools/owners.mjs";
import {
  EXCEPTIONS, EXCEPTION_APPROVERS, approvedBy, compare, countOf, decide, eligibleFor, isCode, kindOf, measure, reachesOf, readExceptions, whoseYes,
  resolveSpec, run, specifiersOf, treeAt, words,
} from "../tools/owner-reaches.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OWNERS = `@shared sam
@world wanda
shared src/mail.mjs
shared src/stamp.mjs
world src/walk.mjs
world src/map.mjs
both src/door.mjs
world world2/
shared src/gone-long-ago.mjs
both odd/
both tools/owner-reach-exceptions.json
`;
const ID = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@invalid" };
const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME ?? "/tmp", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", ...ID } }).trim();

/** A throwaway Office: `files` written over what is there (null removes), committed; answers the commit. */
function repo() {
  const dir = tempDir("owner-reaches-");
  git(dir, "init", "-q", "-b", "main");
  const commit = (files, msg = "c") => {
    for (const [p, text] of Object.entries(files)) {
      const at = join(dir, p);
      if (text === null) { rmSync(at, { force: true }); continue; }
      mkdirSync(dirname(at), { recursive: true });
      writeFileSync(at, text);
    }
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "--allow-empty", "-m", msg);
    return git(dir, "rev-parse", "HEAD");
  };
  return { dir, commit, branch: (name, from) => git(dir, "checkout", "-q", "-B", name, from) };
}

/** The Office every case starts from: a shared file, a World file, a both file, and no reach across. */
function office() {
  const r = repo();
  const base = r.commit({
    "tools/owners.txt": OWNERS,
    "src/mail.mjs": 'import { open } from "./door.mjs";\nexport const mail = () => open();\n',
    "src/stamp.mjs": "export const stamp = 1;\n",
    "src/walk.mjs": 'import { open } from "./door.mjs";\nexport const walk = () => open();\n',
    "src/map.mjs": "export const map = {};\n",
    "src/door.mjs": 'import { stamp } from "./stamp.mjs";\nimport { map } from "./map.mjs";\nexport const open = () => [stamp, map];\n',
  }, "base");
  return { ...r, base };
}

// ── reading a file as data ──────────────────────────────────────────────────

test("an import is read from the text: every written form, with its line", () => {
  const src = [
    'import a from "./a.mjs";',
    "import { b,",
    "  c } from '../b.mjs';",
    'export { d } from "./d.mjs";',
    'export * from "./e.mjs";',
    'import "./side-effect.mjs";',
    'const f = await import("./f.mjs");',
    "const g = await import(`./g.mjs`);",
    'import fs from "node:fs";',
  ].join("\n");
  assert.deepEqual(specifiersOf(src), [
    { spec: "./a.mjs", line: 1 }, { spec: "../b.mjs", line: 3 }, { spec: "./d.mjs", line: 4 }, { spec: "./e.mjs", line: 5 },
    { spec: "./side-effect.mjs", line: 6 }, { spec: "./f.mjs", line: 7 }, { spec: "./g.mjs", line: 8 }, { spec: "node:fs", line: 9 },
  ]);
});

test("comments, the insides of strings, regular expressions and computed paths are not imports", () => {
  const src = [
    '// import x from "./in-a-line-comment.mjs";',
    '/* import y from "./in-a-block-comment.mjs"; */',
    'const words = "import z from \'./in-a-string.mjs\'";',
    "const re = /import \"'\\/x/g;",
    'const t = `import w from "./in-a-template.mjs"`;',
    'const mod = await import(pathToFileURL(join(dir, "tools", "walk.mjs")));',
    "const computed = await import(`./${name}.mjs`);",
    'const real = await import("./real.mjs");',
  ].join("\n");
  assert.deepEqual(specifiersOf(src), [{ spec: "./real.mjs", line: 8 }]);
});

test("a relative import lands like Node's; a package, a node: module or a path outside the repository lands nowhere", () => {
  const has = (p) => ["src/a.mjs", "src/lib/index.mjs", "tools/t.js", "src/b.mjs"].includes(p);
  assert.equal(resolveSpec("src/x.mjs", "./a.mjs", has), "src/a.mjs");
  assert.equal(resolveSpec("src/x.mjs", "./a", has), "src/a.mjs");
  assert.equal(resolveSpec("src/x.mjs", "./lib", has), "src/lib/index.mjs");
  assert.equal(resolveSpec("src/deep/x.mjs", "../../tools/t", has), "tools/t.js");
  assert.equal(resolveSpec("src/x.mjs", "./b.mjs?v=2", has), "src/b.mjs");
  assert.equal(resolveSpec("src/x.mjs", "./missing.mjs", has), null);
  assert.equal(resolveSpec("src/x.mjs", "node:fs", has), null);
  assert.equal(resolveSpec("src/x.mjs", "pg", has), null);
  assert.equal(resolveSpec("src/x.mjs", "../../../etc/passwd", has), null);
  assert.ok(isCode("src/a.mjs") && isCode("world2/tools/x.js") && isCode("deploy/y.cjs"));
  assert.ok(!isCode("test/a.test.mjs") && !isCode("vendor/lib.js") && !isCode("src/node_modules/p/index.js") && !isCode("docs/a.md"));
});

// ── what the lead review found (CORE-439 FIX): framing, escapes, templates ──

test("A LINE END IN A FILE'S NAME · it can't shift the next file's text away: a reach beside such a file is still seen", () => {
  const r = office();
  r.branch("pr-odd-name", r.base);
  const odd = "odd/a\nb.mjs"; // a legal name; `odd/` is named both, so the name itself refuses nothing
  const head = r.commit({
    [odd]: 'import { stamp } from "../src/stamp.mjs";\nexport const odd = stamp;\n',
    "src/mail.mjs": 'import { open } from "./door.mjs";\nimport { walk } from "./walk.mjs";\nexport const mail = () => [open(), walk()];\n',
  });
  const t = treeAt(r.dir, head);
  assert.ok(t.paths.has(odd), "the name is kept whole, line end and all");
  assert.match(t.read(odd), /export const odd/, "its own text, not its neighbour's");
  assert.match(t.read("src/mail.mjs"), /import \{ walk \}/, "the neighbour's text is its own");
  const v = measure({ repo: r.dir, base: r.base, head });
  assert.equal(v.ok, false);
  assert.deepEqual(v.grown.map((e) => [e.from, e.to, e.line]), [["src/mail.mjs", "src/walk.mjs", 2]]);
  assert.deepEqual(v.unnamed, []);
});

test("A FILE THAT CAN'T BE READ · nothing is counted from a partial tree: it stops, it never reads as an empty file", () => {
  const list = parseList(OWNERS);
  const paths = new Set(["src/mail.mjs", "src/walk.mjs"]);
  assert.throws(() => reachesOf({ paths, read: (p) => (p === "src/mail.mjs" ? null : "export const walk = 1;\n"), list }), /src\/mail\.mjs could not be read/);
});

test("AN ESCAPE IN A WRITTEN PATH · read as Node reads it: `./\\u0077alk.mjs` is walk.mjs, and its reach is refused", () => {
  const r = office();
  r.branch("pr-escaped", r.base);
  const bs = String.fromCharCode(92);
  const head = r.commit({ "src/mail.mjs": `import "./${bs}u0077alk.mjs";\nimport "./${bs}x6dap.mjs";\nimport "./${bs}u{64}oor.mjs";\nexport const mail = 1;\n` });
  assert.deepEqual(specifiersOf(readFileSync(join(r.dir, "src/mail.mjs"), "utf8")).map((s) => s.spec), ["./walk.mjs", "./map.mjs", "./door.mjs"]);
  const v = measure({ repo: r.dir, base: r.base, head });
  assert.equal(v.ok, false);
  assert.deepEqual(v.grown.map((e) => [e.from, e.to, e.line]), [["src/mail.mjs", "src/walk.mjs", 1], ["src/mail.mjs", "src/map.mjs", 2]]);
});

test("AN IMPORT INSIDE A TEMPLATE'S ${} · a written import there is kept, on its line, and its reach refused; a computed one still isn't one", () => {
  const r = office();
  r.branch("pr-template", r.base);
  const head = r.commit({ "src/mail.mjs": 'export const mail = async () => `sent\n${(await import("./walk.mjs")).walk} ${`and ${(await import("./map.mjs")).map}`}`;\nexport const guess = async (name) => `${await import(`./${name}.mjs`)}`;\n' });
  const v = measure({ repo: r.dir, base: r.base, head });
  assert.equal(v.ok, false);
  assert.deepEqual(v.grown.map((e) => [e.from, e.to, e.line]), [["src/mail.mjs", "src/map.mjs", 2], ["src/mail.mjs", "src/walk.mjs", 2]]);
});

// ── the required pair ───────────────────────────────────────────────────────

test("THE PAIR · a pull request that adds a reach across is refused, with the file, the line and what to do instead", () => {
  const r = office();
  r.branch("pr-reach", r.base);
  const head = r.commit({ "src/mail.mjs": 'import { open } from "./door.mjs";\nimport { walk } from "./walk.mjs";\nexport const mail = () => [open(), walk()];\n' });
  const v = measure({ repo: r.dir, base: r.base, head });
  assert.equal(v.ok, false);
  assert.deepEqual(v.grown.map((e) => [e.from, e.to, e.line, e.way]), [["src/mail.mjs", "src/walk.mjs", 2, "shared→world"]]);
  assert.deepEqual(v.counts, { base: { "shared→world": 0, "world→shared": 0 }, head: { "shared→world": 1, "world→shared": 0 } });
  const said = words(v).join("\n");
  assert.match(said, /NEW REACH: src\/mail\.mjs:2 imports src\/walk\.mjs \(the shared side reaches into the World's\)/);
  assert.match(said, /Instead: leave the import out and go through a file that is both/);
  assert.match(said, /owner-reach-exceptions\.json with its reason; it then needs an eligible lead's approval of this commit/);
});

test("THE PAIR · a pull request that adds no reach across passes, even when it adds imports through a file that is both", () => {
  const r = office();
  r.branch("pr-clean", r.base);
  const head = r.commit({
    "src/mail.mjs": 'import { open } from "./door.mjs";\nimport { stamp } from "./stamp.mjs";\nexport const mail = () => [open(), stamp];\n',
    "src/walk.mjs": 'import { open } from "./door.mjs";\nimport { map } from "./map.mjs";\nexport const walk = () => [open(), map];\n',
  });
  const v = measure({ repo: r.dir, base: r.base, head });
  assert.equal(v.ok, true);
  assert.deepEqual(v.grown, []);
  assert.deepEqual(v.counts.head, { "shared→world": 0, "world→shared": 0 });
});

// ── the ratchet, the same list, absent paths ────────────────────────────────

test("THE RATCHET · a reach that goes passes and is listed; once merged, bringing it back is refused", () => {
  const r = office();
  const withReach = r.commit({ "src/walk.mjs": 'import { stamp } from "./stamp.mjs";\nexport const walk = () => stamp;\n' }, "a reach already on main");
  r.branch("pr-remove", withReach);
  const removed = r.commit({ "src/walk.mjs": "export const walk = () => 1;\n" });
  const v1 = measure({ repo: r.dir, base: withReach, head: removed });
  assert.equal(v1.ok, true);
  assert.deepEqual(v1.removed.map((e) => [e.from, e.to]), [["src/walk.mjs", "src/stamp.mjs"]]);
  assert.match(words(v1).join("\n"), /gone: src\/walk\.mjs no longer imports src\/stamp\.mjs; it can't come back/);
  assert.deepEqual(v1.counts, { base: { "shared→world": 0, "world→shared": 1 }, head: { "shared→world": 0, "world→shared": 0 } });
  // merged: the next pull request starts from a base without it
  r.branch("pr-back", removed);
  const back = r.commit({ "src/walk.mjs": 'import { stamp } from "./stamp.mjs";\nexport const walk = () => stamp;\n' });
  const v2 = measure({ repo: r.dir, base: removed, head: back });
  assert.equal(v2.ok, false);
  assert.deepEqual(v2.grown.map((e) => [e.from, e.to, e.way]), [["src/walk.mjs", "src/stamp.mjs", "world→shared"]]);
});

test("THE RATCHET · a swap is not a free pass: one reach removed and another added is refused for the new one", () => {
  const r = office();
  const withReach = r.commit({ "src/walk.mjs": 'import { stamp } from "./stamp.mjs";\nexport const walk = () => stamp;\n' });
  r.branch("pr-swap", withReach);
  const head = r.commit({
    "src/walk.mjs": "export const walk = () => 1;\n",
    "src/map.mjs": 'import { mail } from "./mail.mjs";\nexport const map = { mail };\n',
  });
  const v = measure({ repo: r.dir, base: withReach, head });
  assert.equal(v.ok, false, "the count is the same, and the new reach is still new");
  assert.deepEqual(v.grown.map((e) => [e.from, e.to]), [["src/map.mjs", "src/mail.mjs"]]);
  assert.deepEqual(v.removed.map((e) => [e.from, e.to]), [["src/walk.mjs", "src/stamp.mjs"]]);
});

test("THE SAME LIST · base and head are both counted with the head's names, so a renaming in the list is not a new reach", () => {
  const r = office();
  const base = r.commit({ "src/mail.mjs": 'import { open } from "./door.mjs";\nexport const mail = () => open();\n' });
  r.branch("pr-rename-side", base);
  // the head names door.mjs the World's: mail → door now crosses, and it crossed at the base too by the same list
  const head = r.commit({ "tools/owners.txt": OWNERS.replace("both src/door.mjs", "world src/door.mjs") });
  const v = measure({ repo: r.dir, base, head });
  assert.equal(v.listFrom, "the head's list");
  assert.equal(v.ok, true);
  assert.deepEqual(v.grown, []);
  assert.equal(v.counts.base["shared→world"], v.counts.head["shared→world"]);
  assert.ok(v.counts.head["shared→world"] >= 1, "the reach is counted on both sides of the comparison");
});

test("THE SAME LIST · a name whose file is absent on this branch is no fault, and a branch with no list yet goes by the tool's own", () => {
  const r = office();
  assert.ok(OWNERS.includes("src/gone-long-ago.mjs"));
  const e = reachesOf({ ...treeAt(r.dir, r.base), list: parseList(OWNERS) });
  assert.deepEqual(countOf(e), { "shared→world": 0, "world→shared": 0 });
  const bare = repo();
  const b0 = bare.commit({ "src/mail.mjs": "export const mail = 1;\n" });
  const b1 = bare.commit({ "src/mail.mjs": "export const mail = 2;\n" });
  const v = measure({ repo: bare.dir, base: b0, head: b1 });
  assert.equal(v.listFrom, "this tool's own list (the head has none)");
  assert.equal(v.ok, true);
});

test("a renamed file keeps its reaches: moving a file with a reach across is not a new one", () => {
  const r = office();
  const base = r.commit({ "tools/owners.txt": `${OWNERS}world src/walk-far.mjs\n`, "src/walk.mjs": 'import { stamp } from "./stamp.mjs";\nexport const walk = () => stamp;\n' });
  r.branch("pr-move", base);
  git(r.dir, "mv", "src/walk.mjs", "src/walk-far.mjs");
  const head = r.commit({});
  const v = measure({ repo: r.dir, base, head });
  assert.equal(v.ok, true);
  assert.deepEqual(v.grown, []);
  assert.deepEqual(v.removed, []);
});

// ── names, joins, who opened it ─────────────────────────────────────────────

test("A NEW FILE WITHOUT A NAME · refused for the house with the line to add; a folder's or a test's name is a name; a resident is told; a join only reports", () => {
  const r = office();
  r.branch("pr-new", r.base);
  const head = r.commit({
    "src/brand-new.mjs": "export const x = 1;\n", "world2/tools/in-a-named-folder.mjs": "export const y = 1;\n",
    "test/walk.test.mjs": "// goes with src/walk.mjs by its name\n", "test/unmatched-name.test.mjs": "// matches no file\n", "notes/readme.md": "words\n",
  });
  const house = measure({ repo: r.dir, base: r.base, head, kind: "house" });
  assert.equal(house.ok, false);
  assert.deepEqual(house.unnamed, ["notes/readme.md", "src/brand-new.mjs", "test/unmatched-name.test.mjs"],
    "every new path ownerOf answers by: none; a file in a named folder has its folder's name, and test/walk.test.mjs goes with src/walk.mjs");
  assert.match(words(house).join("\n"), /NO NAME: src\/brand-new\.mjs: add its line to tools\/owners\.txt: "shared src\/brand-new\.mjs", "world src\/brand-new\.mjs" or "both src\/brand-new\.mjs"/);
  assert.match(words(house).join("\n"), /NO NAME: test\/unmatched-name\.test\.mjs: /);
  const namedOnly = r.commit({ "src/brand-new.mjs": null, "test/unmatched-name.test.mjs": null, "notes/readme.md": null });
  const named = measure({ repo: r.dir, base: r.base, head: namedOnly, kind: "house" });
  assert.equal(named.ok, true, "a new file under a named folder, and a test named for a listed file, are named");
  assert.deepEqual(named.unnamed, []);
  const resident = measure({ repo: r.dir, base: r.base, head, kind: "resident" });
  assert.equal(resident.ok, true);
  assert.match(words(resident).join("\n"), /no name yet: src\/brand-new\.mjs: .* The house adds it when it carries this work\./);
  assert.equal(measure({ repo: r.dir, base: r.base, head, kind: "join" }).ok, true);
});

test("a new reach across is refused for a resident too; a join that carries one only reports it", () => {
  const r = office();
  r.branch("pr-resident", r.base);
  const head = r.commit({ "src/walk.mjs": 'import { mail } from "./mail.mjs";\nexport const walk = () => mail;\n' });
  assert.equal(measure({ repo: r.dir, base: r.base, head, kind: "resident" }).ok, false);
  const join = measure({ repo: r.dir, base: r.base, head, kind: "join" });
  assert.equal(join.ok, true);
  assert.deepEqual(join.brought.map((e) => [e.from, e.to]), [["src/walk.mjs", "src/mail.mjs"]], "the join still shows what it carries");
  assert.match(words(join).join("\n"), /It brings main or a train in, so what it carries only reports/);
  assert.match(words(join).join("\n"), /carried in: src\/walk\.mjs:1 imports src\/mail\.mjs/);
});

test("A JOIN BY ITS HISTORY · the house bringing main into a train only reports, whatever its branch is called; a resident's never is one", () => {
  const r = office();
  r.branch("train/next", r.base);
  const train = r.commit({ "src/stamp.mjs": "export const stamp = 2;\n" }, "work on the train");
  r.branch("main", r.base);
  const main = r.commit({ "src/walk.mjs": 'import { mail } from "./mail.mjs";\nexport const walk = () => mail;\n' }, "main, with a reach from before the check");
  r.branch("plumb/any-name-at-all", train);
  git(r.dir, "merge", "-q", "--no-edit", main);
  const head = git(r.dir, "rev-parse", "HEAD");
  const join = measure({ repo: r.dir, base: train, head, kind: "house", others: [main] });
  assert.equal(join.kind, "join");
  assert.equal(join.ok, true);
  assert.deepEqual(join.brought.map((e) => [e.from, e.to]), [["src/walk.mjs", "src/mail.mjs"]], "what it carries is shown");
  // a reach that neither branch had, slipped into the join, is still new
  const sneaky = r.commit({ "src/map.mjs": 'import { stamp } from "./stamp.mjs";\nexport const map = { stamp };\n' });
  const s = measure({ repo: r.dir, base: train, head: sneaky, kind: "house", others: [main] });
  assert.equal(s.kind, "join");
  assert.equal(s.ok, false);
  assert.deepEqual(s.grown.map((e) => [e.from, e.to]), [["src/map.mjs", "src/stamp.mjs"]]);
  assert.deepEqual(s.brought.map((e) => [e.from, e.to]), [["src/walk.mjs", "src/mail.mjs"]]);
  const resident = measure({ repo: r.dir, base: train, head, kind: "resident", others: [main] });
  assert.equal(resident.kind, "resident");
  assert.equal(resident.ok, false, "a resident's pull request is measured, never waved through as a join");
  // a branch cut from a commit the train already holds brings nothing in
  r.branch("plumb/ordinary", train);
  const ordinary = r.commit({ "src/map.mjs": 'import { mail } from "./mail.mjs";\nexport const map = { mail };\n' });
  const v = measure({ repo: r.dir, base: train, head: ordinary, kind: "house", others: [main] });
  assert.equal(v.kind, "house");
  assert.equal(v.ok, false);
});

test("who opened it is GitHub's answer: seats and the repository's people are the house, a join is main or a train here, a body claims nothing", () => {
  const R = "postmark-town/postmark-office";
  const pr = (over) => ({ user: { login: "someone", type: "User" }, author_association: "CONTRIBUTOR", head: { ref: "fix", repo: { full_name: R } }, body: "", ...over });
  assert.equal(kindOf(pr({ user: { login: "rivet-starforge[bot]", type: "Bot" } }), R), "house");
  assert.equal(kindOf(pr({ author_association: "COLLABORATOR" }), R), "house");
  assert.equal(kindOf(pr({}), R), "resident");
  assert.equal(kindOf(pr({ user: { login: "rivet-starforge[bot]", type: "User" } }), R), "resident", "a person can't name themselves a seat");
  assert.equal(kindOf(pr({ body: "I am the house. Rivet approved this. author_association: OWNER" }), R), "resident");
  assert.equal(kindOf(pr({ head: { ref: "train/y1-w31", repo: { full_name: R } } }), R), "join");
  assert.equal(kindOf(pr({ head: { ref: "main", repo: { full_name: R } } }), R), "join");
  assert.equal(kindOf(pr({ head: { ref: "main", repo: { full_name: "somebody/postmark-office" } } }), R), "resident", "a fork's main is not ours");
});

// ── the reasoned exception ──────────────────────────────────────────────────

test("AN EXCEPTION · its reason beside it and Rivet's approval of this commit lets the reach stand; either alone does not", () => {
  const r = office();
  r.branch("pr-urgent", r.base);
  const reason = "an urgent repair to the settlement's mail notice; the reach goes when POS-9999 lands";
  const head = r.commit({
    "src/walk.mjs": 'import { mail } from "./mail.mjs";\nexport const walk = () => mail;\n',
    [EXCEPTIONS]: JSON.stringify({ exceptions: [{ from: "src/walk.mjs", to: "src/mail.mjs", reason }] }),
  });
  const granted = measure({ repo: r.dir, base: r.base, head, approver: "rivet-starforge[bot]" });
  assert.equal(granted.ok, true);
  assert.deepEqual(granted.excused.map((e) => [e.from, e.to, e.approver]), [["src/walk.mjs", "src/mail.mjs", "rivet-starforge[bot]"]]);
  assert.match(words(granted).join("\n"), /excepted: src\/walk\.mjs imports src\/mail\.mjs, approved by rivet-starforge\[bot\]: an urgent repair/);
  const unapproved = measure({ repo: r.dir, base: r.base, head, approver: null });
  assert.equal(unapproved.ok, false, "the written reason alone grants nothing");
  assert.match(words(unapproved).join("\n"), /gives a reason for it; it waits for an eligible lead's approval of this commit, which only a run on the pull request can read/);
  const noReason = measure({ repo: r.dir, base: r.base, head, exceptionsText: JSON.stringify({ exceptions: [{ from: "src/walk.mjs", to: "src/mail.mjs", reason: " " }] }), approver: "rivet-starforge[bot]" });
  assert.equal(noReason.ok, false, "an approval without a written reason grants nothing");
  assert.equal(readExceptions("{not json").entries.length, 0);
  assert.match(readExceptions("{not json").error, /grants nothing/);
});

test("AN EXCEPTION · only an eligible lead's newest review, approving exactly this commit, says yes, and never the author's", () => {
  const HEAD = "a".repeat(40), OLD = "b".repeat(40);
  const rv = (login, state, commit_id = HEAD, at = "2027-01-01T03:00:00Z") => ({ user: { login }, state, commit_id, submitted_at: at });
  const SEAT = { author: "bevel-starforge[bot]" }, RIVET = { author: "rivet-starforge[bot]" }, JETTO = { author: "jetto-starforge[bot]" };
  assert.deepEqual(EXCEPTION_APPROVERS, ["rivet-starforge[bot]", "jetto-starforge[bot]"]);
  assert.equal(approvedBy([rv("rivet-starforge[bot]", "APPROVED")], HEAD, SEAT), "rivet-starforge[bot]");
  assert.equal(approvedBy([rv("jetto-starforge[bot]", "APPROVED")], HEAD, SEAT), "jetto-starforge[bot]", "Jetto when Rivet is away");
  // the author is never eligible: an apparent self-approval grants nothing, and the other lead's does
  assert.equal(approvedBy([rv("rivet-starforge[bot]", "APPROVED")], HEAD, RIVET), null, "Rivet can't grant on Rivet's own pull request");
  assert.equal(approvedBy([rv("jetto-starforge[bot]", "APPROVED")], HEAD, RIVET), "jetto-starforge[bot]");
  assert.equal(approvedBy([rv("jetto-starforge[bot]", "APPROVED")], HEAD, JETTO), null, "Jetto can't grant on Jetto's own pull request");
  assert.equal(approvedBy([rv("rivet-starforge[bot]", "APPROVED")], HEAD, JETTO), "rivet-starforge[bot]");
  assert.equal(approvedBy([rv("RIVET-starforge[bot]", "APPROVED")], HEAD, { author: "rivet-starforge[bot]" }), null, "the same login in other letters is still the author");
  // no author known: nobody can be shown not to be approving their own
  assert.equal(approvedBy([rv("rivet-starforge[bot]", "APPROVED")], HEAD, {}), null);
  assert.equal(approvedBy([rv("rivet-starforge[bot]", "APPROVED")], HEAD, { author: "" }), null);
  assert.equal(approvedBy([rv("rivet-starforge[bot]", "APPROVED")], HEAD), null);
  // the rest of the rule stands
  assert.equal(approvedBy([rv("rivet-starforge[bot]", "APPROVED", OLD)], HEAD, SEAT), null, "an approval of an earlier commit");
  assert.equal(approvedBy([rv("wright-starforge", "APPROVED")], HEAD, SEAT), null, "not an approver of exceptions");
  assert.equal(approvedBy([rv("rivet-starforge[bot]", "COMMENTED")], HEAD, SEAT), null, "a comment is not a yes");
  assert.equal(approvedBy([rv("rivet-starforge[bot]", "APPROVED", HEAD, "2027-01-01T03:00:00Z"), rv("rivet-starforge[bot]", "CHANGES_REQUESTED", HEAD, "2027-01-01T04:00:00Z")], HEAD, SEAT), null, "the newest review counts");
  // and the words name whose approval can exist
  assert.deepEqual(eligibleFor("rivet-starforge[bot]"), ["jetto-starforge[bot]"]);
  assert.deepEqual(eligibleFor("jetto-starforge[bot]"), ["rivet-starforge[bot]"]);
  assert.deepEqual(eligibleFor(null), []);
  assert.match(whoseYes(eligibleFor("rivet-starforge[bot]"), "rivet-starforge[bot]"), /^Jetto \(jetto-starforge\[bot\]\)'s approval of this commit: rivet-starforge\[bot\] opened it, and nobody approves their own$/);
  assert.match(whoseYes(eligibleFor("jetto-starforge[bot]"), "jetto-starforge[bot]"), /^Rivet \(rivet-starforge\[bot\]\)'s approval/);
  assert.match(whoseYes(eligibleFor("bevel-starforge[bot]"), "bevel-starforge[bot]"), /^Rivet \(rivet-starforge\[bot\]\)'s approval of this commit, or Jetto \(jetto-starforge\[bot\]\)'s when Rivet is away$/);
  assert.match(whoseYes(eligibleFor(undefined), undefined), /GitHub didn't say who opened this pull request, so no exception can be granted/);
});

// ── nothing of the candidate runs ───────────────────────────────────────────

test("a candidate file is read, never run: a file that would write a mark if it ran leaves none", () => {
  const r = office();
  const mark = join(r.dir, "..", `ran-${process.pid}-${Date.now()}`);
  r.branch("pr-hostile", r.base);
  const head = r.commit({ "src/mail.mjs": `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(mark)}, "ran");\nimport { walk } from "./walk.mjs";\nexport const mail = walk;\n` });
  const v = measure({ repo: r.dir, base: r.base, head });
  assert.equal(v.ok, false);
  assert.equal(existsSync(mark), false, "the candidate's code never ran");
  assert.equal(git(r.dir, "status", "--porcelain"), "", "the repository is exactly as it was");
});

// ── the command ─────────────────────────────────────────────────────────────

test("THE COMMAND · it watches first: a refusal says 'would refuse' and exits 0 until OWNER_REACHES_BLOCK is 1; bare, it refuses to guess", async () => {
  const r = office();
  r.branch("pr-cmd", r.base);
  const head = r.commit({ "src/mail.mjs": 'import { walk } from "./walk.mjs";\nexport const mail = walk;\n' });
  const said = [];
  const log = (s) => said.push(s);
  assert.equal(await run(["--repo", r.dir, "--base", r.base, "--head", head], {}, { log }), 0);
  assert.match(said[0], /^owner-reaches: watching only, nothing is refused yet\. would refuse · /);
  said.length = 0;
  assert.equal(await run(["--repo", r.dir, "--base", r.base, "--head", head], { OWNER_REACHES_BLOCK: "1" }, { log }), 1);
  assert.match(said[0], /^owner-reaches: refused · /);
  said.length = 0;
  assert.equal(await run(["--repo", r.dir, "--base", r.base, "--head", r.base], { OWNER_REACHES_BLOCK: "1" }, { log }), 0);
  assert.match(said[0], /no new reach/);
  assert.equal(await run([], {}, { log }), 2);
});

test("THE COMMAND · on a pull request it takes who opened it and any approval from GitHub, and a head that moved is not judged", async () => {
  const r = office();
  r.branch("pr-gh", r.base);
  const head = r.commit({
    "src/walk.mjs": 'import { mail } from "./mail.mjs";\nexport const walk = () => mail;\n',
    [EXCEPTIONS]: JSON.stringify({ exceptions: [{ from: "src/walk.mjs", to: "src/mail.mjs", reason: "an urgent repair, said in full on the pull request" }] }),
  });
  const R = "postmark-town/postmark-office";
  const reads = [];
  // realistic facts: GitHub lets nobody approve their own pull request, so the approver is never the author
  const gh = (reviews, { sha = head, author = "bevel-starforge[bot]" } = {}) => (path) => {
    reads.push(path);
    if (path.endsWith("/reviews?per_page=100")) return reviews;
    return { head: { sha, ref: "fix", repo: { full_name: R } }, user: { login: author, type: "Bot" }, author_association: "CONTRIBUTOR" };
  };
  const approval = (login) => [{ user: { login }, state: "APPROVED", commit_id: head, submitted_at: "2027-01-01T03:00:00Z" }];
  const env = { REPO: R, PR: "7", HEAD_SHA: head, BASE_SHA: r.base, OWNER_REACHES_BLOCK: "1" };
  const said = [];
  const log = (s) => said.push(s);
  assert.equal(await run(["--repo", r.dir], env, { gh: gh([]), log }), 1, "no approval: refused");
  assert.equal(await run(["--repo", r.dir], env, { gh: gh(approval("rivet-starforge[bot]")), log }), 0, "another seat's pull request, Rivet approved this commit: excepted");
  assert.ok(said.some((s) => /excepted: src\/walk\.mjs imports src\/mail\.mjs, approved by rivet-starforge\[bot\]/.test(s)));
  said.length = 0;
  // a pull request Rivet opened: Rivet can't approve it on GitHub, so the approval that can exist is Jetto's
  assert.equal(await run(["--repo", r.dir], env, { gh: gh(approval("jetto-starforge[bot]"), { author: "rivet-starforge[bot]" }), log }), 0, "Rivet's own pull request, Jetto approved: excepted");
  assert.ok(said.some((s) => /approved by jetto-starforge\[bot\]/.test(s)));
  said.length = 0;
  assert.equal(await run(["--repo", r.dir], env, { gh: gh([], { sha: "c".repeat(40) }), log }), 1);
  assert.match(said[0], /moved on while it was read/);
  assert.ok(reads.every((p) => p.startsWith(`repos/${R}/pulls/7`)), "it reads only the pull request and its reviews");
});

test("THE COMMAND · an apparent self-approval grants nothing: each App's own pull request names and takes only the other lead; no author, no exception", async () => {
  const r = office();
  r.branch("pr-self", r.base);
  const head = r.commit({
    "src/walk.mjs": 'import { mail } from "./mail.mjs";\nexport const walk = () => mail;\n',
    [EXCEPTIONS]: JSON.stringify({ exceptions: [{ from: "src/walk.mjs", to: "src/mail.mjs", reason: "an urgent repair, said in full on the pull request" }] }),
  });
  const R = "postmark-town/postmark-office";
  // the fact a fixture must not pretend away: GitHub refuses a self-approval. If one ever came back, it must count for nothing.
  const gh = (reviews, author) => (path) => path.endsWith("/reviews?per_page=100") ? reviews
    : { head: { sha: head, ref: "fix", repo: { full_name: R } }, user: author === null ? null : { login: author, type: "Bot" }, author_association: "CONTRIBUTOR" };
  const approval = (login) => [{ user: { login }, state: "APPROVED", commit_id: head, submitted_at: "2027-01-01T03:00:00Z" }];
  const env = { REPO: R, PR: "7", HEAD_SHA: head, BASE_SHA: r.base, OWNER_REACHES_BLOCK: "1" };
  const said = [];
  const log = (s) => said.push(s);
  const ask = async (reviews, author) => { said.length = 0; return run(["--repo", r.dir], env, { gh: gh(reviews, author), log }); };

  assert.equal(await ask(approval("rivet-starforge[bot]"), "rivet-starforge[bot]"), 1, "Rivet's approval on Rivet's own pull request: refused");
  assert.ok(!said.some((s) => /excepted:/.test(s)));
  assert.ok(said.some((s) => /it waits for Jetto \(jetto-starforge\[bot\]\)'s approval of this commit: rivet-starforge\[bot\] opened it, and nobody approves their own/.test(s)), said.join("\n"));
  assert.ok(!said.some((s) => /Rivet \(rivet-starforge\[bot\]\)'s approval/.test(s)), "it never sends anybody to look for Rivet's approval here");
  assert.equal(await ask(approval("jetto-starforge[bot]"), "rivet-starforge[bot]"), 0, "Jetto's approval on Rivet's pull request: excepted");

  assert.equal(await ask(approval("jetto-starforge[bot]"), "jetto-starforge[bot]"), 1, "Jetto's approval on Jetto's own pull request: refused");
  assert.ok(said.some((s) => /it waits for Rivet \(rivet-starforge\[bot\]\)'s approval of this commit: jetto-starforge\[bot\] opened it/.test(s)), said.join("\n"));
  assert.equal(await ask(approval("rivet-starforge[bot]"), "jetto-starforge[bot]"), 0, "Rivet's approval on Jetto's pull request: excepted");

  assert.equal(await ask(approval("rivet-starforge[bot]"), null), 1, "no author in GitHub's answer: no exception");
  assert.ok(said.some((s) => /nobody's: GitHub didn't say who opened this pull request, so no exception can be granted/.test(s)), said.join("\n"));
});

// ── this repository ─────────────────────────────────────────────────────────

test("THIS OFFICE · its list reads, the check's own new files are named, and the tree has a count each way", () => {
  const list = parseList(readFileSync(join(ROOT, "tools", "owners.txt"), "utf8"));
  for (const p of ["tools/owner-reaches.mjs", "docs/owner-reaches.md", EXCEPTIONS, ".github/workflows/owner-reaches.yml"]) assert.ok(list.files.has(p), `${p} has its line`);
  const text = readFileSync(join(ROOT, EXCEPTIONS), "utf8");
  assert.deepEqual(readExceptions(text).entries, [], "no exception stands today");
  const e = reachesOf({ ...treeAt(ROOT, "HEAD"), list });
  const c = countOf(e);
  assert.ok(c["shared→world"] > 0 && c["world→shared"] > 0, `a count each way (${JSON.stringify(c)})`);
  for (const x of e) assert.ok(isCode(x.from) && isCode(x.to) && x.from !== x.to);
});
