#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ $# -ge 1 && $# -le 2 ]]
env_file=$1
mode=${2:-upload}
[[ $mode == upload || $mode == check ]]
state_dir="${XDG_STATE_HOME:-$HOME/.local/state}/my-food-ai-db-backup"
mkdir -p "$state_dir"
log="$state_dir/$(date -u +%F).log"
repo=aibraincoach/my-food-ai
title='Nightly database backup failed'
script_dir=$(cd -- "$(dirname -- "$0")" && pwd)
export PATH="/usr/pgsql-17/bin:$HOME/.local/bin:/usr/bin:/bin:$PATH"
ready=true
if [[ $mode == upload ]]; then
  exec 9>"$state_dir/backup.lock"
  if flock -n 9; then
    # Older versions used these exact plaintext file names under private scratch directories.
    find /tmp -maxdepth 1 -type d -uid "$UID" -name '.myfoodai-db-backup-??????' -mmin +30 \
      -exec find {} -maxdepth 1 -type f -uid "$UID" \( -name database.dump -o -name counts.json \) -delete \;
  else
    printf '%s\n' 'Nightly database backup lock is already held.' >>"$log"
    ready=false
  fi
fi
if [[ $ready == true && -r "$env_file" ]] && \
    nice -n 19 /usr/bin/node --env-file="$env_file" "$script_dir/db-backup.mjs" "$mode" >>"$log" 2>&1; then
  if [[ $mode == upload ]]; then
    # #1869: off-host heartbeat. Only the UTC date leaves the host; an hourly
    # workflow alerts when the newest date is older than 26 hours.
    heartbeat='Nightly database backup heartbeat'
    hb=$(gh issue list --repo "$repo" --state open --search "\"$heartbeat\" in:title" --json title,number --jq 'map(select(.title == "'"$heartbeat"'"))|.[0].number // empty' 2>>"$log" || true)
    if [[ -z $hb ]]; then
      hb=$(gh issue create --repo "$repo" --title "$heartbeat" --body 'Each successful nightly backup posts its UTC date here. An hourly workflow alerts when the newest date is older than 26 hours. Only a date is posted.' 2>>"$log" | sed -E 's#.*/issues/([0-9]+)$#\1#' || true)
    fi
    if [[ -n $hb ]]; then gh issue comment "$hb" --repo "$repo" --body "$(date -u +%F)" >>"$log" 2>&1 || true; fi
  fi
  find "$state_dir" -maxdepth 1 -type f -name '????-??-??.log' -mtime +30 -delete
  exit 0
fi
message="The database backup or freshness check failed at $(date -u +%FT%TZ). Check its private host log. The alert contains no database output."
logger -t my-food-ai-db-backup -- "$message"
issue=$(gh issue list --repo "$repo" --state open --search '"Nightly database backup failed" in:title' \
  --json title,number --jq 'map(select(.title == "Nightly database backup failed"))|.[0].number // empty')
if [[ -n $issue ]]; then
  gh issue comment "$issue" --repo "$repo" --body "$message"
else
  gh issue create --repo "$repo" --title "$title" --body "$message"
fi
exit 1
