// verdict.mjs — THE SETTLEMENT SHADOW'S VERDICT, AND THE ONLY THING PROD RECEIVES OF IT (POS-1462, POS-1446).
//
// Darko, CORE-160, 23 November 2026: "yeah beelink becomes UAT and heavy work runs, perfect". The shadow rehearses the
// next crossing on the Beelink, on a disposable copy of prod's store, and prod receives this verdict and nothing else:
// no database, no image, no log, no claimant, no stderr (Rivet's plan on POS-1446, § 3; Wright's fit, 2026-12-08).
//
// THE CONTRACT (`postmark.settlement-shadow.verdict/1`) is closed: every key is named below, every value is a number,
// a hash, an instant or a word from a fixed list, and the whole is bounded (MAX_VERDICT_BYTES). There is no free-text
// field, so a refusal can name its stage, its code and a count, and nothing a resident wrote or a tool printed can ride
// along. A key this file does not know makes the verdict invalid: a producer that adds a field adds it here first.
//
// THE THREE PARTS, ONE FILE:
//   · composeVerdict  — the producer's (tools/settlement-shadow.mjs run, on the Beelink): the status is DERIVED from
//     the stages, never passed in, so a run cannot say would-settle over a stage that did not pass.
//   · acceptVerdict   — the receiver's (POS-1463, Operations): validate, refuse a replay, install atomically into the
//     fixed slot. The transport and its key are the receiver's; what counts as a verdict is this file's.
//   · readDelivered   — prod's readers' (tools/site-sentinel.mjs, tools/world-report.mjs): one answer for both, so the
//     sentinel and the World card can never disagree about whether the shadow is green.
//
// WHAT IS NEVER GREEN (Rivet's plan, § 3; the brief): missing, invalid, incomplete, expired, wrong-copy, replayed. Only a
// fresh, valid, internally consistent `would-settle` whose copy was dropped reads `ok`. `would-refuse` is a finding and
// reads `warn`, as the shadow's refusals always have. FRESHNESS IS THE CAPTURE'S: the age is measured from
// `capture.at`, the instant the copy of prod was taken, never from when the verdict arrived, so a late or re-sent
// delivery cannot make an old copy look new.

import { createHash, randomBytes } from "node:crypto";
import { closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from "node:fs";
import { join } from "node:path";

export const VERDICT_SCHEMA = "postmark.settlement-shadow.verdict/1";
export const DELIVERED_SCHEMA = "postmark.settlement-shadow.delivered/1";
export const PRODUCER = "uat-settlement-shadow";
/** The slot's one file, under the slot directory (on prod: /srv/postmark-harbor/settlement-shadow). */
export const DELIVERED_FILE = "delivered.json";
export const SLOT_DIR = "/srv/postmark-harbor/settlement-shadow";
export const MAX_VERDICT_BYTES = 16 * 1024;
/**
 * How old a capture may be and still say anything about the next crossing: the twice-daily cadence (12 h), the run and
 * its delivery, and slack. Past this the verdict is `expired`, whatever it says. The roll-call's old allowance for the
 * prod shadow was 780 minutes; this is the same order, measured from the capture.
 */
export const MAX_AGE_MS = 14 * 60 * 60 * 1000;
/** A producer's clock may run a little ahead of prod's; anything further ahead is not a capture of the past. */
export const MAX_SKEW_MS = 5 * 60 * 1000;

/** The stages, in the order a run takes them (src/settlement-shadow/runner.mjs). */
export const STAGES = Object.freeze([
  "verify-capture", "restore", "policy", "open-window", "clear", "docket",
  "fold-input", "writedown", "sweep", "harm", "suite", "drop",
]);
/** A stage's outcome: ok; refused (the crossing would refuse here); failed (the machinery could not answer); not-run; budget (cut off by its limit). */
export const OUTCOMES = Object.freeze(["ok", "refused", "failed", "not-run", "budget"]);
/**
 * THE SAFE REFUSAL CODES: a stage and a word, never a message. Input codes (the copy itself is wrong) make a verdict
 * `incomplete`, never `would-refuse`: a stale or wrong copy says nothing about the next crossing.
 */
export const REFUSAL_CODES = Object.freeze({
  // the copy, before anything runs on it: these are INPUT faults
  "capture-unreadable": "input", "capture-checksum": "input", "capture-stale": "input", "capture-after-close": "input",
  "pin-missing": "input", "wrong-copy": "input", "open-window-count": "input",
  // the machinery: also incomplete, never a finding about the crossing
  "restore-failed": "machinery", "policy-failed": "machinery", "drop-failed": "machinery", "budget-exhausted": "machinery",
  "harm-could-not-gate": "machinery", "internal": "machinery",
  // THE CROSSING WOULD REFUSE: findings, hours ahead of the clock
  "clearing-refused": "finding", "docket-wrong-window": "finding", "fold-refused": "finding",
  "writedown-refused": "finding", "sweep-refused": "finding", "harm-named": "finding", "suite-red": "finding",
});
export const STATUSES = Object.freeze(["would-settle", "would-refuse", "incomplete"]);

const HEX40 = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const RUN_ID = /^[0-9a-f]{32}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const isIso = (s) => typeof s === "string" && ISO.test(s) && Number.isFinite(Date.parse(s));
const isNum = (n, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) => typeof n === "number" && Number.isFinite(n) && n >= min && n <= max;
const isInt = (n, opts) => Number.isSafeInteger(n) && isNum(n, opts);
const ms = (s) => Date.parse(s);

/** JSON with every object's keys sorted, so a digest is of the content, never of a producer's key order. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
export const sha256 = (s) => createHash("sha256").update(s).digest("hex");
export const verdictDigest = (verdict) => sha256(canonical(verdict));
export const newRunId = () => randomBytes(16).toString("hex");

// ── the shape ────────────────────────────────────────────────────────────────

const exactKeys = (o, keys, where, problems) => {
  if (!o || typeof o !== "object" || Array.isArray(o)) { problems.push(`${where} is not an object`); return false; }
  for (const k of Object.keys(o)) if (!keys.includes(k)) problems.push(`${where}.${k} is not in the contract`);
  for (const k of keys) if (!Object.hasOwn(o, k)) problems.push(`${where}.${k} is missing`);
  return true;
};
const nullOr = (v, ok) => v === null || ok(v);

/**
 * Every problem with `v` as a verdict, as words for an operator (never shown to a resident); [] when it is one. Checks
 * the shape, the bounds and the internal consistency that makes `wrong-copy` detectable: the copy is the capture's, the
 * snapshot is the window's, the unseen interval runs from the capture to the window's close.
 */
export function verdictProblems(v) {
  const p = [];
  if (!exactKeys(v, ["schema", "run_id", "producer", "status", "window", "capture", "copy", "pins", "snapshot", "unseen",
    "started_at", "completed_at", "expires_at", "stages", "refusal", "resources"], "verdict", p)) return p;
  if (v.schema !== VERDICT_SCHEMA) p.push(`schema is not ${VERDICT_SCHEMA}`);
  if (typeof v.run_id !== "string" || !RUN_ID.test(v.run_id)) p.push("run_id is not 32 hex");
  if (v.producer !== PRODUCER) p.push(`producer is not ${PRODUCER}`);
  if (!STATUSES.includes(v.status)) p.push("status is not a known status");
  if (exactKeys(v.window, ["id", "opens_at", "closes_at"], "window", p)) {
    if (!isInt(v.window.id, { min: 1 })) p.push("window.id is not a window");
    if (!isIso(v.window.opens_at) || !isIso(v.window.closes_at)) p.push("window's instants are not instants");
    else if (ms(v.window.opens_at) >= ms(v.window.closes_at)) p.push("window closes before it opens");
  }
  if (exactKeys(v.capture, ["id", "at", "dump_sha256", "dump_bytes", "manifest_sha256", "cost"], "capture", p)) {
    if (typeof v.capture.id !== "string" || !HEX64.test(v.capture.id)) p.push("capture.id is not 64 hex");
    if (!isIso(v.capture.at)) p.push("capture.at is not an instant");
    if (typeof v.capture.dump_sha256 !== "string" || !HEX64.test(v.capture.dump_sha256)) p.push("capture.dump_sha256 is not 64 hex");
    if (!isInt(v.capture.dump_bytes, { min: 1 })) p.push("capture.dump_bytes is not a size");
    if (typeof v.capture.manifest_sha256 !== "string" || !HEX64.test(v.capture.manifest_sha256)) p.push("capture.manifest_sha256 is not 64 hex");
    if (exactKeys(v.capture.cost, ["cpu_s", "wall_s"], "capture.cost", p)) {
      if (!nullOr(v.capture.cost.cpu_s, isNum) || !nullOr(v.capture.cost.wall_s, isNum)) p.push("capture.cost is not measurements");
    }
  }
  if (exactKeys(v.copy, ["capture_id", "restored_at", "policy", "dropped"], "copy", p)) {
    if (typeof v.copy.capture_id !== "string" || !HEX64.test(v.copy.capture_id)) p.push("copy.capture_id is not 64 hex");
    if (!nullOr(v.copy.restored_at, isIso)) p.push("copy.restored_at is not an instant");
    if (typeof v.copy.policy !== "string" || !/^shadow-policy\/\d+@[0-9a-f]{64}$/.test(v.copy.policy)) p.push("copy.policy is not a policy pin");
    if (typeof v.copy.dropped !== "boolean") p.push("copy.dropped is not a yes or no");
  }
  if (exactKeys(v.pins, ["office", "world", "town", "law"], "pins", p)) {
    for (const k of ["office", "world", "town", "law"]) if (!nullOr(v.pins[k], (s) => typeof s === "string" && HEX40.test(s))) p.push(`pins.${k} is not a commit`);
  }
  if (exactKeys(v.snapshot, ["window_id", "digest"], "snapshot", p)) {
    if (!nullOr(v.snapshot.window_id, (n) => isInt(n, { min: 1 }))) p.push("snapshot.window_id is not a window");
    if (!nullOr(v.snapshot.digest, (s) => typeof s === "string" && HEX64.test(s))) p.push("snapshot.digest is not 64 hex");
  }
  if (exactKeys(v.unseen, ["from", "to", "minutes"], "unseen", p)) {
    if (!isIso(v.unseen.from) || !isIso(v.unseen.to)) p.push("unseen's instants are not instants");
    if (!isNum(v.unseen.minutes, { max: 24 * 60 })) p.push("unseen.minutes is not a span");
  }
  for (const k of ["started_at", "completed_at", "expires_at"]) if (!isIso(v[k])) p.push(`${k} is not an instant`);
  if (!Array.isArray(v.stages) || v.stages.length !== STAGES.length) p.push(`stages is not the ${STAGES.length} stages`);
  else v.stages.forEach((s, i) => {
    if (exactKeys(s, ["name", "outcome", "ms"], `stages[${i}]`, p)) {
      if (s.name !== STAGES[i]) p.push(`stages[${i}] is not ${STAGES[i]}`);
      if (!OUTCOMES.includes(s.outcome)) p.push(`stages[${i}].outcome is not an outcome`);
      if (!isInt(s.ms, { max: 7 * 24 * 3600 * 1000 })) p.push(`stages[${i}].ms is not a duration`);
    }
  });
  if (v.refusal !== null && exactKeys(v.refusal, ["stage", "code", "count"], "refusal", p)) {
    if (!STAGES.includes(v.refusal.stage)) p.push("refusal.stage is not a stage");
    if (!Object.hasOwn(REFUSAL_CODES, v.refusal.code)) p.push("refusal.code is not a safe code");
    if (!nullOr(v.refusal.count, (n) => isInt(n))) p.push("refusal.count is not a count");
  }
  if (exactKeys(v.resources, ["cpu_s", "max_rss_bytes", "disk_peak_bytes", "wall_s", "budget", "exhausted"], "resources", p)) {
    const r = v.resources;
    if (!isNum(r.cpu_s) || !isNum(r.wall_s)) p.push("resources' cpu_s and wall_s are not measurements");
    if (!nullOr(r.max_rss_bytes, (n) => isInt(n)) || !nullOr(r.disk_peak_bytes, (n) => isInt(n))) p.push("resources' peaks are not sizes");
    if (typeof r.exhausted !== "boolean") p.push("resources.exhausted is not a yes or no");
    if (exactKeys(r.budget, ["cpu_s", "memory_bytes", "wall_s"], "resources.budget", p)) {
      if (!isNum(r.budget.cpu_s, { min: 1 }) || !isInt(r.budget.memory_bytes, { min: 1 }) || !isNum(r.budget.wall_s, { min: 1 })) p.push("resources.budget is not a budget");
    }
  }
  if (p.length) return p;

  // ── consistency: what would make a copy the wrong one, or a verdict about something else ──
  if (v.copy.capture_id !== v.capture.id) p.push("wrong-copy: the copy is not the capture's");
  if (v.snapshot.window_id !== null && v.snapshot.window_id !== v.window.id) p.push("wrong-copy: the snapshot is not the window's");
  if (ms(v.capture.at) >= ms(v.window.closes_at)) p.push("wrong-copy: the capture was taken after the window closed");
  if (ms(v.capture.at) < ms(v.window.opens_at)) p.push("wrong-copy: the capture was taken before the window opened");
  if (v.unseen.from !== v.capture.at || v.unseen.to !== v.window.closes_at) p.push("unseen does not run from the capture to the close");
  else if (Math.abs(v.unseen.minutes - (ms(v.window.closes_at) - ms(v.capture.at)) / 60000) > 0.01) p.push("unseen.minutes is not the interval");
  if (ms(v.started_at) < ms(v.capture.at)) p.push("the run started before its capture was taken");
  if (ms(v.completed_at) < ms(v.started_at)) p.push("the run completed before it started");
  if (ms(v.expires_at) !== ms(v.capture.at) + MAX_AGE_MS) p.push("expires_at is not the capture's age limit");
  // a measured overrun is exhaustion whatever the flag says (Rivet's contract read, finding 1): the flag cannot hide it
  if (overBudget(v.resources) && v.resources.exhausted !== true) p.push("resources measured over budget, and not marked exhausted");
  const expected = statusOf(v.stages, v.refusal, v.resources, v.copy, v.snapshot, v.pins, v.window);
  if (expected !== v.status) p.push(`status says ${v.status}, the stages say ${expected}`);
  return p;
}

/**
 * WHETHER THE RUN'S OWN MEASUREMENTS EXCEED ITS BUDGET: CPU, wall clock, or peak memory (a peak not measured is not
 * "within" anything; see statusOf).
 */
export function overBudget(r) {
  return r.cpu_s > r.budget.cpu_s || r.wall_s > r.budget.wall_s || (r.max_rss_bytes !== null && r.max_rss_bytes > r.budget.memory_bytes);
}

/**
 * THE STATUS, FROM THE EVIDENCE. would-settle only with COMPLETE success evidence (Rivet's contract read, finding 1): every
 * stage passed; every pin is a commit; the snapshot is this window's, with its digest (its SAVED decision's, which the
 * crossing seals unchanged: POS-1518, runner.mjs § savedDecisionDigest); the copy was restored and
 * dropped; the budget held by the flag AND by the measurements, peak memory measured. would-refuse only when a stage
 * refused with a FINDING code. Anything else is incomplete. Nulls stay lawful for an incomplete run, which is what they mean.
 */
export function statusOf(stages, refusal, resources, copy, snapshot, pins, window) {
  if (refusal && REFUSAL_CODES[refusal.code] === "finding") {
    const s = stages.find((x) => x.name === refusal.stage);
    return s?.outcome === "refused" ? "would-refuse" : "incomplete";
  }
  if (refusal) return "incomplete";
  if (resources.exhausted || overBudget(resources) || resources.max_rss_bytes === null) return "incomplete";
  if (!stages.every((s) => s.outcome === "ok")) return "incomplete";
  if (!pins || !["office", "world", "town", "law"].every((k) => typeof pins[k] === "string" && /^[0-9a-f]{40}$/.test(pins[k]))) return "incomplete";
  if (!snapshot.digest || snapshot.window_id !== window?.id) return "incomplete";
  if (copy.dropped !== true || copy.restored_at === null) return "incomplete";
  return "would-settle";
}

/**
 * The producer's verdict: exhaustion and the status derived from the measurements and the evidence, then the whole
 * validated, so a producer can never emit what the receiver would refuse.
 */
export function composeVerdict(parts) {
  const v = { schema: VERDICT_SCHEMA, producer: PRODUCER, ...parts };
  v.resources = { ...v.resources, exhausted: v.resources.exhausted === true || overBudget(v.resources) };
  v.expires_at = new Date(ms(v.capture.at) + MAX_AGE_MS).toISOString();
  v.unseen = {
    from: v.capture.at, to: v.window.closes_at,
    minutes: Math.round(((ms(v.window.closes_at) - ms(v.capture.at)) / 60000) * 100) / 100,
  };
  v.status = statusOf(v.stages, v.refusal, v.resources, v.copy, v.snapshot, v.pins, v.window);
  const ordered = {};
  for (const k of ["schema", "run_id", "producer", "status", "window", "capture", "copy", "pins", "snapshot", "unseen",
    "started_at", "completed_at", "expires_at", "stages", "refusal", "resources"]) ordered[k] = v[k];
  const problems = verdictProblems(ordered);
  if (problems.length) throw new Error(`the shadow composed no verdict: ${problems.join("; ")}`);
  if (Buffer.byteLength(JSON.stringify(ordered)) > MAX_VERDICT_BYTES) throw new Error("the shadow's verdict is over its size");
  return ordered;
}

// ── the receiver's half: validate, refuse a replay, install atomically ───────

/**
 * The slot file as it stands: `{ state: "absent" }` ONLY when no file is there at all (lstat says ENOENT), `{ state:
 * "unreadable" }` when something is there that does not read as JSON (a directory, a dangling link, bad bytes), and
 * otherwise `{ state: "parsed", value }` whatever JSON it holds. A parsed `null` or primitive is NOT absence (Rivet's
 * read of bb000f6f): it is an existing receipt that is not a delivery, and only absence may bootstrap.
 */
function currentDelivered(slotDir) {
  const f = join(slotDir, DELIVERED_FILE);
  try { lstatSync(f); } catch (e) { return e.code === "ENOENT" ? { state: "absent" } : { state: "unreadable" }; }
  try { return { state: "parsed", value: JSON.parse(readFileSync(f, "utf8")) }; } catch { return { state: "unreadable" }; }
}

/**
 * Every problem with `d` as a delivery acceptVerdict wrote: the schema, a valid verdict, the digest it was accepted
 * under, and its high water (the installed verdict IS the high water). [] when it is one.
 */
export function deliveredProblems(d) {
  if (!d || typeof d !== "object" || d.unreadable) return ["the slot file does not read as JSON"];
  const p = [];
  if (d.schema !== DELIVERED_SCHEMA) p.push("not a delivery");
  if (!d.verdict || verdictProblems(d.verdict).length) p.push("its verdict breaks the contract");
  else {
    if (d.verdict_sha256 !== verdictDigest(d.verdict)) p.push("its verdict is not the one accepted");
    if (d.high_water_capture_at !== d.verdict.capture.at) p.push("its high water is not its verdict's capture");
  }
  if (!isIso(d.received_at)) p.push("its receipt time is not an instant");
  return p;
}

/**
 * ACCEPT A VERDICT INTO THE SLOT (the receiver's step, POS-1463). `bytes` are the verdict as it arrived. Answers
 * `{ accepted: true, delivered }` or `{ accepted: false, reason }`, where reason is a word: `oversize`, `not-json`,
 * `invalid`, `future`, `replayed`, `older`, `slot-unreadable`, `slot-invalid`. Nothing is written unless it is accepted,
 * and then by one rename, so a reader never sees half a delivery. A verdict that is already expired on arrival is still
 * installed when it is newer than the slot's (the reader then says `expired`, which is the truth); one that is not newer
 * is refused as a replay, so an old verdict sent again can never displace a newer one, and receipt time never enters a
 * freshness judgment.
 *
 * THE SLOT'S HISTORY IS NEVER RESET BY DAMAGE (Rivet's contract read, finding 2). An existing slot file that does not read,
 * or is not a valid delivery, is left exactly as it is and nothing is installed (`slot-unreadable`, `slot-invalid`) until
 * an operator repairs it: treating damage as "no delivery yet" would let an older verdict in as if it were the first. A
 * valid delivery keeps its ordering whatever its health (an expired one still holds its high water).
 *
 * ONE WRITER (the same read, receiver requirement). This reads the slot, compares the high water and renames; the rename
 * keeps a reader from seeing half a file, and does NOT keep two installers from interleaving between the compare and the
 * rename. The receiver (POS-1463) must run every install, start to finish, under one serializing writer of its own; this
 * function and the `accept` CLI provide no cross-process exclusion.
 */
export function acceptVerdict(slotDir, bytes, { now = Date.now() } = {}) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(String(bytes));
  if (buf.length > MAX_VERDICT_BYTES) return { accepted: false, reason: "oversize" };
  let v;
  try { v = JSON.parse(buf.toString("utf8")); } catch { return { accepted: false, reason: "not-json" }; }
  if (verdictProblems(v).length) return { accepted: false, reason: "invalid" };
  if (ms(v.capture.at) > now + MAX_SKEW_MS || ms(v.completed_at) > now + MAX_SKEW_MS) return { accepted: false, reason: "future" };
  const slot = currentDelivered(slotDir);
  if (slot.state === "unreadable") return { accepted: false, reason: "slot-unreadable" };
  if (slot.state === "parsed" && deliveredProblems(slot.value).length) return { accepted: false, reason: "slot-invalid" };
  const was = slot.state === "parsed" ? slot.value : null; // a valid delivery, or truly nothing there
  if (was?.verdict.run_id === v.run_id) return { accepted: false, reason: "replayed" };
  if (was && ms(v.capture.at) <= ms(was.high_water_capture_at)) return { accepted: false, reason: "older" };
  const delivered = {
    schema: DELIVERED_SCHEMA,
    received_at: new Date(now).toISOString(),
    verdict_sha256: verdictDigest(v),
    high_water_capture_at: v.capture.at,
    previous_run_id: was?.verdict?.run_id ?? null,
    verdict: v,
  };
  mkdirSync(slotDir, { recursive: true });
  const tmp = join(slotDir, `.${DELIVERED_FILE}.${process.pid}.${newRunId()}`);
  const fd = openSync(tmp, "wx", 0o644);
  try { writeSync(fd, `${JSON.stringify(delivered, null, 1)}\n`); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp, join(slotDir, DELIVERED_FILE));
  return { accepted: true, delivered };
}

// ── prod's readers' half ─────────────────────────────────────────────────────

/**
 * WHAT THE SLOT SAYS, FOR A READER: `{ health, state, verdict?, age_h?, why }`.
 *   health  `ok` only for a fresh, valid would-settle whose copy was dropped; `warn` for a would-refuse (a finding) and
 *           for everything that is not evidence: missing, unreadable, invalid, incomplete, expired, replayed.
 *   state   missing · unreadable · invalid · replayed · incomplete · expired · would-refuse · would-settle
 * `delivered` is the slot file's parsed content, or null when there is none; `now` the reader's clock.
 */
export function readDelivered(delivered, { now = Date.now(), maxAgeMs = MAX_AGE_MS } = {}) {
  if (delivered == null) return { health: "warn", state: "missing", why: "no verdict has been delivered to the slot" };
  if (delivered.unreadable) return { health: "warn", state: "unreadable", why: "the slot file does not read as JSON" };
  if (typeof delivered !== "object" || Array.isArray(delivered)) return { health: "warn", state: "invalid", why: "the slot file is not a delivery" };
  const d = delivered;
  if (d.schema !== DELIVERED_SCHEMA || !d.verdict || typeof d.verdict_sha256 !== "string") {
    return { health: "warn", state: "invalid", why: "the slot file is not a delivery" };
  }
  const v = d.verdict;
  const problems = verdictProblems(v);
  if (problems.length) {
    const wrong = problems.some((x) => x.startsWith("wrong-copy"));
    return { health: "warn", state: "invalid", why: wrong ? "the verdict is about a different copy or window" : "the verdict breaks its contract" };
  }
  if (verdictDigest(v) !== d.verdict_sha256) return { health: "warn", state: "invalid", why: "the verdict is not the one the receiver accepted" };
  if (d.high_water_capture_at !== v.capture.at) return { health: "warn", state: "replayed", why: "the slot holds a verdict older than the newest the receiver accepted" };
  const ageMs = now - ms(v.capture.at);
  const age_h = Math.round((ageMs / 3.6e6) * 10) / 10;
  if (ageMs < -MAX_SKEW_MS) return { health: "warn", state: "invalid", verdict: v, why: "the capture is dated in the future" };
  if (ageMs > maxAgeMs || now > ms(v.expires_at)) return { health: "warn", state: "expired", verdict: v, age_h, why: `the copy it rehearsed was taken ${age_h} h ago` };
  if (v.status === "incomplete") return { health: "warn", state: "incomplete", verdict: v, age_h, why: v.refusal ? `stopped at ${v.refusal.stage}: ${v.refusal.code}` : "the run did not finish every stage" };
  if (v.status === "would-refuse") return { health: "warn", state: "would-refuse", verdict: v, age_h, why: `the next crossing would refuse at ${v.refusal.stage}: ${v.refusal.code}` };
  return { health: "ok", state: "would-settle", verdict: v, age_h, why: `window ${v.window.id} would settle; ${v.unseen.minutes} min of it not seen by the copy` };
}

/** Read the slot file at `slotDir` (the readers' one call). */
export function readSlot(slotDir = SLOT_DIR, opts = {}) {
  const slot = currentDelivered(slotDir);
  if (slot.state === "absent") return readDelivered(null, opts);
  if (slot.state === "unreadable") return readDelivered({ unreadable: true }, opts);
  // a slot file holding JSON null is there and is not a delivery: invalid, never `missing`
  if (slot.value === null) return { health: "warn", state: "invalid", why: "the slot file is not a delivery" };
  return readDelivered(slot.value, opts);
}
