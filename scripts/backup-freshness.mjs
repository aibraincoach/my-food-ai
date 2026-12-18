#!/usr/bin/env node
// #1869: off-host freshness check for the nightly database backup. The backup
// job posts only its UTC date (YYYY-MM-DD) as a comment on the heartbeat issue
// "Nightly database backup heartbeat". This script (run hourly by the GitHub
// workflow) raises the existing "Nightly database backup failed" issue when the
// newest date is missing or older than 26 hours. No key name, size, count or
// checksum ever leaves the host.
//
// Only dates posted by the team account count, and only dates not later than
// today (UTC): the repository is public, so anyone can comment on the issue,
// and a future date must not silence the alert. While the backup stays stale
// the failure issue gets at most one comment a day.
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

export const HEARTBEAT_TITLE = 'Nightly database backup heartbeat';
export const FAILURE_TITLE = 'Nightly database backup failed';
export const TEAM_AUTHOR = 'aibraincoach';
export const STALE_HOURS = 26;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A strict UTC calendar date (YYYY-MM-DD), or null (2026-02-31 is refused). */
export function parseCalendarDate(value) {
  const match = DATE.exec(String(value ?? '').trim());
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return match[0];
}

/** The newest heartbeat date (UTC YYYY-MM-DD) posted by the team account and
 * not later than today, or null. Entries are {login, body}. */
export function latestHeartbeatDate(entries, today = new Date().toISOString().slice(0, 10)) {
  let latest = null;
  for (const entry of entries ?? []) {
    if (String(entry?.login ?? '').toLowerCase() !== TEAM_AUTHOR) continue;
    const value = parseCalendarDate(entry.body);
    if (!value || value > today) continue;
    if (!latest || value > latest) latest = value;
  }
  return latest;
}

/** Stale when no usable date exists or the newest date is older than STALE_HOURS. */
export function isStale(latest, now = new Date(), hours = STALE_HOURS) {
  if (!latest) return true;
  const ageMs = now.getTime() - Date.parse(latest + 'T00:00:00Z');
  // A date covers the whole UTC day; the backup runs at 00:43 UTC of that day.
  return ageMs > hours * 3600_000;
}

/** At most one failure comment per UTC day: true unless a comment was made today. */
export function failureCommentAllowed(commentDays, today) {
  return !(commentDays ?? []).includes(today);
}

function gh(args, input) {
  return execFileSync('gh', args, {encoding: 'utf8', input, env: process.env});
}

function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) throw Error('GITHUB_REPOSITORY is required');
  const now = process.env.BACKUP_FRESHNESS_NOW ? new Date(process.env.BACKUP_FRESHNESS_NOW) : new Date();
  const today = now.toISOString().slice(0, 10);
  const issues = JSON.parse(gh(['issue', 'list', '--repo', repo, '--state', 'open', '--search', `"${HEARTBEAT_TITLE}" in:title`, '--json', 'title,number']));
  const heartbeat = issues.find(issue => issue.title === HEARTBEAT_TITLE);
  // --paginate walks every page, so the newest date is found past 100 comments.
  const rows = heartbeat ? gh(['api', '--paginate', `repos/${repo}/issues/${heartbeat.number}/comments`, '--jq', '.[] | "\\(.user.login)\\t\\(.body | gsub("\\n"; " "))"']).split('\n') : [];
  const entries = rows.filter(Boolean).map(line => { const tab = line.indexOf('\t'); return {login: line.slice(0, tab), body: line.slice(tab + 1)}; });
  const latest = latestHeartbeatDate(entries, today);
  console.log(`backup heartbeat newest usable date: ${latest ?? 'none'} (now ${now.toISOString()})`);
  if (!isStale(latest, now)) return;
  const failures = JSON.parse(gh(['issue', 'list', '--repo', repo, '--state', 'open', '--search', `"${FAILURE_TITLE}" in:title`, '--json', 'title,number']));
  const failure = failures.find(issue => issue.title === FAILURE_TITLE);
  if (failure) {
    const commentDays = failureCommentDays(repo, failure.number);
    if (!failureCommentAllowed(commentDays, today)) { console.log('failure issue already commented today'); return; }
  }
  const message = `The nightly database backup has not succeeded for more than ${STALE_HOURS} hours (newest recorded date: ${latest ?? 'none'}; checked ${now.toISOString()}). Check the backup host log. This alert contains no database output.`;
  if (failure) gh(['issue', 'comment', String(failure.number), '--repo', repo, '--body', message]);
  else gh(['issue', 'create', '--repo', repo, '--title', FAILURE_TITLE, '--body', message]);
  process.exitCode = 1;
}

function failureCommentDays(repo, number) {
  const rows = gh(['api', '--paginate', `repos/${repo}/issues/${number}/comments`, '--jq', '.[] | .created_at']).split('\n').filter(Boolean);
  return rows.map(stamp => String(stamp).slice(0, 10));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
