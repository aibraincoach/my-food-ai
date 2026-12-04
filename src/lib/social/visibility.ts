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
 if(typeof value!=='string'||!value.trim()||[...value.trim()].length>40||value.includes('\0'))return null;
 return value.trim();
}
