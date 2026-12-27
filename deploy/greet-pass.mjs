// greet-pass.mjs — the keeping tick's step that pays a household for greeting a visitor at the quay (POS-1257, CORE-344).
//
//   node deploy/greet-pass.mjs --town <clone> --key <pem>
//   node deploy/greet-pass.mjs --town <clone> --dry-run
//
// THE RULE (Darko, POS-1257 and CORE-343/up-to-five-a-day): one stamp from the town mint for each greeting, up to five a town day for
// each household, once ever for each visitor, no back-pay. What a greeting is, from the office's own record: src/quay-greetings.mjs.
// The amount, the five, the opening day, the meep law and the once-per-visitor law are the town's (stamp-mint.mjs § GREET), held by its
// one judge at `--greet-mint` and again by its verifier. This file copies none of them.
//
// CLOSED UNTIL THE LAUNCH. While the town's GREET_PAY names no opening day this answers 0 after one line, having read no store, opened
// no key and written nothing.
//
// ── A DAY IS PAID ONCE, IN ONE PASS, WHOLE OR NOT AT ALL ─────────────────────
//
//   · ONCE IT HAS ENDED: the first tick at least SETTLE_MS after New York's midnight pays the day before, so no say of the day is still
//     being written and no key line can be dated into it after it is paid. A day the box was down for is paid for LOOKBACK_DAYS.
//   · ONCE: a day with any greeting on the ledger is done. The ledger is the only memory; nothing else has to be kept in step with it.
//     So a greeting the town refused while the day's others were paid is named here and not asked again.
//   · WHOLE: a refusal that is about one greeting (the town's judge declining it) leaves that one out. Anything else (a tail that is not
//     settled, a verb that died) puts the ledger's bytes back as they were and answers 1, and the next tick asks for the whole day.
//     A pass that is itself killed is put back by the tick (deploy/office-keep.sh).
//
// ── FIVE FOR EACH HOUSE, AS IT STOOD WHEN THE GREETING WAS SAID ──────────────
//
// The town counts five for each dated mint key, and a resident renamed, or a house split and repaired, before the pass can put one
// house's greetings under two keys. So this also counts five for the house RECORDED WITH EACH GREETING (`acts.household`, exact for an
// answer to a visitor: src/world.mjs § penVoiceAct), never today's roll and never a key. Whichever limit is met first holds.
//
// ── THE LOCK ─────────────────────────────────────────────────────────────────
//
// The keeping tick runs this on its snapshot of one commit, and lands the result under the town lock only while the town clone is still
// that same clean commit (office-keep.sh § THE LANDING): nothing another writer landed since the ledger was read is ever paid over.
//
// THE KEY PASSED IS THE ONE THE VERIFIER READS: the dated mint key folded by the town's own functions over this clone's files, and no
// --base is handed to the verb, since the verifier takes none.
//
// EXIT: 0 closed, nothing to pay, or every payable greeting paid; 1 nothing was paid and the next tick asks again.

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { importTownTool, townToolArgv } from "../src/town-tool.mjs";
import { PEN_CALLERS } from "../src/pen-caller-labels.mjs";
// the store's modules (quay-greetings, the pen, the registry) are imported where they are first asked: a closed pass loads none of them

export const SETTLE_MS = 5 * 60 * 1000;
export const LOOKBACK_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;
const LEDGER = join("WHITE_PAGES", "stamp-ledger.md");

const dayPlus = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** The ended days this pass may pay, oldest first: open under the town's terms, inside the lookback, with no greeting on the ledger yet. */
export function daysToPay({ engine, now, paidDays }) {
  const open = engine.greetDayOf(new Date(now - SETTLE_MS).toISOString()); // the day still running (or not yet settled)
  const days = [];
  for (let n = LOOKBACK_DAYS; n >= 1; n--) days.push(dayPlus(open, -n));
  return days.filter((d) => engine.questOpenOn(engine.GREET_PAY, d) && !paidDays.has(d));
}

/** The town's words when it declines ONE greeting; any other failure is the pass's. */
const DECLINED = /^FATAL: (?!recorded ledger diverges)(.*) — (?:nothing minted|a greeting pays a resident)$/m;

/**
 * Pay one day's greetings, in the order they were said. `mint(greeting)` answers `{ status, stderr }`, the town's verb's own.
 * `paid`, and `left` with the reason for each greeting not paid. Throws when the pass must be undone.
 */
export function payDay(greetings, { perHouse, visitorsPaid, mint }) {
  const houses = new Map(), paid = [], left = [];
  for (const g of greetings) {
    if (visitorsPaid.has(g.visitor)) { left.push({ ...g, why: "the visitor was already greeted for pay" }); continue; }
    if ((houses.get(g.house) ?? 0) >= perHouse) { left.push({ ...g, why: `${g.house} already has its ${perHouse} for the day` }); continue; }
    const r = mint(g);
    if (r.status === 0) { paid.push(g); visitorsPaid.add(g.visitor); houses.set(g.house, (houses.get(g.house) ?? 0) + 1); continue; }
    const declined = DECLINED.exec(r.stderr ?? "");
    if (!declined) throw new Error(`the town's --greet-mint failed on say ${g.id} (${(r.stderr ?? "").trim().split(/\r?\n/)[0] || `exit ${r.status}${r.signal ? `, ${r.signal}` : ""}`})`);
    left.push({ ...g, why: `the town declined it: ${declined[1]}` });
  }
  return { paid, left };
}

/** A renamed resident is paid under the handle they carry now; the town's record of the rename says which. */
function handleNow(handle, pins) {
  const seen = new Set();
  while (pins[handle]?.renamed_to && !seen.has(handle)) { seen.add(handle); handle = pins[handle].renamed_to; }
  return handle;
}

async function storeRecord(span, env) {
  const { officeRead } = (await import("../src/world2-pen.mjs")).penFor(PEN_CALLERS.greetPass);
  const { greetingRecord } = await import("../src/quay-greetings.mjs");
  return officeRead((q) => greetingRecord(q, span), { env });
}

const run = (town, argv) => spawnSync(process.execPath, argv, { cwd: town, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const arg = (name, argv) => { const i = argv.indexOf(name); return i === -1 ? null : argv[i + 1]; };

/** The whole pass. `record`, `registryRows`, `spawn` and `now` are injectable, so a suite drives this same path against an invented store. */
export async function main(argv = process.argv.slice(2), { record = storeRecord, registryRows = undefined, spawn = run, now = Date.now(), log = console.log, err = console.error, env = process.env } = {}) {
  const town = arg("--town", argv), keyPath = arg("--key", argv), dryRun = argv.includes("--dry-run");
  if (!town || !existsSync(town)) { err("greet-pass: --town <town-clone> is required and must exist"); return 1; }
  let before = null, scratch = null;
  try {
    const engine = await importTownTool(town, "stamp-mint.mjs"); // the office's pinned copy, checked against the clone
    const terms = engine.GREET_PAY;
    if (typeof terms?.from !== "string") { log("[greet-pass] closed: the town names no opening day for the greeting quest"); return 0; }
    if (!dryRun && (!keyPath || !existsSync(keyPath))) { err("greet-pass: --key <ed25519-private-pem> is required (or --dry-run)"); return 1; }

    const ledger = readFileSync(join(town, LEDGER), "utf8");
    const entries = engine.parseStampLedger(ledger);
    const onLedger = entries.map((e) => engine.classifyEntry(e.canonical)).filter((c) => c.kind === "greet");
    const days = daysToPay({ engine, now, paidDays: new Set(onLedger.map((c) => c.day)) });
    if (!days.length) { log("[greet-pass] nothing to pay: every ended day is paid"); return 0; }

    // a town day lies inside its UTC day and the next; the town's own clock says which day each say is
    const dayOf = (at) => engine.greetDayOf(new Date(at).toISOString());
    const read = await record({ from: `${days[0]}T00:00:00Z`, until: `${dayPlus(days.at(-1), 2)}T00:00:00Z` }, env);
    const { greetingsAmong } = await import("../src/quay-greetings.mjs");
    const { greetings, unread } = read ? greetingsAmong({ ...read, openAt: (at) => engine.questOpenOn(terms, dayOf(at)) }) : { greetings: [], unread: [] };
    for (const u of unread) log(`[greet-pass] not paid: say ${u.id} by ${u.greeter}, answering say ${u.answered}: ${u.reason}`);
    const due = greetings.filter((g) => days.includes(dayOf(g.at)));
    if (!due.length) { log(`[greet-pass] nothing to pay for ${days.join(", ")}`); return 0; }

    const registry = await (await import("./welcome-pass.mjs")).storeRegistry(registryRows);
    if (!registry) throw new Error("the store's registry could not be read");
    const { laws, revisions } = engine.parseLaws(entries);
    const base = engine.householdKeys(town), isMeep = engine.meepChecker(laws);
    const onRoll = new Set(Object.values(registry.households).flatMap((h) => h?.residents ?? []));
    const date = dayOf(now);
    scratch = mkdtempSync(join(tmpdir(), "greet-pass-"));
    const registryFile = join(scratch, "registry.json");
    writeFileSync(registryFile, JSON.stringify(registry));
    const visitorsPaid = new Set(onLedger.map((c) => c.say));

    before = ledger;
    for (const day of days) {
      // a meep's hearing neither earns nor uses a greeting, and whoever is not on the roll (a household's human) is no resident
      const theirs = due.filter((g) => dayOf(g.at) === day).map((g) => ({ ...g, payee: handleNow(g.greeter, registry.pins) }))
        .filter((g) => onRoll.has(g.payee) && !isMeep(g.payee, day) && !isMeep(g.payee, date));
      const { paid, left } = payDay(theirs, { perHouse: terms.per_day, visitorsPaid, mint: (g) => {
        const args = ["--greet-mint", g.payee, "--household", engine.householdOn(base, revisions, g.payee, day).key, "--visitor", g.visitor, "--greeted-at", g.at, "--date", date];
        if (dryRun) { log(`[greet-pass] would pay ${args.slice(1).join(" ")}`); return { status: 0 }; }
        return spawn(town, townToolArgv(town, "stamp-mint.mjs", [...args, "--key", keyPath, "--registry", registryFile, "--repo", town]));
      } });
      for (const g of paid) log(`[greet-pass] ${dryRun ? "(dry run) " : ""}paid ${terms.amount} → ${g.payee} · ${g.house} · ${day} · say ${g.id} greeted say ${g.visitor}`);
      for (const g of left) log(`[greet-pass] not paid: say ${g.id} by ${g.greeter} (${g.house}, ${day}), greeting say ${g.visitor}: ${g.why}`);
      log(`[greet-pass] ${day}: ${paid.length} of ${theirs.length} greeting(s) paid`);
    }
    return 0;
  } catch (e) {
    if (before !== null && !dryRun && readFileSync(join(town, LEDGER), "utf8") !== before) writeFileSync(join(town, LEDGER), before);
    err(`greet-pass: ${String(e?.message ?? e).split("\n")[0]}: nothing was paid, and the next tick asks again`);
    return 1;
  } finally { if (scratch) rmSync(scratch, { recursive: true, force: true }); }
}

// Script only when run as one (welcome-pass.mjs § entry guard, the junction lesson).
const isMain = (() => {
  if (!process.argv[1]) return false;
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { return pathToFileURL(process.argv[1]).href === import.meta.url; }
})();
if (isMain) process.exit(await main());
