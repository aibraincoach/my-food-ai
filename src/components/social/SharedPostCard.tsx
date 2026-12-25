'use client';
import type {ComponentProps} from 'react';
import PostCard from '@/components/PostCard';
import {socialCardPost} from '@/lib/social/card';
import type {SharedCard} from '@/lib/social/read';
import {useSharedCard} from './use-shared-card';
/** Another person's meal, which fills in by itself while it's on screen. */
export default function SharedPostCard({card:initial,...props}:{card:SharedCard}&Omit<ComponentProps<typeof PostCard>,'post'|'upload'>){
 const {card,element}=useSharedCard(initial);
 return <div ref={element}><PostCard {...props} post={socialCardPost(card)}/></div>;
}
