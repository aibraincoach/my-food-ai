import {APP_NAME} from '@/lib/brand';
import {abortSignals} from '@/lib/cancellation';
import {consoleCopy as copy} from '@/lib/admin/console-copy';
import {readUnopenedReportCount} from '@/lib/admin/console';
import Link from 'next/link';
import {Suspense, type ReactNode} from 'react';

const navItems: {key: 'people' | 'reports' | 'errors' | 'access' | 'audit'; label: string; href: string}[] = [
  {key: 'people', label: copy.people, href: '/admin/people'},
  {key: 'reports', label: copy.reports, href: '/admin/reports'},
  {key: 'errors', label: copy.errors, href: '/admin/errors'},
  {key: 'access', label: copy.access, href: '/admin/access'},
  {key: 'audit', label: copy.audit, href: '/admin/audit'},
];

async function ReportsNavBadge({signal}:{signal?:AbortSignal}) {
  let reportCount = 0;
  let failed = false;
  if (signal) {
    try {
      reportCount = await readUnopenedReportCount(signal);
    } catch {
      failed = true;
    }
  } else {
    const scope = abortSignals.scope([], 8000);
    try {
      reportCount = await readUnopenedReportCount(scope.signal);
    } catch {
      failed = true;
    } finally {
      scope.abort();
      scope.dispose();
    }
  }
  if (failed) {
    return (
      <span role="alert" className="text-detail text-accent-deep" title={copy.reportsCountFailed}>
        {copy.reportsCountBadgeError}
      </span>
    );
  }
  if (reportCount <= 0) return null;
  return (
    <span className="flex size-6 items-center justify-center rounded-circle bg-accent text-[12px] font-semibold text-white">
      {reportCount}
    </span>
  );
}

export function ConsoleFrame({
  children,
  actor,
  section = 'people',
  signal,
}: {
  children: ReactNode;
  actor: string;
  section?: 'people' | 'reports' | 'errors' | 'access' | 'audit';
  signal?: AbortSignal;
}) {
  return (
    <main
      lang="en"
      className="mx-auto min-w-0 w-full min-h-[80vh] max-w-[1440px] bg-surface text-text desktop:grid desktop:grid-cols-[200px_minmax(0,1fr)]"
    >
      <aside className="border-b border-hairline p-4 desktop:border-r desktop:border-b-0">
        <p className="mb-6 text-sheet-title">
          {APP_NAME} <span className="font-normal">{copy.admin}</span>
        </p>
        <nav className="flex flex-wrap gap-2 desktop:flex-col">
          {navItems.map(({key, label, href}) => (
            <Link
              prefetch={false}
              key={key}
              href={href}
              aria-current={section === key ? 'page' : undefined}
              className={`flex min-h-tap items-center justify-between gap-2 rounded-xl px-4 ${section === key ? 'bg-card font-semibold' : ''}`}
            >
              <span>{label}</span>
              {key === 'reports' ? (
                <Suspense fallback={null}>
                  <ReportsNavBadge signal={signal} />
                </Suspense>
              ) : null}
            </Link>
          ))}
        </nav>
      </aside>
      <div className="min-w-0">
        <header className="flex min-h-tap justify-end border-b border-hairline px-6 py-4 text-meta">{actor}</header>
        <div className="space-y-6 p-6">{children}</div>
      </div>
    </main>
  );
}

export const auditNote = copy.auditNote;
export function ConsolePages({page, total, href}: {page: number; total: number; href: (page: number) => string}) {
  return (
    <nav className="flex justify-between py-4" aria-label={copy.pages}>
      {page > 1 ? (
        <Link prefetch={false} href={href(page - 1)} className="inline-flex min-h-tap items-center underline">
          {copy.previous}
        </Link>
      ) : (
        <span />
      )}
      {page * 50 < total && (
        <Link prefetch={false} href={href(page + 1)} className="inline-flex min-h-tap items-center underline">
          {copy.next}
        </Link>
      )}
    </nav>
  );
}
export function ConsoleTime({value, zone}: {value: string | null; zone: string}) {
  return value ? (
    <time dateTime={value}>
      {new Intl.DateTimeFormat('en', {dateStyle: 'medium', timeStyle: 'short', timeZone: zone}).format(new Date(value))}
    </time>
  ) : (
    <span>{copy.notRecorded}</span>
  );
}

export function consoleAuditTime(value: string, zone: string, now = new Date()) {
  const day = new Intl.DateTimeFormat('en-CA', {timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'}),
    clock = new Intl.DateTimeFormat('en-GB', {timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}),
    date = new Date(value),
    today = day.format(now);
  const parts = day.formatToParts(now),
    get = (k: string) => Number(parts.find(p => p.type === k)?.value),
    yesterday = new Intl.DateTimeFormat('en-CA', {timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit'}).format(
      new Date(Date.UTC(get('year'), get('month') - 1, get('day') - 1)),
    );
  const current = day.format(date),
    label =
      current === today ? 'Today' : current === yesterday ? 'Yesterday' : new Intl.DateTimeFormat('en', {timeZone: zone, dateStyle: 'medium'}).format(date);
  return label + ' ' + clock.format(date);
}

export function ConsoleDate({value, zone}: {value: string; zone: string}) {
  return <time dateTime={value}>{new Intl.DateTimeFormat('en', {timeZone: zone, month: 'short', day: 'numeric'}).format(new Date(value))}</time>;
}