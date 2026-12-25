'use client';
import {useTranslations} from 'next-intl';
import Link from 'next/link';
import {AudienceIcon} from '@/components/social/AudienceSheet';
import ProfileNutritionTile from '@/components/ProfileNutritionTile';
import type {ReactNode} from 'react';
import type {GridPost} from '@/lib/posts/grid';
import {hasNumbers,type SharedNumbers} from '@/lib/social/shared-numbers';
export type MealGridPost=Pick<GridPost,'id'|'caption'|'status'|'eaten_at'|'photoUrl'|'items'|'isDrink'> & Partial<Pick<GridPost,'created_at'|'visibility'|'shared_by_link'>> & {sharedNumbers?:SharedNumbers;waitsForPhoto?:boolean};
/** Same tiles for own and followed profiles; owner metadata stays on own tiles. */
export default function MealGrid({posts,shared=false,complete=true,children}:{posts:MealGridPost[];shared?:boolean;complete?:boolean;children?:ReactNode}){
 const t=useTranslations('profile'),ts=useTranslations('social'),tshare=useTranslations('post.share');
 return <div data-readiness-list={!shared||undefined} data-profile-grid={shared?undefined:true} data-shared-grid={shared||undefined} data-lists-all={!shared&&complete||undefined} className={'grid grid-cols-3 gap-0.5 desktop:gap-1 '+(shared?'border-t border-hairline':'mt-3 desktop:mt-7 desktop:border-t desktop:border-hairline desktop:pt-1')}>
  {posts.map(post=><Link key={post.id} data-desktop-post={shared?undefined:post.id} data-post-id={post.id} data-post-status={post.status} data-post-created={shared?undefined:post.created_at} href={(shared?'/social/':'/posts/')+post.id} aria-label={post.caption||t('openPost')} className="relative desktop:rounded-[4px] flex aspect-square min-w-0 items-center justify-center overflow-hidden bg-card text-tile-kcal tabular-nums">
   {!shared&&post.shared_by_link&&<span className="absolute bottom-1 left-1 right-1 rounded bg-surface-94 px-1 text-[10px]">{tshare('sharedByLink')}</span>}
   {!shared&&post.visibility&&<span aria-label={ts(`levels.${post.visibility}`)} title={ts(`levels.${post.visibility}`)} className="absolute right-1.5 top-1.5 z-10 flex size-6 items-center justify-center rounded-circle bg-surface-94"><AudienceIcon level={post.visibility} size={14}/></span>}
   {post.photoUrl?
    // Authenticated and opaque capability images both bypass the public optimizer.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={post.photoUrl} alt={post.caption||t('meal')} loading="lazy" decoding="async" width={640} height={640} className="h-full w-full object-cover"/>
    :shared&&(post.waitsForPhoto||!hasNumbers({numbers:post.sharedNumbers}))?!post.waitsForPhoto&&<span data-i18n-stored="caption" className="line-clamp-4 p-2 text-center text-detail [overflow-wrap:anywhere]">{post.caption}</span>
    :post.status!=='ready'?<span className="text-meta text-muted">{t(post.status==='failed'?'analyseFailed':post.status==='needs_input'?'needsInput':'processing')}</span>:<ProfileNutritionTile post={post}/>}
  </Link>)}
  {children}
 </div>;
}
