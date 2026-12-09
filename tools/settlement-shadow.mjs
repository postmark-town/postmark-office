#!/usr/bin/env node
// settlement-shadow.mjs — THE SETTLEMENT SHADOW ON THE BEELINK, AND PROD'S END OF IT (POS-1462, POS-1446).
//
//   node tools/settlement-shadow.mjs accept --verdict <file> [--slot <dir>]   (prod: the receiver's install step)
//   node tools/settlement-shadow.mjs read [--slot <dir>] [--json]              (prod: what the slot says)
//
// INERT UNTIL THE BOX GO. Nothing in a release runs this: no unit that ships enables it, and the units that name it
// (deploy/settlement-shadow-*.service, .timer) are installed only on Darko's box go (deploy/settlement-shadow-box-packet.md).
//
// `accept` is the Office's half of the receiver (POS-1463 owns the transport and its key): it validates the verdict
// against the closed contract and installs it into the slot only when it is newer than the slot's
// (src/settlement-shadow/verdict.mjs § acceptVerdict). Exit 0 installed; 1 refused, with the reason word on stderr;
// 2 bad arguments. `read` prints the readers' answer (§ readSlot); it exits 0 only for a green verdict.

import { closeSync, openSync, readSync, realpathSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { acceptVerdict, MAX_VERDICT_BYTES, readSlot, SLOT_DIR } from "../src/settlement-shadow/verdict.mjs";

/**
 * A received file, read BOUNDED (Rivet's contract read, finding 3): at most `limit` bytes and one more, the sentinel that
 * says it is over, into a buffer of that size. Nothing larger is ever allocated or parsed, whatever the file's size (or
 * however a pipe or a growing file reports it).
 */
export function readBounded(file, limit) {
  const buf = Buffer.alloc(limit + 1);
  const fd = openSync(file, "r");
  let n = 0;
  try {
    for (;;) {
      const got = readSync(fd, buf, n, buf.length - n, null);
      if (got === 0) break;
      n += got;
      if (n === buf.length) break;
    }
  } finally { closeSync(fd); }
  return buf.subarray(0, n);
}

const USAGE ="usage: settlement-shadow.mjs accept --verdict <file> [--slot <dir>] | read [--slot <dir>] [--json]";

export async function main(argv = process.argv.slice(2), { log = console.log, err = console.error, now = Date.now() } = {}) {
  const [verb, ...rest] = argv;
  const opt = (name) => { const i = rest.indexOf(name); return i === -1 ? null : rest[i + 1] ?? null; };
  const slot = opt("--slot") ?? SLOT_DIR;
  if (verb === "accept") {
    const file = opt("--verdict");
    if (!file) { err(USAGE); return 2; }
    let bytes;
    try { bytes = readBounded(file, MAX_VERDICT_BYTES); }
    catch (e) { err(`[settlement-shadow] accept: the verdict does not read (${e.code ?? "error"})`); return 1; }
    if (bytes.length > MAX_VERDICT_BYTES) { err("[settlement-shadow] accept: refused (oversize)"); return 1; }
    const r = acceptVerdict(slot, bytes, { now });
    if (!r.accepted) { err(`[settlement-shadow] accept: refused (${r.reason})`); return 1; }
    log(`[settlement-shadow] accept: installed run ${r.delivered.verdict.run_id}, window ${r.delivered.verdict.window.id}, ${r.delivered.verdict.status}`);
    return 0;
  }
  if (verb === "read") {
    const r = readSlot(slot, { now });
    if (rest.includes("--json")) log(JSON.stringify({ health: r.health, state: r.state, age_h: r.age_h ?? null, why: r.why }));
    else log(`[settlement-shadow] ${r.state} (${r.health}): ${r.why}`);
    return r.health === "ok" ? 0 : 1;
  }
  err(USAGE);
  return 2;
}

// Script only when run as one (the realpath compare: deploy/welcome-pass.mjs § entry guard).
const isMain = (() => {
  if (!process.argv[1]) return false;
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { return pathToFileURL(process.argv[1]).href === import.meta.url; }
})();
if (isMain) process.exitCode = await main();
