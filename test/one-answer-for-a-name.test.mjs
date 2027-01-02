// one-answer-for-a-name.test.mjs — A NEW LOOKUP BY NAME IS SEEN (POS-1927).
//
// Whoever asks for a mark by its name is told whether one stands under it, and no more. A door gets that answer from standing-mark.mjs, which
// finds the mark that stands or nothing. The other queries that look a mark up by name are counted here, a file a line, each with why no caller
// learns from it that a mark has left. So a new one fails this test until somebody has asked that question of it. What the doors really answer is
// asked of them in the-holder-keeps-it.test.mjs, § POS-1927.
//
// It reads `marks`, `claims`, `mark_carried` and `amend_carried`, and the `acts` whose class the query spells out; an act asked for by a class
// that is a parameter is not seen.

import test from "node:test";
import assert from "node:assert/strict";
import { lookups, lookupsIn } from "./helpers/lookups-by-name.mjs";

const COUNTED = {
  "alerts.mjs": [2, "the names are the store's: a household's own marks, and marks it has stamps on"],
  "chest-lock.mjs": [2, "asked under a lock, of a holder the door has already found"],
  "creature-tick.mjs": [2, "the tick's own; the name is the creature law's"],
  "drop-recovery.mjs": [7, "the withdrawal's, which a mark's own maker makes"],
  "earpiece-store.mjs": [2, "the names are an event's place and where a word was said"],
  "event-pins.mjs": [1, "the names are the places of the events that are on"],
  "event-sparks.mjs": [8, "the names are an event's own sparks and places, and the ids the office makes for them"],
  "held.mjs": [1, "a thing in somebody's hands, and the maker's own words (makers-own-words.mjs)"],
  "idea-store.mjs": [1, "the author's own ids, so that none is used twice"],
  "locked-receipt-facts.mjs": [1, "the names are a household's own claims"],
  "makers-own-words.mjs": [1, "it decides who may know"],
  "mark-stake-lock.mjs": [2, "asked under a lock, of a mark the World has shown the door"],
  "set-down-return.mjs": [3, "the withdrawal's, which a mark's own maker makes"],
  "solo-adoption.mjs": [1, "the settlement's own work"],
  "town-stance.mjs": [1, "the names are marks the stance door has already found"],
  "world-snapshot.mjs": [1, "the settlement's own work"],
  "world-stake.mjs": [2, "drafts and waiting claims only"],
  "world-stance.mjs": [1, "the names are the World's own marks"],
  "world.mjs": [1, "waiting claims only"],
  "world2-claims.mjs": [12, "a claim's own road, and the reads the receipt, the stake, the withdrawal and the hold ask; each of those asks who may know"],
  "world2-serve.mjs": [2, "the receipt, which asks who may know, and where words were said"],
};

test("every lookup of a mark by its name is either standing-mark.mjs's or counted here", () => {
  const found = lookups();
  for (const [file, asks] of found)
    assert.equal(asks.length, COUNTED[file]?.[0] ?? 0, `src/${file} looks marks up by name in ${asks.length} queries, and ${COUNTED[file]?.[0] ?? 0} are counted here. If a caller gives the name, `
      + `ask standing-mark.mjs § standingMark, and add the field to ASKED in the-holder-keeps-it.test.mjs. If nobody can learn from it that a mark has left, count it here and say why:\n  ${asks.join("\n  ")}`);
  assert.deepEqual(Object.keys(COUNTED).filter((f) => !found.has(f)), [], "counted here, and gone from src/");
});

test("the count sees a lookup by name, and leaves the shared one out", () => {
  const sees = (code) => lookupsIn(code).length;
  assert.equal(sees('q("SELECT status FROM marks WHERE slug = $1", [id])'), 1);
  assert.equal(sees("q(`SELECT 1\n  FROM claims c\n WHERE c.slug = ANY($1::text[])`)"), 1);
  assert.equal(sees("q(`SELECT 1 FROM acts WHERE object = $1 AND class = 'mark'`)"), 1);
  assert.equal(sees("q(`SELECT settlement FROM mark_carried WHERE mark = $1`)"), 1);
  assert.equal(sees("q(`SELECT ${columns} FROM marks WHERE slug = $1 AND status = 'standing'`)"), 0, "a mark that stands, or nothing");
  assert.equal(sees("// SELECT status FROM marks WHERE slug = $1\n/* FROM claims WHERE slug = $1 */"), 0, "a comment");
  assert.equal(sees('q("SELECT count(*) FROM marks WHERE status = \'standing\'")'), 0, "no name in it");
});
