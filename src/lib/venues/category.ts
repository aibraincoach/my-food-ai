// #1592: display label for an Overture place category (taxonomy.primary).
import labels from './venue-type-labels.json';

const UNKNOWN_JA = '飲食店';
type LabelEntry = {en: string; ja: string};

function titleCase(key: string) {
  return key
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map(word => word[0].toUpperCase() + word.slice(1))
    .join(' ');
}

export function venueCategoryLabel(category: string | null | undefined, translate?: (key: string) => string): string | null {
  const value = (category ?? '').trim();
  if (!value) return null;
  const key = value.toLowerCase();
  const entry = (labels as Record<string, LabelEntry>)[key];
  if (translate) {
    try {
      return translate(`categories.${key}`);
    } catch {
      if (entry?.ja) return entry.ja;
      return UNKNOWN_JA;
    }
  }
  if (entry?.en) return entry.en;
  return titleCase(key);
}

/** Distance shown on a place row: under 100 m reads "0.1 km", otherwise one decimal. */
export function formatVenueDistance(distanceM: number | null | undefined): string | null {
  if (typeof distanceM !== 'number' || !Number.isFinite(distanceM) || distanceM < 0) return null;
  const km = Math.max(0.1, Math.round(distanceM / 100) / 10);
  return `${km.toFixed(1)} km`;
}