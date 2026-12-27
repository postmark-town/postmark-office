// greet-town.mjs — an invented town and record for the quay greetings' tests (CORE-344). Everyone here is invented, every key is thrown away.
//
// THE TOWN is built from the office's OWN pins (src/town-pins/), so what runs is the reviewed minter and verifier the office ships, with
// one edit: the quest's opening day, set to the fixture's whatever the pins say, so these tests hold before the launch and after. The fixture is pinned to itself
// (pinned-town.mjs § pinTown) and named in TOWN_PINS_DIR.
//
// THE RECORD is a real Postgres (embedded-store.mjs). Says are inserted as the say door writes them: an anchor and an offset, the say
// they answer in the payload, and the house in `household`.

import { generateKeyPairSync, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PIN_ROOT } from "../../src/town-tool.mjs";
import { startStore } from "./embedded-store.mjs";
import { pinTown } from "./pinned-town.mjs";
import { tempDir } from "./temp-dir.mjs";

/** The town built last: a say names its house's id from it, unless the test gives one. */
let townNow = null;
const idOfHouse = (house) => { const r = townNow?.houses[String(house).slice(3)]; return r ? `${r.ord}@${r.since}` : `the house at ${house}`; };

export const LEDGER = "WHITE_PAGES/stamp-ledger.md";
const OPENING = /(GREET_PAY = Object\.freeze\(\{[^}]*\bfrom: )(?:null|'[^']*')(, until: )(?:null|'[^']*')/;

/**
 * A founded town. `houses` is { slug: [resident, …] }; every resident is pinned to their house's account unless `accounts` names another.
 * `from` is the quest's opening day, null for closed.
 * `sealed` writes `registry: <resident> = hh:<slug>` for each, as admission does; `meeps` are named by the town's law.
 */
export function greetTown({ houses, from = "2026-12-01", meeps = [], sealed = true, accounts = {} }) {
  const repo = join(tempDir("greet-town-"), "town"); // in a folder of its own: a crossing's snapshot stands beside the town
  const put = (p, s) => { mkdirSync(join(repo, p, ".."), { recursive: true }); writeFileSync(join(repo, p), s); };
  for (const p of Object.keys(JSON.parse(readFileSync(join(PIN_ROOT, "PINS.json"), "utf8")).files)) {
    let s = readFileSync(join(PIN_ROOT, p), "utf8");
    if (p === "tools/stamp-mint.mjs") {
      if (!OPENING.test(s)) throw new Error("the pinned GREET_PAY names its opening day in a shape this fixture doesn't know");
      s = s.replace(OPENING, (_, a, b) => `${a}${from === null ? "null" : `'${from}'`}${b}null`);
    }
    put(p, s);
  }
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pub = publicKey.export({ type: "spki", format: "pem" });
  put("tools/stamp-pubkey.pem", pub);
  const keyFile = join(tempDir("greet-key-"), "stamp-key.pem");
  writeFileSync(keyFile, privateKey.export({ type: "pkcs8", format: "pem" }));

  const t = townNow = { repo, keyFile, houses: {}, pins: {} };
  Object.entries(houses).forEach(([slug, residents], i) => {
    t.houses[slug] = { ord: i, name: slug, accounts: [{ login: `${slug}-gh`, id: 100 + i }], residents: [...residents], since: "2026-06-01", declared_by: "keemin" };
    for (const h of residents) t.pins[h] = { login: `${h}-gh`, id: accounts[h] ?? 100 + i, pinned: "2026-06-01" };
  });
  t.room = (h) => put(`WHITE_PAGES/${h}/ADDRESS.md`, `---\nhandle: ${h}\n---\n`);
  t.print = () => { put("tools/github-ids.json", JSON.stringify(t.pins)); put("tools/households.json", JSON.stringify({ households: t.houses })); };
  Object.keys(t.pins).forEach(t.room);
  t.print();
  const [a, b] = Object.keys(t.pins);
  put("WHITE_PAGES/mail-ledger.md", `# ledger\n\n- 2026-06-12 · a-1 · ${a} → ${b ?? a} · thread: new\n`);
  t.mint = (...args) => {
    const r = spawnSync(process.execPath, [join(repo, "tools", "stamp-mint.mjs"), ...args, "--key", keyFile, "--repo", repo], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr);
  };
  t.mint("--append");
  if (meeps.length) t.mint("--declare-rules", "stamps-v2", "--meeps", meeps.join(","), "--date", "2026-06-13");
  const keys = new Map();
  t.rekey = (h, key, date) => { t.mint("--declare-registry", `${h} = ${key}`, "--date", date); keys.set(h, key); };
  if (sealed) for (const [slug, rec] of Object.entries(t.houses)) for (const h of rec.residents) t.rekey(h, `hh:${slug}`, "2026-11-01");
  t.ledger = () => readFileSync(join(repo, LEDGER), "utf8");
  t.greets = () => t.ledger().split("\n").filter((l) => l.includes("for: greet:"));
  t.engine = () => import(pathToFileURL(join(repo, "tools", "stamp-mint.mjs")).href);
  /** The town's own verifier over the town as it stands. */
  t.verify = async (at = repo) => (await import(pathToFileURL(join(repo, "tools", "stamp-verify.mjs")).href)).verifyStampLedger(at, { pubkeyPem: pub });
  /** The resident `h` is renamed `to`, as the town's rename does it: the old pin kept and marked, the new handle's pin dated. */
  t.rename = (h, to, date) => {
    t.pins[to] = { ...t.pins[h], login: `${to}-gh` };
    t.pins[h] = { ...t.pins[h], retired: date, renamed_to: to };
    for (const rec of Object.values(t.houses)) rec.residents = rec.residents.map((r) => (r === h ? to : r));
    t.room(to); t.print();
  };
  /** The house `from` is renamed `to` (tools/rekey-household.mjs): its row stays, the old name joins `formerly`, and each resident keyed to the old name is keyed to the new. */
  t.renameHouse = (from, to, date) => {
    t.houses[to] = { ...t.houses[from], name: to, formerly: [...(t.houses[from].formerly ?? []), from] };
    delete t.houses[from]; t.print();
    for (const h of t.houses[to].residents) if (keys.get(h) === `hh:${from}`) t.rekey(h, `hh:${to}`, date);
  };
  /** `h` leaves their house for `to`; the house they leave goes with them when it is empty (tools/move-resident.mjs, move-housemate.mjs). */
  t.move = (h, to, date) => {
    const from = Object.keys(t.houses).find((s) => t.houses[s].residents.includes(h));
    t.houses[from].residents = t.houses[from].residents.filter((r) => r !== h);
    t.houses[to].residents.push(h);
    if (!t.houses[from].residents.length) { t.houses[to].formerly = [...(t.houses[to].formerly ?? []), from]; delete t.houses[from]; }
    t.print(); t.rekey(h, `hh:${to}`, date);
  };
  /** The house `h` stands in now, as the office records it with a greeting: its name and which house it is. */
  t.stands = (h) => { const [slug, r] = Object.entries(t.houses).find(([, r]) => r.residents.includes(h)); return { house: `hh:${slug}`, houseId: idOfHouse(`hh:${slug}`) }; };
  t.pinDir = process.env.TOWN_PINS_DIR = pinTown(repo);
  return t;
}

// The quay, the anchored ship, and a place well inland, where the invented world puts them.
export const QUAY = "the-town/the-quay", SHIP = "the-town/the-ship-at-anchor", INLAND = "somebody/a-far-field";
const PLACES = { [QUAY]: [190, -145], [SHIP]: [150, -145], [INLAND]: [5000, 5000] };

/** The store, with those three places in it. Call `use()` before anything reads it through the office's pools. */
export async function greetRecord() {
  const store = await startStore({ db: "greet_test" });
  const c = await store.connect("world2_owner");
  await c.query("INSERT INTO windows (id, opens_at, closes_at, status) VALUES (1, now(), now() + interval '12 hours', 'open') ON CONFLICT (id) DO NOTHING");
  for (const [slug, [x, y]] of Object.entries(PLACES))
    await c.query(`INSERT INTO marks (id, slug, kind, owner, household, body, geometry, bbox, status, locked_window) VALUES ($1, $2, 'sited', 'the-town', 'the-town', '', $3, box(point($4, $5), point($4, $5)), 'standing', 1)`,
      [randomUUID(), slug, JSON.stringify({ at: { x, y } }), x, y]);
  const r = { c, url: store.url("office_api") };
  r.use = () => { process.env.WORLD2_PG = "1"; process.env.WORLD2_PG_URL = r.url; };
  r.clear = async () => { for (const t of ["acts", "oauth_berths", "households", "household_pins", "stamp_lines", "town_rooms", "town_mail_lines"]) await c.query(`TRUNCATE ${t} CASCADE`); };
  /** One say, and its act id. `at` an ISO instant; it was spoken `dx` metres east of `anchor`. `exact: false` is an answer whose house the office couldn't read as it was written. */
  r.say = async (actor, at, { answers = null, house = null, anchor = QUAY, dx = 0, text = "hello", exact = true, houseId = idOfHouse(house) } = {}) => {
    const { rows } = await c.query(`INSERT INTO acts (at, crossing, actor, action, at_anchor, at_dx, at_dy, class, payload, household)
      VALUES ($1, 1, $2, 'say', $3, $4, 0, 'voice', $5, $6) RETURNING id::text AS id`,
    [at, actor, anchor, dx, JSON.stringify({ text, place: "the quay", ...(answers ? { reply_to: Number(answers), ...(exact ? { house_id: houseId } : {}) } : {}) }), house]);
    return rows[0].id;
  };
  r.board = (slug, at) => c.query("INSERT INTO oauth_berths (slug, token_hash, created, expires) VALUES ($1, $2, $3, $4)",
    [slug, randomUUID(), Math.floor(Date.parse(at) / 1000), Math.floor(Date.parse(at) / 1000) + 7 * 86400]);
  /** A visitor who boards and speaks at the quay, and `by` answering a minute later: the visitor's say id. */
  let n = 0;
  r.greeted = async (by, house, at, { berth = `v${++n}`, ...how } = {}) => {
    const when = (min) => new Date(Date.parse(at) + min * 60_000).toISOString();
    await r.board(berth, when(-5));
    const first = await r.say(`berth-${berth}`, when(-1));
    await r.say(by, at, { answers: first, house, ...how });
    return first;
  };
  /** The registry as the town `t` declares it now. */
  r.registry = async (t) => {
    await c.query("DELETE FROM households"); await c.query("DELETE FROM household_pins");
    for (const [slug, h] of Object.entries(t.houses))
      await c.query("INSERT INTO households (slug, ord, name, accounts, residents, since, declared_by, formerly) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
        [slug, h.ord, h.name, JSON.stringify(h.accounts), h.residents, h.since, h.declared_by, h.formerly ?? []]);
    for (const [handle, p] of Object.entries(t.pins))
      await c.query("INSERT INTO household_pins (handle, login, gh_id, pinned, retired, renamed_to) VALUES ($1, $2, $3, $4, $5, $6)",
        [handle, p.login, p.id, p.pinned ?? null, p.retired ?? null, p.renamed_to ?? null]);
  };
  const others = [];
  /** A second connection of the owner's, for a lock another hand holds. */
  r.other = async () => { const o = await store.connect("world2_owner"); others.push(o); return o; };
  r.stop = async () => { for (const o of others) await o.end(); await c.end(); await store.stop(); };
  return r;
}
