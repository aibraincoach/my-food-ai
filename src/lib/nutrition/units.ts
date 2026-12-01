// Amounts a person can enter for an item. Everything is stored in grams; g and oz convert exactly, cup and piece
// need a gram weight that the matched FDC food states.
export const UNITS = ["g", "oz", "piece", "cup"] as const;
export type Unit = (typeof UNITS)[number];
export const OZ_G = 28.349523125;
export const isUnit = (value: unknown): value is Unit => typeof value === "string" && (UNITS as readonly string[]).includes(value);

export interface FoodPortion { unit: "cup" | "piece"; gramsPerUnit: number }

const MASS_OR_VOLUME = /^(g|gram|grams|oz|ounce|ounces|ml|milliliter|fl oz|tbsp|tablespoon|tsp|teaspoon|undetermined|racc|nlea serving)$/i;

// FDC detail: foodPortions[{amount, gramWeight, modifier, measureUnit:{name}}] for Foundation and SR Legacy foods,
// servingSize plus householdServingFullText ("0.75 cup", "1 cookie") for Branded foods.
export function portionsFromDetail(payload: unknown): FoodPortion[] {
  const food = payload as Record<string, unknown> | null;
  const out: FoodPortion[] = [];
  const push = (unit: FoodPortion["unit"], amount: unknown, grams: unknown) => {
    if (typeof amount === "number" && typeof grams === "number" && amount > 0 && grams > 0 && Number.isFinite(grams / amount)) out.push({ unit, gramsPerUnit: grams / amount });
  };
  if (Array.isArray(food?.foodPortions)) {
    for (const raw of food.foodPortions as unknown[]) {
      const p = raw as { amount?: unknown; gramWeight?: unknown; measureUnit?: { name?: unknown } } | null;
      const name = typeof p?.measureUnit?.name === "string" ? p.measureUnit.name.trim() : "";
      if (!name) continue;
      if (/^cups?$/i.test(name)) push("cup", p!.amount, p!.gramWeight);
      else if (!MASS_OR_VOLUME.test(name)) push("piece", p!.amount, p!.gramWeight);
    }
  }
  const household = typeof food?.householdServingFullText === "string" ? food.householdServingFullText.trim() : "";
  const serving = typeof food?.servingSize === "number" && String(food.servingSizeUnit).toLowerCase() === "g" ? food.servingSize : null;
  const match = /^(\d+(?:\.\d+)?(?:\s+\d+\/\d+)?|\d+\/\d+)\s+([a-z][a-z .-]*)/i.exec(household);
  if (serving && match) {
    const [whole, fraction] = match[1].split(/\s+/);
    const amount = fraction ? Number(whole) + Number(fraction.split("/")[0]) / Number(fraction.split("/")[1])
      : whole.includes("/") ? Number(whole.split("/")[0]) / Number(whole.split("/")[1]) : Number(whole);
    const word = match[2].trim().toLowerCase();
    if (/^cups?\b/.test(word)) push("cup", amount, serving);
    else if (!MASS_OR_VOLUME.test(word.split(/[\s(]/)[0])) push("piece", amount, serving);
  }
  return out;
}

// Grams for an amount in a unit, or null when the food states no weight for that unit.
export function toGrams(quantity: number, unit: Unit, portions: FoodPortion[]): number | null {
  if (!Number.isFinite(quantity) || quantity <= 0) return null;
  if (unit === "g") return quantity;
  if (unit === "oz") return quantity * OZ_G;
  const portion = portions.find((entry) => entry.unit === unit);
  return portion ? quantity * portion.gramsPerUnit : null;
}

export const roundGrams = (grams: number): number => Math.round(grams * 100) / 100;

// USDA full-record portions are explicit amount/gramWeight pairs. No default
// beverage density, cup size or guessed leaf/sprig equivalence is introduced.
export const DECLARED_PORTION_FORMAT=2;
// US customary units, not rounded metric cooking measures. NIST SP811 B.8:
// https://www.nist.gov/pml/special-publication-811/nist-guide-si-appendix-b-conversion-factors/nist-guide-si-appendix-b8
export const US_FL_OZ_ML=29.5735295625;
export const US_TBSP_ML=US_FL_OZ_ML/2;
export const US_CUP_ML=US_FL_OZ_ML*8;
export const US_TSP_ML=US_TBSP_ML/3;
export type DeclaredPortionUnit='ml'|'fl oz'|'tsp'|'tbsp'|'cup'|'sprig'|'wedge';
export type DeclaredPortion={unit:DeclaredPortionUnit;amount:number;gramWeight:number;description:string};
function declaredUnit(label:string):DeclaredPortionUnit|null{
 return /^(?:ml|millilit(?:er|re)s?)$/i.test(label)?'ml':/^(?:fl[ .]*oz|fluid ounces?)$/i.test(label)?'fl oz':/^(?:tsp|teaspoons?)$/i.test(label)?'tsp':/^(?:tbsp|tablespoons?)$/i.test(label)?'tbsp':/^cups?$/i.test(label)?'cup':/^sprigs?$/i.test(label)?'sprig':/^wedges?$/i.test(label)?'wedge':null;
}
export function declaredPortionsFromDetail(payload:unknown):DeclaredPortion[]{
 const food=payload as {foodPortions?:unknown};const result:DeclaredPortion[]=[];
 if(!Array.isArray(food?.foodPortions))return result;
 for(const raw of food.foodPortions){
  const p=raw as {amount?:unknown;gramWeight?:unknown;modifier?:unknown;portionDescription?:unknown;measureUnit?:{name?:unknown}};
  if(typeof p?.gramWeight!=='number'||p.gramWeight<=0||!Number.isFinite(p.gramWeight))continue;
  const measure=typeof p.measureUnit?.name==='string'?p.measureUnit.name.trim():'';
  const modifier=typeof p.modifier==='string'?p.modifier.trim():'';
  if(/with ice|\bNFS\b/i.test(modifier))continue;
  const label=(!measure||/^undetermined$/i.test(measure))?modifier:measure;
  let amount=p.amount,unit=declaredUnit(label),description=[measure,modifier].filter(Boolean).join(': ');
  // FNDDS declares the quantity in the complete description, with an opaque modifier code.
  // Do not extract an embedded bottle size or use an iced/unspecified portion.
  if(amount==null&&typeof p.portionDescription==='string'&&(!measure||measure==='undetermined')){
   const match=/^(\d+(?:\.\d+)?) (ml|milliliters?|millilitres?|fl oz|fluid ounces?|tsp|teaspoons?|tbsp|tablespoons?|cups?)(?: \(no ice\))?$/.exec(p.portionDescription.trim());
   if(!match)continue;amount=Number(match[1]);unit=declaredUnit(match[2]);description=p.portionDescription.trim();
  }
  if(unit&&typeof amount==='number'&&Number.isFinite(amount)&&amount>0)result.push({unit,amount,gramWeight:p.gramWeight,description});
 }
 return result;
}
const VOLUME_ML:Partial<Record<DeclaredPortionUnit,number>>={ml:1,'fl oz':US_FL_OZ_ML,tsp:US_TSP_ML,tbsp:US_TBSP_ML,cup:US_CUP_ML};
export function gramsFromDeclaredPortion(amount:number,unit:Exclude<DeclaredPortionUnit,'fl oz'>,portions:readonly DeclaredPortion[]):{grams:number;portion:DeclaredPortion}|null{
 if(!Number.isFinite(amount)||amount<=0)return null;
 const exact=portions.find(p=>p.unit===unit),volume=VOLUME_ML[unit];
 const p=exact??(volume?portions.find(p=>VOLUME_ML[p.unit]!==undefined):undefined);
 if(!p)return null;
 const grams=exact?amount/p.amount*p.gramWeight:amount*volume!/(p.amount*VOLUME_ML[p.unit]!)*p.gramWeight;
 return Number.isFinite(grams)&&grams>0?{grams,portion:p}:null;
}
export function isDeclaredPortion(value:unknown):value is DeclaredPortion{
 const p=value as DeclaredPortion|null;
 return !!p&&['ml','fl oz','tsp','tbsp','cup','sprig','wedge'].includes(p.unit)&&typeof p.amount==='number'&&Number.isFinite(p.amount)&&p.amount>0&&typeof p.gramWeight==='number'&&Number.isFinite(p.gramWeight)&&p.gramWeight>0&&typeof p.description==='string';
}
