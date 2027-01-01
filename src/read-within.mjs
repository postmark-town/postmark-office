// read-within.mjs — ONE WAIT FOR A WHOLE PAGE (POS-1997 built it for the calendar; POS-2055 shares it).
//
// A page that draws from the office's record gives its slow reads about two seconds between them, and goes on without what has not come,
// saying so. The reads run one after another, on one connection, as they always did; the wait counts only the time spent in them, so
// nothing else the page does can use it up.

/** How long one page waits for the record, over all the reads that share its wait ("about two seconds", Darko 2026-12-29 and 2026-12-30). */
export const PAGE_WAIT_MS = 2_000;

/** One page's wait: what is left of it, handed to each read in turn. */
export const oneWait = (ms = PAGE_WAIT_MS) => ({ left: ms });

/**
 * `read(fn)`, given up on once `wait` is used up (null: no limit). A read asked after that throws at once and asks the record nothing. The caller
 * stops waiting at the bound, and THE READ ENDS TOO, so none is left behind it:
 *   · every statement runs under what is left (`statement_timeout`), so Postgres itself cancels one that is running when it passes; the
 *     transaction rolls back and the connection goes back to the pool (world2-pen.mjs § officeRead);
 *   · one still waiting in the pool's line holds no connection. If its turn comes after the bound, it asks the record nothing and gives the
 *     connection straight back; if no turn comes, the line's own limit ends it (store-pool.mjs § ACQUIRE_MS_DEFAULT).
 */
export async function readWithin(wait, read, fn) {
  if (wait == null) return read(fn);
  const late = () => new Error("the record did not answer in the time this page waits for it");
  if (wait.left <= 0) throw late();
  const until = Date.now() + wait.left;
  const reading = read((client) => fn({
    query: async (...statement) => {
      const left = until - Date.now();
      if (left <= 0) throw late();
      await client.query(`SET LOCAL statement_timeout = '${left}ms'`);
      return client.query(...statement);
    },
  }));
  let timer, over = false;
  const bound = new Promise((_, reject) => { timer = setTimeout(() => { over = true; reject(late()); }, wait.left); });
  try { return await Promise.race([reading, bound]); }
  finally { clearTimeout(timer); wait.left = over ? 0 : Math.max(0, until - Date.now()); }
}
