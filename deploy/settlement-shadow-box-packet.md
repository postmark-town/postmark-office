# The settlement shadow on the Beelink — box packet (POS-1462, for POS-1446's box go)

**Nothing in this file is installed, started or enabled by shipping the release that carries it.** Every step below is
Darko's box go, on the reviewed candidate it names. Until then the units in `deploy/` that this packet names are files.
No pilot runs while the testers walk week 50 (Jetto, Wright: POS-1446).

## 1. The receiver contract (for POS-1463, Operations)

The shadow runs on town-rig (the Beelink) and prod receives **one verdict per run and nothing else**. The transport, its
key and its custody are the receiver's (POS-1463, Jetto). What a verdict is, when one may be installed, and what prod's
readers make of it are the Office's, in `src/settlement-shadow/verdict.mjs`, tested by
`test/settlement-shadow-verdict.test.mjs`.

### 1.1 What the producer hands the receiver

One file, the verdict, at most **16 KiB**, UTF-8 JSON, schema `postmark.settlement-shadow.verdict/1`. The producer writes
it to its outbox (`tools/settlement-shadow.mjs run --out <dir>`) as `<dir>/verdict-<run_id>.json`, atomically, after the
run's scratch database is dropped. The contract is **closed**: every key is listed here, and a verdict with any other
key is invalid. There is no free-text field, so no stderr, log line, claimant or row can travel in it.

| Field | Meaning |
|---|---|
| `schema` | `postmark.settlement-shadow.verdict/1` |
| `run_id` | 32 hex, unique per run |
| `producer` | `uat-settlement-shadow` |
| `status` | `would-settle` · `would-refuse` · `incomplete`, **derived** from the stages (never passed in) |
| `window` | `{ id, opens_at, closes_at }`: the open window the copy held, which the run cleared on the copy |
| `capture` | `{ id, at, dump_sha256, dump_bytes, manifest_sha256, cost: { cpu_s, wall_s } }`: the prod capture; `cost` is what taking it cost prod (Wright's condition 1), measured by the capture itself, or null |
| `copy` | `{ capture_id, restored_at, policy, dropped }`: the scratch copy; `policy` pins the data policy (`shadow-policy/<n>@<sha256>`); `dropped` is whether the scratch database was dropped |
| `pins` | `{ office, world, town, law }`: the commits the run used (40 hex or null) |
| `snapshot` | `{ window_id, digest }`: the sealed snapshot the scratch clearing wrote (`world_snapshots.digest`), or nulls |
| `unseen` | `{ from, to, minutes }`: from the capture to the window's close, the part of the window the copy did not see (Wright's condition 2) |
| `started_at`, `completed_at` | the run's own instants |
| `expires_at` | `capture.at` + 14 h. **Freshness is the capture's**, never the delivery's |
| `stages` | the twelve stages in order, each `{ name, outcome, ms }`; outcome `ok` · `refused` · `failed` · `not-run` · `budget` |
| `refusal` | null, or `{ stage, code, count }` with `code` from the fixed list in `REFUSAL_CODES` |
| `resources` | `{ cpu_s, max_rss_bytes, disk_peak_bytes, wall_s, budget: { cpu_s, memory_bytes, wall_s }, exhausted }` |

### 1.2 What the receiver must do on prod

Install through the Office's own step, never by copying the file into place:

```sh
node /srv/postmark-office/tools/settlement-shadow.mjs accept --verdict <received file> --slot /srv/postmark-harbor/settlement-shadow
```

`accept` (`verdict.mjs § acceptVerdict`) exits 0 only when it installed the verdict. It reads at most 16 KiB and one
byte of the received file, whatever its size, before parsing anything. It refuses, writing nothing, when the verdict is:
- **oversize, not JSON, or invalid** under the contract, including internal consistency: the copy is the capture's, the
  snapshot is the window's, the capture was taken inside the window, a measured overrun is marked exhausted, and the
  status matches the evidence. A `would-settle` needs complete evidence: every stage ok, every pin a commit, this
  window's sealed snapshot, the copy restored and dropped, and the budget held by measurement;
- **from the future**: a capture or completion more than 5 minutes ahead of prod's clock;
- **replayed or older**: the slot already holds this `run_id`, or a capture at least as new.

It also refuses while **the slot itself is damaged** (`slot-unreadable`, `slot-invalid`). It leaves that file exactly as
it is until an operator repairs it, so damage can never reset the replay history and let an older verdict in. A file
holding JSON `null` or any other value that is not a delivery is damage too: **only no file at all is a first
delivery**. A valid delivery that has merely expired keeps its order.

**One writer.** `accept` reads the slot, compares the high water and renames. The rename keeps a reader from seeing half
a file. It does **not** keep two installers from interleaving between the compare and the rename. The receiver must run
every install, start to finish, under one serializing writer of its own (for example, one feed process, or a lock the
receiver holds around the whole `accept` call). The Office's CLI provides no cross-process exclusion.

An installed verdict lands as **one file**, `/srv/postmark-harbor/settlement-shadow/delivered.json`
(`postmark.settlement-shadow.delivered/1`: `received_at`, `verdict_sha256`, `high_water_capture_at`,
`previous_run_id`, `verdict`). It is written to a temporary name, synced and renamed, so a reader never sees half a
delivery. The receiver keeps its own key and transport log. Nothing of either enters the slot.

### 1.3 What prod's readers make of it

`verdict.mjs § readSlot` is the one reader, for the site sentinel and the World report's shadow card alike:

| State | Health | When |
|---|---|---|
| `would-settle` | **ok** | valid, its digest matches the receipt, it is the high water, the capture is under 14 h old, and the copy was dropped |
| `would-refuse` | warn | a finding: the next crossing would refuse at the named stage |
| `incomplete` | warn | the run could not answer (input, machinery or budget) |
| `expired` | warn | the capture is older than 14 h, however recently it arrived |
| `missing`, `unreadable`, `invalid`, `replayed` | warn | not evidence |

Only `would-settle` is ever green.
