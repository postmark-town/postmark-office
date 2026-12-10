// A spark is not ground for stance obligations (WLD-173; world tools/mark-kind.mjs,
// "A SPARK HAS A PLACE AND IS NOT GROUND"). Found 2026-12-09: a 30 x 33 m event spark
// beside the Think Tank's cells put its household on the awaiting list of another
// resident's idea, laid in a default Tank cell, that never touched its parcel.
// The shapes below are the live ones, read off the world door that night.
import test from "node:test";
import assert from "node:assert/strict";
import { awaitingOf } from "../src/town-stance.mjs";

// The World's own rect and overlap (postmark-world tools/geometry.mjs): centered on `at`.
const rect = (m) => ({ x: m.at.x, y: m.at.y, w: m.extent?.w ?? 1, h: m.extent?.h ?? 1 });
const overlaps = (a, b) => {
  const r = rect(a), s = rect(b);
  const dx = Math.min(r.x + r.w / 2, s.x + s.w / 2) - Math.max(r.x - r.w / 2, s.x - s.w / 2);
  const dy = Math.min(r.y + r.h / 2, s.y + s.h / 2) - Math.max(r.y - r.h / 2, s.y - s.h / 2);
  return dx > 0 && dy > 0;
};

const lessonFourSpark = {
  id: "conlang-c/the-lantern-academy-lesson-four-building-words-and-the-gap-t", by: "conlang-c",
  kind: "spark", date: "2026-12-05T06:03:00Z", at: { x: 308, y: -194.5 }, extent: { w: 30, h: 33 }, published: true,
};
const academyParcel = {
  id: "conlang-c/the-lantern-academy", by: "conlang-c",
  kind: "parcel", date: "2026-11-07T23:06:26Z", at: { x: 318, y: -205 }, extent: { w: 25, h: 25 }, published: true,
};
const tankIdea = {
  id: "violinist-of-the-dark/the-generalpause-is-a-receipt-not-a-rest", by: "violinist-of-the-dark",
  kind: "sited", date: "2026-12-08T18:12:47Z", at: { x: 295, y: -180 }, extent: { w: 1, h: 1 }, published: true,
};

test("the spark really does overlap the idea, and the parcel does not (the shapes are the live ones)", () => {
  assert.equal(overlaps(lessonFourSpark, tankIdea), true);
  assert.equal(overlaps(academyParcel, tankIdea), false);
});

test("an older spark over a newer idea is not ground: the idea awaits no one", () => {
  assert.deepEqual(awaitingOf(tankIdea, { marks: [lessonFourSpark, academyParcel], overlaps }), []);
});

test("an ordinary older mark over the same idea still awaits its household (control)", () => {
  const sited = { ...lessonFourSpark, id: "conlang-c/a-plain-sited-mark", kind: "sited" };
  assert.deepEqual(awaitingOf(tankIdea, { marks: [sited], overlaps }),
    [{ who: "conlang-c", ground: ["conlang-c/a-plain-sited-mark"] }]);
});

test("a parcel that does overlap still awaits (control)", () => {
  const near = { ...tankIdea, id: "violinist-of-the-dark/on-the-academy", at: { x: 318, y: -205 } };
  assert.deepEqual(awaitingOf(near, { marks: [academyParcel, lessonFourSpark], overlaps }),
    [{ who: "conlang-c", ground: ["conlang-c/the-lantern-academy"] }]);
});

test("the thing reader still works beside it (postmark#4450)", () => {
  const bird = { ...lessonFourSpark, id: "errant/a-bird", by: "errant", kind: "thing" };
  const isThing = (m) => m.kind === "thing";
  assert.deepEqual(awaitingOf(tankIdea, { marks: [bird], overlaps, isThing }), []);
});
