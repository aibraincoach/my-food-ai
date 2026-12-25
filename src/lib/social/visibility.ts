import {normalizeHandle} from '../auth/handle';
import {DISPLAY_NAME_MAX_LENGTH} from './display-name';
export const MEAL_VISIBILITIES=['only_me','followers','everyone'] as const;
export type MealVisibility=typeof MEAL_VISIBILITIES[number];
export function isMealVisibility(value:unknown):value is MealVisibility{
 return typeof value==='string'&&MEAL_VISIBILITIES.some(level=>level===value);
}
export const FOLLOW_ACTIONS=['request','approve','decline','remove','cancel','unfollow','follow_back'] as const;
export type FollowAction=typeof FOLLOW_ACTIONS[number];
export function isFollowAction(value:unknown):value is FollowAction{
 return typeof value==='string'&&FOLLOW_ACTIONS.some(action=>action===value);
}
/** How this person can be followed back: at once, or with a request they must approve (they once said no). */
export type FollowBack='at_once'|'request';
export const isFollowBack=(value:unknown):value is FollowBack=>value==='at_once'||value==='request';
/** What approve_follow answers. 'approved_but_changed': approved, but following back isn't what the button said any more, so nothing else was written. */
export const APPROVE_ANSWERS=['gone','not_waiting','approved','approved_and_following','approved_and_requested','approved_but_changed'] as const;
export type ApproveAnswer=typeof APPROVE_ANSWERS[number];
export const isApproveAnswer=(value:unknown):value is ApproveAnswer=>APPROVE_ANSWERS.some(answer=>answer===value);
export function socialHandle(value:unknown):string|null{
 return normalizeHandle(value);
}
export function socialSearchQuery(value:unknown):string|null{
 if(typeof value!=='string')return null;
 const query=value.trim(),length=[...query].length;
 return length>=1&&length<=DISPLAY_NAME_MAX_LENGTH&&!query.includes('\0')?query:null;
}
