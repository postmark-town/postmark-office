#!/usr/bin/env bash
# run.sh — a whole crossing beside the dev office, on a copy of its store (POS-1912). Run by Jetto on the box, one step at a time:
#
#   bash /srv/crossing-rehearsal/run.sh check   reads only: the hour, the room on the disk, the names
#   bash /srv/crossing-rehearsal/run.sh copy    copies dev's store to w2_crossing_rehearsal (the dev office is stopped for it)
#   bash /srv/crossing-rehearsal/run.sh go      both crossings, in one walled-off unit
#   bash /srv/crossing-rehearsal/run.sh after   reads only: nothing of the rehearsal's is in the live town, store or remote
#   bash /srv/crossing-rehearsal/run.sh drop    drops w2_crossing_rehearsal, by name
#
# It writes: the database w2_crossing_rehearsal, and the unit's private /tmp, which systemd removes when the unit ends.
# It never writes dev's town, dev's store, or anything of the live office. No unit file is installed; no daemon-reload is needed.
set -euo pipefail
KIT=/srv/crossing-rehearsal
DEV=/srv/postmark-office-dev
SRC=w2_devsandbox_20260925
DB=w2_crossing_rehearsal
LIVE_CLONE=/srv/postmark-office/town-clone
LIVE_DB=world2_dev
read -r -a SUPER <<<"${PG_SUPER:-sudo -n -u postgres psql}"   # PG_SUPER is for the trial on a throwaway machine
sql() { "${SUPER[@]}" -XAtq -v ON_ERROR_STOP=1 -d "$1" -c "$2"; }
no() { echo "REFUSED: $1. Nothing was written." >&2; exit 9; }

check() {
  local m=$(( 10#$(date -u +%H) * 60 + 10#$(date -u +%M) )) free mem
  # clear of the crossings (00:00, 12:00 UTC) and the settlements (06:00, 18:00 UTC): even a run that takes its whole 40 minutes ends an hour before each
  if ! { [ $m -ge 75 ] && [ $m -le 260 ]; } && ! { [ $m -ge 420 ] && [ $m -le 620 ]; } && ! { [ $m -ge 765 ] && [ $m -le 980 ]; } && ! { [ $m -ge 1140 ] && [ $m -le 1340 ]; }; then
    [ -n "${ANY_HOUR:-}" ] || no "$(date -u +%H:%M) UTC is too near a crossing or a settlement"; fi
  for u in postmark-ferry postmark-settlement postmark-world2-clearing; do
    ! systemctl is-active -q "$u.service" || no "$u is running"; done
  free=$(df --output=avail -BM / | tail -1 | tr -dc 0-9); mem=$(free -m | awk '/^Mem:/ {print $7}')
  [ "$free" -ge 5000 ] || no "only $free MB are free on the disk; this wants 5000 to use about 3000"
  [ "$mem" -ge 4000 ] || no "only $mem MB of memory are available; this wants 4000"
  [ -s "$KIT/office.tar" ] && [ -s "$KIT/office.sha" ] && [ -s "$KIT/drive.mjs" ] || no "$KIT holds no office.tar, office.sha and drive.mjs"
  sudo -n grep -qE "^WORLD2_PG_URL=\"?postgres(ql)?://[^/?#[:space:]]*/$SRC(\"|\\?|\$)" /etc/postmark-office-dev.env || no "dev's office does not name $SRC as its store"
  sudo -n grep -qE "^WORLD2_INGEST_URL=\"?postgres(ql)?://[^/?#[:space:]]*/$SRC(\"|\\?|\$)" /etc/postmark-dev-rehearsal.env || no "dev's rehearsal pens do not name $SRC"
  # the head's packages are the ones dev has installed (line endings aside)
  [ "$(tar -xOf "$KIT/office.tar" package-lock.json | tr -d '\r' | sha256sum)" = "$(tr -d '\r' < "$DEV/package-lock.json" | sha256sum)" ] || no "the head wants other packages than dev has"
  echo "check: ok. $free MB free, $mem MB of memory available, office $(cat "$KIT/office.sha")"
}

there() { [ "$(sql postgres "SELECT count(*) FROM pg_database WHERE datname = '$DB'")" = 1 ]; }

copy() {
  check
  ! there || no "$DB is already here: drop it first"
  local lines; lines=$(grep -c '^- ' "$DEV/town-clone/WHITE_PAGES/stamp-ledger.md")
  trap 'sudo -n systemctl start postmark-office-dev.service; echo "the dev office is started again: $(systemctl is-active postmark-office-dev.service)"' EXIT
  sudo -n systemctl stop postmark-office-dev.service
  for _ in $(seq 20); do [ "$(sql postgres "SELECT count(*) FROM pg_stat_activity WHERE datname = '$SRC'")" = 0 ] && break; sleep 0.5; done
  sql postgres "CREATE DATABASE $DB TEMPLATE $SRC OWNER world2_owner STRATEGY FILE_COPY"
  # dev's store carries an old rehearsal's stake its town does not, and one undrained act: the copy is stood level with the town
  sql "$DB" "DO \$\$ BEGIN IF current_database() <> '$DB' THEN RAISE EXCEPTION 'not the copy'; END IF; END \$\$; SET ROLE world2_owner; DELETE FROM stamp_lines WHERE seq > $lines; UPDATE office_meta SET value = (SELECT coalesce(max(seq), 0)::text FROM office_town_journal) WHERE key = 'town_journal_drained_through';"
  echo "copied: $DB, $(sql postgres "SELECT pg_size_pretty(pg_database_size('$DB'))"), $(sql "$DB" "SELECT count(*) FROM stamp_lines") stamp lines for the town's $lines"
}

go() {
  check
  there || no "there is no $DB: run copy first"
  local rc=0 left n=0
  sudo -n systemd-run --unit=crossing-rehearsal --collect --wait --pipe --uid=meepo --gid=meepo \
    -p EnvironmentFile=/etc/postmark-office-dev.env -p EnvironmentFile=/etc/postmark-dev-rehearsal.env -p Environment=REHEARSAL_DB="$DB" \
    -p TemporaryFileSystem=/srv:ro -p TemporaryFileSystem=/run:ro -p ProtectHome=tmpfs -p PrivateTmp=yes -p ProtectSystem=strict -p NoNewPrivileges=yes \
    -p BindReadOnlyPaths="$KIT" -p BindReadOnlyPaths="$DEV/town-clone" -p BindReadOnlyPaths="$DEV/town-pins-dev" -p BindReadOnlyPaths="$DEV/stamp-key.pem" -p BindReadOnlyPaths="$DEV/node_modules" \
    -p IPAddressDeny=any -p IPAddressAllow=localhost -p WorkingDirectory=/tmp \
    -p MemoryMax=4G -p CPUWeight=20 -p IOWeight=20 -p Nice=10 -p RuntimeMaxSec=40min \
    /usr/bin/node "$KIT/drive.mjs" || rc=$?
  # systemd takes the unit's private /tmp away after the unit has ended, in its own time: wait for it, and say what it did
  while left=$(sudo -n find /tmp /var/tmp -maxdepth 1 -name 'systemd-private-*-crossing-rehearsal.service-*') && [ -n "$left" ] && [ $n -lt 180 ]; do sleep 1; n=$((n + 1)); done
  if [ -z "$left" ]; then echo "its private /tmp is gone, $n s after it ended"; else echo "ITS PRIVATE /tmp IS STILL HERE after $n s: $left ($(sudo -n du -shc $left | tail -1 | cut -f1))"; fi
  echo "the unit ended with exit $rc"
  return $rc
}

after() {
  # each read is a statement of its own, so one that fails stops the script and never reads as a 0
  local letters="SELECT count(*) FROM town_mail_lines t WHERE t::text LIKE '%crossing-rehearsal%'" log="log --all --since=1.day.ago --author=crossing-rehearsal --oneline" n
  n=$(git -C "$LIVE_CLONE" $log | wc -l);      echo "commits by the rehearsal in the live town: $n (want 0)"
  n=$(git -C "$DEV/town-clone" $log | wc -l);  echo "commits by the rehearsal in dev's town: $n (want 0)"
  n=$(sql "$LIVE_DB" "$letters");              echo "its letters in the live store: $n (want 0)"
  n=$(sql "$SRC" "$letters");                  echo "its letters in dev's store: $n (want 0)"
  if there; then n=$(sql "$DB" "$letters");    echo "its letters in the copy: $n (the control: above 0 once it has run)"; fi
  echo "the unit: $(systemctl is-active crossing-rehearsal.service || true) (want inactive)"
  df -h / | tail -1
}

drop() {
  there || { echo "there is no $DB"; return 0; }
  sql postgres "DROP DATABASE $DB"
  echo "dropped $DB"
}

case "${1:-}" in
  check|copy|go|after|drop) "$1" ;;
  *) echo "usage: run.sh check | copy | go | after | drop" >&2; exit 2 ;;
esac
