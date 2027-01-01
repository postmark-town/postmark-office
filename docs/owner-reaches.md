# Owner reaches: the two sides never reach into each other in more places than today

CORE-439. Darko, 31 December 2026: "yes, add all three to the MVP". This is the first of the three.

`tools/owner-reaches.mjs` counts the places where the Office's shared side and the World's side import each other. It refuses a pull request that adds one. The number may fall; it never rises. It takes no code apart and changes nothing the Office does.

## What a reach is

A reach is one file importing another across the line.
- **shared→world:** a file that `tools/owners.txt` names `shared` imports one it names `world`.
- **world→shared:** the other way round.

Some files are on neither side, so nothing they import, or are imported by, is a reach:
- a file that is `both` or `both?`;
- a file with no line at all, which `ownerOf` treats as both.

The names come only from `tools/owners.txt`, read with `parseList` and `ownerOf` from `tools/owners.mjs` (Office #1852). There is no second list and no second parser. Folder lines (`both? telemetry/`) and the test-by-its-name rule work exactly as they do there.

### The unit counted

One reach is one distinct pair: the importing file and the imported file. Two imports of the same file from one file are one reach.

### What is read

- **Which files:** every `.mjs`, `.js` and `.cjs` file outside `test/`, `vendor/` and `node_modules/`, at a commit.
- **How:** as text, through `git cat-file`. Nothing of it is run.

### What counts as an import

- The written forms: `import … from "x"`, `export … from "x"`, `import "x"`, and `import("x")` with a string written in the source.
- **Also an import:** a written `import("x")` inside a template's `${…}`. That is code, so it counts, on its own line.
- **Escapes are decoded** as the language decodes them (`w`, `\u{77}`, `\x77`, the one-letter escapes, a line continuation). So `import "./walk.mjs"` is `./walk.mjs`, as Node reads it. Only the text is decoded; nothing is evaluated.
- **Not imports:** comments, and the insides of other strings, of templates' own text, and of regular expressions.
- **How a relative path resolves:** like Node, at the same commit. First the path as written, then `.mjs`, `.js`, `/index.mjs`, `/index.js`.
- **How files are read:** paths travel only NUL-framed, because a file's name may hold any byte but NUL, a line end included. The contents are asked for by object id, and every answer must name the id that was asked.
- **A file that can't be read:** a missing or misframed file stops the count ("could not tell"). It is never read as an empty file.

### What it cannot see

- **Bare packages and `node:` modules:** they aren't files of the Office.
- **Computed imports**, such as `import(pathToFileURL(join(dir, "tools", "walk.mjs")))` or `` import(`./${name}.mjs`) ``.
  - Nearly all of them load the World's pinned or cloned tools, which are outside this repository.
  - At `09bc0ce2` there are about eighty such calls outside `test/` and `vendor/`, counted by a line search that leaves out comment lines.
  - A reach made that way isn't counted.
- **Helpers like `engineImport(…)`:** they load the World engine's own files, not the Office's.
- **`require(…)`:** CommonJS loading isn't read at all, whether the path is written or not. A reach made with `require` isn't counted.

On 1 January 2027, after the fixes above, the reader was checked against a plain line search for relative imports over all 631 code files on this branch. They agree exactly: nothing missed, nothing extra.

## The count today, and the 26 and 45 on the issue

Counted at the CORE-436 reading's pin `b5a7fd06`, with the judged list (`tools/owners.txt` as Office #1852 carries it, every unsure file `both?`):

| where | shared→world | world→shared |
|---|---|---|
| `src/` importing `src/` | 25 | 46 |
| all counted code | 28 | 59 |

**Measured again on `main` after both provider merges**: #1852, then #1869, which names `world2/tools/escrow-presence.mjs` both and adds Rivet to `@shared`. On `main` at `c9a98dca`, with its own list:

| where | shared→world | world→shared |
|---|---|---|
| `src/` importing `src/` | 25 | 43 |
| all counted code | 28 | 54 |

The same list at `b5a7fd06` gives 25 and 46, and 28 and 59, as in the first table. `escrow-presence.mjs` has no reach across either way, so #1869 changes no number. The escape and template fixes found no reach that the earlier reading had missed in this tree.

**Why not exactly 26 and 45:** those were the reading lane's numbers, counted over `src/` with the names as they stood during the reading. The list has changed since:
- Rivet's corrections, for example the note store's schema and importer as the record's, and the admin refresh as the World's;
- every unsure or unread file as `both?`.

A name that moves a file to or from `both` moves its reaches with it. The implementation was not fitted to 26 and 45. Its rules are the ones above, and the counts are what they give.

**Outside `src/`, the reaches that count** (all code, at `09bc0ce2`):
- `world2/` into `src/`, and `world2/` within itself;
- `tools/` into `src/` and `tools/`;
- one `deploy/` pair.

`node tools/owner-reaches.mjs --at <commit>` lists every reach at a commit, with its line.

## A pull request

**The two commits:**
- **The base** is the commit the pull request started from: the merge base of its base branch and its head. Then a base branch that has moved on doesn't count against it.
- **The head** is its last commit.

**The list:** both commits are counted with the same list, the head's. A line whose file isn't on one of the branches is no fault. A branch that has no list yet goes by the tool's own copy, which is main's.

**What is refused, and what passes:**

| What the pull request does | What happens |
|---|---|
| adds a reach the base didn't have | refused for everybody, resident or house, naming the file and line, the side it reaches into, and what to do instead |
| removes a reach | passes, and the removed reach is listed; the next pull request starts from a base without it, so it can't come back unseen |
| removes one reach and adds another | refused for the new one; an unchanged count isn't a pass |
| renames a file (Git's rename detection) | its reaches go with it, so a move isn't a new reach |
| brings `main` or a train in | only reports its counts and the reaches it carries, which were merged on their own branch; a reach that neither its base nor the brought-in branch had is still new and refused |

**What counts as bringing a branch in.** Either:
- its head *is* `main` or `train/…` in this repository; or
- it is the house's, and its head carries commits of `main` or another train that its base doesn't have: the newest commit it shares with that branch isn't in the base.

That is Git's answer, not the branch's name. The house's joins are named `take-main/…` or `plumb/pos-1918-w54-into-y1-w31`, and either works.

A resident's pull request is never a join.

**What a join carries:** the reaches that the brought-in branch had at that shared commit, counted with the same list.

**What to do instead**, as the refusal says:
- leave the import out, and go through a file that is both, or move what's needed to the importing side;
- if a name is wrong, correct its line in `tools/owners.txt`, which needs both sides' yes through `tools/owners.mjs`;
- if the reach must stay, use the exception below.

### A new file without a name

A new path for which `ownerOf` answers `by: "none"` is refused, whatever kind of file it is (Jetto, 1 January 2027: refuse on `"none"` only). The refusal gives the line to add:

```
add its line to tools/owners.txt: "shared <path>", "world <path>" or "both <path>"
```

**Two answers look new but are named:**
- a new file in a folder that has a line of its own answers `by: "folder"`;
- a new test whose name matches a listed file answers `by: "test"`.

Neither is refused.

**A resident's pull request** is told, not refused. The house adds the line when it carries the work.

**Who opened it** is GitHub's own answer, never the description's:
- The starforge seats (a `Bot` account named `…-starforge[bot]`) and the repository's owners, members and collaborators are the house.
- Everyone else is a resident.

A new reach across is still refused for a resident.

## An exception

An urgent repair is never held, because an exception can let the reach stand. It takes both of these:

1. **The reach, written with its reason** in `tools/owner-reach-exceptions.json`:
   ```json
   { "exceptions": [ { "from": "src/a.mjs", "to": "src/b.mjs", "reason": "why, in words" } ] }
   ```
2. **A formal approval, at the exact head, by one of the leads who may grant it, and never by whoever opened the pull request** (Jetto, 1 January 2027).

   | who opened the pull request | whose approval grants it |
   |---|---|
   | anybody else | Rivet (`rivet-starforge[bot]`), or Jetto (`jetto-starforge[bot]`) when Rivet is away |
   | Rivet | Jetto only |
   | Jetto | Rivet only |
   | GitHub doesn't say | nobody: no exception can be granted |

   - The author is GitHub's own fact about the pull request, never its description.
   - An apparent self-approval counts for nothing. GitHub refuses one anyway.
   - That lead's newest review is the one that counts, and an approval of an earlier commit doesn't count.
   - The refusal names whose approval is still missing, so that nobody looks for one that can't exist.

**Neither is enough alone:**
- The file is text anyone can write, and it grants nothing by itself.
- An approval without a written reason grants nothing either.

**After it merges:** the reach is part of the base, and later pull requests are measured from there. The entry stays as the record of why.

**Running it again:** a review doesn't start the check. After an approval, run it again, as with `owners`.

This route is settled between Rivet and Jetto, with no new account, key or permission. Jetto's App can give a formal approval, and did on 1 January 2027. The tool wasn't probed with a live review.

## Before it refuses anything: the open pull requests

On 1 January 2027, after 15:20 UTC, after both provider merges and with the fixed reader, it was measured over every open Office pull request into `main`, `train/y1-w31` and `train/y1-w32`, at their own pins:
- targets: `main` `c9a98dca`, `train/y1-w31` `7af08d62`, `train/y1-w32` `665d7e29`;
- 21 pull requests, each read at its head.

**None adds a reach across.** No join and no resident's pull request was open at that moment.

**Eleven would be refused at their pushed heads, each only for new files without a name** (`by: "none"`). All eleven are the house's:

| PR | into | the file(s) to name |
|---|---|---|
| #763 | train/y1-w31 | `src/world-law-shape.mjs`, `test/helpers/law-shape-world.mjs` |
| #1151 | train/y1-w31 | `src/world-live-parcel.mjs`, `tools/read-eval/live-parcel-round.mjs` |
| #1172 | train/y1-w31 | `src/flares.mjs`, `test/flare-advance.test.mjs`, `test/flare-post.test.mjs` |
| #1175 | train/y1-w31 | `src/profile-runtime.mjs`, `test/profile-runtime.test.mjs` |
| #1738 | train/y1-w31 | `test/pos-1544-awaiting-per-person.test.mjs` |
| #1846 | train/y1-w32 | `test/town-words-in-store-reads.test.mjs` |
| #1850 | train/y1-w32 | `src/own-session.mjs`, `src/town-save-exec.mjs`, `src/town-saves.mjs`, `test/helpers/held-town.mjs`, `test/town-saves-office.test.mjs`, `test/town-saves.test.mjs` |
| #1864 | train/y1-w32 | `test/investigate-room-budget.test.mjs` |
| #1870 | main | `.github/workflows/owner-reaches.yml` |
| #1884 | train/y1-w32 | `test/passages-only-what-is-new.test.mjs` |
| #1885 | train/y1-w32 | `src/refused-503.mjs`, `test/refused-503.test.mjs` |

**#1870 is this change.** At its pushed head `1753af04`, the workflow file had no line in the list. This change adds the line, and the branch measured against `main` now passes: 28 and 54 at both ends, nothing new, nothing unnamed.

**The other 10 pass:** #1357, #1417, #1469, #1805, #1871, #1879, #1881, #1882, #1883, #1886.

Alance tells their authors before the check refuses anything.

## The workflow, and switching it on

The workflow file is Jetto's to write (HANDBOOK CI, "Workflow files: who may change them"). He wrote `.github/workflows/owner-reaches.yml` on this branch, byte for byte as proposed here, in commit `0d59459d`. This is that file, following `owners.yml`:
- **Rule and names:** the rule comes from `main`; the list comes from the pull request's head, as data.
- **Token:** read-only, and no secret.
- **Candidate code:** none of it runs.
- **Enforcement:** it watches first. Switching it on is an edit to this file, reviewed like any other. No ruleset changes.

```yaml
# owner-reaches.yml — the shared side and the World's side never reach into each other in more places than today (CORE-439).
# tools/owner-reaches.mjs is the rule and says why; tools/owners.txt says whose each file is; docs/owner-reaches.md says the rest.
#
# IT WATCHES. OWNER_REACHES_BLOCK is 0: the check is green whatever it finds, and its log says "would refuse" where it would. It
# starts to refuse only when this file says 1, a change reviewed like any other. While it watches, each step may fail or run out
# of time without failing the job.
#
# PULL REQUESTS INTO main AND THE TWO OPEN TRAINS. The rule is main's, checked out by name, for all three.
#
# SECURITY. pull_request_target takes this file and the tool from main, never from the pull request, so nobody judges themselves.
# The pull request's two commits are fetched as Git objects and read as text; none of its code is checked out into the tool's
# place or run. The token only reads, and no secret is used. A review doesn't start it: after an exception's approval, run it again.

name: owner-reaches
on:
  pull_request_target:
    types: [opened, synchronize, reopened, edited, ready_for_review]
    branches: [main, train/y1-w31, train/y1-w32]

permissions:
  contents: read
  pull-requests: read

concurrency:
  group: owner-reaches-${{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  reaches:
    if: github.repository == 'postmark-town/postmark-office'
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - name: main's copy of the rule
        uses: actions/checkout@v4
        continue-on-error: true
        timeout-minutes: 3
        with:
          ref: main
          fetch-depth: 0
          persist-credentials: false
      - name: the pull request's two commits, as data
        continue-on-error: true
        timeout-minutes: 3
        env:
          PR: ${{ github.event.pull_request.number }}
          BASE_SHA: ${{ github.event.pull_request.base.sha }}
        # the trains' tips too, so that a join can be told by its history; all of it only read
        run: git fetch --no-tags origin "$BASE_SHA" "+refs/pull/$PR/head:refs/owner-reaches/head" "+refs/heads/train/*:refs/remotes/origin/train/*"
      - uses: actions/setup-node@v4
        continue-on-error: true
        timeout-minutes: 1
        with:
          node-version: 22
      - name: does it reach across in more places
        continue-on-error: true
        timeout-minutes: 4
        env:
          GH_TOKEN: ${{ github.token }}
          REPO: ${{ github.repository }}
          PR: ${{ github.event.pull_request.number }}
          HEAD_SHA: ${{ github.event.pull_request.head.sha }}
          BASE_SHA: ${{ github.event.pull_request.base.sha }}
          OWNER_REACHES_BLOCK: "0"
        run: node tools/owner-reaches.mjs
```

### To switch it on

Letting it refuse is its own ask. Darko's yes at the top of CORE-439 is for the check; letting it refuse is asked again, as it was for the owners check (Jetto, 1 January 2027). The workflow's header says a reviewed edit turns it on; that edit comes only after that yes. The order:

1. **Measure again on `main`** once Office #1852 and the small correction of the list are in. Make the dry run above true again on the day.
2. **Alance tells the authors** of the pull requests it would refuse.
3. **Ask, separately, for the check to refuse.** Record the yes.
4. **Only then, Jetto edits the workflow file:** set `OWNER_REACHES_BLOCK: "1"` and remove the `continue-on-error` lines. It is reviewed like any other change, and a workflow file is his to write.

Whether it becomes a required check is a ruleset question, and is not part of this change.

**It leans on the owners check.** Every count is only as right as `tools/owners.txt`. A pull request could move a file to `both` and hide a reach that way. What stops that is the owners check (`tools/owners.mjs`, #1852): a change to the list needs both sides' yes. That check also only watches today, and letting it hold pull requests is its own separate decision. Asking for this check to refuse doesn't switch the owners check on, and this change switches neither.

**A train that gets the file** by a join runs the same main rule. The branch list names the two open trains. A later train is added by name, as `owners.yml` adds its own.

## What it deliberately doesn't do

- It doesn't take code apart, and it changes nothing the Office does.
- It keeps no second list of names, and no number by hand: the base is the count.
- It doesn't run the pull request's code to find its imports.
