#!/usr/bin/env bash
# dev-start.sh — does the dev office start and answer on the release head? Then dev is put back as it was. NO CROSSING, NO ACT.
# Run by Jetto on the box, one step at a time (SHIPPING § 5, step 3):
#
#   bash dev-start.sh check   reads only: the hour, the disk, the memory, the load, that both offices answer
#   bash dev-start.sh carry   keeps a copy of dev's code, puts the head's code there, restarts dev. If that fails it runs back itself
#   bash dev-start.sh look    reads only: dev names the head, stays up, answers; the live office still answers
#   bash dev-start.sh back    puts the kept copy back, restarts dev, and proves every file is what it was
#
# It writes this script's own folder and dev's code folders. Dev's clones, store, key, env file, telemetry and node_modules are
# never written by it. The live office is only asked GET /release.
set -euo pipefail
B="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="${DEV_ROOT:-/srv/postmark-office-dev}"; SERVICE="${DEV_SERVICE:-postmark-office-dev}"; PORT="${DEV_PORT:-4381}"
LIVE="${LIVE_URL:-http://127.0.0.1:4380}"
FULL=1f184c49d8f7265578f417d45765e3315db2af1e; SHA="${FULL:0:7}"; TAG=hotfix/pos-1867-residents-fixes
FREE_MB=6000; MEM_MB=3000; LOAD_MAX=8
STAGE="$B/stage"; KEPT="$B/before"
no() { echo "REFUSED: $1. Dev was not changed." >&2; exit 9; }

numbers() { free=$(df --output=avail -BM / | tail -1 | tr -dc 0-9); mem=$(free -m | awk '/^Mem:/ {print $7}'); load=$(cut -d. -f1 /proc/loadavg); }
stamp() { node -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(s[process.argv[2]])' "$1" "$2"; }

check() {
  local m; m=$(( 10#$(date -u +%H) * 60 + 10#$(date -u +%M) ))
  # 11:45 Eastern is 16:45 UTC: the last start is 16:25, so the longest run still ends by then
  [ -n "${ANY_HOUR:-}" ] || { [ $m -ge 765 ] && [ $m -le 985 ]; } || no "$(date -u +%H:%M) UTC is outside 12:45 to 16:25"
  numbers
  [ "$free" -ge $FREE_MB ] || no "$free MB are free on the disk, under $FREE_MB"
  [ "$mem" -ge $MEM_MB ] || no "$mem MB of memory are available, under $MEM_MB"
  [ "$load" -lt $LOAD_MAX ] || no "the load is $(cut -d' ' -f1 /proc/loadavg), $LOAD_MAX or more"
  curl -fsS -m 10 "$LIVE/release" >/dev/null || no "the live office does not answer"
  curl -fsS -m 10 "http://127.0.0.1:$PORT/release" >/dev/null || no "the dev office does not answer now"
  [ "$(cat "$ROOT/node_modules/.postmark-lock-sha")" = "$(sha256sum "$ROOT/package-lock.json" | cut -d' ' -f1)" ] || no "dev's lock marker is not its lock file's: a restart by the deploy script would reinstall its packages"
  [ "$(tar -xOf "$B/office.tar" package-lock.json | tr -d '\r' | sha256sum)" = "$(tr -d '\r' < "$ROOT/package-lock.json" | sha256sum)" ] || no "the head wants other packages than dev has"
  echo "check: ok. $free MB free, $mem MB of memory, load $(cut -d' ' -f1 /proc/loadavg); dev is on $(stamp "$ROOT/release.json" tag) @ $(stamp "$ROOT/release.json" sha)"
}

# the folders the head's code owns, as deploy/dev-office-carry.sh lists them; and its root files, but for the lock file, whose
# line endings differ on dev and nothing else: carried, it would make the deploy script delete and reinstall node_modules
dirs() { find "$STAGE" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | grep -vx -e telemetry -e .github -e .omc | sort; }
files() { find "$STAGE" -mindepth 1 -maxdepth 1 -type f ! -name package-lock.json -printf '%f\n' | sort; }
manifest() { ( cd "$ROOT"; { dirs | while read -r d; do [ ! -d "$d" ] || find "$d" \( -type f -o -type l \) -print0; done; files | while read -r f; do [ ! -f "$f" ] || printf '%s\0' "$f"; done; } | sort -z | xargs -0 sha256sum ); }

carry() {
  check
  [ ! -e "$KEPT" ] && [ ! -e "$STAGE" ] || no "$B already holds a stage or a kept copy: an earlier carry ran"
  mkdir "$STAGE" "$KEPT"
  tar -x -f "$B/office.tar" -C "$STAGE"
  node -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify({ tag: process.argv[2], sha: process.argv[3], deployed_at: new Date().toISOString(), target: "dev", run: "start-up test by Jetto, put back after" }, null, 2) + "\n")' "$STAGE/release.json" "$TAG" "$SHA"
  local d f
  # nothing may be new at the root: back only puts back what was there
  for d in $(dirs); do [ -d "$ROOT/$d" ] || no "dev has no $d/ to keep"; done
  for f in $(files); do [ -f "$ROOT/$f" ] || no "dev has no $f to keep"; done
  for d in $(dirs); do rsync -a "$ROOT/$d/" "$KEPT/$d/"; done
  for f in $(files); do rsync -a "$ROOT/$f" "$KEPT/$f"; done
  manifest > "$B/before.sha256"
  echo "kept: $(wc -l < "$B/before.sha256") files, $(du -sm "$KEPT" | cut -f1) MB, in $KEPT"
  bash "$STAGE/deploy/remote-deploy.sh" preflight "$ROOT" "$SERVICE" "$PORT" "$FULL" hand-carry
  trap 'echo "THE CARRY FAILED: putting dev back" >&2; trap - EXIT; back' EXIT
  for f in $(files); do rsync -a "$STAGE/$f" "$ROOT/$f"; done
  for d in $(dirs); do rsync -a --delete "$STAGE/$d/" "$ROOT/$d/"; done
  bash "$STAGE/deploy/remote-deploy.sh" apply "$ROOT" "$SERVICE" "$PORT" "$TAG" "$SHA"
  trap - EXIT
  echo "carried: dev runs $TAG @ $SHA"
}

look() {
  local bad=0 p out since n
  ask() { out=$(curl -sS -m 30 -o /dev/null -w '%{http_code} in %{time_total}s' "$1" 2>&1) || true; case "$out" in "$2 "*) echo "  ok  $3: $out" ;; *) echo "  NO  $3: $out (wanted $2)"; bad=1 ;; esac; }
  [ "$(curl -fsS -m 10 "http://127.0.0.1:$PORT/release" | node -e 'let r="";process.stdin.on("data",(d)=>r+=d).on("end",()=>console.log(JSON.parse(r).sha))')" = "$SHA" ] && echo "  ok  dev says it runs $SHA" || { echo "  NO  dev does not say it runs $SHA"; bad=1; }
  for p in /town /world /world/apex /residents; do ask "http://127.0.0.1:$PORT$p" 200 "dev $p"; done
  # office #1658: today's dev refuses this read (422); only the new code answers it
  ask "http://127.0.0.1:$PORT/world/apex?at=${AT:-0%2C0}" 200 "dev /world/apex?at=, which only the new code answers"
  since="$(systemctl show "$SERVICE" -p ActiveEnterTimestamp --value)"
  sleep "${SETTLE:-30}"
  n=$(systemctl show "$SERVICE" -p NRestarts --value)
  systemctl is-active -q "$SERVICE" && [ "$n" = 0 ] && echo "  ok  dev is still up, up since $since, restarted by itself $n times" || { echo "  NO  dev is $(systemctl is-active "$SERVICE" || true), restarted by itself $n times"; bad=1; }
  echo "  dev's log since it started, lines that name an error (read them; the old code's start had none):"
  sudo -n journalctl -u "$SERVICE" --since "$since" -o cat --no-pager | grep -iE 'error|fatal|unhandled|cannot|mismatch' | cut -c1-240 | sort | uniq -c | head -20 || echo "    none"
  ask "$LIVE/release" 200 "the live office"
  numbers; echo "  $free MB free, $mem MB of memory, load $(cut -d' ' -f1 /proc/loadavg)"
  [ $bad = 0 ] && echo "look: all answered" || { echo "look: NOT all answered. Run back either way"; return 1; }
}

back() {
  [ -s "$B/before.sha256" ] || { echo "there is no kept copy in $B: nothing was carried, nothing to put back" >&2; exit 9; }
  local d f tag sha
  for d in $(dirs); do rsync -a --delete "$KEPT/$d/" "$ROOT/$d/"; done
  for f in $(files); do rsync -a "$KEPT/$f" "$ROOT/$f"; done
  manifest > "$B/after.sha256"
  cmp "$B/before.sha256" "$B/after.sha256" && echo "every one of the $(wc -l < "$B/after.sha256") files is what it was"
  tag=$(stamp "$ROOT/release.json" tag); sha=$(stamp "$ROOT/release.json" sha)
  bash "$STAGE/deploy/remote-deploy.sh" apply "$ROOT" "$SERVICE" "$PORT" "$tag" "$sha"
  echo "back: dev runs $tag @ $sha again"
}

case "${1:-}" in
  check|carry|look|back) "$1" ;;
  *) echo "usage: dev-start.sh check | carry | look | back" >&2; exit 2 ;;
esac
