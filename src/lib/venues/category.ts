// #1592: display label for an Overture place category (taxonomy.primary).
import english from '../../../messages/en.json';

const enCategories = english.place.categories as Record<string, string>;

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
  if (translate) {
    try {
      return translate(`categories.${key}`);
    } catch {
      return translate('categories.unknown');
    }
  }
  return enCategories[key] ?? titleCase(key);
}

/** Distance shown on a place row: under 100 m reads "0.1 km", otherwise one decimal. */
export function formatVenueDistance(distanceM: number | null | undefined): string | null {
  if (typeof distanceM !== 'number' || !Number.isFinite(distanceM) || distanceM < 0) return null;
  const km = Math.max(0.1, Math.round(distanceM / 100) / 10);
  return `${km.toFixed(1)} km`;
}