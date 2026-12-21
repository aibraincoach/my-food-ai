import {encodeFeedCursor, parseFeedCursor} from '@/lib/posts/feed-cursor';

/** A raw keyset row as returned by the social list RPCs. */
export interface RawPageRow { eaten_at: string; id: string }

export interface GroupedCardRead<Row extends RawPageRow, Card extends {id: string}> {
  before?: string;
  /** Stop once this many cards are collected (the page plus its lookahead). */
  target: number;
  /** Raw rows requested per batch. */
  batchSize: number;
  maxPasses?: number;
  readBatch: (cursor: RawPageRow | null, limit: number) => Promise<Row[]>;
  group: (rows: Row[]) => Promise<Card[]>;
}

export interface GroupedCardResult<Card extends {id: string}> {
  cards: Card[];
  /** Cursor after the last raw row scanned; null when nothing was scanned. */
  rawCursor: string | null;
  exhausted: boolean;
}

/**
 * #1810 Part 2: a group shows once as its first photo's post, so a list reader
 * keeps reading raw keyset batches until it has the cards it needs. A batch
 * that ends the list marks it exhausted; the pass cap never claims the list
 * ended.
 */
export async function collectGroupedCards<Row extends RawPageRow, Card extends {id: string}>(options: GroupedCardRead<Row, Card>): Promise<GroupedCardResult<Card>> {
  const {before, target, batchSize, maxPasses = 20} = options;
  let cursor: RawPageRow | null = before ? parseFeedCursor(before) : null;
  const collected: Card[] = [];
  const seen = new Set<string>();
  let exhausted = false;
  let passes = 0;
  while (collected.length < target && passes++ < maxPasses) {
    const raw = await options.readBatch(cursor, batchSize);
    if (!raw.length) { exhausted = true; break; }
    for (const card of await options.group(raw)) {
      if (seen.has(card.id)) continue;
      seen.add(card.id);
      collected.push(card);
    }
    if (raw.length < batchSize) { exhausted = true; break; }
    const lastRaw = raw[raw.length - 1]!;
    cursor = {eaten_at: lastRaw.eaten_at, id: lastRaw.id};
  }
  return {cards: collected, rawCursor: cursor ? encodeFeedCursor(cursor) : null, exhausted};
}

/**
 * Page cursor for a grouped list, like the feed's: with a lookahead card the
 * next page starts after the last displayed card; when the pass cap stopped a
 * page early with more raw rows behind it, it continues from the last raw row
 * scanned; only a genuinely finished list returns null.
 */
export function groupedPageNext<Card extends {id: string; eaten_at: string}>(result: GroupedCardResult<Card>, pageSize: number): string | null {
  const hasLookahead = result.cards.length > pageSize;
  const last = result.cards[pageSize - 1];
  if (hasLookahead && last) return encodeFeedCursor({id: last.id, eaten_at: last.eaten_at});
  if (!result.exhausted && result.rawCursor) return result.rawCursor;
  return null;
}
