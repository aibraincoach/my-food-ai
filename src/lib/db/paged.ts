// PostgREST caps one response (1000 rows by default) and truncates silently.
// Photo reads that can exceed that page by the last (position, id) seen, not
// by offset, so a photo added or removed between pages can't repeat or drop a
// row. Any page error fails the whole read rather than return part of it.
// Equals PostgREST's max rows (Supabase api.max_rows, default 1000; not
// overridden here). A short page ends the read, so lowering that setting
// below PAGE would truncate: raise it, never lower it.
const PAGE = 1000;
export type PhotoKey = {position: number; id: string};

/** The PostgREST or-filter for rows after key in (position, id) order. */
export function afterPhoto(key: PhotoKey) {
  return `position.gt.${key.position},and(position.eq.${key.position},id.gt.${key.id})`;
}

/** page(after, limit) must order by position then id, limit to limit rows,
 * and apply after (an or-filter) when it is not null. */
export async function pagedRows<T extends PhotoKey>(page: (after: string | null, limit: number) => PromiseLike<{data: T[] | null; error: unknown}>): Promise<T[]> {
  const rows: T[] = [];
  for (let after: string | null = null; ;) {
    const {data, error} = await page(after, PAGE);
    if (error) throw error;
    const batch = data ?? [];
    rows.push(...batch);
    const last = batch.at(-1);
    if (batch.length < PAGE || !last) return rows;
    after = afterPhoto(last);
  }
}
