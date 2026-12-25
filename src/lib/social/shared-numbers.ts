import type {SharedCard} from './read';
/** #2019: a shared meal is there before its numbers. One word says how they stand, and never why. */
export type SharedNumbers='coming'|'updating'|'none'|'ready';
const WORDS:readonly unknown[]=['coming','updating','none','ready'];
type Stands={numbers?:SharedNumbers};
/** A database from before #2019 sends no word, and only finished meals. */
export const numbersOf=(card:Stands):SharedNumbers=>WORDS.includes(card.numbers)?card.numbers as SharedNumbers:'ready';
/** Whether the items add up to what was eaten. Without that there is no total to show, not even 0. */
export const hasNumbers=(card:Stands):boolean=>{const word=numbersOf(card);return word==='ready'||word==='updating';};
/** A group's total is only as complete as its least complete meal. */
export function groupNumbers(members:readonly Stands[]):SharedNumbers{
 const words=members.map(numbersOf);
 return (['coming','none','updating'] as const).find(word=>words.includes(word))??'ready';
}
/** What meals taken as one share: every photo, every frame still waiting, and one word for the numbers. */
export const groupedParts=(members:readonly SharedCard[])=>({
 photos:members.flatMap(member=>member.photos),pending_photos:members.flatMap(member=>member.pending_photos??[]),
 items:members.flatMap(member=>member.items),numbers:groupNumbers(members),
});
/** A page opened before #2019 would show such a meal as 0 calories. It doesn't ask for them, so it isn't sent any. */
export const UNFINISHED_PARAM='unfinished';
export const takesUnfinished=(params:URLSearchParams)=>params.get(UNFINISHED_PARAM)==='1';
export const forPage=<T extends Stands>(cards:readonly T[],unfinished:boolean):T[]=>unfinished?[...cards]:cards.filter(hasNumbers);
