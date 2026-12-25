import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {FdcFood} from '../fdc/client';
import {declaredPortionsFromDetail, portionsFromDetail} from '../nutrition/units';
import {USDA_CANONICAL_NAMES} from '../nutrition/usda-canonical-names';
import {ioError} from '../worker/errors';
import {tableSource, type TableRef} from './refs';

export const FOOD_TABLES = ['usda-foundation', 'usda-fndds', 'usda-sr', 'uk', 'canada', 'japan'] as const;
export type FoodTable = typeof FOOD_TABLES[number];
const USDA_TABLES: FoodTable[] = ['usda-foundation', 'usda-fndds', 'usda-sr'];
/** One published food, per 100 g. A nutrient the publisher only found a trace of is in `marks`, never a made-up zero. */
export type ReferenceFood = {table: FoodTable; record: string; release: string; name: string; otherNames: string | null; foodGroup: string | null;
  nutrients: Record<string, number>; marks: Record<string, 'trace' | 'not_measured'>; portions: unknown[]};

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
export function parseReferenceFood(row: unknown): ReferenceFood {
  if (!isObject(row) || !FOOD_TABLES.includes(row.food_table as FoodTable) || typeof row.record !== 'string' || !row.record || typeof row.name !== 'string' || !row.name.trim()
    || typeof row.release !== 'string' || !isObject(row.nutrients) || !Object.values(row.nutrients).every(value => typeof value === 'number' && Number.isFinite(value))
    || !isObject(row.marks) || !Object.values(row.marks).every(value => value === 'trace' || value === 'not_measured') || !Array.isArray(row.portions)) throw new Error('Reference food record is invalid.');
  return {table: row.food_table as FoodTable, record: row.record, release: row.release, name: row.name, otherNames: typeof row.other_names === 'string' ? row.other_names : null,
    foodGroup: typeof row.food_group === 'string' ? row.food_group : null, nutrients: row.nutrients as Record<string, number>, marks: row.marks as ReferenceFood['marks'], portions: row.portions};
}

const DATA_TYPE: Record<FoodTable, string> = {'usda-foundation': 'Foundation', 'usda-fndds': 'Survey (FNDDS)', 'usda-sr': 'SR Legacy', uk: 'UK CoFID', canada: 'Canada CNF', japan: 'Japan STFC'};
const KCAL = new Set([1008, 2047, 2048]), IU = new Set([1104, 1110]);
const GRAMS = new Set([1003, 1004, 1005, 1018, 1051, 1063, 1079, 1258, 1292, 1293, 2000]);
const MICROGRAMS = new Set([1103, 1105, 1106, 1114, 1177, 1178, 1185, 1186, 1190]);
/** Every table is stored in USDA's unit for the nutrient. */
export const nutrientUnit = (id: number): string => KCAL.has(id) ? 'KCAL' : IU.has(id) ? 'IU' : GRAMS.has(id) ? 'G' : MICROGRAMS.has(id) ? 'UG' : 'MG';

// The publishers' group codes, in the category words the matcher's checks and the drink rules already read. A group
// that doesn't settle the kind of food stays unnamed, and the record's own name decides.
const JAPAN_GROUP: Record<string, string> = {'03': 'sweets', '07': 'fruits and fruit juices', '14': 'fats and oils', '15': 'sweets', '16': 'beverages', '17': 'sauces and condiments'};
const CANADA_GROUP: Record<string, string> = {'4': 'fats and oils', '9': 'fruits and fruit juices', '14': 'beverages', '19': 'sweets'};
const UK_GROUP: [string, string][] = [['BAR', 'milk products'], ['BAB', 'milk'], ['BAE', 'milk'], ['BAH', 'milk'], ['BAK', 'milk'], ['FC', 'fruit juice'], ['F', 'fruits and fruit juices'],
  ['O', 'fats and oils'], ['P', 'beverages'], ['SE', 'sweets'], ['SC', 'sweets'], ['WC', 'sauces and condiments'], ['WE', 'sauces and condiments']];
function category({table, foodGroup}: ReferenceFood): string | undefined {
  if (foodGroup === null) return undefined;
  if (table === 'japan') return JAPAN_GROUP[foodGroup];
  if (table === 'canada') return CANADA_GROUP[foodGroup];
  if (table === 'uk') return UK_GROUP.find(([code]) => foodGroup.startsWith(code))?.[1];
  return foodGroup.trim().toLowerCase();
}

/** The one shape the matcher, its checks and the scaler work on, whichever table the record is from. */
export function referenceFood(row: ReferenceFood): FdcFood {
  const usda = USDA_TABLES.includes(row.table), detail = {foodPortions: row.portions};
  const nutrient = (key: string) => ({nutrientId: Number(key), nutrientName: USDA_CANONICAL_NAMES[Number(key)] ?? key, unitName: nutrientUnit(Number(key))});
  const marks = Object.entries(row.marks).map(([key, marker]) => ({...nutrient(key), marker}));
  return {fdcId: usda ? Number(row.record) : 0, ...(usda ? {} : {sourceRef: `${row.table === 'japan' ? 'mext' : row.table}:${row.record}` as TableRef}),
    description: row.name, ...(row.otherNames ? {additionalDescriptions: row.otherNames} : {}), dataType: DATA_TYPE[row.table], foodCategory: category(row),
    foodNutrients: Object.entries(row.nutrients).map(([key, value]) => ({...nutrient(key), value})), ...(marks.length ? {nutrientMarks: marks} : {}),
    ...(usda ? {portions: portionsFromDetail(detail), declaredPortions: declaredPortionsFromDetail(detail)} : {portions: [], declaredPortions: []})};
}

/** Up to 30 candidates over every table on our own server, best first. The caller's checks and the chooser decide. */
export async function searchReferenceFoods(admin: SupabaseClient, query: string, signal?: AbortSignal, japaneseName?: string | null): Promise<FdcFood[]> {
  const request = admin.rpc('search_reference_foods', {p_query: query, p_name_ja: japaneseName ?? null});
  const {data, error, status} = await (signal ? request.abortSignal(signal) : request);
  if (error) throw ioError('Food tables could not be read.', error, status);
  if (!Array.isArray(data)) throw new Error('Food table search returned invalid records.');
  return data.map(row => referenceFood(parseReferenceFood(row)));
}

/** The record a stored item names, or null when no table holds it (a USDA branded or withdrawn record). */
export async function readReferenceFood(admin: SupabaseClient, ref: string, signal?: AbortSignal): Promise<FdcFood | null> {
  const source = tableSource(ref), tables = source === null ? USDA_TABLES : [source === 'mext' ? 'japan' : source];
  const request = admin.from('all_reference_foods').select('*').in('food_table', tables).eq('record', ref.slice(ref.indexOf(':') + 1)).limit(1);
  const {data, error, status} = await (signal ? request.abortSignal(signal) : request);
  if (error) throw ioError('Food tables could not be read.', error, status);
  if (!Array.isArray(data)) throw new Error('Food table read returned invalid records.');
  return data[0] ? referenceFood(parseReferenceFood(data[0])) : null;
}
