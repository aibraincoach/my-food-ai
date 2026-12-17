#!/usr/bin/env node
// #1869: off-host freshness check for the nightly database backup. The backup
// job posts only its UTC date (YYYY-MM-DD) as a comment on the heartbeat issue
// "Nightly database backup heartbeat". This script (run hourly by the GitHub
// workflow) raises the existing "Nightly database backup failed" issue when the
// newest date is missing or older than 26 hours. No key name, size, count or
// checksum ever leaves the host.
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

export const HEARTBEAT_TITLE = 'Nightly database backup heartbeat';
export const FAILURE_TITLE = 'Nightly database backup failed';
export const STALE_HOURS = 26;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The newest heartbeat date (UTC YYYY-MM-DD) among comment bodies, or null. */
export function latestHeartbeatDate(bodies) {
  let latest = null;
  for (const raw of bodies ?? []) {
    const body = String(raw ?? '').trim();
    if (!DATE.test(body)) continue;
    const ms = Date.parse(body + 'T00:00:00Z');
    if (!Number.isFinite(ms)) continue;
    if (!latest || ms > Date.parse(latest + 'T00:00:00Z')) latest = body;
  }
  return latest;
}

/** Stale when no date exists or the newest date is older than STALE_HOURS. */
export function isStale(latest, now = new Date(), hours = STALE_HOURS) {
  if (!latest) return true;
  const ageMs = now.getTime() - Date.parse(latest + 'T00:00:00Z');
  // A date covers the whole UTC day; the backup runs at 00:43 UTC of that day.
  return ageMs > hours * 3600_000;
}

function gh(args, input) {
  return execFileSync('gh', args, {encoding: 'utf8', input, env: process.env});
}

function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) throw Error('GITHUB_REPOSITORY is required');
  const now = process.env.BACKUP_FRESHNESS_NOW ? new Date(process.env.BACKUP_FRESHNESS_NOW) : new Date();
  const issues = JSON.parse(gh(['issue', 'list', '--repo', repo, '--state', 'open', '--search', `"${HEARTBEAT_TITLE}" in:title`, '--json', 'title,number']));
  const heartbeat = issues.find(issue => issue.title === HEARTBEAT_TITLE);
  // --paginate walks every page, so the newest date is found past 100 comments.
  const bodies = heartbeat ? gh(['api', '--paginate', `repos/${repo}/issues/${heartbeat.number}/comments`, '--jq', '.[].body']).split('\n') : [];
  const latest = latestHeartbeatDate(bodies);
  console.log(`backup heartbeat newest date: ${latest ?? 'none'} (now ${now.toISOString()})`);
  if (!isStale(latest, now)) return;
  const message = `The nightly database backup has not succeeded for more than ${STALE_HOURS} hours (newest recorded date: ${latest ?? 'none'}; checked ${now.toISOString()}). Check the backup host log. This alert contains no database output.`;
  const failures = JSON.parse(gh(['issue', 'list', '--repo', repo, '--state', 'open', '--search', `"${FAILURE_TITLE}" in:title`, '--json', 'title,number']));
  const failure = failures.find(issue => issue.title === FAILURE_TITLE);
  if (failure) gh(['issue', 'comment', String(failure.number), '--repo', repo, '--body', message]);
  else gh(['issue', 'create', '--repo', repo, '--title', FAILURE_TITLE, '--body', message]);
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
