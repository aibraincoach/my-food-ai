import type {FdcFood} from './client';
// Published records of plain foods and dishes. USDA's Branded records stay out, so a manufacturer is never shown as a plain food.
const GENERIC=new Set(['Foundation','SR Legacy','Survey (FNDDS)','UK CoFID','Canada CNF','Japan STFC']);
export const isGenericReference=(food:Pick<FdcFood,'dataType'>):boolean=>GENERIC.has(food.dataType);
