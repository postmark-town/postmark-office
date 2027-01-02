// ask-once.mjs — WITHIN ONE ANSWER, THE SAME QUESTION IS ASKED ONCE (POS-2168).
//
// A Hearth is some forty standalone reads, and many ask the store the same thing: a house of six with 29 pairs asked 92 times whether a resident
// exists, for 17 residents. What was asked is remembered here, for the one answer being made.
//
//   · IT LIVES INSIDE ONE ANSWER. Whoever makes the answer makes a new one of these and hands it to its own parts. Nothing here is kept in the module,
//     so two answers made at the same time share nothing, and the next answer asks afresh.
//   · A QUESTION THAT FAILED IS NOT AN ANSWER. It is forgotten, and the next part that needs it asks again, as it always did.
//   · EACH ASKER GETS ITS OWN COPY, so no part can change what another is given.

/** `fn`, asked once for the same arguments. `answered(value)` says whether a value is an answer at all: false for a reader that reports its failure as a value. */
export function askOnce(fn, { answered = () => true } = {}) {
  const asked = new Map();
  return async (...args) => {
    const key = JSON.stringify(args);
    if (!asked.has(key)) {
      const mine = (async () => fn(...args))();
      const forget = () => { if (asked.get(key) === mine) asked.delete(key); };
      asked.set(key, mine);
      mine.then((v) => { if (!answered(v)) forget(); }, forget);
    }
    return structuredClone(await asked.get(key));
  };
}

/** Which posts are ideas (household-apex.mjs § ideaIdSet), once: a list that could not be read says `ids: null`, which is no answer, so the next part asks again. */
export const ideaIdsAskedOnce = (read) => askOnce(read, { answered: (r) => r.ids !== null });

/**
 * The town index's questions that a Hearth's parts repeat: is this resident here (every part), a resident's quest board (the house, its ties, every pair),
 * the index's own date (every day, every pair), the stamp ledger since an instant (every day), the quest registry (each resident's next steps),
 * and, where a house is read with its doorstep part, a resident's standing, home page and delivered letters (the house, its settling in, its next steps). The rest of `ix` is as it was.
 *
 * A board some section of which could not be read is still a board: the parts after the house take only its `earned_with` rows, and a board without those throws.
 */
const REPEATED = ["hasResident", "questBoard", "asOf", "stampLinesSince", "questRegistry", "recordStanding", "standing", "home", "deliveredTo"];

// WHAT IS KNOWN TO BE NEEDED IS ASKED BEFOREHAND, IN ONE TRIP (POS-2168). `ahead(calls)` reads the rows of several calls in one transaction
// (town-index-store.mjs § together) and keeps them here; the call itself, when a part makes it, then composes its answer from its own rows, by its own
// code, with no trip. So what a part answers is decided where it always was. When the trip fails nothing is kept, `ahead` answers false, and each part asks for itself.

/** The arguments a read's ROWS turn on, where its answer turns on more. */
const ROWS_OF = { questBoard: ([handle]) => [handle], residentSegments: ([handle, , standing]) => [handle, standing ?? null] };
const rowsKey = (name, args) => JSON.stringify([name, ...(ROWS_OF[name]?.(args) ?? args)]);

/** `ix` with its repeated questions asked once, and `ahead`. An `ix` that is one already is handed back; one with no `together` (a suite's stand-in) too. */
export function indexAskedOnce(ix) {
  if (ix.ahead || !ix.together) return ix;
  const told = new Map();
  const asks = boardAsksOnce();
  const out = { ...ix };
  for (const [name, read] of Object.entries(ix)) {
    if (!read.rows || name === "together") continue;
    out[name] = async (...args) => {
      const key = rowsKey(name, args);
      const full = name === "questBoard" ? [args[0], { ...args[1], asks }] : args;
      if (!told.has(key)) return read(...full);
      const rows = structuredClone(told.get(key));
      return read.compose ? read.compose(rows, ...full) : rows;
    };
  }
  for (const name of REPEATED) out[name] = askOnce(out[name]);
  out.ahead = async (calls) => {
    const asked = [...new Map(calls.map((c) => [rowsKey(c[0], c.slice(1)), c])).entries()].filter(([key]) => !told.has(key));
    if (!asked.length) return true;
    try {
      const rows = await ix.together(asked.map(([, call]) => call));
      asked.forEach(([key], i) => told.set(key, rows[i]));
      await asks.ahead(asked.flatMap(([, [name, handle]]) => (name === "questBoard" ? [handle] : [])));
      return true;
    } catch { return false; /* nothing is kept: each part asks for itself, and says itself what it could not read */ }
  };
  return out;
}

/**
 * A quest board's questions outside the index, asked once for all the boards of one answer: the register of households (read whole, and for every board twice:
 * whose house this is, and who gave to a pot), and the dates of a household's idea posts (idea-store.mjs § ideaPostDatesBy), for every board's household together.
 */
function boardAsksOnce() {
  // a register that could not be read is null, and is asked again
  const readOnce = (read) => { let kept = null; return async () => { const mine = (kept ??= read()); const v = await mine.catch((e) => { kept = null; throw e; }); if (v === null) kept = null; return v; }; };
  const houses = readOnce(async () => (await import("./households.mjs")).householdLookup());
  const householdOf = async (handle) => (await houses())?.(handle) ?? null;
  let known = null;   // the idea posts read beforehand: { by: whose, posts }
  return {
    householdOf,
    giverLookup: readOnce(async () => (await import("./households.mjs")).giverLookup()),
    async ahead(handles) {
      if (!handles.length) return;
      const by = new Set(known?.by);
      for (const h of handles) for (const r of (await householdOf(h))?.residents ?? [h]) by.add(String(r));
      if (by.size === (known?.by.size ?? 0)) return;
      known = { by, posts: await (await import("./idea-store.mjs")).ideaPostDatesBy([...by]) };
    },
    ideaDates: async (residents) => {
      const list = [...residents].map(String);
      if (known && list.every((r) => known.by.has(r))) return known.posts.filter((p) => list.includes(p.by)).map((p) => ({ ...p }));
      return (await import("./idea-store.mjs")).ideaPostDatesBy(residents);
    },
  };
}
