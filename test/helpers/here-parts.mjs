// here-parts.mjs — the three parts of the World's v2 read, asked for alone, against the whole read's own (POS-2168; src/world-apex.mjs § THREE PARTS OF THIS READ).
import assert from "node:assert/strict";
import { worldApex, HERE_PARTS } from "../../src/world-apex.mjs";

/** The whole read's own three parts, or its refusal as it is. */
export const partsOf = (whole) => (!whole || whole.error ? whole : {
  you: Object.fromEntries(["here", "near", "within"].filter((k) => k in whole.you).map((k) => [k, whole.you[k]])),
  who: whole.who, ...(whole.happening_here ? { happening_here: whole.happening_here } : {}) });

/** Both reads of one call, held equal to the byte. The caller holds the clock. Returns the parts. */
export async function sameHere(args, key, ctx = {}, what = JSON.stringify(args)) {
  const whole = await worldApex({ ...args, read_shape: "v2" }, key, ctx);
  const alone = await worldApex({ ...args, read_shape: "v2" }, key, { ...ctx, parts: HERE_PARTS });
  // the outsider's lens writes its own two lines beside any answer (world-apex.mjs § withLensNote)
  const { lens: _lens, lens_note: _note, ...three } = alone;
  assert.equal(JSON.stringify(three), JSON.stringify(partsOf(whole)), `${what}: the three parts alone are the whole view's own`);
  return three;
}
