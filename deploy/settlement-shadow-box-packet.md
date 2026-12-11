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
| `snapshot` | `{ window_id, digest }`: the window's **saved decision's** digest, as the scratch clearing saved it (`settlement_decisions.header`'s `digest`), which the crossing seals unchanged; or a null digest (POS-1518, below) |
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
  window's saved decision's digest, the copy restored and dropped, and the budget held by measurement;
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

The readers move with the cutover and not before (§ 4.3). The site sentinel's § 22 judges the slot only once the roll-call
manifest row `postmark-settlement-shadow.timer` is `retired`. The World report's shadow card then reads the same slot, or
says `moved` while nothing has been delivered. Neither reads the retired prod file
(`/srv/postmark-harbor/settlement-shadow.json`) after the cutover. While the row is `parked`, the card stays the neutral
parked card (#1371) and the sentinel has no shadow probe.

## 2. The data and access policy (Wright's condition 3)

### 2.1 What leaves prod

One capture per run, written by `postmark-settlement-shadow-capture.service` to `/srv/postmark-harbor/settlement-shadow-outbox/`
(`meepo`, mode 0700) as `capture-<instant>-<id>/`:

- **`capture.dump`**: `pg_dump --format=custom` of prod's store in one exported snapshot, with owners and grants and no
  role passwords (a database dump holds none).
  - **Left out at the source, rows never written** (`policy.mjs § SOURCE_EXCLUDED_TABLES`, `--exclude-table-data`):
    the table of every statement the shadow applies, 23 in all.
    - Those CORE-165 empties whole: `oauth_tokens`, `oauth_codes`, `oauth_pending`, `oauth_key_claims`,
      `resident_notes`, `letter_notes`, `arrival_source_pending`, `arrival_sources`, `arrival_heard`, `berth_heard`,
      `reports`, `mail_blocks`, `invite_holds`, `letter_opens`, `earpiece_wakes`, `refused_acts`, `parcel_room_nonces`
      and `office_town_journal`.
    - Those it rewrites by column (Rivet's lead review M1 of 25b74738): `household_harnesses` (the plaintext webhook
      secret and the address), `oauth_berths` (token hash and card), `town_pot_receipts` (payer), `office_roles` and
      `office_role_audit` (notes).

    No stage of the chain reads any of them, and no foreign key in the store's schema points at any of them (the
    capture test checks this), so a dump without their rows restores. Their definitions travel, so the copy's schema is
    prod's. **Nothing that can sign in leaves prod.**
  - **Travels and is kept, because the chain reads it:**
    - draft claims, read by `world2/tools/materialize.mjs` ("SELECT 1 FROM claims WHERE status = 'draft'");
    - every households column, hashed whole by `world2/tools/world-snapshot-seal.mjs` (`to_jsonb(h)`).

    These are the policy's only two departures from CORE-165. Each names its reader, and
    `test/settlement-shadow-runner.test.mjs` fails if either reader's line is gone.
  - Everything else in the store travels as prod holds it: windows, claims, marks, projections and snapshots. That is
    the record the fold reads.
- **`manifest.json`**: no data. It holds the capture's instant, the dump's sha256 and size, the window, the town, World
  and Office commits, and what the export cost prod.

### 2.2 The copy's policy

`src/settlement-shadow/policy.mjs`, pinned in every verdict as `copy.policy`, `shadow-policy/1@<sha256 of the
statements>`. It decides each of CORE-165's 26 statements by name, against `train/2026-w50:deploy/uat/scrub.sql`
verbatim. The policy is not Testing's scrub copied, and the database's name grants nothing.
- **Applied:** 24 statements, in one transaction, right after the restore and before any stage reads the copy. Their
  tables arrive empty (§ 2.1), so on a capture this build wrote they change nothing; they stay as the belt, so a dump
  taken without the exclusion is made safe on the Beelink, never trusted.
- **Retained:** the two above.
- **Readback:** `READBACK_SQL` requires every capability count to be 0 and the copy to hold an open window and
  households. If the readback fails, the run stops at `policy` (`policy-failed`), incomplete.

### 2.3 Who can read it, and for how long

| Where | What | Readers | Lifetime |
|---|---|---|---|
| prod: `/srv/postmark-harbor/settlement-shadow-outbox/` | the capture | `meepo`, root, and the carriage that takes it (§ 4.1) | from the capture until the carriage takes it; the carriage removes it from the outbox |
| in transit | the capture | the carriage (§ 4.1) | one transfer |
| Beelink: `/var/lib/settlement-shadow/inbox/` | the capture (raw dump) | `postmark-shadow`, root, and before the restore only the Office's own code (verify, restore) | until its restore succeeds. `run --inbox` removes **every** capture there the moment the restore succeeds, **before any town or World program runs** (`runner.mjs § onRestored`); if that removal fails the run stops `internal` and nothing else runs. A run that never restores removes them when it ends |
| Beelink: the run's PostgreSQL, data in `/var/lib/settlement-shadow/work/scratch/pg/`, socket in `/run/settlement-shadow/` | the restored copy, after the policy | `postmark-shadow` and root, **which includes the town and World repository code the run executes** (below). There is no TCP listener; the socket directory is 0700; `pg_hba` allows only that local socket | one run. The `drop` stage drops the database and tears the cluster down; `copy.dropped` is true **only when the postmaster is confirmed gone** (its PID, read before the stop) and its files are removed. A server that will not stop keeps its files, the verdict says `dropped: false` (`drop-failed`, incomplete), and the work directory is kept for the cleanup below |
| Beelink: `/var/lib/settlement-shadow/work/` | the fold input, sweep and harm JSON, the World clone the run wrote down into, `pg_restore.log` and each child's `.err`. These can hold slugs, handles and claim bodies | `postmark-shadow`, root, and the repository code below | one run, when it ends normally: removed whole once the copy is confirmed dropped |
| Beelink: the unit's journal | the first 8 and last 12 lines of each child's stderr, town and World code's included, which can name slugs and handles | the Beelink's journal readers | the Beelink's journal retention: **name it at the box go**, or cap it for this unit |

**Who executes code with the copy in reach.** These run as `postmark-shadow`, inside the unit, with the copy's
database binding in their environment (`bind.mjs`: `WORLD2_*_URL` and libpq `PG*`, all naming the scratch database):
- the Office's chain: `clearing-job.mjs` (with the town's stamp ingest), `await-clearing.mjs`, `fold-input-cli.mjs` and
  `store-writedown.mjs`;
- the **town repository's code** at the capture's town commit, which the clearing's stamp ingest reads;
- the **World repository's code** at the capture's World commit: `tools/settlement-sweep.mjs`, `tools/harm-gate.mjs`
  and its `npm test`.

All of them can read the post-policy copy and the work directory, and what they print reaches the journal as above.
None of them runs while the raw capture is on disk.

**What a hard stop leaves, and who cleans it.** The run's own cleanup is JavaScript `finally`, which a SIGKILL, an OOM
kill or the unit's timeout does not run. The unit therefore cleans for itself:
- `ExecStopPost=… cleanup --inbox` runs after every stop, those included, once systemd has killed the whole cgroup,
  PostgreSQL with it (`KillMode=control-group`). It removes the work directory once no postmaster holds it, and every
  capture.
- `ExecStartPre=… cleanup` removes what a power loss left before the next run starts.

So what survives a hard stop is bounded by the end of that stop, or after a power loss by the unit's next start: the
next scheduled run, or the box go's own `systemctl start` after a reboot. A server that will not stop is the one case
the cleanup does not finish. It exits 1, names the data directory, keeps its files, and leaves it to an operator (the
unit shows failed).
| Beelink: `/var/lib/settlement-shadow/outbox/` | the verdict | `postmark-shadow`, root, the receiver's transport (POS-1463) | until the transport takes it |
| prod: the slot | the delivered verdict | prod's readers (§ 1.3) | until the next accepted delivery |

The verdict holds no data, no log line and no stderr (§ 1.1). Testing's server, its databases and `world2_uat` are never
touched. The run's store is its own cluster.

### 2.4 What keeps the run on its copy

- `run` first removes every `PG*`, `WORLD2_*` and `DATABASE_URL` setting from its own environment.
- Every child's environment is built from an allowlist (`bind.mjs`). Every `WORLD2_*_URL` and every libpq `PG*` setting,
  including those stamp ingest reads through `new pg.Client()`, names the scratch database, and each is read back
  before a child starts. `PGSERVICE`, `PGSERVICEFILE`, `PGPASSFILE`, `PGHOSTADDR`, `PGOPTIONS` and the `PGSSL*` keys
  refuse the run.
- Falsifier (d) runs the whole chain with decoy settings naming a second database on the same server, and that
  database does not move.
- **Containment** (Rivet's lead review L1). This is ordinary unit sandboxing, with no proxy and no watcher:
  - The unit holds no credential file.
  - `PrivateNetwork=yes` gives it a network namespace of its own, whose only interface is its own loopback. Testing's
    site and PostgreSQL on the host's `127.0.0.1` are not reachable from it, and a World-suite test that binds a local
    port binds it in that namespace.
  - `RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK`.
  - Abstract Unix sockets are per namespace too.
  - `InaccessiblePaths=-/run/postgresql -/var/run/postgresql` hides the standard PostgreSQL socket directories, and
    `PrivateTmp=yes` hides `/tmp`'s. The box go adds any other directory the socket-layout check (§ 4.2) lists.

  This build makes no claim about Testing's authentication: the batch cannot reach Testing's server at all.
- The unit runs only on a box with the UAT marker.
- Nothing is published: the run's World clone has a push URL that points nowhere, git gets no credential, no stage
  pushes, signs or opens a pen, and falsifier (e) shows a push going nowhere.

## 3. The batch's budget

The proposed batch is one core, 4 GiB and no swap, inside `uat.slice` (the shared UAT cap, CORE-165):
- **Enforced by systemd:** `settlement-shadow-uat.service` sets `CPUQuota=100%`, `MemoryMax=4G`, `MemorySwapMax=0` and
  `Slice=uat.slice`. The run starts its PostgreSQL from inside the unit, so the cluster and every child are in the
  unit's cgroup and inside those limits.
- **Measured by the runner:** `runner.mjs § unitMeter` reads the unit's own cgroup, `cpu.stat` and `memory.peak`, with
  PostgreSQL included. Outside that unit, memory is unmeasured and no verdict can be green.
- **Wall budget:** 3 h (`DEFAULT_BUDGET`). The unit's `TimeoutStartSec=3h 15min` is a backstop beyond it.
- **Running out:** the stage it happens in is cut off and the verdict is `incomplete`, `budget-exhausted`. A measured
  overrun is marked `exhausted`, and the receiver refuses a verdict whose numbers disagree. No check is skipped to fit.
- **Reported:** every verdict carries `resources` (`cpu_s`, `max_rss_bytes`, `disk_peak_bytes`, `wall_s`, the budget)
  and each stage's `ms`.

## 4. Install, cutover and undo (Darko's box go)

**Shipping installs nothing.** A release carries the four unit files in `deploy/` and the code; no step of a release
copies a unit into systemd, enables one, or starts one.

### 4.1 Prod

1. Make `/srv/postmark-harbor/settlement-shadow-outbox/` (`meepo`, 0700).
2. Install `deploy/postmark-settlement-shadow-capture.service` and `.timer`. Do not enable the timer until the pilot (§ 5) has
   sized its mark.
   - The service uses the backup's credential file and names (`EnvironmentFile=` like `postmark-world2-backup.service`).
   - Check that its `WORLD2_DB` names prod's store.
   - Its roll-call row (`postmark-settlement-shadow-capture.timer`) stays `parked` until the cutover, so the roll-call
     sees the unit on the box, by the same convention as every prod unit.
3. **The capture's carriage to the Beelink:** who carries the capture directory, over which key, and that the carriage
   removes it from the outbox once it has been delivered. This is a box-go binding. The Office code holds no key and
   makes no network call. Prod starts nothing for the receiver: the transport (POS-1463) only writes verdicts in
   (§ 1.2).

### 4.2 The Beelink (town-rig)

1. A system user `postmark-shadow` (or the name the box go chooses, in both unit lines). It is not `uat` and not
   `meepo`, and it has no right to either's home.
2. PostgreSQL 16's server binaries (`initdb`, `pg_ctl`, `postgres`, `pg_restore`) at the unit's `--pg-bin`. Only the
   binaries are needed: the run starts its own cluster, and the packaged cluster is not used.
3. Under `/srv/postmark-shadow/`, all readable by `postmark-shadow`:
   - `office/`, checked out at prod's Office commit;
   - `town-clone/` and `world-clone/`, which must hold the capture's town and World commits. Otherwise the run stops at
     `verify-capture` with `pin-missing`, incomplete.

   Who refreshes the clones, and how, is a box-go binding.
4. **The socket-layout check, before the unit is enabled.** On the Beelink, list every listening PostgreSQL socket:
   `sudo ss -xlp | grep -F '.s.PGSQL.'`. Add each directory it lists, other than `/run/settlement-shadow`, to the
   unit's `InaccessiblePaths=` (the standard `/run/postgresql` is there already). Then confirm from inside the unit's
   sandbox that none is reachable, using a disposable run with the unit's own containment:
   `sudo systemd-run --wait --pipe -p User=postmark-shadow -p PrivateNetwork=yes -p PrivateTmp=yes
   -p InaccessiblePaths=<the same list> -p RestrictAddressFamilies='AF_UNIX AF_INET AF_INET6 AF_NETLINK'
   sh -c 'for s in <each listed socket>; do test -S "$s" && echo "REACHABLE $s"; done; true'`.
   Nothing may print. This build did not run it: it is the box go's host step, and it reads only socket names.
5. Install `deploy/settlement-shadow-uat.service` and `.timer`. It will not start without `/etc/postmark-uat/marker`.
6. The verdict's way back is POS-1463's. Its install step on prod is `accept` (§ 1.2).

### 4.3 The cutover

After a pilot whose verdicts the box go accepts:
1. Enable both timers.
2. In `deploy/box-rollcall-manifest.json`:
   - set `postmark-settlement-shadow-capture.timer` to `live`, so the roll-call judges the prod unit itself;
   - set `postmark-settlement-shadow.timer` to `stage: "retired"` with its `retired_because`. The sentinel's § 22 and
     the World card then read the slot (§ 1.3).

### 4.4 Undo

1. Disable `settlement-shadow-uat.timer` and `postmark-settlement-shadow-capture.timer`. Set the capture's roll-call row
   back to `parked`.
2. Set `postmark-settlement-shadow.timer`'s row back from `retired` to `parked`, never to `live`. The World card returns
   to its parked note, and the sentinel stops judging the slot.
3. On the Beelink, as `postmark-shadow`, run the unit's own cleanup once more with `--inbox`
   (`node /srv/postmark-shadow/office/tools/settlement-shadow.mjs cleanup --work /var/lib/settlement-shadow/work
   --pg-bin /usr/lib/postgresql/16/bin --inbox /var/lib/settlement-shadow/inbox`), so no capture waits there. Then stop
   the carriage.

**Undo never restarts the prod shadow:** `postmark-settlement-shadow.timer` stays disabled, as Darko's "pause it until
the move lands" left it. On the Beelink, the unit's own `cleanup` removes captures and work when it stops (§ 2.3). After
the timers are disabled, a capture the carriage delivers afterwards waits in the inbox until an operator runs that
`cleanup --inbox` by hand, which undo includes. The slot keeps its last delivery, dated.

## 5. The pilot: what it measures, and the timing it sizes

The timers' marks are a **provisional candidate**, not a measured schedule: capture at 03:00 and 15:00 UTC, run at 03:20
and 15:20, ahead of the 06:00 and 18:00 crossings. Nothing in this build measured them. The fixtures prove behaviour,
not timing. The pilot sizes the lead from these numbers, with margin:

| Measure | Where it is read |
|---|---|
| prod's export cost | the manifest's `cost.cpu_s` and `cost.wall_s` (pg_dump's own CPU and wall time), and prod's load while it runs |
| the saved shadow cost | the old prod shadow's CPU per run (`systemctl show postmark-settlement-shadow.service -p CPUUsageNSec` from its last runs, or its journal), set beside the export cost: Wright's condition 1 |
| transfer | the carriage's own timing (§ 4.1) |
| restore and the full rehearsal | the verdict's `stages[].ms` (restore through suite), `resources.wall_s`, `cpu_s`, `max_rss_bytes` and `disk_peak_bytes` |
| whether the World's suite needs its own loopback | a run with `IPAddressAllow=localhost` removed (the namespace's own loopback; the host's is never reachable, § 2.4). If the suite stays green, deny it too |

The lead is export + transfer + restore + full rehearsal + margin, before the crossing. Moving the capture later shrinks
the part of the window the copy does not see. Every verdict states it truthfully (`unseen`: from the capture to the close,
in minutes), whatever marks are chosen. Installation and the final schedule are Darko's box go.

## 6. What this build does not do

There is no Beelink pilot, production capture or restore, live connection, installed unit or timer, key or transport,
or cutover. `world2_uat` is never used. Each of these is a step above, taken at Darko's box go.

**What a verdict certifies, and what it does not** (POS-1518; Rivet on POS-1518, 2026-12-11). Under POS-1025/d (Darko
2026-11-21, "Save first, then pay") the clearing saves its decision, and the settlement crossing pays the decision's town
returns and only then seals it (`world2/tools/settlement-seal.mjs`). The shadow never pays (POS-1462's brief), so it never
seals. Its `snapshot.digest` is the window's saved decision's digest: the seal copies that header into `world_snapshots`
with nothing read live, and refuses (`seal-disagrees`) a seal whose digest is not the saved one
(`world2/tools/world-snapshot-seal.mjs` § sealDecision), so it is the digest the crossing will seal. A verdict does **not**
certify the crossing's payment of those returns, or POS-1138's gate after it, where a held return blocks the seal. That
step moves stamps, so it stays the crossing's.
