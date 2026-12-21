export type SavedPlace = {id: string; name: string; meal_count: number};

export type MealPlaceView = {
  place_id: string | null;
  name: string | null;
  meal_count: number | null;
  has_location: boolean;
};

export const PLACE_NAME_MAX = 40;

export function placeNameLength(name: string): number {
  return [...name].length;
}

export function trimPlaceName(name: string): string {
  return name.trim();
}

export function placeNameTooLong(name: string): boolean {
  return placeNameLength(trimPlaceName(name)) > PLACE_NAME_MAX;
}