/** Read an explicit ml token only; grams and package names never imply volume. */
export function retainedDrinkVolume(portionText:string|null|undefined):number|null {
 const volume=portionText?.match(/(?:^|[\s(])(\d+(?:\.\d+)?)\s*ml\b/i);
 if(!volume)return null;
 const ml=Number(volume[1]);
 return Number.isFinite(ml)&&ml>0?ml:null;
}

/** Display and intake projection use whole ml within the supported portion range. */
export function photoDrinkVolume(portionText:string|null|undefined):number|null {
 const volume=retainedDrinkVolume(portionText);
 if(volume===null)return null;
 const ml=Math.round(volume);
 return ml>=1&&ml<=5000?ml:null;
}
