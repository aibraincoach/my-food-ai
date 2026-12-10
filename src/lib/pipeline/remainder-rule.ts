// post_items.not_eaten_grams stores int4. Reject unrepresentable amounts rather
// than silently rounding a photo into a different consumed quantity.
export function requireStorableLeftovers(grams:number){
 if(!Number.isSafeInteger(grams)||grams<0||grams>2147483647)throw Error('leftovers_quantity_unrepresentable');
}

/** The consumed record is the original quantity minus the photographed quantity. */
export interface RemainderEstimate { index:number; remaining_grams:number; total_count:number|null; remaining_count:number|null; unit:string|null }
export function remainderRule(grams:number, estimate:RemainderEstimate) {
 if(!Number.isFinite(grams)||grams<0||!Number.isFinite(estimate.remaining_grams)||estimate.remaining_grams<0||estimate.remaining_grams>grams)throw new Error('Invalid photo quantities.');
 requireStorableLeftovers(estimate.remaining_grams);
 const notEaten=estimate.remaining_grams;
 const consumed=Math.max(0,grams-notEaten);
 const total=estimate.total_count, count=estimate.remaining_count;
 const unit=estimate.unit?.trim();
 const counted=Number.isInteger(total)&&Number.isInteger(count)&&total!>0&&count!>=0&&count!<=total!&&!!unit&&unit.length<=32;
 if(counted&&((count===0&&notEaten!==0)||(count===total&&consumed!==0)))throw Error('leftovers_photo_mismatch');
 return { consumedGrams:consumed, notEatenGrams:notEaten,
  consumedQuantity:{grams:consumed,count:counted?total!-count!:null,total:counted?total!:null,unit:counted?unit!:null},
  notEatenQuantity:{grams:notEaten,count:counted?count!:null,total:counted?total!:null,unit:counted?unit!:null},
  countText:counted?`${total!-count!} of ${total} ${unit}`:null,
  notEatenCountText:counted?`${count} ${unit}`:null,
  consumedText:counted?`${total!-count!} of ${total} ${unit}`:`${Math.round(consumed)} g`,
  notEatenText:counted?`${count} ${unit}`:`${Math.round(notEaten)} g` };
}
