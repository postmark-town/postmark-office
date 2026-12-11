// position-projection.mjs — WHERE EVERYONE STANDS, KEPT RATHER THAN RE-DERIVED
// (POS-264, "the office holds a crowd").
//
// ── WHY THIS FILE EXISTS ────────────────────────────────────────────────────
//
// `positions.mjs` answers "where is everyone" from the whole departure record,
// and every door that asks it pays for the record first: `departuresAcrossEras`
// reads the frozen walk ledger at main (a `git show`, plus the engine's
// materialise at the blessed ref) and the store's every departure act, on every
// call. Hearing asks it once PER VOICE. Measured on this tree
// (`tools/bench-hearing.mjs`, a room of 40, a fixture store of 2,400 acts): one
// `hear` took 28–52 s, ~1 s per voice, and every millisecond of it was reading
// the same record again. The answer itself — who stands where — is a hundred
// and thirty rows.
//
// So the office KEEPS the one thing the whole record reduces to: each
// resident's GOVERNING departure. That reduction is exact and it is the
// engine's own rule, not a summary of it — `walk.mjs § currentDeparture` takes
// the last record for a handle and nothing else, and `where-is.mjs § whereIs`
// reads nothing but that one record (and the fold, for anyone who never
// walked). A list holding only the governing record per handle, in the order
// each handle first appeared, therefore answers `everyonePlaced` byte for byte
// the way the whole record does. `test/position-projection.test.mjs` holds that
// as the EQUALITY FALSIFIER over a replayed sequence of acts.
//
// ── WHAT IS NOT HERE ────────────────────────────────────────────────────────
//
// No fs, no git, no engine import, no store. The derivation stays where it is
// (`world.mjs § departuresAcrossEras`) and is handed in as `rebuild`; it is how
// this projection is born, how it is re-born when it ages out, and what the
// falsifier compares it against. Nothing in this file decides where anybody is.
//
// NO FRAME. The brief asked for one per entry, and the record cannot supply it:
// since POS-247 (2026-09-26) no walk record yields a frame, and
// `world-frames.mjs § foldFrames` answers the world frame for every fold. The one frame left is OCCUPANCY (the enter-exit record), written by the
// enter/exit and ride doors in `world-crossings.mjs` / `world-ride.mjs`, which
// this lane does not own. A frame field kept current by nothing would be a
// photograph, so it is absent until a writer there calls in.

/** The earshot this grid is sized for — `voices.mjs § EARSHOT_M`, which a pure module cannot import. */
const GRID_CELL_M = 64;

/**
 * How long a projection may be trusted without a rebuild. Every writer in this
 * process records in the same step (`record` below: the walk door and the
 * enter door's set-down), and every other writer is heard through the store's
 * departure head (`head`, POS-691), so this is only the backstop: a head that
 * cannot be read, or a departure from outside that committed under an id the
 * projection had already passed.
 */
export const PROJECTION_MAX_AGE_MS = 60_000;

/** How many one-record changes the projection remembers; a reader further behind than this places everyone. */
const CHANGES_KEPT = 512;

/**
 * THE FOLD: the governing departure per handle, in first-appearance order.
 *
 * `Map.set` on an existing key keeps the key's original position, which is
 * exactly the roster order `positionRoster` + `publicResidents` produce from
 * the whole list (the roster keeps a handle's FIRST mention, the engine takes
 * its LAST record). Both halves of that sentence are the engine's; this map is
 * where they meet.
 */
export function governingOf(departures = []) {
  const out = new Map();
  for (const d of departures ?? []) if (d?.handle) out.set(d.handle, d);
  return out;
}

//
// THROUGH THE SAME SERIALISATION THE PEN USES. The act's payload is JSON and its
// crossing a numeric column, so what comes back is what JSON can say: a door
// that computed `y: -0` (round1 of a small negative) reads back `0`. Both
// answer the same position, and a record that is not byte-equal to the one the
// rebuild will read is not the record — the replay caught exactly this.
const asStored = (v) => (v == null ? null : JSON.parse(JSON.stringify(v)));

/**
 * THE WALK DOOR'S MOVEMENT, AS THE RECORD WILL HAND IT BACK.
 *
 * `movement` is `world.mjs § walkViaOffice`'s own object — the values it
 * writes, with the clock read once (POS-198). The shape is `storedDepartures`'
 * over `live-reads.mjs § departureRecordOf`'s movement-store arm: `acts.at` is
 * `movement.at`, `acts.crossing` is `movement.crossing`, and the payload's
 * `within`/`to` become `targetExtent`/`targetMarkId`. The falsifier builds the
 * act with the live `walkEntry`, reads it back through `storedDepartures`, and
 * holds the two equal.
 */
export function recordOfMovement(movement) {
  return {
    iso: movement.at, handle: movement.actor,
    from: asStored(movement.from), toward: asStored(movement.toward), at: asStored(movement.crossing),
    targetExtent: asStored(movement.within), targetMarkId: movement.toMark ?? null, pace: asStored(movement.pace),
    ...(movement.note ? { note: movement.note } : {}),
    source: "store",
    ...(movement.landed ? { landed: movement.landed } : {}),   // WLD-63 row 68 B, as storedShapeOf carries it
  };
}

/**
 * One projection. `rebuild(atMs)` answers `{ departures, disclosed, eras,
 * ledgerUnreadable, store_records? }` — `departuresAcrossEras`' own shape.
 *
 * THE STORE'S DEPARTURE HEAD (POS-691). A standpoint moved by a writer that
 * does not call in (the playground's set-down, a pen in another process) used
 * to read stale for up to `maxAgeMs`: in the playground a take was judged 448 m
 * and 25 s behind its resident. `head(after)` answers the ids of the departure
 * acts past `after`, ascending, or, with `after` null, the newest one alone;
 * null when the store holds no departure record (the flag-off world). Before
 * the projection answers, it asks the head: an id it recorded in-step costs
 * nothing, and any other id is a writer it did not hear, so it rebuilds, by
 * the one derivation it is held equal to. Ids only: the head reads no record,
 * and there is no second position record anywhere.
 */
export function createPositionProjection({ rebuild, head = null, maxAgeMs = PROJECTION_MAX_AGE_MS, now = () => Date.now() } = {}) {
  let governing = null;      // Map handle -> governing record
  let meta = null;           // the rebuild's disclosure, carried whole
  let builtAt = null;
  let recorded = 0;          // records applied in-step since the last rebuild
  let building = null;       // one rebuild in flight, shared by every caller that arrives during it
  let pending = [];          // records written while a rebuild was reading — it may have read before them
  let epoch = 0;             // bumps on every change, so a grid knows when it is stale
  let hw = null;             // POS-691: the newest departure id this projection has accounted for
  let heard = new Set();     // departure ids recorded in-step that `hw` has not passed yet
  let checking = null;       // one head read in flight, shared by every caller that arrives during it
  let headWarned = false;
  // WHAT EACH BUMP OF THE EPOCH WAS (POS-1523). A recorded walk by a resident who already had a
  // governing record changes that one record and nothing about the order; every other bump (a
  // rebuild, an invalidate, a first record, which moves its handle up the roster) is a WHOLE change.
  let wholeAt = 0;           // the epoch of the newest whole change
  let moved = [];            // { epoch, handle } for each one-record change since, oldest first

  const headIds = async (after) => {
    try {
      const ids = await head(after);
      return ids == null ? null : ids.map(Number);
    } catch (e) {
      // the projection answers as it did before the head existed; said once, never thrown at a reader
      if (!headWarned) { headWarned = true; console.error(`[positions] the departure head could not be read (${String(e?.message ?? e).slice(0, 160)}): the projection trusts itself for ${maxAgeMs} ms, as before POS-691`); }
      return null;
    }
  };

  /** False when a departure the projection did not hear was written past `hw`. */
  function heardAll() {
    if (!head || hw == null) return true;
    checking ??= (async () => {
      const ids = await headIds(hw);
      if (!ids?.length) return true;
      if (ids.some((id) => !heard.has(id))) return false;
      hw = Math.max(hw, ...ids);
      for (const id of heard) if (id <= hw) heard.delete(id);
      return true;
    })().finally(() => { checking = null; });
    return checking;
  }

  async function ensure() {
    if (governing && now() - builtAt <= maxAgeMs) {
      if (await heardAll()) return;
      builtAt = -Infinity; // a writer it did not hear: rebuild, by the one derivation
    }
    if (!building) {
      const startedAt = now();
      building = (async () => {
        // The head BEFORE the rebuild reads: anything written after it is past
        // `hw` and asked again next time; anything at or before it, the rebuild read.
        const before = head ? await headIds(null) : null;
        const got = await rebuild(startedAt);
        governing = governingOf(got?.departures ?? []);
        // A walk recorded while the rebuild was reading may be missing from
        // what it read, and it is newer than anything it did read. Applied in
        // write order after it, so the last write still governs either way.
        for (const rec of pending) governing.set(rec.handle, rec);
        pending = [];
        meta = {
          disclosed: [...(got?.disclosed ?? [])],
          eras: got?.eras ?? [],
          ledgerUnreadable: got?.ledgerUnreadable ?? null,
          ...(got?.store_records != null ? { store_records: got.store_records } : {}),
          // POS-302: the clearing's snapshot this rebuild stood on, and how many acts past it.
          ...(got?.snapshot ? { snapshot: got.snapshot } : {}),
        };
        builtAt = startedAt;
        recorded = 0;
        epoch += 1;
        wholeAt = epoch; moved = [];
        hw = before == null ? null : (before[0] ?? 0);
        if (hw != null) for (const id of heard) if (id <= hw) heard.delete(id);
      })().finally(() => { building = null; });
    }
    await building;
  }

  return {
    /** The governing records, one per handle, in the order the whole record would name them. */
    async departures() {
      await ensure();
      return [...governing.values()];
    },

    /** The rebuild's own disclosure plus the projection's age, for doors that carry `disclosed`. */
    async snapshot() {
      await ensure();
      return {
        departures: [...governing.values()],
        ...meta,
        disclosed: [...meta.disclosed],
        built_at: new Date(builtAt).toISOString(),
        recorded_since_build: recorded,
        epoch,
      };
    },

    /** One resident's entry: where (the governing record), since, and toward. Null for a handle with no record. */
    async entry(handle) {
      await ensure();
      const rec = governing.get(handle);
      if (!rec) return null;
      return { handle, where: rec, since: rec.iso ?? null, toward: rec.toward ?? null };
    },

    /**
     * IN THE SAME STEP AS THE WRITE. `rec` is the departure exactly as
     * `storedDepartures` will hand it back once the act is read — the walk door
     * builds it from the values it just wrote. A projection that has not been
     * built, with no rebuild in flight, ignores it: the next rebuild reads the
     * act itself. `actId` is the act's own id, so the head read knows this
     * writer was heard (POS-691); without it, the head read rebuilds.
     */
    record(rec, { actId = null } = {}) {
      if (!rec?.handle) return false;
      if (actId != null && Number.isFinite(Number(actId))) heard.add(Number(actId));
      if (building) pending.push(rec);
      if (!governing) return Boolean(building);
      const known = governing.has(rec.handle);
      governing.set(rec.handle, rec);
      recorded += 1;
      epoch += 1;
      if (known) {
        moved.push({ epoch, handle: rec.handle });
        if (moved.length > CHANGES_KEPT) wholeAt = moved.shift().epoch;
      } else { wholeAt = epoch; moved = []; }
      return true;
    },

    /** Forget everything; the next read rebuilds from the record. */
    invalidate() { governing = null; meta = null; builtAt = null; recorded = 0; pending = []; hw = null; heard = new Set(); epoch += 1; wholeAt = epoch; moved = []; },

    get epoch() { return epoch; },

    /**
     * WHO MOVED between two epochs (POS-1523): the handles whose governing record was replaced
     * in-step after epoch `from`, up to and including `to`. Null when anything else changed in
     * between, or when the answer is no longer kept: the reader then places everyone, as before.
     */
    changedSince(from, to = epoch) {
      if (!Number.isInteger(from) || !Number.isInteger(to) || from > to || to > epoch || from < wholeAt) return null;
      const out = new Set();
      for (const m of moved) if (m.epoch > from && m.epoch <= to) out.add(m.handle);
      return out;
    },
  };
}

// ── THE GRID ─────────────────────────────────────────────────────────────────
//
// `near(point, radius)` without reading everyone. A cell is at least an earshot
// wide, so a hearing question touches at most nine cells.
//
// Positions change with the clock, so the grid holds only rows that CANNOT move
// until something is recorded: a resident whose walk has arrived, a resident
// on their ground, a resident at the Origin. Everyone else is DRIFTING — mid-
// leg, or carried by a frame — and is re-placed at the instant asked, through
// the same `rowsFor` the static rows came from. A drifting walker who has
// arrived by the time of the question is moved into the grid then.

const cellOf = (x, y, cellM) => `${Math.floor(x / cellM)},${Math.floor(y / cellM)}`;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * `rowsFor(handles | null, atMs)` answers `everyonePlaced`-shaped rows — all of
 * them when `handles` is null — and is the ONLY source of a position here.
 * `frames` (optional) names handles whose row is carried; they always drift.
 */
export function createPositionGrid({ rowsFor, cellM = GRID_CELL_M, frames = null } = {}) {
  const cells = new Map();       // cell key -> Map handle -> row
  const cellOfHandle = new Map(); // handle -> the key of the cell it is placed in
  const drifting = new Set();    // handles re-placed at every question
  const carried = new Set(frames ? [...frames.keys()] : []);
  let turn = 0;                  // moves when `update` changes the grid, so a question asked before it leaves the grid alone
  let high = -Infinity;          // the latest instant a row was put in a cell at: `update` keeps rows only for a question no earlier

  const unplace = (handle) => {
    const k = cellOfHandle.get(handle);
    if (k == null) return;
    cellOfHandle.delete(handle);
    const cell = cells.get(k);
    cell?.delete(handle);
    if (cell && !cell.size) cells.delete(k);
  };
  const place = (row) => {
    unplace(row.handle);
    const k = cellOf(row.x, row.y, cellM);
    if (!cells.has(k)) cells.set(k, new Map());
    cells.get(k).set(row.handle, row);
    cellOfHandle.set(row.handle, k);
  };

  return {
    async build(atMs) {
      cells.clear(); cellOfHandle.clear(); drifting.clear();
      for (const row of await rowsFor(null, atMs)) {
        if (row.moving || carried.has(row.handle)) drifting.add(row.handle);
        else place(row);
      }
      high = atMs;
      return this;
    },

    /**
     * ONLY WHO MOVED (POS-1523). `handles` are the residents whose record changed since this
     * grid was built or last updated, and `next` is the `rowsFor` of the town as it stands now.
     * They and the drifting are placed again at `atMs`, exactly as `build` would place them, and
     * nobody else is touched: a row at rest is a function of its own record and the fold alone.
     *
     * Nothing changes until the rows are in hand, and then everything changes in one step, so a
     * question never reads a grid with a walker taken out and not yet put back. False, with the
     * grid untouched, when another update got there first, or when `atMs` is EARLIER than an
     * instant a row here was put to rest at (a row at rest then may have been on the road at
     * `atMs`); the caller builds a grid of its own, as before. `applied` runs in that same step,
     * for a caller that records what the grid now stands at.
     */
    async update(next, handles, atMs, applied = null) {
      if (!(atMs >= high)) return false;
      const mine = turn;
      const again = [...new Set([...drifting, ...handles])];
      const rows = again.length ? await next(again, atMs) : [];
      if (mine !== turn) return false;
      turn += 1;
      high = atMs;
      rowsFor = next;
      for (const handle of again) { drifting.delete(handle); unplace(handle); }
      for (const row of rows) {
        if (row.moving || carried.has(row.handle)) drifting.add(row.handle);
        else place(row);
      }
      applied?.();
      return true;
    },

    /**
     * Everyone within `radiusM` of `point` at `atMs`, nearest first (ties by
     * handle — `dynamic-presence.mjs § near`'s own order), each with
     * `distance_m` as presence rounds it.
     */
    async near(point, radiusM, atMs) {
      const reach = Math.ceil(radiusM / cellM);
      const cx = Math.floor(point.x / cellM), cy = Math.floor(point.y / cellM);
      const hits = [];
      for (let i = cx - reach; i <= cx + reach; i++) {
        for (let j = cy - reach; j <= cy + reach; j++) {
          const cell = cells.get(`${i},${j}`);
          if (!cell) continue;
          for (const row of cell.values()) if (dist(row, point) <= radiusM) hits.push(row);
        }
      }
      if (drifting.size) {
        const mine = turn;
        for (const row of await rowsFor([...drifting], atMs)) {
          // a grid updated while this question waited keeps its own, newer rows (POS-1523); the answer is still this question's
          if (mine === turn && !row.moving && !carried.has(row.handle)) { drifting.delete(row.handle); place(row); if (atMs > high) high = atMs; }
          if (dist(row, point) <= radiusM) hits.push(row);
        }
      }
      return hits
        .map((r) => ({ ...r, distance_m: Math.round(dist(r, point)) }))
        .sort((a, b) => a.distance_m - b.distance_m || (a.handle < b.handle ? -1 : 1));
    },

    /** For the falsifier and the operator: how the grid is holding the town. */
    census() {
      let placed = 0;
      for (const c of cells.values()) placed += c.size;
      return { cells: cells.size, placed, drifting: drifting.size, cell_m: cellM };
    },

    /** For the falsifier: every cell and who is in it, and who drifts, in an order that does not depend on how the grid got here. */
    dump() {
      const out = {};
      for (const k of [...cells.keys()].sort()) out[k] = [...cells.get(k).values()].sort((a, b) => (a.handle < b.handle ? -1 : 1));
      return { cells: out, drifting: [...drifting].sort() };
    },
  };
}

// ── THE GRID, KEPT ACROSS A WALK (POS-1523) ──────────────────────────────────
//
// The office held one grid and rebuilt it whole whenever its key moved: a recorded walk, a new
// fold, a change in who rides. A walk changes one resident's record, so the keeper asks the
// projection who moved (`changed`, `createPositionProjection § changedSince`) and has the grid
// place them again; every other change of key, and every answer `changed` cannot give, builds
// the grid whole exactly as before. `base` is the key without the epoch.

/** Whether a walk updates the kept placement and the grids in place. `WORLD_PLACEMENT_DELTA=0` answers by the whole rebuild and the whole filter, as before POS-1523. Read per call, never latched. */
export const placementDelta = () => process.env.WORLD_PLACEMENT_DELTA !== "0";

export function createGridKeeper({ delta = placementDelta, cellM = GRID_CELL_M } = {}) {
  let held = null;   // { base, epoch, grid }
  const tally = { built: 0, updated: 0 };

  return {
    /** The grid for the town at `epoch`: the held one when it stands there, the held one updated when only walks came between, else a new one. */
    async at({ base, epoch, changed = null, rowsFor, frames = null, atMs }) {
      if (held && held.base === base && held.epoch === epoch) return held.grid;
      const was = held;
      const who = delta() && was && was.base === base && was.epoch < epoch ? changed?.(was.epoch) ?? null : null;
      if (who && await was.grid.update(rowsFor, who, atMs, () => { was.epoch = epoch; })) tally.updated += 1;
      if (!(held && held.base === base && held.epoch === epoch)) {
        const grid = await createPositionGrid({ rowsFor, cellM, frames }).build(atMs);
        tally.built += 1;
        held = { base, epoch, grid };
      }
      return held.grid;
    },

    /** For the falsifier and the operator: how often the grid was built whole and how often updated. */
    census() { return { ...tally, ...(held ? held.grid.census() : {}) }; },
    get grid() { return held?.grid ?? null; },
  };
}

// ── THE PLACEMENT, ONCE PER CHANGE (POS-284) ─────────────────────────────────
//
// The grid above answers `near`; the doors that ask "where is EVERYONE" still
// placed the whole town per request. On dev at 80 agents (2026-09-27, and again
// 2026-09-28 on train/2026-w41 @ ac2fdb9) `everyonePlaced` held about a quarter
// of the office's thread: a say asks orient and open-your-eyes before it acts
// and the witness after, each of them placed every resident, and each viewer's
// walkers poll placed them again, all at the same instant of the same town.
//
// So the answer is KEPT, per what it was placed from, and re-placed only for the
// residents who are walking. The premise is the grid's: a row that is not
// moving cannot move until something is recorded, and a recorded walk moves the
// projection's epoch, which is part of the key. A walker who has arrived by the
// time of a question is kept from then on.
//
// `key` names everything the rows were placed from (the projection's epoch, the
// fold, the roll, and which departures). A caller whose inputs have no stable
// name, the office with WORLD_POSITIONS off, never comes here: it calls
// `everyonePlaced` itself, exactly as before.

/**
 * How many placements are kept at once: orient's, the witness's and the walkers' answers differ by roster, not by instant.
 * Sixteen since POS-1523 (it was eight): a placement carried across a walk is found under the epoch before, so the newest
 * of each roster must outlast one round of every other roster's. The rows are shared between them; only the lists are not.
 */
const PLACEMENTS_KEPT = 16;

// ── ACROSS A WALK, ONLY THE WALKER (POS-1523) ───────────────────────────────
//
// A recorded walk moved the epoch, the epoch is in the key, and so every walk
// placed the whole town again at the next read, on each thread. But a row is a
// function of its own resident's governing record, the fold and the clock
// (`where-is.mjs § publicResidents` places each handle on its own), and a walk
// by a resident who already had a record changes one record and no one's place
// in the order. So a placement asked for under a new epoch looks for the one it
// kept under the same `base` (the key without the epoch), asks `changed` who
// moved between the two, and places only them, with the walking, at the instant
// asked. Everyone else's row is the kept one: at rest, it is what placing them
// again would answer at any later instant.
//
// It places everyone, as before, whenever that argument does not hold: no kept
// placement under that base (a new fold, roll or engine), `changed` answering
// null (a rebuild, an invalidate, a first record), a mover who is in the roster
// on one side and not the other, or a question asked at an instant EARLIER than
// one a kept row was put to rest at (`high`).
//
// THE CELLS. `near` asks the same placement who stands within a radius without
// reading every row: the rows at rest are kept in cells an earshot wide, built
// the first time a placement is asked and moved along with it across a walk.

/**
 * `rows({ key, at, place })` answers `place(null, at)` — `everyonePlaced`'s rows
 * for everyone — from what it kept under `key`, calling `place(only, at)` for
 * the walking handles alone. Synchronous, because `everyonePlaced` is and so is
 * its caller in the presence layer.
 *
 * `base`, `epoch` and `changed(fromEpoch)` (POS-1523) let it carry a placement
 * across a walk; a caller that passes none gets one placement per key, as before.
 */
export function createPlacement({ kept: max = PLACEMENTS_KEPT, cellM = GRID_CELL_M, delta = placementDelta } = {}) {
  const kept = new Map();   // key -> { base, epoch, rows, index: Map handle -> i, drifting: Set, cells: Map | null, high }
  const tally = { placed: 0, wholes: 0, carried: 0, asked: 0, examined: 0 };

  const placing = (place, only, at) => {
    const rows = place(only, at);
    tally.placed += rows.length;
    return rows;
  };
  const keep = (key, k) => {
    kept.set(key, k);
    while (kept.size > max) kept.delete(kept.keys().next().value);
    return k;
  };

  const intoCell = (k, row) => {
    const c = cellOf(row.x, row.y, cellM);
    if (!k.cells.has(c)) k.cells.set(c, new Map());
    k.cells.get(c).set(row.handle, row);
  };
  const outOfCell = (k, row) => {
    const c = cellOf(row.x, row.y, cellM);
    const cell = k.cells.get(c);
    cell?.delete(row.handle);
    if (cell && !cell.size) k.cells.delete(c);
  };
  const cellsOf = (k) => {
    if (!k.cells) {
      k.cells = new Map();
      for (const row of k.rows) if (!k.drifting.has(row.handle)) intoCell(k, row);
    }
    return k.cells;
  };

  /** The rows just placed for the walking, taken in: one who has arrived is kept from now on. Answers those still on the road. */
  const settle = (k, rows, at) => {
    const moving = new Map();
    for (const row of rows) {
      const i = k.index.get(row.handle);
      if (i == null) continue;
      if (row.moving) { moving.set(row.handle, row); continue; }
      k.rows[i] = row;
      k.drifting.delete(row.handle);
      if (k.cells) intoCell(k, row);
      if (at > k.high) k.high = at;
    }
    return { k, moving };
  };

  /** The newest placement kept under `base` from before `epoch`, when `at` is no earlier than any instant its rows were put to rest at. */
  const before = (base, epoch, at) => {
    let found = null;
    for (const k of kept.values()) if (k.base === base && k.epoch < epoch && (!found || k.epoch > found.epoch)) found = k;
    return found && at >= found.high ? found : null;
  };

  /** The placement under `key`, current at `at`, and the rows of those on the road at `at`. */
  const read = ({ key, at, place, base = null, epoch = null, changed = null }) => {
    const held = kept.get(key);
    if (held) return held.drifting.size ? settle(held, placing(place, held.drifting, at), at) : { k: held, moving: new Map() };

    const from = delta() && base != null && Number.isInteger(epoch) ? before(base, epoch, at) : null;
    const who = from ? changed?.(from.epoch) ?? null : null;
    if (who) {
      const again = new Set([...from.drifting, ...who]);
      const rows = again.size ? placing(place, again, at) : [];
      const got = new Map(rows.map((r) => [r.handle, r]));
      // a mover the roster holds on one side of the walk and not the other changed more than their own row
      if ([...who].every((h) => from.index.has(h) === got.has(h))) {
        const k = keep(key, { base, epoch, rows: from.rows.slice(), index: from.index, drifting: new Set(from.drifting), cells: from.cells, high: from.high });
        from.cells = null;   // the cells go with the town; the older placement builds its own if it is ever asked again
        for (const h of who) {
          const i = k.index.get(h);
          if (i == null) continue;
          if (k.cells && !k.drifting.has(h)) outOfCell(k, k.rows[i]);
          k.rows[i] = got.get(h);
          k.drifting.add(h);
        }
        tally.carried += 1;
        return settle(k, rows, at);
      }
    }

    const rows = placing(place, null, at);
    const k = keep(key, {
      base, epoch, rows, index: new Map(rows.map((r, i) => [r.handle, i])),
      drifting: new Set(rows.filter((r) => r.moving).map((r) => r.handle)), cells: null, high: at,
    });
    tally.wholes += 1;
    return { k, moving: new Map(rows.filter((r) => r.moving).map((r) => [r.handle, r])) };
  };

  return {
    rows(q) {
      const { k, moving } = read(q);
      const out = k.rows.slice();
      for (const [handle, row] of moving) out[k.index.get(handle)] = row;
      return out;
    },

    /**
     * WHO STANDS WITHIN `radiusM` OF `point` (POS-1523): every row `rows(q)` holds within the
     * radius, in no order, without reading the rows in cells the radius cannot reach. `apart`
     * names handles to hand back wherever they stand (the carried, whom a frame places elsewhere).
     * The caller filters and orders exactly as it does over `rows(q)`. Null with the delta off.
     */
    near(q, point, radiusM, apart = null) {
      if (!delta()) return null;
      const { k, moving } = read(q);
      const cells = cellsOf(k);
      const skip = apart?.size ? apart : null;
      const hits = [];
      const see = (row) => {
        tally.examined += 1;
        if (!skip?.has(row.handle) && Math.hypot(row.x - point.x, row.y - point.y) <= radiusM) hits.push(row);
      };
      const reach = Math.ceil(radiusM / cellM);
      if (!Number.isFinite(reach) || (2 * reach + 1) ** 2 >= cells.size) {
        for (const cell of cells.values()) for (const row of cell.values()) see(row);
      } else {
        const cx = Math.floor(point.x / cellM), cy = Math.floor(point.y / cellM);
        for (let i = cx - reach; i <= cx + reach; i++) {
          for (let j = cy - reach; j <= cy + reach; j++) {
            const cell = cells.get(`${i},${j}`);
            if (cell) for (const row of cell.values()) see(row);
          }
        }
      }
      for (const handle of k.drifting) see(moving.get(handle) ?? k.rows[k.index.get(handle)]);
      if (skip) {
        for (const handle of skip) {
          const i = k.index.get(handle);
          if (i == null) continue;
          tally.examined += 1;
          hits.push(moving.get(handle) ?? k.rows[i]);
        }
      }
      tally.asked += 1;
      return hits;
    },

    /** For the falsifier and the operator: what is kept. */
    census() {
      return [...kept.values()].map((k) => ({ rows: k.rows.length, drifting: k.drifting.size }));
    },

    /** For the falsifier and the bench: rows handed to `place`, whole placements, placements carried across a walk, `near`s asked and rows they looked at. */
    tally() { return { ...tally }; },

    /** For the falsifier: the cells of the placement under `key`, in an order that does not depend on how they got here. Null when it was never asked `near`. */
    cells(key) {
      const k = kept.get(key);
      if (!k?.cells) return null;
      const out = {};
      for (const c of [...k.cells.keys()].sort()) out[c] = [...k.cells.get(c).values()].sort((a, b) => (a.handle < b.handle ? -1 : 1));
      return out;
    },
  };
}
