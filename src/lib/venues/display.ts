/** Trim display glitches in venue names (stray space before a closing bracket). */
export function displayVenueName(name: string | null | undefined): string {
  if (!name) return '';
  return name.replace(/\s+(?=[\])])/g, '').trim();
}