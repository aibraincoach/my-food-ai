// #1592: venue-data notice text is derived only from venue-data-countries.json.
import countryCodes from './venue-data-countries.json';

const EN_NAMES: Record<string, string> = {
  CA: 'Canada',
  US: 'United States',
  JP: 'Japan',
  ID: 'Indonesia',
  VN: 'Vietnam',
  TH: 'Thailand',
  MY: 'Malaysia',
  SG: 'Singapore',
};

const JA_NAMES: Record<string, string> = {
  CA: 'カナダ',
  US: 'アメリカ',
  JP: '日本',
  ID: 'インドネシア',
  VN: 'ベトナム',
  TH: 'タイ',
  MY: 'マレーシア',
  SG: 'シンガポール',
};

function sortedCodes(): string[] {
  return [...new Set(countryCodes)].sort();
}

function formatEnglishList(names: string[]): string {
  if (names.length === 0) return '';
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function loadedVenueCountryCodes(): string[] {
  return sortedCodes();
}

export function formatOvertureFilteredNoticeEn(): string {
  const names = sortedCodes().map((code) => EN_NAMES[code] ?? code);
  return `This data is a filtered subset of Overture Maps Places: only food and drink places with confidence >= 0.7 in ${formatEnglishList(names)}, re-tiled for the app.`;
}

export function formatOvertureBodyEn(): string {
  const names = sortedCodes().map((code) => EN_NAMES[code] ?? code);
  return `Restaurant and place names come from Overture Maps Places. This data is a filtered subset: only food and drink places with confidence 0.7 or higher in ${formatEnglishList(names)}, re-tiled for this app.`;
}

function formatJapaneseList(names: string[]): string {
  if (names.length === 0) return '';
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]}と${names[1]}`;
  return `${names.slice(0, -1).join('、')}、${names[names.length - 1]}`;
}

export function formatOvertureBodyJa(): string {
  const names = sortedCodes().map((code) => JA_NAMES[code] ?? EN_NAMES[code] ?? code);
  return `レストランや場所の名前は Overture Maps Places のデータです。${formatJapaneseList(names)}の飲食店のうち信頼度 0.7 以上のデータだけを、このアプリ用に加工しています。`;
}