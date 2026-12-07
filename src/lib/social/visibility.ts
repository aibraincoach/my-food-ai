import {normalizeHandle} from '../auth/handle';
import {DISPLAY_NAME_MAX_LENGTH} from './display-name';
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
 if(typeof value!=='string')return null;
 const query=value.trim(),length=[...query].length;
 return length>=1&&length<=DISPLAY_NAME_MAX_LENGTH&&!query.includes('\0')?query:null;
}
