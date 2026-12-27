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
//   · ONCE: a day with any greeting on the ledger is done, but for what a person approves.
//   · WHOLE: a refusal that is about one greeting (the town's judge declining it) leaves that one out. Anything else (a tail that is not
//     settled, a verb that died) puts the ledger's bytes back as they were and answers 1, and the next tick asks for the whole day.
//     A pass that is itself killed is put back by the tick (deploy/office-keep.sh).
//
// ── WHAT IS LEFT UNPAID, AND WHAT A PERSON SHOULD SEE ────────────────────────
//
// A visitor already greeted for pay, and a house that already has its five (by the office's count or the town's), are the rule at work:
// one ordinary line each. Every other greeting left unpaid MAY BE A STAMP SOMEBODY EARNED, so it has a line of its own, `NOT PAID, for a
// person to look at`, kept in --refused <file> as one JSON object: one for each visit and house. (A household's human is no resident, and a
// meep takes no part: they have no line.) While one waits this answers 4, everything payable paid all the same, and the tick's `greet` step
// does not read ok, so the roll-call's alarm says it after three ticks.
//
// A PERSON ANSWERS A LINE BY ADDING ONE to the same file, /srv/postmark-harbor/greet-refused.jsonl, naming its `say`:
//
//   {"approve":"<say>","by":"<you>"}                        pay it
//   {"handled":"<say>","by":"<you>","why":"<why>"}          leave it unpaid
//
// APPROVE one whose house couldn't be read, or one the town declined, once what stopped it is put right. The next pass pays it on the same
// road as every greeting: five for each real house that day, counting every stamp the day already has, once for each visitor, under the same
// lock, whole or not at all. A house at its five closes the line, which then says so. A house that couldn't be read is the one named on the
// greeting, if exactly one house has had that name and the greeter hasn't changed house since the day before: the name can be a minute old,
// so a mover's may be the house they had just left. Every other line can only be marked handled: with a place or a boarding missing, two
// lines may be one visitor. What still can't be paid goes on waiting, and the journal says why.
//
// NEVER MINT A GREETING ANY OTHER WAY. A day with any greeting on the ledger is taken as paid, so ONE STAMP MINTED OUTSIDE THIS PASS BEFORE A
// DAY IS PAID COSTS THAT DAY'S OTHER GREETINGS THEIR STAMPS. The pass then leaves one line for the day, whose `say` is "day <the day>" and
// which names them; it can only be marked handled.
//
// A line that doesn't read (a quote missing), or approves without a `by`, waits too, by its number in the file: correct it, or answer it with "handled":"line <number>".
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
// Each greeting counts for the house ITSELF, by the id recorded with it as it was said (`house_id`: src/world.mjs § recordHouseExactly),
// which no change of name, key or handle moves: never its name, never a key, never today's roll. So no house gets more than five however it
// was renamed, split or repaired, and each of two houses keeps what it earned as it stood. The town's own count, by the key a resident
// carries for the whole of a day, holds as well, and can make two houses share one five.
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
const LEDGER = join("WHITE_PAGES", "stamp-ledger.md");

const dayPlus = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** The ended days inside the lookback on which the quest was open, oldest first. */
function endedDays({ engine, now }) {
  const running = engine.greetDayOf(new Date(now - SETTLE_MS).toISOString()); // the day still running (or not yet settled)
  const days = [];
  for (let n = LOOKBACK_DAYS; n >= 1; n--) days.push(dayPlus(running, -n));
  return days.filter((d) => engine.questOpenOn(engine.GREET_PAY, d));
}

/** The town's words when it declines ONE greeting; any other failure is the pass's. */
const DECLINED = /^FATAL: (?!recorded ledger diverges)(.*) — (?:nothing minted|a greeting pays a resident)$/m;

/** One visit, and one house: by the house itself where both lines know it, else by the name it had. */
const sameVisitAndHouse = (a, b) => a.visitor === b.visitor && (a.house_id && b.house_id ? a.house_id === b.house_id : a.house === b.house);

/** …and when what it declines is a sixth for one key that day: a limit, met by the town's count first. */
const TOWN_LIMIT = /was already paid for \d+ greetings on/;

/**
 * Pay one day's greetings, in the order they were said. `of` is the id of the house each counts for, and `already` those of the stamps the day has.
 * `mint(greeting)` answers `{ status, stderr }`, the town's verb's own.
 * `paid`; `over`, what a limit left out; and `refused`, everything else left out, each with why. Throws when the pass must be undone.
 */
function payDay(greetings, { perHouse, visitorsPaid, already, mint }) {
  const houses = new Map(), paid = [], over = [], refused = [];
  const count = (h) => houses.set(h, (houses.get(h) ?? 0) + 1);
  already.forEach(count);
  for (const g of greetings) {
    if (visitorsPaid.has(g.visitor)) { over.push({ ...g, why: "the visitor was already greeted for pay" }); continue; }
    if (g.unread) { refused.push({ ...g, why: g.unread }); continue; }
    if ((houses.get(g.of) ?? 0) >= perHouse) { over.push({ ...g, why: `${g.house} already has its ${perHouse} for the day` }); continue; }
    const r = mint(g);
    if (r.status === 0) { paid.push(g); visitorsPaid.add(g.visitor); count(g.of); continue; }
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

/** What --refused holds: the `lines` left for a person, `approvals`, the says a person approved, and `waiting(visitorsPaid)`: what nobody has answered and nobody was paid for, a line that doesn't read by its number. */
function refusals(file) {
  const rows = (file && existsSync(file) ? readFileSync(file, "utf8").split("\n") : []).map((l, i) => {
    let r = null;
    try { r = JSON.parse(l); } catch { /* named by its number below */ }
    if (r?.approve && !String(r.by ?? "").trim()) return { broken: `line ${i + 1}, which approves say ${r.approve} and names nobody in "by"`, at: `line ${i + 1}` };
    return r?.say || r?.handled || r?.approve ? r : l.trim() ? { broken: `line ${i + 1}, which doesn't read`, at: `line ${i + 1}` } : null;
  }).filter(Boolean);
  const handled = new Set(rows.map((r) => String(r.handled ?? "")));
  return { lines: rows.filter((r) => r.say), approvals: new Set(rows.filter((r) => r.approve).map((r) => String(r.approve))),
    waiting: (visitorsPaid) => rows.filter((r) => (r.broken || r.say) && !handled.has(r.at ?? r.say) && !visitorsPaid.has(r.visitor)) };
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
    const waiting = refusals(refusedFile).waiting(visitorsPaid).map((r) => r.broken ?? (/^\d/.test(r.say) ? `say ${r.say}` : r.say));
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
    const line = (g, day) => `say ${g.id} by ${g.greeter} (${g.house ?? "no house recorded"}, ${day}), greeting visit say-${g.visitor}: ${g.why}`;
    const forAPerson = (what) => log(`[greet-pass] NOT PAID, for a person to look at: ${what}`);
    const dayOf = (at) => engine.greetDayOf(new Date(at).toISOString());
    const approved = waiting(visitorsPaid).filter((l) => approvals.has(l.say));
    for (const say of approvals) if (!lines.some((l) => l.say === say)) log(`[greet-pass] an approval of say ${say} matches no line, so it does nothing`);
    const paidDays = new Set(onLedger.map((c) => c.day)), ended = endedDays({ engine, now });
    const theirs = approved.map((l) => l.day).filter((d) => engine.isCalendarDay(d) && d < dayOf(now - SETTLE_MS));

    // each day's greetings. DUE: on a day not paid yet all but those left for a person, and on any day what a person approved. MISSED: on a
    // day already paid, what has no stamp and no line. This pass leaves that only for a limit; anything more, another hand's stamp cost.
    const { greetingsAmong } = await import("../src/quay-greetings.mjs");
    const work = [];
    for (const day of [...new Set([...ended, ...theirs])].sort()) {
      // a town day lies inside its UTC day and the next; the town's own clock says which day each say is
      const read = await record({ from: `${day}T00:00:00Z`, until: `${dayPlus(day, 2)}T00:00:00Z` }, env);
      const greetings = read ? greetingsAmong({ ...read, openAt: (at) => engine.questOpenOn(terms, dayOf(at)) }).filter((g) => dayOf(g.at) === day) : [];
      for (const g of greetings) g.approved = approved.some((l) => l.say === g.id && l.day === day);
      const rest = greetings.filter((g) => !g.approved && !visitorsPaid.has(g.visitor) && !lines.some((l) => sameVisitAndHouse(l, g)));
      const due = greetings.filter((g) => g.approved || (!paidDays.has(day) && rest.includes(g)));
      const missed = paidDays.has(day) && refusedFile && !lines.some((l) => l.say === `day ${day}`) ? rest : [];
      if (due.length || missed.length) work.push({ day, greetings, due, missed });
    }
    for (const l of approved) if (!work.some((w) => w.due.some((g) => g.id === l.say))) forAPerson(`approved, and still not paid: say ${l.say}: the record holds no such greeting on a day that has ended (its line says ${l.day})`);
    if (!work.length) { log("[greet-pass] nothing to pay"); return done(); }

    if (!dryRun && crossing && existsSync(crossing) && work.some((w) => w.due.length)) { log(`[greet-pass] a mail crossing is under way: nothing is paid for ${work.map((w) => w.day).join(", ")} yet, and a later tick asks again`); return 3; }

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
    for (const { day, greetings, due, missed } of work) {
      const housesCalled = (name) => new Set([...greetings.filter((g) => g.house_id && g.house === name).map((g) => g.house_id),
        ...rows.households.filter((r) => [r.slug, ...(r.formerly ?? [])].some((x) => keyOfSlug(x) === name)).map(houseIdOf)]);
      const meep = (g) => isMeep(g.payee, day) || isMeep(g.payee, date);
      for (const g of greetings) {
        g.payee = handleNow(g.greeter, registry.pins);
        g.key = engine.householdOn(base, revisions, g.payee, day).key;
        const called = g.house_id ? [g.house_id] : [...housesCalled(g.house)];
        g.of = called.length === 1 ? called[0] : null;
        // every house the greeter is in now, or has been keyed to from the day before on: a name a minute old can cross midnight, and a move
        // written in the evening can be dated the next day
        const since = g.house_id ? [] : [...rows.households.filter((r) => (r.residents ?? []).includes(g.payee)).map(houseIdOf),
          ...revisions.filter((r) => r.date >= dayPlus(day, -1) && handleNow(r.handle, registry.pins) === g.payee).flatMap((r) => [...housesCalled(r.key)])];
        g.unread ??= !g.house_id && !g.approved ? "the greeter's house was not read as the greeting was written"
          : !g.of ? (g.house ? `the record can't tell which house was ${g.house} that day` : "no house was recorded with it")
          : since.some((id) => id !== g.of) ? `${g.payee} has changed house since the day before, so the house on the greeting may be the one they had left`
          : meep(g) ? `${g.payee} is a meep` : onRoll.has(g.payee) ? undefined : `${g.payee} is not on the town's roll now`;
      }
      // every stamp the day already has, by the house it was earned in; where one can't be told, nothing more is paid for that day
      const stamps = onLedger.filter((c) => c.day === day);
      const already = stamps.map((c) => greetings.find((g) => g.visitor === c.say && g.payee === handleNow(c.handle, registry.pins))?.of);
      if (!already.every(Boolean)) for (const g of due) g.unread = "a stamp already paid for that day can't be matched to its house, so no house's five can be counted";
      // a meep's hearing neither earns nor uses a greeting; one a person approved says so
      const limits = { perHouse: terms.per_day, visitorsPaid, already }, ours = (g) => g.approved || !meep(g);
      const townHasRoom = (g) => stamps.filter((c) => c.household === g.key).length < terms.per_day;
      const would = payDay(missed.filter((g) => ours(g) && townHasRoom(g)), { ...limits, visitorsPaid: new Set(visitorsPaid), mint: () => ({ status: 0 }) });
      const lost = [...would.paid, ...would.refused].map((g) => g.id);
      if (lost.length) {
        answers.push({ day, say: `day ${day}`, unpaid: lost, why: "the day was closed before these were paid, as a stamp minted outside this pass does, so they are not paid" });
        forAPerson(`day ${day}: ${answers.at(-1).why}: say ${lost.join(", say ")}`);
      }
      if (!due.length) continue;

      const { paid, over, refused } = payDay(due.filter(ours), { ...limits, mint: (g) => {
        const args = ["--greet-mint", g.payee, "--household", g.key, "--visitor", g.visitor, "--greeted-at", g.at, "--date", date];
        if (dryRun) { log(`[greet-pass] would pay ${args.slice(1).join(" ")}`); return { status: 0 }; }
        return spawn(town, townToolArgv(town, "stamp-mint.mjs", [...args, "--key", keyPath, "--registry", registryFile, "--repo", town]));
      } });
      for (const g of paid) log(`[greet-pass] ${dryRun ? "(dry run) " : ""}paid ${terms.amount} → ${g.payee} · ${g.house} · ${day} · say ${g.id} greeted say ${g.visitor}`);
      for (const g of over) log(`[greet-pass] over a limit: ${line(g, day)}`);
      for (const g of refused) forAPerson(`${g.approved ? "approved, and still not paid: " : ""}${line(g, day)}`);
      // a limit closes an approved line only when every stamp it counts has landed, so not in a pass that paid some of them itself
      answers.push(...over.filter((g) => g.approved && !paid.length).map((g) => ({ handled: g.id, by: "greet-pass", why: `approved, and not paid: ${g.why}` })),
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
