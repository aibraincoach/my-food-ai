'use client';

import {useRef, useState} from 'react';
import {abortSignals} from '@/lib/cancellation';
import {followResult} from '@/lib/social/follow-onboarding';
import {fetchAs} from '@/lib/auth/fetch-as';
import {useDrawnFor} from '@/lib/auth/use-drawn-for';

export type FollowRequest = 'accepted' | 'pending' | 'sending' | 'failed';

export function useDiscoverFollow() {
  const [followRequests,setFollowRequests]=useState(()=>new Map<string,FollowRequest>());
  const [failure,setFailure]=useState(0);
  const following=useRef(new Set<string>());
  const drawnFor=useDrawnFor();
  async function follow(handle: string) {
    if (following.current.has(handle)) return;
    following.current.add(handle);
    const setRequest = (state: FollowRequest) => setFollowRequests(previous => new Map(previous).set(handle, state));
    setRequest('sending');
    try {
      const response = await fetchAs(drawnFor.current,'/api/social/follow', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({action: 'request', handle}),
        signal: abortSignals.timeout(8000),
      });
      if (!response.ok) throw Error();
      setRequest(followResult((await response.json()).result));
    } catch {
      setRequest('failed');
      setFailure(previous=>previous+1);
    } finally {
      following.current.delete(handle);
    }
  }
  return {followRequests,failure,follow};
}
