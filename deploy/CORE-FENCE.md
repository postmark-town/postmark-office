# The core fence (POS-1523, the Scale campaign, 2026-12-10)

**Proposed. Nothing here is installed.** These are files for Jetto to read and try on the Testing site. Installing them on the box is Darko's go. Darko's pick, as Wright relayed it to the campaign on 10 December: "Option 2, fence the cores: write it, do not run it."

**Why.** The box has four cores. The Office (one Node process that answers residents), Postgres and nginx share them at equal priority with every background job. Residents have been refused when a heavy job met a crowd.

**The files.** `deploy/postmarkfence.slice`, and one `deploy/<unit>-dropin-core-fence.conf` for each of twelve fenced units. `test/core-fence.test.mjs` holds their shape.

## What it does

- Each fenced unit starts inside one systemd slice, `postmarkfence.slice`, instead of in `system.slice`.
- The slice sits at the top, beside `system.slice`, which holds the Office, Postgres, nginx and every other service.
- The slice has `CPUWeight=25`. `system.slice` has the default, 100. When both want the same core, the kernel shares it by weight.
- The fenced jobs are weighed **together**, as one block, however many of them run at once.
- On a quiet box nothing changes: a fenced job runs at full speed on every core nobody else wants.

What the fence is entitled to when the cores are fully contended (arithmetic on four cores, not a measurement):

| `CPUWeight` | Against `system.slice`, however many of its services are busy | And a login session busy too (`user.slice`) |
|---|---|---|
| 10 | 1 part in 11, about 0.36 of a core | 1 in 21, about 0.19 |
| **25** | **1 in 5, 0.8 of a core** | **1 in 9, about 0.44** |
| 50 | 1 in 3, about 1.33 cores | 1 in 5, 0.8 |

25 leaves everything in `system.slice` four fifths of the cores and still leaves the fence a floor, because two fenced jobs have deadlines (the settlement and the site refresh, below). It is chosen, not measured. The first week's readings say which way to move it.

## What it doesn't do

- **It is not a cap.** No `CPUQuota`, no `AllowedCPUs`. It reserves no core.
- **It protects a block, not the Office by name.** The four fifths belong to `system.slice`. Inside it the Office still shares with Postgres, the ferry, the keeping tick and the hourly reports as it does today.
- **It doesn't reach Postgres.** Postgres is outside the fence, and so is the work Postgres does for a fenced job: a fenced ingest's queries and a fenced backup's dump run in Postgres's processes.
- **It doesn't reach the Office's work for a fenced job either.** The site refresh reads the Office several hundred times a pass (the campaign's map counts about 364), and the Office answers them as it answers anyone.
- **It doesn't order the fenced jobs against each other** beyond the `Nice` lines they already have. The settlement and the site refresh have none, so inside the fence they share thread for thread, as they do today.
- **It doesn't touch memory or disk,** and it changes no schedule.

## The two shapes

The same slice file can sit in two places, and the name decides which: systemd nests slices by the dashes in their names, and a weight only compares between siblings.

| | **Built: top-level,** `postmarkfence.slice` | **Not built: a child of `system.slice`,** `system-postmarkfence.slice` |
|---|---|---|
| The fence is weighed against | `system.slice` as one block (and `user.slice`) | each service in `system.slice`, one by one |
| The Office, Postgres and nginx, among themselves | as today: thread for thread | by unit: each becomes a group at 100, so an Office with four busy threads and a Postgres with ten busy backends split a core evenly |
| The niced small jobs left out (the earpiece and the clearing at 5, the town index at 10) | as today: their `Nice` goes on counting against the Office | `Nice` stops counting between units: each becomes a group at 100 beside the Office |
| The lock holders left out (the ferry, the keeping tick) | as today | each a group at 100 beside the Office |
| The niced jobs inside the fence | `Nice` orders them against each other; against everything else the fence's weight speaks for them | the same |
| The fence's share at 25, contended | a fifth, however many services are busy | a fifth against the Office alone, a ninth against the Office and Postgres, less with each further busy unit |
| What must be switched on | CPU control at the root (often on already: § Not verified, 1) | that, and CPU control inside `system.slice`: per-unit scheduling for every service |
| What the Testing site can mirror | not exactly (§ Trying it on the Testing site) | exactly |

**The top-level shape is built,** because the pick is to fence the background work and change nothing else. The child shape re-groups every service on the box to quiet a few. That is the change the 23 November record says was avoided on purpose (§ How this differs).

**Switching to the other shape** is a rename: `postmarkfence.slice` becomes `system-postmarkfence.slice`, and the `Slice=` line in each drop-in follows. The test's rule for the name changes with it.

**What the built shape changes besides the fence:**

1. **If CPU control is not already on at the root,** installing turns it on there, and `system.slice` and `user.slice` are then weighed against each other as blocks too. An ssh session's work (a deploy's install, an operator's command) runs in `user.slice`. If it is already on, the fence switches nothing on.
2. **A niced job alone in the fence can take more than its `Nice=10` allows today,** up to the fence's share. The fence quiets the heavy jobs that have no `Nice` at all, and bounds the whole class. It is not stricter than `Nice` on a small job.

## Which units are in

Each gets a drop-in with one setting, `Slice=`. Its own unit file is not edited, and its `Nice` and IO lines stay as they are.

| Unit | `Nice` today | Its own limit | Note |
|---|---|---|---|
| `postmark-settlement.service` | none | none: it can't time out, only be late | twice a day. Its last step publishes the witness record under the town lock (below) |
| `postmark-settlement-by-hand.service` | none | none | the same script, started by a person, so an operator's rerun yields under load too |
| `postmark-settlement-shadow.service` | 19, by a drop-in made on the box | none | parked since 8 December. The box's own drop-in stays; this one sits beside it |
| `postmark-site-refresh.service` | none | 45 minutes | the heaviest regular job |
| `postmark-world2-ingest.service` | 10 | 600 s | parked |
| `postmark-world2-law-ingest.service` | 10 | 600 s | the sentinel's law pen probe reads its state |
| `postmark-world2-notary.service` | 10 | 1800 s | |
| `postmark-world2-backup.service` | 15, idle IO | 3600 s | |
| `postmark-media-sweep.service` | 10, idle IO | 900 s | |
| `postmark-office-dev.service` | none | a daemon | its unit file is only on the box. It moves at its next restart, which the nightly freshen does |
| `postmark-dev-freshen.service` | none | none | holds the **dev** office's town lock, which only the dev office waits on |
| `postmark-tmp-janitor.service` | none | none | |

**The settlement and the town lock.** `deploy/settlement-auto.sh` holds no lock for its sweep ("No lock is held", its header). Its one hold is at the end: `witness_settlement` runs `world2/tools/witness-settlement.mjs --lock town.lock`, which publishes the crossing's witness record under `flock -w 120`. That one publish now runs inside the fence. It is short and it is non-fatal, but it is a lock hold by a fenced job: a small priority inversion that is left in, and nobody has measured how long the hold is. Read residents' lock waits in the minutes after a settlement (§ What to watch, 2).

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

**The rule behind the lock rows.** `town.lock` is one file lock, and a resident's write waits up to 30 s for it. Slowing a lock holder when the cores are short makes it hold the lock longer exactly when residents are queuing: a priority inversion. The candle's lock is the same shape in the store, and the town index's run lock is the same shape for a crossing. A unit that works while holding one of them stays out of the fence.

`postmark-world2-marks-ingest.service` has no drop-in because the week 50 train deletes the unit.

**Left where they are, because nobody has ruled on them:**

- `postmark-harbor-watch.service`: a small watcher with no lock. A candidate for the fence.
- **The hourly reports and the daily traffic archive** run from cron, inside `cron.service`. They can't be fenced by themselves without rewriting them. A `Slice=` drop-in on `cron.service` would fence all of cron, it needs a restart of cron, and it can't be tried on the Testing site, where cron is the whole machine's.
- **Three timers on the box that `main` doesn't hold** (Wright's read of 10 December): the loop-lag keeper and the planned restart, which arrive with the week 50 train, and a third that isn't Postmark's.

**Adding a unit later.** Decide in or out when it is written. In: one more drop-in, and its name in the test's list. If it works while holding a lock that residents or a crossing wait on, it stays out.

## Installing it (for the operator; not run by this lane)

Nothing is restarted. `daemon-reload` is not a restart: each fenced oneshot moves at its next start, and the dev office at its next restart.

```sh
# 0. Before: write down what is there (§ Not verified, 1 and 2)
cat /sys/fs/cgroup/cgroup.subtree_control /sys/fs/cgroup/system.slice/cgroup.subtree_control
grep -ls '^Slice=' /etc/systemd/system/postmark-*.d/*.conf      # expect nothing

# 1. The slice, then a drop-in per fenced unit, from the deployed release
cd /srv/postmark-office
sudo install -m 0644 deploy/postmarkfence.slice /etc/systemd/system/postmarkfence.slice
for f in deploy/postmark-*.service-dropin-core-fence.conf; do
  u=$(basename "$f" -dropin-core-fence.conf)
  sudo install -D -m 0644 "$f" "/etc/systemd/system/$u.d/core-fence.conf"
done
sudo systemctl daemon-reload

# 2. Read it back
systemctl show -p Slice postmark-site-refresh.service postmark-settlement.service                              # Slice=postmarkfence.slice
systemctl show -p Slice postmark-office.service postmark-ferry.service postmark-town-index.service              # Slice=system.slice
# after the first fenced unit has started:
cat /sys/fs/cgroup/postmarkfence.slice/cpu.weight                  # 25
cat /sys/fs/cgroup/system.slice/cpu.weight                         # 100
cat /sys/fs/cgroup/system.slice/cgroup.subtree_control             # the same as step 0's: the fence added nothing here
systemd-cgls /postmarkfence.slice                                  # the fenced units that are running, and no others
sh /srv/postmark-office/deploy/box-rollcall.sh                     # no new alarm, and no row for the slice
```

The slice needs no `enable`: systemd starts it with the first unit that names it. If the drop-ins are installed and the slice file is not, the units still run, in a slice with the default weight, so the fence does nothing. If a drop-in is missing, that one unit runs unfenced.

**The roll-call.** There is no row for the fence and none is needed. The manifest rows timers and enabled services; the site refresh's and the dev office's drop-ins have no row either. The box's discovery asks systemd for `postmark*`, which matches `postmarkfence.slice`, but it keeps only timers and enabled services (`tools/box-rollcall.mjs`, `parseDiscovery`), so the slice raises no alarm. The test holds that. Nothing on the board says whether the fence is on: step 2 does.

## Turning it off

**At once, with no restart and nothing moved.** The fence then weighs what `system.slice` weighs:

```sh
sudo systemctl set-property --runtime postmarkfence.slice CPUWeight=100
```

It lasts until the next boot. `CPUWeight=25` in the same command puts it back.

**Taking it out.** Remove each `core-fence.conf`, then `sudo systemctl daemon-reload`. Each oneshot returns to `system.slice` at its next start; restart the dev office to move it now. When `systemd-cgls /postmarkfence.slice` shows it empty, remove the slice file and reload again. Then read `/sys/fs/cgroup/cgroup.subtree_control` against step 0's copy (§ Not verified, 8).

## What to watch in the first week

Two readings serve every row:

- **How long a run took, and how much CPU it used.** `journalctl -u <unit> --since -1d` has each run's start and end, and systemd's own `Consumed … CPU time` line. A run that took longer on the clock for the same CPU was waiting at the fence. A run that used more CPU had more work.
- **How long the fence waited.** `cat /sys/fs/cgroup/postmarkfence.slice/cpu.pressure`: the `some avg300` figure is the share of the last five minutes in which a fenced task was waiting for a core. Near zero means the fence didn't bite.

1. **The site refresh's 45-minute limit.** On a busy evening a pass has taken 12 to 22 minutes and a run may take two (`DEPLOY.md` § Two site rebuilds per run), so it had little room before the fence. Read `systemctl show postmark-site-refresh.service -p Result`: `timeout` is the limit. A run killed there publishes nothing, the site keeps serving the last build, the next run tries again, and the sentinel reads the missing report as stale (the roll-call's row goes stale at 100 minutes). One timeout on a crowded evening is the fence doing its job. A pattern means raise the weight.
2. **The settlement finishing before the keeper's round,** which follows it by 35 minutes. That figure is the newer source: the house's RUNNING.md, as the campaign reads it, has had the round 35 minutes after since 11 November. The settlement timer's own Description says 20 and may be stale. The unit has no limit, so it is never killed: it can only be late. Read the receipt's `at` in `/srv/postmark-harbor/settlement-auto.json` against `systemctl show postmark-settlement.timer -p LastTriggerUSec`. Late means the keeper reads an unfinished receipt. Also look at the minutes after each settlement for a resident's write answered `503`, "the office pen is busy": there, that is the witness publish holding the town lock from inside the fence.
3. **Any unit hitting its own limit** (the table above). `systemctl list-units 'postmark-*' --state=failed`, then `-p Result` on each: `timeout`. The roll-call reads the same as ALARM-failed, and the sentinel's law pen probe goes stale at 45 minutes.
4. **Whether residents are better off.** The roll-call's row "the office's thread", `worst_24h` in `/srv/postmark-office/telemetry/loop-lag-4380.json`, and `GET /api/ops/loop-lag`. Compare the same hours before and after. The fence is working when the minutes a fenced job runs stop standing out.
5. **The town index's 15-minute beat should not move,** because it is not fenced (`at` in `/srv/world2-lab/state/town-index.json`; the roll-call's row goes stale at 45 minutes). If it does, something other than the fence moved it.
6. **The one side effect.** If step 0 showed no `cpu` at the root, a login session's work is now weighed as a block against `system.slice`: watch a deploy that lands in a crowd.

**Moving the number.** Residents still slowed while a fenced job runs: lower it. A deadline missed while the fence's `cpu.pressure` is high: raise it. Change the file in the repo and install it again, so the repo and the box agree.

## Trying it on the Testing site

**The Testing site already lives in a slice.** On the Beelink every Testing-site unit, with its Postgres and nginx, runs in `uat.slice`, held to four cores and 16 GB so its numbers mean something for prod. Its kit is `deploy/uat/` on `train/2026-w50`, not on `main`, and this branch writes nothing there. Three things follow.

- **The prod files must not be installed there as they are.** A top-level slice is outside `uat.slice` and outside its cap. (By luck of the alphabet a prod drop-in wouldn't take effect: `core-fence.conf` sorts before the kit's `uat.conf`, and for one setting the later file wins. Don't lean on that.)
- **The fence goes inside the cap.** The same slice file, installed under the name `uat-postmarkfence.slice`, is a child of `uat.slice`, still under its cores and memory. Each drop-in names that slice and sorts **after** `uat.conf`.
- **So the trial shows the child shape, not the built one.** Nested in `uat.slice`, the fence is a sibling of the Testing site's Office, Postgres and nginx, and CPU control comes on inside `uat.slice`: every unit there becomes its own group, and `Nice` stops counting between them. That is the right-hand column of § The two shapes. The trial proves the drop-ins, the weight and the watch list. It does not prove prod's topology.

```sh
# on the Testing site, as root; D holds this branch's deploy/ files
install -m 0644 "$D/postmarkfence.slice" /etc/systemd/system/uat-postmarkfence.slice
for f in "$D"/postmark-*.service-dropin-core-fence.conf; do
  u=$(basename "$f" -dropin-core-fence.conf)
  [ -f "/etc/systemd/system/$u" ] || continue          # skips a masked unit and one that isn't installed
  install -d "/etc/systemd/system/$u.d"
  sed 's/^Slice=postmarkfence\.slice$/Slice=uat-postmarkfence.slice/' "$f" > "/etc/systemd/system/$u.d/zz-core-fence.conf"
done
systemctl daemon-reload

systemctl show -p Slice postmark-site-refresh.service postmark-settlement.service                 # uat-postmarkfence.slice
systemctl show -p Slice postmark-office.service postgresql@16-main.service nginx.service          # uat.slice
# while a fenced unit runs:
systemctl show -p ControlGroup postmark-site-refresh.service                       # /uat.slice/uat-postmarkfence.slice/postmark-site-refresh.service
cat /sys/fs/cgroup/uat.slice/uat-postmarkfence.slice/cpuset.cpus.effective         # 12-15: still inside the cap
cat /sys/fs/cgroup/uat.slice/uat-postmarkfence.slice/cpu.weight                    # 25
```

Of the fenced units the Testing site runs the settlement and its by-hand twin, the site refresh and the law ingest. The rest are masked there, or not there at all. Rerunning the kit's `units.sh` rewrites `uat.conf` only and leaves `zz-core-fence.conf` alone. To take it out there: remove each `zz-core-fence.conf` and the slice file, and reload.

**What to try, in three states:** no fence; the fence at weight 100; the fence at 25. The off switch moves between the last two with no restart (name `uat-postmarkfence.slice` in it). The gap between the first two is the child shape's regrouping at work, which prod's built shape will not have.

1. Load the Testing site's Office as a crowd would, start the site refresh, and read the Office's loop lag in each state.
2. Under the same load, run a settlement and a site refresh and read how long each took against its deadline.
3. Read § Not verified on that machine, as far as it applies there.

**How to read the trial against prod.** Against a busy Office and Postgres the nested fence is entitled to a ninth, where prod's is entitled to a fifth of the whole block. So a deadline that holds on the Testing site has more room on prod, and the Office's relief there is larger than prod's will be. Whether that is close enough is Jetto's to judge. Mirroring the built shape exactly would mean moving every other Testing-site unit into a sub-slice of its own beside the fence, which is a change to the kit and is not written here.

One more caution: `uat.slice` yields to the meeps and its four cores aren't reserved (the kit's README § Open), so a reading taken while the meeps are busy is slower than prod would be.

## How this differs from the 23 November choice

On 23 November Jetto gave the settlement shadow `Nice=19`, in the record's words "deliberately without `CPUWeight` (it would change scheduling for every service)". That is right about the mechanism: a CPU weight on any unit in `system.slice`, or on a slice inside it, makes systemd turn CPU control on for every service there.

**The built shape keeps to that choice.** The weight is on a slice outside `system.slice`, so nothing inside it is re-grouped. What it adds that `Nice=19` could not:

- **One share for the class.** `Nice` weighs each thread alone, so a job with more threads takes more, and five niced jobs at once take five shares. One slice at 25 weighs 25 however many of its jobs and threads run.
- **It reaches the jobs with no `Nice` at all,** the settlement and the site refresh, without editing them.
- **One number, one file, one off switch.**

**The child shape is the one that would cross it.** It is laid out in § The two shapes so the choice can be made knowingly, not because it is recommended.

`Nice` remains the smaller tool. `Nice=` on the settlement and the site refresh would quiet the two heaviest jobs and change nothing else, at the price of no bound for the class. If the trial shows the fence costs more than it buys, that is the fallback.

## Not verified without a machine

Everything above about systemd is from its documented behaviour (`systemd.slice`, `systemd.resource-control`, `systemd.unit`) and the kernel's cgroup v2 documentation. None of it was run: there is no systemd where this was written. For Jetto to check on the box, and on the Testing site where it applies:

1. **Whether CPU control is already on at the root.** `cat /sys/fs/cgroup/cgroup.subtree_control`. It often lists `cpu` once a user session exists. If it does, the built shape switches nothing on. If it doesn't, read it again with an ssh session open: it may come and go with logins today.
2. **Whether it is already on inside `system.slice`.** `cat /sys/fs/cgroup/system.slice/cgroup.subtree_control`. Wright found no Postmark unit with a CPU setting or a `Slice=` on 10 December, which says it should be off; a setting on some other service could still have turned it on. If it lists `cpu` today, the services there are already scheduled as groups, their `Nice` lines haven't been counting between units, and the two shapes differ less than the table says.
3. **The placement.** `systemctl show -p ControlGroup` on a fenced unit while it runs reads `/postmarkfence.slice/<unit>`, and `systemd-cgls` shows the slice beside `system.slice` and `user.slice`.
4. **The weights, and that `system.slice` is left alone.** `cpu.weight` reads 25 in the fence and 100 in `system.slice` and `user.slice`, and `system.slice`'s `cgroup.subtree_control` reads the same after the install as before.
5. **`Nice` still orders the fenced jobs.** `cat /sys/fs/cgroup/postmarkfence.slice/cgroup.subtree_control` doesn't list `cpu`.
6. **The weight bites.** The three-state trial above, which shows the child shape (§ Trying it on the Testing site). How far that stands for prod is a judgment, and it is Jetto's.
7. **The off switch is immediate.** After `set-property`, `cpu.weight` in the fence reads 100.
8. **What removal leaves.** If `cpu` was not at the root before, whether systemd takes it back out once nothing asks for it.
9. **The two readings exist on this kernel and systemd:** the `cpu.pressure` file, and the `Consumed … CPU time` journal line.
10. **No drop-in on the box sets `Slice=`** (step 0 of the install).
11. **The roll-call is unmoved** after the install: no ALARM-unmanifested for the slice.
12. **On the Testing site,** `zz-core-fence.conf` wins over `uat.conf`, and the nested slice stays under the cap (`cpuset.cpus.effective`, and `uat.slice`'s memory).

Also not measured: how long the settlement's witness publish holds the town lock, and what the Office and Postgres use when a crowd is in. Both bear on the number.
