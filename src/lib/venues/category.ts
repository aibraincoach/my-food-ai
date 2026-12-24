// #1592: display label for an Overture place category (taxonomy.primary).
const LABELS: Record<string, string> = {
  coffee_shop: 'Café',
  cafe: 'Café',
  restaurant: 'Restaurant',
  fast_food_restaurant: 'Fast food',
  bar: 'Bar',
  bakery: 'Bakery',
  dessert_shop: 'Dessert',
  ice_cream_shop: 'Ice cream',
  food_court: 'Food court',
  pizza_restaurant: 'Pizza',
  japanese_restaurant: 'Japanese',
  chinese_restaurant: 'Chinese',
  mexican_restaurant: 'Mexican',
  italian_restaurant: 'Italian',
  indian_restaurant: 'Indian',
  thai_restaurant: 'Thai',
  vietnamese_restaurant: 'Vietnamese',
  malaysian_restaurant: 'Malaysian',
  indonesian_restaurant: 'Indonesian',
  american_restaurant: 'American',
  burger_restaurant: 'Burgers',
  seafood_restaurant: 'Seafood',
  breakfast_restaurant: 'Breakfast',
  sandwich_shop: 'Sandwiches',
  deli: 'Deli',
  tea_house: 'Tea',
  juice_bar: 'Juice',
  food_delivery_service: 'Food delivery',
};

export function venueCategoryLabel(category: string | null | undefined, translate?: (key: string) => string): string | null {
  const value = (category ?? '').trim();
  if (!value) return null;
  const key = value.toLowerCase();
  if (translate && LABELS[key]) {
    try { return translate(`categories.${key}`); } catch { /* fall through to the English label */ }
  }
  if (LABELS[key]) return LABELS[key];
  return key.split(/[_\s-]+/).filter(Boolean).map(word => word[0].toUpperCase() + word.slice(1)).join(' ');
}

/** Distance shown on a place row: under 100 m reads "0.1 km", otherwise one decimal. */
export function formatVenueDistance(distanceM: number | null | undefined): string | null {
  if (typeof distanceM !== 'number' || !Number.isFinite(distanceM) || distanceM < 0) return null;
  const km = Math.max(0.1, Math.round(distanceM / 100) / 10);
  return `${km.toFixed(1)} km`;
}
