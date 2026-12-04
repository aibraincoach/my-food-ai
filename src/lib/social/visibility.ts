import {normalizeHandle} from '../auth/handle';
export const MEAL_VISIBILITIES=['only_me','followers','everyone'] as const;
export type MealVisibility=typeof MEAL_VISIBILITIES[number];
export function isMealVisibility(value:unknown):value is MealVisibility{
 return typeof value==='string'&&MEAL_VISIBILITIES.some(level=>level===value);
}
export const FOLLOW_ACTIONS=['request','approve','decline','remove','cancel','unfollow'] as const;
export type FollowAction=typeof FOLLOW_ACTIONS[number];
export function isFollowAction(value:unknown):value is FollowAction{
 return typeof value==='string'&&FOLLOW_ACTIONS.some(action=>action===value);
}
export function socialHandle(value:unknown):string|null{
 return normalizeHandle(value);
}
export function socialSearchQuery(value:unknown):string|null{
 const query=normalizeHandle(value);
 return query&&[...query].length>=2?query:null;
}
