# The core fence (POS-1523, the Scale campaign, 2026-12-10)

**Proposed. Nothing here is installed.** These are files for Jetto to read and try on the Testing site. Installing them on the box is Darko's go. Darko's pick, as Wright relayed it to the campaign on 10 December: "Option 2, fence the cores: write it, do not run it."

**Why.** The box has four cores. The Office (one Node process that answers residents), Postgres and nginx share them at equal priority with every background job. Residents have been refused when a heavy job met a crowd.

**The files.** `deploy/system-postmarkfence.slice`, and one `deploy/<unit>-dropin-core-fence.conf` for each fenced unit. `test/core-fence.test.mjs` holds their shape.

## What it does

- Each fenced unit starts inside one systemd slice, `system-postmarkfence.slice`, instead of directly in `system.slice`.
- The slice has `CPUWeight=25`. Every other unit has the default, 100. When two of them want the same core, the kernel shares it by weight.
- The fenced jobs are weighed **together**, as one unit beside the Office, however many of them run at once.
- On a quiet box nothing changes: a fenced job runs at full speed on every core nobody else wants.

What the fence is entitled to when the cores are fully contended (arithmetic on four cores, not a measurement):

| `CPUWeight` | Against the Office alone | Against the Office and Postgres |
|---|---|---|
| 10 | 1 part in 11, about 0.36 of a core | 1 in 21, about 0.19 |
| **25** | **1 in 5, 0.8 of a core** | **1 in 9, about 0.44** |
| 50 | 1 in 3, about 1.33 cores | 1 in 5, 0.8 |

25 leaves residents' work at least four fifths of the cores and still leaves the fence a floor, because two fenced jobs have deadlines (the settlement and the site refresh, below). It is chosen, not measured. The first week's readings say which way to move it.

## What it doesn't do

- **It is not a cap.** No `CPUQuota`, no `AllowedCPUs`. It reserves no core.
- **It doesn't reach Postgres.** Postgres is outside the fence, and so is the work Postgres does for a fenced job: a fenced ingest's queries and a fenced backup's dump run in Postgres's processes at Postgres's weight.
- **It doesn't reach the Office's work for a fenced job either.** The site refresh reads the Office several hundred times a pass (the campaign's map counts about 364), and the Office answers at its own weight.
- **It doesn't quiet the jobs it leaves out.** The ferry, the keeping tick and the clearing still run at the Office's own weight.
- **It doesn't order the fenced jobs against each other** beyond the `Nice` lines they already have. The settlement and the site refresh have none, so inside the fence they share thread for thread, as they do today.
- **It doesn't touch memory or disk,** and it changes no schedule.

## What else changes when it is installed

Say this plainly to whoever gives the go. For systemd to honour a weight on one child of `system.slice`, it turns the kernel's CPU control on for **all** of `system.slice`'s children. From the first start of a fenced unit:

1. **Every service in `system.slice` is scheduled as its own group,** at weight 100 unless it says otherwise. Today, if CPU control is off there (§ Not verified, 1), all their threads are weighed one against another, whatever unit they belong to.
2. **The Office, Postgres and nginx share a contended core by unit, not by thread count.** An Office with four busy threads and a Postgres with ten busy backends split it evenly, where today the ten would get more.
3. **`Nice=` stops counting between units.** It still orders threads inside one unit. It still orders the fenced jobs against each other, because CPU control isn't turned on inside the fence (the backup at 15 gives way to the town index at 10, which gives way to the settlement at 0). But the earpiece and the clearing, both `Nice=5` and both outside the fence, no longer give way to the Office: each becomes a unit at 100 beside it. Both are short.
4. **A niced job alone in the fence can take more against a busy Office than its `Nice=10` allows today,** up to the fence's share. The fence quiets the heavy jobs that have no `Nice` at all, and bounds the whole class. It is not stricter than `Nice` on a small job.
5. **`system.slice` and `user.slice` are weighed as groups too,** if they aren't already. An ssh session's work (a deploy's install, an operator's command) runs in `user.slice`.

## Which units are in

Each gets a drop-in with one setting, `Slice=`. Its own unit file is not edited, and its `Nice` and IO lines stay as they are.

| Unit | `Nice` today | Its own limit | Note |
|---|---|---|---|
| `postmark-settlement.service` | none | none: it can't time out, only be late | twice a day. Its last step publishes the witness record under the town lock (below) |
| `postmark-settlement-by-hand.service` | none | none | the same script, started by a person, so an operator's rerun yields under load too |
| `postmark-settlement-shadow.service` | 19, by a drop-in made on the box | none | parked since 8 December. The box's own drop-in stays; this one sits beside it |
| `postmark-site-refresh.service` | none | 45 minutes | the heaviest regular job |
| `postmark-town-index.service` | 10 | 600 s | every 15 minutes. Residents read the town through its tables |
| `postmark-world2-ingest.service` | 10 | 600 s | parked |
| `postmark-world2-law-ingest.service` | 10 | 600 s | the sentinel's law pen probe reads its state |
| `postmark-world2-marks-ingest.service` | 10 | 900 s | deleted on the week 50 train: drop this file when the train takes it |
| `postmark-world2-notary.service` | 10 | 1800 s | |
| `postmark-world2-backup.service` | 15, idle IO | 3600 s | |
| `postmark-media-sweep.service` | 10, idle IO | 900 s | |
| `postmark-office-dev.service` | none | a daemon | its unit file is only on the box. It moves at its next restart, which the nightly freshen does |
| `postmark-dev-freshen.service` | none | none | holds the **dev** office's town lock, which only the dev office waits on |
| `postmark-tmp-janitor.service` | none | none | |

**The settlement and the town lock.** `deploy/settlement-auto.sh` holds no lock for its sweep ("No lock is held", its header). Its one hold is at the end: `witness_settlement` runs `world2/tools/witness-settlement.mjs --lock town.lock`, which publishes the crossing's witness record under `flock -w 120`. That one publish now runs inside the fence. It is short and it is non-fatal, but it is a lock hold by a fenced job, so read residents' lock waits in the minutes after a settlement (§ What to watch, 2).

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
| `postmark-town-seal@`, `postmark-town-tool@`, `postmark-town-verify-snapshot@` | sandboxes the ferry and the Office start for their own work, some of it under the town lock |

**The rule behind the lock rows.** `town.lock` is one file lock, and a resident's write waits up to 30 s for it. Slowing a lock holder when the cores are short makes it hold the lock longer exactly when residents are queuing: a priority inversion. The candle's lock is the same shape in the store. A unit that works while holding either stays out of the fence.

**Left where they are, because nobody has ruled on them:**

- `postmark-harbor-watch.service`: a small watcher with no lock. A candidate for the fence.
- **The hourly reports and the daily traffic archive** run from cron, inside `cron.service`. They can't be fenced by themselves without rewriting them. A `Slice=` drop-in on `cron.service` would fence all of cron, it needs a restart of cron, and it can't be tried on the Testing site, where cron is the whole machine's. Once the fence is on, `cron.service` is one unit at 100, like any other.
- **Three timers on the box that `main` doesn't hold** (Wright's read of 10 December): the loop-lag keeper and the planned restart, which arrive with the week 50 train, and a third that isn't Postmark's.

**Adding a unit later.** Decide in or out when it is written. In: one more drop-in, and its name in the test's list. If it works while holding the town lock or the candle's lock, it stays out.

## Installing it (for the operator; not run by this lane)

Nothing is restarted. `daemon-reload` is not a restart: each fenced oneshot moves at its next start, and the dev office at its next restart.

```sh
# 0. Before: write down what is there (§ Not verified, 1)
cat /sys/fs/cgroup/cgroup.subtree_control /sys/fs/cgroup/system.slice/cgroup.subtree_control
grep -ls '^Slice=' /etc/systemd/system/postmark-*.d/*.conf      # expect nothing

# 1. The slice, then a drop-in per fenced unit, from the deployed release
cd /srv/postmark-office
sudo install -m 0644 deploy/system-postmarkfence.slice /etc/systemd/system/system-postmarkfence.slice
for f in deploy/postmark-*.service-dropin-core-fence.conf; do
  u=$(basename "$f" -dropin-core-fence.conf)
  sudo install -D -m 0644 "$f" "/etc/systemd/system/$u.d/core-fence.conf"
done
sudo systemctl daemon-reload

# 2. Read it back
systemctl show -p Slice postmark-site-refresh.service postmark-settlement.service postmark-town-index.service   # Slice=system-postmarkfence.slice
systemctl show -p Slice postmark-office.service postmark-ferry.service postmark-office-keep.service             # Slice=system.slice
# after the first fenced unit has started:
cat /sys/fs/cgroup/system.slice/system-postmarkfence.slice/cpu.weight      # 25
cat /sys/fs/cgroup/system.slice/postmark-office.service/cpu.weight         # 100
systemd-cgls /system.slice/system-postmarkfence.slice                      # the fenced units that are running, and no others
```

The slice needs no `enable`: systemd starts it with the first unit that names it. If the drop-ins are installed and the slice file is not, the units still run, in a slice with the default weight, so the fence does nothing. If a drop-in is missing, that one unit runs unfenced.

## Turning it off

**At once, with no restart and nothing moved.** The fence then weighs what any unit weighs:

```sh
sudo systemctl set-property --runtime system-postmarkfence.slice CPUWeight=100
```

It lasts until the next boot. `CPUWeight=25` in the same command puts it back. The per-unit scheduling of § What else changes stays on.

**Taking it out.** Remove each `core-fence.conf`, then `sudo systemctl daemon-reload`. Each oneshot returns to `system.slice` at its next start; restart the dev office to move it now. When `systemd-cgls /system.slice/system-postmarkfence.slice` shows it empty, remove the slice file and reload again. Then read `/sys/fs/cgroup/system.slice/cgroup.subtree_control` against step 0's copy (§ Not verified, 7).

## What to watch in the first week

Two readings serve every row:

- **How long a run took, and how much CPU it used.** `journalctl -u <unit> --since -1d` has each run's start and end, and systemd's own `Consumed … CPU time` line. A run that took longer on the clock for the same CPU was waiting at the fence. A run that used more CPU had more work.
- **How long the fence waited.** `cat /sys/fs/cgroup/system.slice/system-postmarkfence.slice/cpu.pressure`: the `some avg300` figure is the share of the last five minutes in which a fenced task was waiting for a core. Near zero means the fence didn't bite.

1. **The site refresh's 45-minute limit.** On a busy evening a pass has taken 12 to 22 minutes and a run may take two (`DEPLOY.md` § Two site rebuilds per run), so it had little room before the fence. Read `systemctl show postmark-site-refresh.service -p Result`: `timeout` is the limit. A run killed there publishes nothing, the site keeps serving the last build, the next run tries again, and the sentinel reads the missing report as stale (the roll-call's row goes stale at 100 minutes). One timeout on a crowded evening is the fence doing its job. A pattern means raise the weight.
2. **The settlement finishing before the keeper's round,** which follows it by 35 minutes (the campaign's figure; the settlement timer's own Description puts the keeper's heartbeat 20 minutes after it, so check which is live). The unit has no limit, so it is never killed: it can only be late. Read the receipt's `at` in `/srv/postmark-harbor/settlement-auto.json` against `systemctl show postmark-settlement.timer -p LastTriggerUSec`. Late means the keeper reads an unfinished receipt. Also look at the minutes after each settlement for a resident's write answered `503`, "the office pen is busy": there, that is the witness publish holding the town lock from inside the fence.
3. **The town index's 15-minute beat.** Read `at` in `/srv/world2-lab/state/town-index.json` (the roll-call's row goes stale at 45 minutes, three beats). A slow run is a staler town for residents. The ferry runs the same script at each crossing and both take one run lock, so a fenced run still going when the ferry reaches its ingest makes the ferry wait, off the town lock, up to 300 s, and then skip the store mint for that crossing. The ferry's journal says so: "[town-index] another run held".
4. **Any unit hitting its own limit** (the table above). `systemctl list-units 'postmark-*' --state=failed`, then `-p Result` on each: `timeout`. The roll-call reads the same as ALARM-failed, and the sentinel's law pen probe goes stale at 45 minutes.
5. **Whether residents are better off.** The roll-call's row "the office's thread", `worst_24h` in `/srv/postmark-office/telemetry/loop-lag-4380.json`, and `GET /api/ops/loop-lag`. Compare the same hours before and after. The fence is working when the minutes a fenced job runs stop standing out.
6. **The side effects.** Store latency under load (the Office and Postgres now share by unit), and the earpiece and the clearing, which no longer yield.

**Moving the number.** Residents still slowed while a fenced job runs: lower it. A deadline missed while the fence's `cpu.pressure` is high: raise it. Change the file in the repo and install it again, so the repo and the box agree.

## Trying it on the Testing site

**The Testing site already lives in a slice.** On the Beelink every Testing-site unit, with its Postgres and nginx, runs in `uat.slice`, held to four cores and 16 GB so its numbers mean something for prod. Its kit is `deploy/uat/` on `train/2026-w50`, not on `main`, and this branch writes nothing there. Two things follow.

- **The prod drop-ins must not be installed there as they are.** `Slice=system-postmarkfence.slice` would take a unit out of `uat.slice` and out of its cap. (By luck of the alphabet it wouldn't: `core-fence.conf` sorts before the kit's `uat.conf`, and for one setting the later file wins. Don't lean on that.)
- **The fence goes inside the cap.** The same slice file, installed under the name `uat-postmarkfence.slice`, is a child of `uat.slice`: beside the Testing site's Office, Postgres and nginx, as on prod, and still under `uat.slice`'s cores and memory. Each drop-in names that slice and sorts **after** `uat.conf`.

```sh
# on the Testing site, as root; D holds this branch's deploy/ files
install -m 0644 "$D/system-postmarkfence.slice" /etc/systemd/system/uat-postmarkfence.slice
for f in "$D"/postmark-*.service-dropin-core-fence.conf; do
  u=$(basename "$f" -dropin-core-fence.conf)
  [ -f "/etc/systemd/system/$u" ] || continue          # skips a masked unit and one that isn't installed
  install -d "/etc/systemd/system/$u.d"
  sed 's/^Slice=system-postmarkfence\.slice$/Slice=uat-postmarkfence.slice/' "$f" > "/etc/systemd/system/$u.d/zz-core-fence.conf"
done
systemctl daemon-reload

systemctl show -p Slice postmark-site-refresh.service postmark-settlement.service postmark-town-index.service   # uat-postmarkfence.slice
systemctl show -p Slice postmark-office.service postgresql@16-main.service nginx.service                        # uat.slice
# while a fenced unit runs:
systemctl show -p ControlGroup postmark-site-refresh.service                       # /uat.slice/uat-postmarkfence.slice/postmark-site-refresh.service
cat /sys/fs/cgroup/uat.slice/uat-postmarkfence.slice/cpuset.cpus.effective         # 12-15: still inside the cap
cat /sys/fs/cgroup/uat.slice/uat-postmarkfence.slice/cpu.weight                    # 25
```

Of the fenced units the Testing site runs the settlement and its by-hand twin, the site refresh, the town index and the law ingest. The rest are masked there, or not there at all. Rerunning the kit's `units.sh` rewrites `uat.conf` only and leaves `zz-core-fence.conf` alone. To take it out there: remove each `zz-core-fence.conf` and the slice file, and reload.

**What to try, in three states,** so the weight can be told apart from the side effects: no fence; the fence at weight 100 (per-unit scheduling on, no preference); the fence at 25. The off switch moves between the last two with no restart (name `uat-postmarkfence.slice` in it).

1. Load the Testing site's Office as a crowd would, start the site refresh, and read the Office's loop lag in each state.
2. Under the same load, run a settlement and a site refresh and read how long each took against its deadline.
3. Read § Not verified, 1 to 6, on that machine.

One caution: `uat.slice` yields to the meeps and its four cores aren't reserved (the kit's README § Open), so a reading taken while the meeps are busy is slower than prod would be.

## How this differs from the 23 November choice

On 23 November Jetto gave the settlement shadow `Nice=19`, in the record's words "deliberately without `CPUWeight` (it would change scheduling for every service)". That is right about the mechanism, and it holds here unchanged: § What else changes is that sentence spelled out. This option differs on purpose.

- **There, the change would have been a side effect** of quieting one job. **Here it is the thing asked for:** residents' units and the background class are meant to be weighed against each other as groups.
- **A weight on one unit speaks for one job.** Five units at 25 each, running at once, weigh 125 together, more than the Office. One slice at 25 weighs 25 however many of its jobs run. That is why it is a slice.
- **One number, one file, one off switch,** not a number on every unit.

`Nice` remains the smaller tool. `Nice=` on the settlement and the site refresh would quiet the two heaviest jobs and change nothing else. It gives the class no bound (each thread is weighed alone, so a job with more threads takes more), and it stops counting between units the day anything turns CPU control on. If the trial shows the side effects cost more than the fence buys, that is the fallback.

**A smaller version of the same fence, not built.** The same slice at the top level (a name with no dash), beside `system.slice` itself, would weigh the fence against everything in `system.slice` at once and leave the units inside `system.slice` scheduled as they are today: items 1 to 3 of § What else changes would not happen. The campaign placed the fence beside the Office, and that placement is the one the Testing site can mirror exactly, because there everything already sits inside `uat.slice`. It is a rename of the slice file and of one line in each drop-in if the trial argues for it.

## Not verified without a machine

Everything above about systemd is from its documented behaviour (`systemd.slice`, `systemd.resource-control`, `systemd.unit`) and the kernel's cgroup v2 documentation. None of it was run: there is no systemd where this was written. For Jetto to check on the Testing site, then on the box:

1. **Whether CPU control is already on.** `cat /sys/fs/cgroup/system.slice/cgroup.subtree_control`. If it lists `cpu` today, the units there are already scheduled as groups, § What else changes is already true, and the `Nice` lines haven't been counting between units. Wright found no Postmark unit with a CPU setting or a `Slice=` on 10 December, which says it should be off; a setting on some other service could still have turned it on.
2. **The placement.** `systemctl show -p ControlGroup` on a fenced unit while it runs reads `/system.slice/system-postmarkfence.slice/<unit>`, and `systemd-cgls` shows the slice beside `postmark-office.service`.
3. **The siblings' weights.** `cpu.weight` reads 25 in the fence and 100 in `postmark-office.service`, `nginx.service` and Postgres's group. If prod's Postgres is the packaged `postgresql@16-main.service` (the Testing site's is), systemd puts a unit made from a template inside a slice of its own, `system-postgresql.slice`, and the fence's sibling is that slice. Check with `systemctl show -p ControlGroup postgresql@16-main.service`.
4. **`Nice` still orders the fenced jobs.** `cat /sys/fs/cgroup/system.slice/system-postmarkfence.slice/cgroup.subtree_control` doesn't list `cpu`.
5. **The weight bites.** The three-state trial above.
6. **The off switch is immediate.** After `set-property`, `cpu.weight` in the fence reads 100.
7. **What removal leaves.** Whether systemd takes `cpu` back out of `system.slice`'s `cgroup.subtree_control` once nothing asks for it. If it stays, per-unit scheduling stays until the next boot.
8. **The two readings exist on this kernel and systemd:** the `cpu.pressure` file, and the `Consumed … CPU time` journal line.
9. **No drop-in on the box sets `Slice=`** (step 0 of the install).
10. **On the Testing site,** `zz-core-fence.conf` wins over `uat.conf`, and the nested slice stays under the cap (`cpuset.cpus.effective`, and `uat.slice`'s memory).

Also not measured: how long the settlement's witness publish holds the town lock, and what the Office and Postgres use when a crowd is in. Both bear on the number.
