type FollowState = 'accepted' | 'pending' | 'none' | null | undefined;

export function followNameKey(state: FollowState, joinRequired = false) {
  if (state === 'accepted') return 'followName.following';
  if (state === 'pending') return 'followName.requested';
  return joinRequired ? 'followName.join' : 'followName.follow';
}
