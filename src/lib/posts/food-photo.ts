/** #1771: a leftovers photo needs a food photo of the meal's own (kind photo, not marked as
 * leftovers). public.meal_has_food_photo (0157) is the same rule on the server. */
export const hasFoodPhoto=(media:readonly {kind?:string;not_eaten?:boolean}[]|undefined)=>
 Boolean(media?.some(item=>item.kind==='photo'&&item.not_eaten!==true));
