// greet-pass.mjs — the keeping tick's step that pays a household for greeting a visitor at the quay (POS-1257, CORE-344).
//
//   node deploy/greet-pass.mjs --town <clone> --key <pem> [--refused <file>] [--crossing <file>]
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
//   · ONCE: a day with any greeting on the ledger is done, but for what a person approves. The ledger is the memory of what was paid.
//   · WHOLE: a refusal that is about one greeting (the town's judge declining it) leaves that one out. Anything else (a tail that is not
//     settled, a verb that died) puts the ledger's bytes back as they were and answers 1, and the next tick asks for the whole day.
//     A pass that is itself killed is put back by the tick (deploy/office-keep.sh).
//
// ── WHAT IS LEFT UNPAID, AND WHAT A PERSON SHOULD SEE ────────────────────────
//
// A visitor already greeted for pay, and a house that already has its five (by the office's count or the town's), are the rule at work:
// one ordinary line each. Every other greeting left unpaid MAY BE A STAMP SOMEBODY EARNED (a house whose record is split, a key the town
// rejects, a greeter who has left the roll, a house or a place the record can't tell), so it has a line of its own, `NOT PAID, for a person
// to look at`, kept in --refused <file> as one JSON object: one for each visit and house, however many answered. (A household's human is no
// resident, and a meep takes no part: they have no line.) The pass doesn't ask it again by itself. While one waits this answers 4, everything
// payable paid all the same, and the tick's `greet` step does not read ok, so the roll-call's alarm says it after three ticks.
//
// A PERSON ANSWERS A LINE BY ADDING ONE to the same file, /srv/postmark-harbor/greet-refused.jsonl, naming its `say`:
//
//   {"approve":"<say>","by":"<you>"}                        pay it; with "house":"hh:<name>" as well when the line has no `house_id`
//   {"handled":"<say>","by":"<you>","why":"<why>"}          leave it unpaid
//
// The next pass pays an approval on the same road as every greeting: five for each real house that day, counting every stamp the day already
// has, once for each visitor, under the same lock, whole or not at all. A house at its five closes the line, which then says so. A house a
// person names is checked, not believed (§ houseThatDay). What still can't be paid goes on waiting, and the journal says why.
// NEVER MINT A GREETING ANY OTHER WAY: only this road counts a house's five, and a day with any greeting on the ledger is taken as paid.
//
// A line that doesn't read (a quote missing) waits too, by its number in the file: correct it, or answer it with "handled":"line <number>".
// Every other line stands on its own. This file affects pay: add answers, correct a broken line, and change nothing else.
//
// ── NEVER UNDER A MAIL CROSSING ──────────────────────────────────────────────
//
// A line that lands while a crossing plans its mint can stop that crossing (crossing 396; POS-1912). The crossing leaves its snapshot's
// commit in a file while it plans (deploy/ferry-crossing.sh § SNAPROOT), so with that file at --crossing this pays nothing and answers 3,
// and a later tick pays the day. The tick asks again under the lock before it lands.
//
// ── FIVE FOR EACH HOUSE, AS IT STOOD WHEN THE GREETING WAS SAID ──────────────
//
// The town counts five for each dated mint key, and a resident renamed, or a house split and repaired, before the pass can put one
// house's greetings under two keys. A house's name can change on the day too. So this also counts five for the house ITSELF, by the id
// recorded with each greeting as it was said (`house_id`: src/world.mjs § recordHouseExactly), which no change of name, key or handle
// moves: never its name, never a key, never today's roll. Whichever limit is met first holds. Two houses are two ids, so two that merge
// after the day keep what each earned.
//
// A resident who changes house ON the day is paid under the new house's key for the whole of it, and so is a house that joins another. So a
// greeting whose key names another house that greeted that day counts for that house too, and the two usually share one five, as the town's own
// count has it. No house as it stood ever gets more than its own.
//
// ── THE LOCK ─────────────────────────────────────────────────────────────────
//
// The keeping tick runs this on its snapshot of one commit, and lands the result under the town lock only while the town clone is still
// that same clean commit (office-keep.sh § THE LANDING): nothing another writer landed since the ledger was read is ever paid over.
//
// THE KEY PASSED IS THE ONE THE VERIFIER READS: the dated mint key folded by the town's own functions over this clone's files, and no
// --base is handed to the verb, since the verifier takes none.
//
// EXIT: 0 closed, nothing to pay, or every payable greeting paid; 1 nothing was paid and the next tick asks again; 3 the same, because a
// mail crossing is under way; 4 as 0, and a greeting left unpaid waits for a person.

import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { importTownTool, townToolArgv } from "../src/town-tool.mjs";
import { PEN_CALLERS } from "../src/pen-caller-labels.mjs";
// the store's modules (quay-greetings, the pen, the registry) are imported where they are first asked: a closed pass loads none of them

export const SETTLE_MS = 5 * 60 * 1000;
export const LOOKBACK_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;
const DAY = /^\d{4}-\d\d-\d\d$/;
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

/** One visit, and one house: by the house itself where both lines know it, else by the name it had. */
const sameVisitAndHouse = (a, b) => a.visitor === b.visitor && (a.house_id && b.house_id ? a.house_id === b.house_id : a.house === b.house);

/** …and when what it declines is a sixth for one key that day: a limit, met by the town's count first (two houses that merged on the day). */
const TOWN_LIMIT = /was already paid for \d+ greetings on/;

/**
 * Pay one day's greetings, in the order they were said. Each names in `counts` the ids of the houses it counts for; `already` is the same
 * list for each stamp the day already has. `mint(greeting)` answers `{ status, stderr }`, the town's verb's own.
 * `paid`; `over`, what a limit left out; and `refused`, everything else left out, each with why. Throws when the pass must be undone.
 */
export function payDay(greetings, { perHouse, visitorsPaid, already = [], mint }) {
  const houses = new Map(), paid = [], over = [], refused = [];
  const count = (ids) => { for (const h of ids) houses.set(h, (houses.get(h) ?? 0) + 1); };
  already.forEach(count);
  for (const g of greetings) {
    if (visitorsPaid.has(g.visitor)) { over.push({ ...g, why: "the visitor was already greeted for pay" }); continue; }
    if (g.unread) { refused.push({ ...g, why: g.unread }); continue; }
    if (g.counts.some((h) => (houses.get(h) ?? 0) >= perHouse)) { over.push({ ...g, why: `${g.house} already has its ${perHouse} for the day` }); continue; }
    const r = mint(g);
    if (r.status === 0) { paid.push(g); visitorsPaid.add(g.visitor); count(g.counts); continue; }
    const declined = DECLINED.exec(r.stderr ?? "");
    if (!declined) throw new Error(`the town's --greet-mint failed on say ${g.id} (${(r.stderr ?? "").trim().split(/\r?\n/)[0] || `exit ${r.status}${r.signal ? `, ${r.signal}` : ""}`})`);
    (TOWN_LIMIT.test(declined[1]) ? over : refused).push({ ...g, why: `the town declined it: ${declined[1]}` });
  }
  // a visitor pays once, so where someone was paid for the visit there is no stamp left for a person to find; and one line for each visit and house
  for (const g of refused) if (visitorsPaid.has(g.visitor)) over.push({ ...g, why: `the visitor was greeted for pay by another (${g.why})` });
  const left = refused.filter((g, i) => !visitorsPaid.has(g.visitor) && (g.approved || !refused.slice(0, i).some((x) => sameVisitAndHouse(x, g))));
  return { paid, over, refused: left };
}

/** A renamed resident is paid under the handle they carry now; the town's record of the rename says which. */
function handleNow(handle, pins) {
  const seen = new Set();
  while (pins[handle]?.renamed_to && !seen.has(handle)) { seen.add(handle); handle = pins[handle].renamed_to; }
  return handle;
}

/** What --refused holds: the `lines` left for a person, a person's `approvals` by say, and `waiting(visitorsPaid)`: what nobody has answered and nobody was paid for, a line that doesn't read by its number. */
function refusals(file) {
  const rows = (file && existsSync(file) ? readFileSync(file, "utf8").split("\n") : []).map((l, i) => {
    let r = null;
    try { r = JSON.parse(l); } catch { /* named by its number below */ }
    return (r?.say && DAY.test(r.day)) || r?.handled || r?.approve ? r : l.trim() ? { broken: `line ${i + 1}` } : null;
  }).filter(Boolean);
  const handled = new Set(rows.map((r) => String(r.handled ?? "")));
  return { lines: rows.filter((r) => r.say), approvals: new Map(rows.filter((r) => r.approve).map((r) => [String(r.approve), r])),
    waiting: (visitorsPaid) => rows.filter((r) => (r.broken || r.say) && !handled.has(r.broken ?? r.say) && !visitorsPaid.has(r.visitor)) };
}

/**
 * The house a person names for a greeting whose own couldn't be read: `{ id, key }`, or `{ why }` it can't be taken. The greeter must have
 * belonged to it that day: by the house recorded with anything they said to a visitor then, or where none is, by the town's dated key.
 * And exactly one house may have had the name: of those the day's greetings know by it, and those that have it now or once had it.
 */
function houseThatDay(name, g, { day, said, named, households, houseIdOf, keyOfSlug }) {
  if (!name) return { why: "the approval names no house" };
  const key = String(name).startsWith("hh:") ? String(name) : keyOfSlug(name);
  const recorded = said.filter((a) => a.actor === g.greeter && a.household).map((a) => a.household);
  if (!(recorded.length ? recorded : [g.key]).includes(key)) return { why: `the record doesn't show ${g.greeter} in ${key} that day` };
  const ids = new Set([...(named.get(key) ?? []), ...households.filter((r) => [r.slug, ...(r.formerly ?? [])].some((x) => keyOfSlug(x) === key)).map(houseIdOf)]);
  return ids.size === 1 ? { id: [...ids][0], key } : { why: ids.size ? `more than one house has had the name ${key}` : `no house on record is or was ${key}` };
}

/** Add lines to a file whose last line may have been cut short: they never join it. */
function addLines(file, rows) {
  const cut = existsSync(file) && !/(^|\n)$/.test(readFileSync(file, "utf8"));
  appendFileSync(file, (cut ? "\n" : "") + rows.map((r) => JSON.stringify(r) + "\n").join(""));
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
  const town = arg("--town", argv), keyPath = arg("--key", argv), refusedFile = arg("--refused", argv), crossing = arg("--crossing", argv), dryRun = argv.includes("--dry-run");
  if (!town || !existsSync(town)) { err("greet-pass: --town <town-clone> is required and must exist"); return 1; }
  let before = null, scratch = null;
  const visitorsPaid = new Set();
  /** 0, or 4 with its line in the journal while a greeting waits for a person. */
  const done = () => {
    const waiting = refusals(refusedFile).waiting(visitorsPaid).map((r) => (r.broken ? `${r.broken}, which doesn't read` : `say ${r.say}`));
    if (!waiting.length) return 0;
    err(`greet-pass: ${waiting.length} greeting(s) left unpaid wait for a person (${waiting.join(", ")}) in ${refusedFile}; how to answer one is in the header of deploy/greet-pass.mjs`);
    return 4;
  };
  try {
    const engine = await importTownTool(town, "stamp-mint.mjs"); // the office's pinned copy, checked against the clone
    const terms = engine.GREET_PAY;
    if (typeof terms?.from !== "string") { log("[greet-pass] closed: the town names no opening day for the greeting quest"); return 0; }
    if (!dryRun && (!keyPath || !existsSync(keyPath))) { err("greet-pass: --key <ed25519-private-pem> is required (or --dry-run)"); return 1; }

    const ledger = readFileSync(join(town, LEDGER), "utf8");
    const entries = engine.parseStampLedger(ledger);
    const onLedger = entries.map((e) => engine.classifyEntry(e.canonical)).filter((c) => c.kind === "greet");
    for (const c of onLedger) visitorsPaid.add(c.say);
    const { lines, approvals, waiting } = refusals(refusedFile);
    const approved = waiting(visitorsPaid).filter((l) => approvals.has(l.say));
    const open = daysToPay({ engine, now, paidDays: new Set(onLedger.map((c) => c.day)) });
    const days = [...new Set([...open, ...approved.map((l) => l.day)])].sort();
    if (!days.length) { log("[greet-pass] nothing to pay: every ended day is paid"); return done(); }

    // each day's greetings, and which of them are due: on an open day all but those left for a person, and on any day what a person approved
    const dayOf = (at) => engine.greetDayOf(new Date(at).toISOString());
    const { greetingsAmong } = await import("../src/quay-greetings.mjs");
    const work = [];
    for (const day of days) {
      // a town day lies inside its UTC day and the next; the town's own clock says which day each say is
      const read = await record({ from: `${day}T00:00:00Z`, until: `${dayPlus(day, 2)}T00:00:00Z` }, env);
      const greetings = read ? greetingsAmong({ ...read, openAt: (at) => engine.questOpenOn(terms, dayOf(at)) }).filter((g) => dayOf(g.at) === day) : [];
      const due = greetings.filter((g) => (approved.some((l) => l.say === g.id) ? (g.approved = true) : open.includes(day) && !lines.some((l) => sameVisitAndHouse(l, g))));
      for (const l of approved) if (l.day === day && !greetings.some((g) => g.id === l.say)) log(`[greet-pass] NOT PAID, for a person to look at: approved, and still not paid: say ${l.say}: the record holds no such greeting on ${day}`);
      if (due.length) work.push({ day, greetings, due, said: read.answers.filter((a) => dayOf(a.at) === day) });
    }
    if (!work.length) { log(`[greet-pass] nothing to pay for ${days.join(", ")}`); return done(); }

    if (!dryRun && crossing && existsSync(crossing)) { log(`[greet-pass] a mail crossing is under way: nothing is paid for ${days.join(", ")} yet, and a later tick asks again`); return 3; }

    const rows = registryRows === undefined ? await (await import("../src/registry-store.mjs")).loadRegistryRows() : registryRows;
    const registry = await (await import("./welcome-pass.mjs")).storeRegistry(rows);
    if (!registry) throw new Error("the store's registry could not be read");
    const { laws, revisions } = engine.parseLaws(entries);
    const base = engine.householdKeys(town), isMeep = engine.meepChecker(laws);
    const onRoll = new Set(Object.values(registry.households).flatMap((h) => h?.residents ?? []));
    const date = dayOf(now);
    scratch = mkdtempSync(join(tmpdir(), "greet-pass-"));
    const registryFile = join(scratch, "registry.json");
    writeFileSync(registryFile, JSON.stringify(registry));
    const { houseIdOf, keyOfSlug } = await import("../src/household-deriver.mjs");

    before = ledger;
    const answers = [];
    for (const { day, greetings, due, said } of work) {
      const named = new Map(); // the day's own record: a house's name that day, and which house it was
      for (const g of greetings) if (g.house_id) named.set(g.house, new Set([...(named.get(g.house) ?? []), g.house_id]));
      for (const g of greetings) {
        g.payee = handleNow(g.greeter, registry.pins);
        g.key = engine.householdOn(base, revisions, g.payee, day).key;
        const approval = approvals.get(g.id);
        if (!approval || !g.unread) continue;
        const house = g.house_id ? { id: g.house_id } : houseThatDay(approval.house, g, { day, said, named, households: rows.households, houseIdOf, keyOfSlug });
        g.unread = house.why;
        if (house.key) { g.house_id = house.id; g.house = house.key; }
      }
      for (const g of greetings) g.counts = [...new Set([g.house_id, ...(named.get(g.key) ?? [])])];
      // every stamp the day already has, by the house it was earned in; where one can't be told, nothing more is paid for that day
      const already = onLedger.filter((c) => c.day === day).map((c) => greetings.find((g) => g.visitor === c.say && g.payee === handleNow(c.handle, registry.pins)));
      if (!already.every((g) => g?.house_id)) for (const g of due) g.unread = "a stamp already paid for that day can't be matched to its house, so no house's five can be counted";
      // a meep's hearing neither earns nor uses a greeting; one a person approved says so
      const meep = (g) => isMeep(g.payee, day) || isMeep(g.payee, date);
      const cannot = (g) => g.unread ?? (meep(g) ? `${g.payee} is a meep` : onRoll.has(g.payee) ? undefined : `${g.payee} is not on the town's roll now`);
      const theirs = due.filter((g) => g.approved || !meep(g)).map((g) => ({ ...g, unread: cannot(g) }));
      const { paid, over, refused } = payDay(theirs, { perHouse: terms.per_day, visitorsPaid, already: already.map((g) => g?.counts ?? []), mint: (g) => {
        const args = ["--greet-mint", g.payee, "--household", g.key, "--visitor", g.visitor, "--greeted-at", g.at, "--date", date];
        if (dryRun) { log(`[greet-pass] would pay ${args.slice(1).join(" ")}`); return { status: 0 }; }
        return spawn(town, townToolArgv(town, "stamp-mint.mjs", [...args, "--key", keyPath, "--registry", registryFile, "--repo", town]));
      } });
      for (const g of paid) log(`[greet-pass] ${dryRun ? "(dry run) " : ""}paid ${terms.amount} → ${g.payee} · ${g.house} · ${day} · say ${g.id} greeted say ${g.visitor}`);
      const line = (g) => `say ${g.id} by ${g.greeter} (${g.house ?? "no house recorded"}, ${day}), greeting visit say-${g.visitor}: ${g.why}`;
      for (const g of over) log(`[greet-pass] over a limit: ${line(g)}`);
      for (const g of refused) log(`[greet-pass] NOT PAID, for a person to look at: ${g.approved ? "approved, and still not paid: " : ""}${line(g)}`);
      answers.push(...over.filter((g) => g.approved).map((g) => ({ handled: g.id, by: "greet-pass", why: `approved, and not paid: ${g.why}` })),
        ...refused.filter((g) => !g.approved).map((g) => ({ day, visitor: g.visitor, say: g.id, greeter: g.greeter, house: g.house, house_id: g.house_id, why: g.why })));
      log(`[greet-pass] ${day}: ${paid.length} paid, ${over.length} over a limit, ${refused.length} for a person to look at`);
    }
    if (refusedFile && !dryRun && answers.length) addLines(refusedFile, answers);
    return done();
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
