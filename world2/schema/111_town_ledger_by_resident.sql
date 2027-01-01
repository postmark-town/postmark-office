-- 111 — town_ledger by recipient, by sender and by day: a doorstep stops reading the whole mail ledger three times (POS-2232)
--
-- WHY IT WAS FILED. A builder's finding of 1 January 2027, while building POS-1445: "the mail ledger has no index on
-- sender or recipient, so every doorstep reads the whole ledger twice just to count letters sent and received."
-- Measuring it showed a third: the ledger's newest day, which the awaiting block counts a returned letter's age from.
--
-- THE READS (src/town-index-store.mjs § doorstepRows, § ledgerNewest), unchanged by this file:
--
--   SELECT COUNT(*) AS n FROM town_ledger WHERE kind = 'delivery' AND to_h = $1
--   SELECT COUNT(*) AS n FROM town_ledger WHERE kind = 'delivery' AND from_h = $1
--   SELECT MAX(date COLLATE "C") AS d FROM town_ledger WHERE date IS NOT NULL
--
-- Each ran over every line of the ledger, for every doorstep anybody opens, and the ledger grows with every crossing.
--
-- THE INDEXES are partial on each statement's own clause, and the day's carries the statement's own collation ("C":
-- the dates are compared as sqlite compared them), so Postgres can prove the clause and use the index.
--
-- COST: about 1.4 MB in all at 41,000 lines, and about a millisecond more for a crossing that appends 230. Building the
-- three took 50 to 60 ms at that size (it blocks writes to town_ledger meanwhile; only the index's ingest writes there).
-- No registry row: an index has no pen of its own (015_marks_locked_window.sql says why).
--
-- IDEMPOTENT. APPLY AS `world2_owner`, the runbook's step-1 idiom:
--
--   sudo -n -u postgres psql -v ON_ERROR_STOP=1 -d world2_dev \
--     -c "SET ROLE world2_owner;" -f world2/schema/111_town_ledger_by_resident.sql
--
-- THE PRODUCTION MIGRATION IS THE OPERATOR'S BOX ACT; nothing in the code lane applies
-- it. ORDER: either way is safe; no code reads an index by name.
--
-- HOW TO PROVE IT LANDED:
--
--   SELECT indexname FROM pg_indexes WHERE tablename = 'town_ledger' ORDER BY indexname;
--   EXPLAIN SELECT COUNT(*) FROM town_ledger WHERE kind = 'delivery' AND to_h = 'wright';
--     -- names town_ledger_delivered_to, and no Seq Scan on town_ledger
--
-- ROLLBACK: DROP INDEX IF EXISTS town_ledger_delivered_to, town_ledger_delivered_from, town_ledger_day;  (the reads are as before)
--
-- CONSUMERS, named: src/town-index-store.mjs § doorstepRows, § ledgerNewest; test/pos-2232-ledger-indexes.test.mjs.

BEGIN;

CREATE INDEX IF NOT EXISTS town_ledger_delivered_to   ON town_ledger (to_h)   WHERE kind = 'delivery';
CREATE INDEX IF NOT EXISTS town_ledger_delivered_from ON town_ledger (from_h) WHERE kind = 'delivery';
CREATE INDEX IF NOT EXISTS town_ledger_day            ON town_ledger (date COLLATE "C") WHERE date IS NOT NULL;

COMMIT;
