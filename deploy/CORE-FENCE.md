# The core fence (POS-1523, the Scale campaign, 2026-12-10)

**Proposed. Nothing here is installed.** These are files for Jetto to read and try on the Testing site. Installing them on the box is Darko's go. Darko's pick, as Wright relayed it to the campaign on 10 December: "Option 2, fence the cores: write it, do not run it."

**Why.** The box has four cores. The Office (one Node process that answers residents), Postgres and nginx share them at equal priority with every background job. Residents have been refused when a heavy job met a crowd.

**The files.**
- `deploy/postmarkfence.slice`: the slice.
- `deploy/<unit>-dropin-core-fence.conf`, nine of them: **step 1**, the units that hold no lock anyone else waits on.
- `deploy/<unit>-dropin-core-fence-step-2.conf`, three of them: **step 2**, the settlement, its by-hand twin and the shadow. They hold locks residents wait on, so they go in later and only on a reading (§ Step 2).
- `test/core-fence.test.mjs` holds their shape.

## What it does

- Each fenced unit starts inside one systemd slice, `postmarkfence.slice`, instead of in `system.slice`.
- The slice sits at the top, beside `system.slice`, which holds the Office, Postgres, nginx and every other service.
- The slice has `CPUWeight=10`. `system.slice` has the default, 100. When both want the same core, the kernel shares it by weight.
- The fenced jobs are weighed **together**, as one block, however many of them run at once.
- On a quiet box nothing changes: a fenced job runs at full speed on every core nobody else wants.

What the fence is entitled to when the cores are fully contended (arithmetic on four cores, not a measurement):

| `CPUWeight` | Against `system.slice`, however many of its services are busy | And a login session busy too (`user.slice`) |
|---|---|---|
| **10** | **1 part in 11, about 0.36 of a core** | **1 in 21, about 0.19** |
| 25 | 1 in 5, 0.8 of a core | 1 in 9, about 0.44 |
| 50 | 1 in 3, about 1.33 cores | 1 in 5, 0.8 |

## What it doesn't do

- **It is not a cap.** No `CPUQuota`, no `AllowedCPUs`. It reserves no core.
- **It is a floor as well as a ceiling.** The fence's share doesn't shrink as the crowd grows, and today's does. In a big enough crowd a fenced job gets **more** CPU than it gets today, niced or not. A one-thread job among N other busy threads gets 4/(N+1) of a core today; the fence is entitled to 0.36 at weight 10 and 0.8 at weight 25, whatever N is. So at 25 it gets more than today once more than four other threads are busy, and at 10 once more than ten are (§ The number).
- **It protects a block, not the Office by name.** The ten elevenths belong to `system.slice`. Inside it the Office still shares with Postgres, the ferry, the keeping tick, the settlement and the hourly reports as it does today.
- **Step 1 doesn't touch the settlement.** Twice a day it still runs at the Office's own priority, as today. Step 1's gain is the site refresh, which on a busy evening builds for most of every half hour (`DEPLOY.md` § Two site rebuilds per run).
- **It doesn't reach Postgres.** Postgres is outside the fence, and so is the work Postgres does for a fenced job: a fenced ingest's queries and a fenced backup's dump run in Postgres's processes.
- **It doesn't reach the Office's work for a fenced job either.** The site refresh reads the Office several hundred times a pass (the campaign's map counts about 364), and the Office answers them as it answers anyone.
- **It doesn't order the fenced jobs against each other** beyond the `Nice` lines they already have.
- **It doesn't touch memory or disk,** and it changes no schedule.

## The number

Today a background job shares thread for thread, so a job with T busy threads among N others in `system.slice` gets 4·T/(N+T) of the four cores (no `Nice`). The fence's entitlement is fixed. Cores a job gets when everything is contended:

| Other busy threads | A one-thread job today | A two-thread job today | In the fence at 10 | In the fence at 25 |
|---|---|---|---|---|
| 4 | 0.80 | 1.33 | 0.36 | 0.80 |
| 8 | 0.44 | 0.80 | 0.36 | 0.80 |
| 12 | 0.31 | 0.57 | 0.36 | 0.80 |
| 16 | 0.24 | 0.44 | 0.36 | 0.80 |

- **At 25 the fence takes nothing from a one-thread job in any of these rows,** and gives it more from the second row down. Step 1's jobs are expected to keep one or two threads busy (expected, not measured). For such a job 25 would change little, and in a crowd it would hand the job more than today.
- **At 10 the fence takes from a one-thread job until about ten other threads are busy,** and from a two-thread job until about twenty. Past that it gives.
- **Against the site refresh's 45 minutes, 10 is borderline, not clear.** In a crowd that lasts a whole run, the fence can deliver at most 45 × 0.36, about 16 core-minutes, before the unit is killed (about 36 at 25, about 9 at 5). A run that needs 20 CPU-minutes would take about 55 minutes at 10. Nobody has read what a run needs.
- **The worst case, plainly:** through an evening-long crowd every run could time out. The last good build stays served, nothing new publishes until the crowd eases or the weight is raised, and the sentinel reads the site refresh STALE once its report is 90 minutes old (three ticks, `tools/site-sentinel.mjs`; the roll-call's row at 100).

**10 is a starting number, chosen and not measured.** Two readings would settle it, and neither has been taken.

**First, and before anything is installed: what a site-refresh run costs in CPU on a busy evening.** systemd writes it to the journal today, if accounting is on: `journalctl -u postmark-site-refresh.service --since -2d | grep Consumed`. A run that needs C CPU-minutes needs a share of C / 45 cores to finish at all through a whole-run crowd, and the weight that gives a share of c cores is 100 × c / (4 − c):

| A run's CPU time | Weight that just finishes it in 45 minutes | Weight that finishes it with room, in 30 (the builder's own allowance) |
|---|---|---|
| 8 minutes | 5 | 8 |
| 16 minutes | 10 | 16 |
| 24 minutes | 16 | 25 |
| 36 minutes | 25 | 43 |

Every cell is rounded up to the next whole weight, so none falls short of its heading. The 30 minutes in the last column is not a measurement: it is the allowance the lane that wrote this chose, 15 minutes of room inside the limit, and whoever installs it may choose another.

This is the worst case: the crowd lasts the whole run and the site refresh has the fence to itself. Whatever weight it gives is the lowest worth installing.

**Second: how many threads a site build keeps busy, and how many the Office and Postgres keep busy when a crowd is in.** `top -H -b -n 1 | head -40` during each shows the busy threads, and it is the better of the two readings. The first figure in `/proc/loadavg` over-counts: on Linux it also includes tasks blocked on disk, not only those wanting a core.

**Moving it.** Residents still slowed while a fenced job runs: lower it. A fenced job missing its limit while the fence's `cpu.pressure` is high (§ What to watch): raise it. Change the file in the repo and install it again, so the repo and the box agree. If the weight has ever been turned by hand, revert that first, or the file changes nothing (§ Turning the weight).

## The two shapes

The same slice file can sit in two places, and the name decides which: systemd nests slices by the dashes in their names, and a weight only compares between siblings.

| | **Built: top-level,** `postmarkfence.slice` | **Not built: a child of `system.slice`,** `system-postmarkfence.slice` |
|---|---|---|
| The fence is weighed against | `system.slice` as one block (and `user.slice`) | each service in `system.slice`, one by one |
| The Office, Postgres and nginx, among themselves | as today: thread for thread | by unit: each becomes a group at 100, so an Office with four busy threads and a Postgres with ten busy backends split a core evenly |
| The niced small jobs left out (the earpiece and the clearing at 5, the town index at 10) | as today: their `Nice` goes on counting against the Office | `Nice` stops counting between units: each becomes a group at 100 beside the Office |
| The lock holders left out (the ferry, the keeping tick) | as today | each a group at 100 beside the Office |
| The niced jobs inside the fence | `Nice` orders them against each other; against everything else the fence's weight speaks for them | the same |
| The fence's share at 10, contended | an eleventh, however many services are busy | an eleventh against the Office alone, 1 in 21 against the Office and Postgres, less with each further busy unit |
| What must be switched on | CPU control at the root (often on already) | that, and CPU control inside `system.slice`: per-unit scheduling for every service |
| What the Testing site can mirror | not exactly (§ Trying it on the Testing site) | exactly |

**The top-level shape is built,** because the pick is to fence the background work and change nothing else. The child shape re-groups every service on the box to quiet a few. That is the change the 23 November record says was avoided on purpose (§ How this differs).

**Switching to the other shape** is a rename: `postmarkfence.slice` becomes `system-postmarkfence.slice`, and the `Slice=` line in each drop-in follows. The test's rule for the name changes with it.

**What the built shape changes besides the fence.** If CPU control is not already on at the root, installing turns it on there, and `system.slice` and `user.slice` are then weighed against each other as blocks too. An ssh session's work (a deploy's install, an operator's command) runs in `user.slice`. If it is already on, the fence switches nothing on.

## The twelve units, and what each one locks

Slowing a job that holds a lock makes it hold the lock longer, exactly when the cores are short and others are queuing behind it: a priority inversion. So the fence goes on in two steps, by what each unit locks. Each unit gets a drop-in with one setting, `Slice=`. Its own unit file is not edited, and its `Nice` and IO lines stay as they are.

This table is the instrument for that rule. The test's lists are names; a name cannot see a lock inside a script. Read the lines cited before adding a unit.

### Step 1: nine units that hold no lock anyone else waits on

| Unit | `Nice`, own limit | What it locks | For how long, by the code's own account | Who waits |
|---|---|---|---|---|
| `postmark-site-refresh.service` | none, 45 minutes | its own `refresh.lock`, `flock -n` (`deploy/site-refresh.sh:293,383-387`) | the whole run | nobody: a second run stands down at once |
| `postmark-world2-ingest.service` | 10, 600 s | one Postgres transaction per pen (`world2/tools/law-ingest.mjs:581-622`, `world2/tools/stamp-ingest.mjs:156-188`) | its deletes, inserts and one head row | no reader. The clearing's first step runs the stamp pen too, before it takes the candle (`world2/tools/clearing-job.mjs:106-107,128`), and would wait on that head row. Its stamp pen also refreshes the checkout `ingest-clones/town` with `reset --hard` and `clean` (`deploy/world2-ingest.sh:119-120,198`, `deploy/world2-refresh-clone.sh:112-115`), and the clearing refreshes and reads that same checkout first (`deploy/world2-clearing.sh:107,164`): a collision makes the clearing exit `cannot-run` (`:167`), and then the settlement has no docket. So today. **The unit is parked. It is the one step 1 unit that touches what a crossing depends on, so un-parking it is a reason to take it out of the fence first** |
| `postmark-world2-law-ingest.service` | 10, 600 s | one Postgres transaction (`law-ingest.mjs:581-622`) | the same | no reader, and it is `law_projection`'s only writer |
| `postmark-world2-notary.service` | 10, 1800 s | none found | | nobody. It refreshes a checkout the clearing also refreshes, with no lock (`deploy/world2-notary.sh:115-116`, `deploy/world2-clearing.sh:108,238`): so today, and their clocks are over an hour apart |
| `postmark-world2-backup.service` | 15 and idle IO, 3600 s | `pg_dump` holds ACCESS SHARE on every table (`deploy/world2-backup.sh:140-141`) | the length of the dump, which the fence can stretch: `--format=custom` compresses in the fenced process | nothing a resident does. A migration waits, and while it waits residents' queries on that table queue behind it. Don't run a migration during the backup |
| `postmark-media-sweep.service` | 10 and idle IO, 900 s | none found: it claims each due row with one statement (`src/media-sweep.mjs:345-348`) | | nobody |
| `postmark-office-dev.service` | none, a daemon | the **dev** tree's `town.lock` | as the Office does, on dev | dev's own callers. Which store it writes was not read here. Its unit file is only on the box; it moves at its next restart, which the nightly freshen does |
| `postmark-dev-freshen.service` | none, none | the **dev** tree's `town.lock`, exclusive, `flock -x -w 120` (`deploy/postmark-dev-freshen.sh:74`) | the whole run | the dev office only |
| `postmark-tmp-janitor.service` | none, none | none (`deploy/postmark-tmp-janitor.sh`) | | nobody |

### Step 2: three units that hold locks residents wait on

On prod these run the store path: Wright's read of the box on 10 December found a `source-store.conf` drop-in on all three.

| Unit | `Nice`, own limit | What it locks | For how long, by the code's own account | Who waits |
|---|---|---|---|---|
| `postmark-settlement.service` | none, no limit: it can't time out, only be late | **(a)** `town.lock`, exclusive, `flock -w 30`, for the town's return (`deploy/settlement-auto.sh:1114-1118` → `src/world-settlement.mjs:557-575` → `src/town-return.mjs:162` → `src/town-lock.mjs:51-56`), with a per-mark advisory lock that stake doors take too (`src/town-return-exec.mjs:37-39,64`) | all of `town-return-exec.mjs`: it freshens the clone, appends a signed ledger line, commits and lands it, and reads the ledger again. Only on a crossing that takes away a mark carrying town stamps | every resident's write, the ferry and the keeping tick |
| | | **(b)** `town.lock`, shared, 10 s wait (`src/town-return.mjs:117-129`) | while it imports the town's tool and folds the ledger; bounded at 60 s, let go at 90 (`src/town-lock.mjs:159,173-175`). Same crossings as (a) | every exclusive taker: the ferry, the keeping tick, a stake, a walk |
| | | **(c)** `town.lock`, exclusive, `flock -w 120`, for the witness publish (`world2/tools/witness-settlement.mjs:166-172`) | a fetch, a build and a push of the witness record. On **every** decided crossing, refusals included (`settlement-auto.sh:332-349`) | as (a) |
| | | **(d)** one Postgres transaction, with row locks on the marks it retires (`world2/tools/retire-unpublished.mjs:252-263`) | across its round trips | a door writing one of those marks |
| | | **(e)** `git fetch` in the Office's town clone with no lock at all (`settlement-auto.sh:454`) | | nobody waits; it can collide with a write there. So today |
| `postmark-settlement-by-hand.service` | none, none | the same script: all of the above | | the same |
| `postmark-settlement-shadow.service` | 19 by a drop-in made on the box, none | (b) only: the shared read through `fold-input-cli` (`deploy/settlement-shadow.sh:121-123`). It never passes `--town-returns` | as (b) | as (b). Parked since 8 December |

None of these holds has been measured. § Step 2 says what to read before these three go in.

## Which units are out, and why

| Unit | Why it is not fenced |
|---|---|
| `postmark-office.service` | it answers residents |
| Postgres | every read and write a resident makes waits on it |
| nginx | the front door |
| `postmark-site-sentinel.service` | the alarm. A late sentinel is a late page |
| `postmark-earpiece.service` | wakes residents during an event, every minute |
| `postmark-stripe-watch`, `postmark-paypal-watch`, `postmark-usdc-watch` | money that has arrived must be noticed promptly, and the first two write under the town lock |
| `postmark-ferry.service`, `postmark-crossing-save.service` | they work while holding the town lock |
| `postmark-office-keep.service` and its by-hand twin | the same |
| `postmark-world2-clearing.service` | it holds the candle's lock for its whole transaction, and every claim door waits on that lock (`world2/tools/candle-lock.mjs`) |
| `postmark-town-index.service` | its run lock is the ferry's too. The ferry runs the same script at each crossing (`deploy/ferry-crossing.sh`, `deploy/town-index-ingest.sh`), and a slowed run still going makes the crossing wait up to 300 s and then skip its store mint. Crossings come first. It keeps its `Nice=10`, which goes on counting in the built shape |
| `postmark-town-seal@`, `postmark-town-tool@`, `postmark-town-verify-snapshot@` | sandboxes the ferry and the Office start for their own work, some of it under the town lock |

`postmark-world2-marks-ingest.service` has no drop-in because the week 50 train deletes the unit.

**Left where they are, because nobody has ruled on them:**

- `postmark-harbor-watch.service`: a small watcher with no lock. A candidate for step 1.
- **The hourly reports and the daily traffic archive** run from cron, inside `cron.service`. They can't be fenced by themselves without rewriting them. A `Slice=` drop-in on `cron.service` would fence all of cron, it needs a restart of cron, and it can't be tried on the Testing site, where cron is the whole machine's.
- **Three timers on the box that `main` doesn't hold** (Wright's read of 10 December): the loop-lag keeper and the planned restart, which arrive with the week 50 train, and a third that isn't Postmark's.

**Adding a unit later.** Read what it locks first, down to the scripts and tools it runs. No lock anyone waits on: one more step 1 drop-in, a row in the table above, and its name in the test's list. A lock residents or a crossing wait on: it stays out, or it is a step 2 question.

**The roll-call.** The pick asked for "their roll-call rows", and that comes to none: the manifest rows timers and enabled services, and neither a slice nor a drop-in is one (the site refresh's and the dev office's drop-ins have no row either). The box's discovery asks systemd for `postmark*`, which matches `postmarkfence.slice`, but it keeps only timers and enabled services (`tools/box-rollcall.mjs`, `parseDiscovery`), so the slice raises no alarm. The test runs that reader.

**Nothing alarms if the fence comes off.** The board has no row for it, so a fenced unit that later loses its drop-in runs unfenced and nothing says so. No probe for that is built. The read is one line:

```sh
for f in /srv/postmark-office/deploy/postmark-*.service-dropin-core-fence*.conf; do u=$(basename "$f" | sed 's/-dropin-core-fence.*//'); echo "$u $(systemctl show -p Slice --value "$u")"; done
```

## Step 1: installing it (for the operator; not run by this lane)

Nothing is restarted. `daemon-reload` is not a restart: each fenced oneshot moves at its next start, and the dev office at its next restart. The loop below matches the nine step 1 files and cannot match a step 2 file.

```sh
# 0. Before: the reading that decides the weight, then what is there
journalctl -u postmark-site-refresh.service --since -2d | grep Consumed       # a busy evening's run: its CPU time against § The number's table. Take this FIRST
cat /sys/fs/cgroup/cgroup.subtree_control /sys/fs/cgroup/system.slice/cgroup.subtree_control
grep -lsE '^(Slice|CPUWeight|CPUQuota|AllowedCPUs)=' /etc/systemd/system/postmark-*.d/*.conf      # expect nothing
systemctl show system.slice -p MemoryMax -p MemoryHigh -p TasksMax -p CPUQuotaPerSecUSec -p AllowedCPUs -p IOWeight   # anything set here stops applying to a unit that leaves system.slice

# 1. The slice FIRST, then a drop-in per step 1 unit, from the deployed release
cd /srv/postmark-office
sudo install -m 0644 deploy/postmarkfence.slice /etc/systemd/system/postmarkfence.slice
for f in deploy/postmark-*.service-dropin-core-fence.conf; do
  u=$(basename "$f" -dropin-core-fence.conf)
  sudo install -D -m 0644 "$f" "/etc/systemd/system/$u.d/core-fence.conf"
done
sudo systemctl daemon-reload

# 2. Read it back
systemctl show -p Slice postmark-site-refresh.service postmark-world2-law-ingest.service                       # Slice=postmarkfence.slice
systemctl show -p Slice postmark-office.service postmark-settlement.service postmark-town-index.service        # Slice=system.slice
# after the first fenced unit has started:
cat /sys/fs/cgroup/postmarkfence.slice/cpu.weight                  # 10
cat /sys/fs/cgroup/system.slice/cpu.weight                         # 100
cat /sys/fs/cgroup/system.slice/cgroup.subtree_control             # the same as step 0's: the fence added nothing here
systemd-cgls /postmarkfence.slice                                  # the fenced units that are running, and no others
sh /srv/postmark-office/deploy/box-rollcall.sh                     # no new alarm, and no row for the slice
```

The slice needs no `enable`: systemd starts it with the first unit that names it.

**The slice file goes in first, and the order matters.** If the drop-ins are installed and the slice file is not, systemd makes the slice up with the default weight, 100. That is not "no fence". With CPU control on at the root the fenced jobs are then a block equal to `system.slice`, entitled to half the box, which is more than they get today in any crowd. If a drop-in is missing, that one unit runs unfenced, as today.

## Step 2: the three lock holders

**Not with step 1.** Install these only when both hold:

1. Step 1 has run a week clean (§ What to watch).
2. Somebody has read how long the holds in the step 2 table take today, and judged them short enough.

**What to read first, and where.**

- **Residents waiting on the lock during a settlement.** The Office's journal has a line for each of its own locked writes, `[town-lock] <exec> total=<ms>` (`src/town-lock.mjs`). `total` includes the wait for the lock. Read those lines for the minutes each settlement runs: a jump there is residents waiting behind it today, before any fence. A write answered `503`, "the office pen is busy", is one that waited the whole 30 s.
- **The witness publish, hold (c).** The settlement's own journal (`journalctl -u postmark-settlement.service`) has the publisher's line, `[witness] witness: published #<n> at <sha>`, written when the publish returns. The gap between the journal line before it and that line is an upper bound on the hold.
- **The town's return, holds (a) and (b).** These happen in the settlement's fold step, between its `docket:` line and its `store:` line in the same journal; that gap is an upper bound, and a loose one, because the step also reads the store. The exact figure exists and is thrown away: the fold step writes `[town-lock] town-return-exec.mjs total=<ms>` to a file the script shows only when the step fails (`settlement-auto.sh:1118-1121`). It is not in the Office's journal, because the settlement runs that exec itself. Printing that file on a good run is one line in the script, and it is the reading to have before step 2. It is not changed here.
- **How often (a) and (b) happen.** `git -C /srv/postmark-office/town-clone log --oneline --grep='^town return:'` lists the crossings that wrote a return.
- **The retire, hold (d).** Between the settlement's push and its `retired:` line.

**A rule of thumb, offered as a suggestion and not a fact.** At weight 10, with `system.slice` wanting every core, the whole fence has about a third of a core. A hold's CPU-bound part can then take about three times as long as it does with a core to itself when it is alone in the fence, about six times with one other fenced thread busy, and about eleven with three (at 25: about five with three). Its waits on the network and the store don't stretch. A resident waits 30 s for the lock. So a hold whose CPU-bound part is over two or three seconds today is a reason to leave that unit out of the fence.

**Also read before step 2:** the settlement must finish before the keeper's round (§ What to watch, 5), and its suite is the job the weight squeezes hardest.

```sh
cd /srv/postmark-office
for f in deploy/postmark-*.service-dropin-core-fence-step-2.conf; do
  u=$(basename "$f" -dropin-core-fence-step-2.conf)
  sudo install -D -m 0644 "$f" "/etc/systemd/system/$u.d/core-fence-step-2.conf"
done
sudo systemctl daemon-reload
systemctl show -p Slice postmark-settlement.service postmark-settlement-by-hand.service postmark-settlement-shadow.service   # Slice=postmarkfence.slice
```

One unit at a time is the same loop with one file named. The shadow's box-made `Nice=19` drop-in stays; this one sits beside it.

## Turning the weight, and taking it out

**There is no instant "as before".** No weight puts the fenced jobs back to sharing thread for thread.

**Turning the weight at once,** with no restart and nothing moved:

```sh
sudo systemctl set-property --runtime postmarkfence.slice CPUWeight=100
```

- At 100 the fence is a block equal to `system.slice`, entitled to half the box. Use it to let a starved job through (a backup that must finish). It is not today's sharing, and in a crowd it gives the fenced jobs far more than today.
- A lower number squeezes the fence harder, down to 1.
- **It shadows the file.** `set-property --runtime` writes a drop-in under `/run/systemd/system.control/` that outranks `postmarkfence.slice` until the next boot. After any use of it, changing the file and installing it again changes nothing. Clear it with `sudo systemctl revert postmarkfence.slice`, then read `cpu.weight` back. (From the manual's account of `revert`, which says it undoes `set-property`; it also says a unit file with no vendor copy, like this one, is left in place. Not run here: the read-back is the check. `systemctl cat postmarkfence.slice` lists any drop-in in force.)

**Taking it out.** This is the way back to today.

1. Remove each `core-fence.conf` and `core-fence-step-2.conf`, then `sudo systemctl daemon-reload`.
2. Each oneshot returns to `system.slice` at its next start. Restart the dev office to move it now.
3. When `systemd-cgls /postmarkfence.slice` shows the slice empty, stop it: `sudo systemctl stop postmarkfence.slice`. Stopping a slice stops every unit still inside it, so not before it is empty.
4. `sudo systemctl revert postmarkfence.slice`, remove `/etc/systemd/system/postmarkfence.slice`, and reload again.
5. Read `/sys/fs/cgroup/cgroup.subtree_control` against step 0's copy.

## What to watch

Two readings serve every row:

- **How long a run took, and how much CPU it used.** `journalctl -u <unit> --since -1d` has each run's start and end, and systemd's own `Consumed … CPU time` line. A run that took longer on the clock for the same CPU was waiting at the fence. A run that used more CPU had more work.
- **How long the fence waited.** `cat /sys/fs/cgroup/postmarkfence.slice/cpu.pressure`: the `some avg300` figure is the share of the last five minutes in which a fenced task was waiting for a core. Near zero means the fence didn't bite.

**In step 1's first week:**

1. **The site refresh's 45-minute limit.** On a busy evening a pass has taken 12 to 22 minutes and a run may take two (`DEPLOY.md` § Two site rebuilds per run). The script already refuses to start a pass that would end past 40 minutes, judging by how long the pass before it took (`deploy/site-refresh.sh:274-279,910-917`). So the kill needs one pass to overrun: a first pass that runs past 45 minutes by itself, or a later pass that runs much longer than the one before it. A crowd arriving mid-run with the fence on is exactly that case. Read `systemctl show postmark-site-refresh.service -p Result`: `timeout` is the limit. A run killed there writes no report and publishes nothing, the site keeps serving the last build, the next run tries again, and the sentinel reads STALE once the last report is 90 minutes old (the roll-call's row at 100). One timeout on a crowded evening is the fence doing its job. A pattern means raise the weight (§ The number).
2. **Any unit hitting its own limit** (the step 1 table). `systemctl list-units 'postmark-*' --state=failed`, then `-p Result` on each: `timeout`. The roll-call reads the same as ALARM-failed, and the sentinel's law pen probe goes stale at 45 minutes. A backup that didn't finish is the one that matters most.
3. **Whether residents are better off.** The roll-call's row "the office's thread", `worst_24h` in `/srv/postmark-office/telemetry/loop-lag-4380.json`, and `GET /api/ops/loop-lag`. Compare the same hours before and after. The fence is working when the minutes a site build runs stop standing out.
4. **What is not fenced should not get worse.** The town index's 15-minute beat (`at` in `/srv/world2-lab/state/town-index.json`; the roll-call's row goes stale at 45 minutes) and the settlement's finish.
5. **The settlement finishing before the keeper's round,** which follows it by 35 minutes. That figure is the newer source: the house's RUNNING.md, as the campaign reads it, has had the round 35 minutes after since 11 November. The settlement timer's own Description says 20 and may be stale. The unit has no limit, so it is never killed: it can only be late. Read the receipt's `at` in `/srv/postmark-harbor/settlement-auto.json` against `systemctl show postmark-settlement.timer -p LastTriggerUSec`. In step 1 this is the reading "before"; in step 2 it is the deadline the fence can break.
6. **The one side effect.** If step 0 showed no `cpu` at the root, a login session's work is now weighed as a block against `system.slice`: watch a deploy that lands in a crowd.

**In step 2's first week, also:** the Office's `[town-lock]` totals and "the office pen is busy" answers in the minutes of each settlement, against what was read before (§ Step 2).

## Trying it on the Testing site

**The Testing site already lives in a slice.** On the Beelink every Testing-site unit, with its Postgres and nginx, runs in `uat.slice`, held to four cores and 16 GB so its numbers mean something for prod. Its kit is `deploy/uat/` on `train/2026-w50`, not on `main`, and this branch writes nothing there. Three things follow.

- **The prod files must not be installed there as they are.** A top-level slice is outside `uat.slice` and outside its cap.
- **The fence goes inside the cap.** The same slice file, installed under the name `uat-postmarkfence.slice`, is a child of `uat.slice`, still under its cores and memory. Each drop-in names that slice and sorts **after** the kit's `uat.conf`, because for one setting the later file wins.
- **So the trial shows the child shape, not the built one.** Nested in `uat.slice`, the fence is a sibling of the Testing site's Office, Postgres and nginx, and CPU control comes on inside `uat.slice`: every unit there becomes its own group, and `Nice` stops counting between them. That is the right-hand column of § The two shapes. The trial proves the drop-ins, the weight and the watch list. It does not prove prod's topology.

The recipe writes each drop-in's two lines itself. It takes only the unit's name from this branch's files, never the slice's name, so it cannot leave a prod slice name behind.

```sh
# on the Testing site, as root; D holds this branch's deploy/ files. STEP 1:
install -m 0644 "$D/postmarkfence.slice" /etc/systemd/system/uat-postmarkfence.slice
for f in "$D"/postmark-*.service-dropin-core-fence.conf; do
  u=$(basename "$f" -dropin-core-fence.conf)
  [ -f "/etc/systemd/system/$u" ] || continue          # skips a masked unit and one that isn't installed
  install -d "/etc/systemd/system/$u.d"
  printf '[Service]\nSlice=uat-postmarkfence.slice\n' > "/etc/systemd/system/$u.d/zz-core-fence.conf"
done
systemctl daemon-reload

systemctl show -p Slice postmark-site-refresh.service postmark-world2-law-ingest.service          # uat-postmarkfence.slice
systemctl show -p Slice postmark-office.service postgresql@16-main.service nginx.service          # uat.slice
grep -ls '^Slice=postmarkfence' /etc/systemd/system/postmark-*.d/*.conf                            # expect nothing: no unit names the top-level slice
# while a fenced unit runs:
systemctl show -p ControlGroup postmark-site-refresh.service                       # /uat.slice/uat-postmarkfence.slice/postmark-site-refresh.service
cat /sys/fs/cgroup/uat.slice/cpuset.cpus.effective                                 # 12-15, the cap, which the nested slice is under
grep Cpus_allowed_list /proc/$(systemctl show -p MainPID --value postmark-site-refresh.service)/status   # 12-15: the fenced job itself
cat /sys/fs/cgroup/uat.slice/uat-postmarkfence.slice/cpu.weight                    # 10
```

The nested slice probably has no `cpuset.cpus.effective` file of its own, because nothing turns the cpuset controller on for `uat.slice`'s children: read `uat.slice`'s, and the process's own line.

```sh
# STEP 2 there, when § Step 2's reading has been done on that machine:
for f in "$D"/postmark-*.service-dropin-core-fence-step-2.conf; do
  u=$(basename "$f" -dropin-core-fence-step-2.conf)
  [ -f "/etc/systemd/system/$u" ] || continue
  install -d "/etc/systemd/system/$u.d"
  printf '[Service]\nSlice=uat-postmarkfence.slice\n' > "/etc/systemd/system/$u.d/zz-core-fence-step-2.conf"
done
systemctl daemon-reload
```

Of step 1's nine the Testing site runs two, the site refresh and the law ingest. Of step 2's three it runs the settlement and its by-hand twin. The rest are masked there, or not there at all. Rerunning the kit's `units.sh` rewrites `uat.conf` only and leaves these files alone. To take it out there: remove each `zz-core-fence*.conf`, reload, stop the slice when it is empty, and remove the slice file.

**What to try:** no fence, against the fence at 10. If the number is in question, at 25 too (`systemctl set-property --runtime uat-postmarkfence.slice CPUWeight=25`, and `revert` after).

**Take the "no fence" reading before the first install there.** Once the nested slice has run, CPU control may stay on inside `uat.slice` after the fence is taken out, and then "no fence" is no longer today's sharing. Read `/sys/fs/cgroup/uat.slice/cgroup.subtree_control` alongside every reading: with `cpu` in it, the units there are being scheduled as groups.

1. Load the Testing site's Office as a crowd would, start the site refresh, and read the Office's loop lag in each state.
2. Under the same load, read how long the site refresh took against its limit.
3. Take the two readings § The number asks for: the busy threads of a site build, and of the Office and Postgres under that load.
4. Take § Step 2's readings on a settlement there, before trying step 2.

**The fence at 100 is not "no fence",** there or on prod: at 100 the fenced jobs are still one block, weighed against its siblings. Compare against the fence taken out.

**How to read the trial against prod.** Against a busy Office and Postgres the nested fence is entitled to 1 part in 21, where prod's is entitled to an eleventh of the whole block. So a limit that holds on the Testing site has more room on prod, and the Office's relief there is larger than prod's will be. Whether that is close enough is Jetto's to judge. Mirroring the built shape exactly would mean moving every other Testing-site unit into a sub-slice of its own beside the fence, which is a change to the kit and is not written here.

One more caution: `uat.slice` yields to the meeps and its four cores aren't reserved (the kit's README § Open), so a reading taken while the meeps are busy is slower than prod would be.

## How this differs from the 23 November choice

On 23 November Jetto gave the settlement shadow `Nice=19`, in the record's words "deliberately without `CPUWeight` (it would change scheduling for every service)". That is right about the mechanism: a CPU weight on any unit in `system.slice`, or on a slice inside it, makes systemd turn CPU control on for every service there.

**The built shape keeps to that choice.** The weight is on a slice outside `system.slice`, so nothing inside it is re-grouped. What it adds that `Nice=19` could not:

- **One share for the class.** `Nice` weighs each thread alone, so a job with more threads takes more, and five niced jobs at once take five shares. One slice weighs the same however many of its jobs and threads run.
- **It reaches the jobs with no `Nice` at all,** such as the site refresh, without editing them.
- **One number, one file.**

What it gives up against `Nice`: a `Nice` share shrinks as the crowd grows, and the fence's does not (§ The number).

**The child shape is the one that would cross it.** It is laid out in § The two shapes so the choice can be made knowingly, not because it is recommended.

`Nice` remains the smaller tool. `Nice=` on the site refresh and the settlement would quiet the two heaviest jobs and change nothing else, at the price of no bound for the class. If the trial shows the fence costs more than it buys, that is the fallback.

## What is known, and what only a machine can say

Nothing here was run: there is no systemd where this was written.

**Known, from systemd's documented behaviour** (`systemd.slice`, `systemd.resource-control`, `systemd.unit`, `systemctl`) **and the kernel's cgroup v2 documentation.** The read-backs in the install steps confirm these; they are not open questions.

- **The placement.** A slice with no dash in its name is a child of the root. A fenced unit's `ControlGroup` reads `/postmarkfence.slice/<unit>`.
- **`Nice` still orders the fenced jobs against each other.** CPU control comes on inside a slice only when a unit in it carries a CPU setting, and no fenced unit does (the test holds that for `deploy/`).
- **A weight turned with `set-property` applies at once,** to jobs already running.
- **On the Testing site,** `zz-core-fence.conf` sorts after `uat.conf` and wins, and a slice nested in `uat.slice` cannot leave its cores or its memory.

**Only a machine can say.** For Jetto to read on the box, and on the Testing site where it applies:

1. **Whether CPU control is already on at the root.** `cat /sys/fs/cgroup/cgroup.subtree_control`. It often lists `cpu` once a user session exists. If it does, the built shape switches nothing on. If it doesn't, read it again with an ssh session open: it may come and go with logins today.
2. **Whether it is already on inside `system.slice`.** `cat /sys/fs/cgroup/system.slice/cgroup.subtree_control`. Wright found no Postmark unit with a CPU setting or a `Slice=` on 10 December, which says it should be off; a setting on some other service could still have turned it on. If it lists `cpu` today, the services there are already scheduled as groups, their `Nice` lines haven't been counting between units, and § The number's "today" column is wrong for this box.
3. **That `system.slice` is left alone:** its `cgroup.subtree_control` reads the same after the install as before, and `cpu.weight` reads 10 in the fence and 100 in `system.slice` and `user.slice`.
4. **Whether `system.slice` itself carries a resource setting** (step 0's `systemctl show system.slice`). One that does stops applying to a unit that leaves for the fence.
5. **No drop-in on the box sets `Slice=` or a CPU setting** on a fenced unit (step 0's `grep`). The test reads the drop-ins in `deploy/`; it cannot read the ones made on the box.
6. **The weight bites,** and how far the Testing site's child shape stands for prod (§ Trying it on the Testing site). That last is a judgment, and it is Jetto's.
7. **`revert` clears a turned weight,** and the file's number is back in `cpu.weight` after it.
8. **What removal leaves.** If `cpu` was not at the root before, whether systemd takes it back out once nothing asks for it.
9. **The two readings exist on this kernel and systemd:** the `cpu.pressure` file, and the `Consumed … CPU time` journal line.
10. **The roll-call is unmoved** after the install: no ALARM-unmanifested for the slice.
11. **How long step 2's holds take today** (§ Step 2), and how many threads a site build and a crowd keep busy (§ The number). Both decide things here, and neither has been measured.
