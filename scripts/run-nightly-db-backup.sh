#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ $# == 1 ]]
env_file=$1
state_dir="${XDG_STATE_HOME:-$HOME/.local/state}/my-food-ai-db-backup"
mkdir -p "$state_dir"
exec 9>"$state_dir/backup.lock"
flock -n 9 || exit 0
log="$state_dir/$(date -u +%F).log"
repo=aibraincoach/my-food-ai
title='Nightly database backup failed'
script_dir=$(cd -- "$(dirname -- "$0")" && pwd)
export PATH="/usr/pgsql-17/bin:$HOME/.local/bin:/usr/bin:/bin:$PATH"
if [[ -r "$env_file" ]] && nice -n 19 /usr/bin/node --env-file="$env_file" "$script_dir/db-backup.mjs" upload >>"$log" 2>&1; then
  find "$state_dir" -maxdepth 1 -type f -name '????-??-??.log' -mtime +30 -delete
  exit 0
fi
message="The database backup job failed at $(date -u +%FT%TZ). Check its private host log. The alert contains no database output."
logger -t my-food-ai-db-backup -- "$message"
issue=$(gh issue list --repo "$repo" --state open --search '"Nightly database backup failed" in:title' \
  --json title,number --jq 'map(select(.title == "Nightly database backup failed"))|.[0].number // empty')
if [[ -n $issue ]]; then
  gh issue comment "$issue" --repo "$repo" --body "$message"
else
  gh issue create --repo "$repo" --title "$title" --body "$message"
fi
exit 1
