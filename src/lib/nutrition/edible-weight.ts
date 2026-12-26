// #1817: food-table figures are for the part that is eaten. A food named with its shell or bone gets no number until
// the model says it left that part out of the weight. Whole phrases only: pasta shells and soft-shell crab are eaten.
import {parseUnavailable} from '../fdc/unavailable.ts';
const WITH_INEDIBLE=/\b(?:in[- ](?:(?:the|its|their)[- ])?shells?|shell[- ]on|on the half[- ]shell|bone[- ]in|on the bone|whole (?:crabs?|lobsters?))\b|(?:殻|骨)(?:付|つ)き/i;
const INEDIBLE_PARTS=['shell','bone','peel','stone','other'] as const;
export type InediblePart=typeof INEDIBLE_PARTS[number];
export const readInediblePart=(value:unknown):InediblePart|null=>INEDIBLE_PARTS.find(part=>part===value)??null;
/** A food whose number is missing for this reason keeps the gap until someone changes its name or amount. */
export const keepsEdibleGap=(row:{source_ref?:unknown}|null|undefined)=>parseUnavailable(row?.source_ref)?.code==='edible_weight_unknown';
/** `undefined`: nobody was asked, as for a typed drink or an older answer. */
export function edibleWeightUnknown(name:string,part:InediblePart|null|undefined,portionText?:string|null):boolean{return part===null&&(WITH_INEDIBLE.test(name)||WITH_INEDIBLE.test(portionText??''));}
