import { consoleCopy as copy } from '@/lib/admin/console-copy';

type TotalRow = { days: number; key: string; count: number };

const columns = [
  { key: 'thumbs_up', label: copy.feedbackTotalThumbsUp },
  { key: 'thumbs_down', label: copy.feedbackTotalThumbsDown },
  { key: 'too_slow_only', label: copy.feedbackTotalTooSlow },
  { key: 'data_wrong', label: copy.feedbackTotalDataWrong },
  { key: 'other_reason', label: copy.feedbackTotalOther },
  { key: 'no_reason', label: copy.feedbackTotalNoReason },
] as const;

function feedbackCount(totals: TotalRow[], days: number, key: (typeof columns)[number]['key']) {
  return totals.find((row) => row.days === days && row.key === key)?.count ?? 0;
}

function thumbsDownPercent(totals: TotalRow[], days: number) {
  const up = feedbackCount(totals, days, 'thumbs_up');
  const down = feedbackCount(totals, days, 'thumbs_down');
  const answers = up + down;
  if (answers === 0) return null;
  return Math.round((100 * down) / answers);
}

const totalsWindowLabel = (days: number) =>
  days === 7 ? copy.feedbackTotalsWindowLast7 : days === 30 ? copy.feedbackTotalsWindowLast30 : String(days);

export function AdminReportsTotalsFixture({ totals }: { totals: TotalRow[] }) {
  return (
    <div className="bg-surface px-screen-x py-6 text-text">
      <h1 className="text-title">{copy.allReports}</h1>
      <div className="overflow-x-auto py-4">
        <table className="w-full text-left text-detail" data-proof="reports-totals">
          <thead>
            <tr>
              <th scope="col" className="border-b border-hairline py-3 pr-3 font-normal text-muted" />
              {columns.map((col) => (
                <th
                  key={col.key}
                  scope="col"
                  className="border-b border-hairline py-3 pr-3 font-normal text-muted"
                >
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[7, 30].map((days) => (
              <tr key={days} className="border-b border-hairline align-top">
                <th scope="row" className="py-3 pr-3 font-semibold">
                  {totalsWindowLabel(days)}
                </th>
                {columns.map((col) => {
                  const count = feedbackCount(totals, days, col.key);
                  const percent = col.key === 'thumbs_down' ? thumbsDownPercent(totals, days) : null;
                  return (
                    <td key={col.key} className="py-3 pr-3 tabular-nums">
                      {count}
                      {col.key === 'thumbs_down' && percent !== null ? (
                        <span className="mt-1 block text-meta text-muted">
                          {copy.feedbackThumbsDownPercent.replace('{percent}', String(percent))}
                        </span>
                      ) : null}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-3 text-detail text-muted">{copy.feedbackTotalsLegend}</p>
      </div>
    </div>
  );
}

export const FIXTURE_TOTALS: TotalRow[] = [
  { days: 7, key: 'thumbs_up', count: 12 },
  { days: 7, key: 'thumbs_down', count: 3 },
  { days: 7, key: 'too_slow_only', count: 1 },
  { days: 7, key: 'data_wrong', count: 1 },
  { days: 7, key: 'other_reason', count: 0 },
  { days: 7, key: 'no_reason', count: 1 },
  { days: 30, key: 'thumbs_up', count: 40 },
  { days: 30, key: 'thumbs_down', count: 8 },
  { days: 30, key: 'too_slow_only', count: 2 },
  { days: 30, key: 'data_wrong', count: 3 },
  { days: 30, key: 'other_reason', count: 1 },
  { days: 30, key: 'no_reason', count: 2 },
];