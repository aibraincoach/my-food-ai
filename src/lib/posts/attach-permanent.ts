/** Attachment refusals no retry can change (#1771). The client shows them with Remove only and
 * never resends; every other failure keeps Try again. Shared by the route and the upload manager. */
export const PERMANENT_ATTACH_REFUSALS:ReadonlySet<string>=new Set([
 'attachment_needs_food_photo',
 'attachment_meal_has_drink',
 'attachment_photo_limit',
 'attachment_meal_missing',
 'attachment_refused',
]);
