import {AsyncLocalStorage} from 'node:async_hooks';

const photoCutoff = new AsyncLocalStorage<string>();

export function withAttachmentPhotoCutoff<T>(cutoff: unknown, run: () => T): T {
  if (cutoff === undefined) return run();
  if (typeof cutoff !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(cutoff) ||
      !Number.isFinite(Date.parse(cutoff))) {
    throw Error('Invalid attachment photo cutoff.');
  }
  return photoCutoff.run(cutoff, run);
}

export function photosInAttachmentScope<T extends {or(filters: string, options?: {referencedTable?: string}): T}>(
  query: T,
  referencedTable?: string,
): T {
  const cutoff = photoCutoff.getStore();
  if (cutoff === undefined) return query;
  return query.or(`attachment_added_at.is.null,attachment_added_at.lte.${cutoff}`, {referencedTable});
}
