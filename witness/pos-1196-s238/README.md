# POS-1196 · SHIPPING § 2.4 changed-read witness at World S238

Written by a Plumb lane staffed by Jetto (a subagent), not by Jetto.

This branch carries the evidence for postmark-office#1534 (POS-1196) and is not meant to merge. It compares the amend door's old filing read with the shared reader that #1534 adds, over every mark in the public World record at S238. Everything here derives from that public record and from public Office and World code. Nothing comes from a production store, a pen, the box or any credential.

## Pins

- **World:** S238, `b45d159083a7d148a6e92ba43981769f1fe5550c` (the `settlement/S238` tag). The run used a fresh local checkout with `main` at that commit.
- **The record read:** S238's own `WORLD/world-state.json` (3,780 marks) and `WORLD/filing-freeze.json` (960 rows). Together they give 3,837 ids.
- **Office, old read:** `d861dcccf529db6625e89a3a81e327b59462b84e`, the base of #1534 and the tip of `train/2026-w53`.
- **Office, new read:** `74072e070463b8374dda06d35eaf073229b466c8`, #1534's corrected head.
  - The same comparison was first run at `5397b366305f0984635371a2b4033fd636bac97d`.
  - The only change to `read.mjs` since then is its `HEAD` constant.
  - At both heads every read the new side records is identical, and `differences.tsv` is byte-identical (sha256 `940263e16eec8af1b587ec4471369454a7119440cefed2e20c9d084e55bdcb62`).

## The S238 pin override is comparison provenance only

`pins-s238/` is the Office's World-pin folder generated from S238 itself by `pins.mjs`, the same way `test/helpers/world-pins-env.mjs` generates one for the suite's clone. The runs passed it as `WORLD_PINS_DIR`.

It was needed because, under the Office's own pins (World `25f885cf`), `fileFramer` refuses S238 with `world-pin-mismatch`: S238's `tools/marks-fold.mjs` (`a0fa6bd0`) isn't the pinned copy (`8ac7923c`). That refusal is the same at the base and at both heads.

**This override is provenance for this comparison only. It is not a production repin, and it grants nothing.** The Office's pins move only by the pin PR that SHIPPING § 1 describes.

## Isolation

- Each run had only `WORLD_CLONE` (the scratch World checkout) and `WORLD_PINS_DIR` (the folder above) set.
- `read.mjs` refuses to run if any `PG*`, `DATABASE*`, `W2_*`, `WORLD_SINGLE_LOG`, `SETTLEMENT_*` or `OFFICE_STORE*` setting is present.
- There was no production database, pen, store or box access.
- The only writes were the scripts' own JSON output and the Office's engine cache under the OS temp folder.

## Entry points

- **The door's inputs:**
  - old: the base `declaredParentGuard`'s three frozen-only lines, which `read.mjs` checks are present in base `src/world.mjs` and then runs as written;
  - new: `markFilingSource(repo, worldCommitOf(repo, mainRef(repo))).declaredParentOf(id)`.
- **The door itself:** `declaredParentGuard`, called with S238's record, a far-away point and an earlier position, so it refuses under the parent's name whenever it can.
- **The write-down's target:**
  - old: the base `storeWriteDown` lookup, copied verbatim from the base file;
  - new: the shared reader's `filedPathOf`;
  - also the settlement printout's `publishedPathReader`.
- **The framer's ancestors:** `fileFramer(world).declaredParentOf(path)` for every `mark.md` at S238 and every frozen path (3,837 files).

## Result

| Read | Compared | Agree |
|---|---|---|
| Write-down target, old against new | 3,837 | 3,837 |
| Printout lookup against the shared reader | 3,837 | 3,837 |
| Framer ancestors, old against new | 3,837 | 3,837 |
| New door against the crossing's framer | 3,780 filed | 3,780 (the old door disagreed on 740) |
| Door's parent, old against new | 3,837 | 3,042 |

The door's refusals at S238 go from 536 to 892.

`differences.tsv` lists all 797 marks whose parent differs, with the old and new path, parent and refusal, and the reason for each.

- **740 marks gain a parent: intended.** None has a manifest row, main files each under that parent, and the crossing's framer already names the same parent. These are exactly the old door-and-crossing disagreements.
- **55 marks lose a parent: intended.** Each is a manifest row whose mark is no longer on main, so the crossing can't file it either.
- **2 marks:** root-filed manifest rows no longer on main, with no parent either way.
- **No difference changes one parent into another.**

`summary.json` holds the counts and every other difference list:
- the 2,139 path-only rows, where neither read has a parent. In 2,137 of them only the new read finds a file at the mark's own id; the other 2 are also in `differences.tsv`.
- the 462 per-mark changes in the door's refusals. 409 are new refusals, all among the 740; 53 are refusals lost, all among the 55.

## Reproduce

```
node pins.mjs <scratch>/pins-s238
# office checkout at d861dccc:
WORLD_CLONE=<world at S238> WORLD_PINS_DIR=<scratch>/pins-s238 node read.mjs old old.json
# office checkout at 74072e07:
WORLD_CLONE=<world at S238> WORLD_PINS_DIR=<scratch>/pins-s238 node read.mjs new new.json
node compare.mjs old.json new.json > compare.json
node differences.mjs compare.json old.json new.json differences.tsv
```

The scripts name their checkouts by absolute path (`G:/temp/p1196/...`), so edit those constants to rerun elsewhere.
