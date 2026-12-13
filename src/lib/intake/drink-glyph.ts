export type DrinkGlyph = 'coffee' | 'water' | 'cocktail' | 'wine' | 'beer' | 'tumbler';
export function drinkGlyph(label: string, kind: 'water' | 'caffeine' | 'alcohol', category?: string | null): DrinkGlyph {
  const name = label.toLowerCase(), cat = (category ?? '').toLowerCase();
  if (kind === 'alcohol') return /\bwine\b|champagne|prosecco|ワイン|シャンパン|スパークリング/.test(name) || cat === 'wine' ? 'wine' : /\bbeer\b|lager|ale\b|stout|pilsner|bintang|ビール|ラガー|エール|スタウト|ピルスナー/.test(name) || cat === 'beer' ? 'beer' : 'cocktail';
  if (/coffee|espresso|latte|cappuccino|americano|\btea\b|matcha|コーヒー|珈琲|エスプレッソ|ラテ|カプチーノ|アメリカーノ|紅茶|緑茶|お茶|抹茶/.test(name)) return 'coffee';
  // Japanese labels too (Round 52 #455 JA board); 水 only as the whole name, so 水ようかん stays a tumbler.
  if (/^water\b|^(?:お?水|ミネラルウォーター)(?:$|[\s(（])/.test(name)) return 'water';
  return 'tumbler';
}
export const waterCups = (ml: number) => Math.max(1, Math.round(ml / 250));
