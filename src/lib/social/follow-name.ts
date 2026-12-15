import type {MealEngagement} from './engagement';

type FollowState = MealEngagement['follow_state'] | null | undefined;

export function followNameKey(state: FollowState, joinRequired = false) {
  if (state === 'accepted') return 'followName.following';
  if (state === 'pending') return 'followName.requested';
  return joinRequired ? 'followName.join' : 'followName.follow';
}
