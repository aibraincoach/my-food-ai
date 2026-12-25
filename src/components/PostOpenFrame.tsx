'use client';
import LiveNutritionCard from './LiveNutritionCard';
import MealShare from '@/components/MealShare';
import {useTranslations} from 'next-intl';
import {imageIdentity} from '@/lib/media/retained-image';
import {usePhotoRetry} from '@/lib/media/photo-retry';
import {feedPhotoSrcSet} from '@/lib/posts/feed-photo-url';
import {useState} from 'react';
import {desktopPhotoVars,photoBoxStyle} from '@/lib/media/photo-box';
import {recallPost} from '@/lib/posts/open-frame';
import type {FeedPost} from '@/lib/posts/feed';
import PostDetailSkeleton from '@/components/PostDetailSkeleton';
import PostActions from '@/components/PostActions';
import EstimateFeedbackRow from '@/components/EstimateFeedbackRow';
import PostCaption from '@/components/PostCaption';
import {usePostHandle,usePostAuthor,type PostAuthorRow} from '@/components/PostHandle';
import Avatar from '@/components/Avatar';
import {Shimmer} from '@/components/ui/Shimmer';

// Design 7b: the frame that shows in the same paint as the tap. It uses the
// feed's copy of the post, so nothing downloads again; the item rows shimmer
// until the detail replaces this frame without moving the photo.
export default function PostOpenFrame({id,desktopModal=false}:{id:string;desktopModal?:boolean}) {
 const post=recallPost(id);
 if(!post)return <PostDetailSkeleton/>;
 return desktopModal?<DesktopFrame post={post}/>:<PhoneFrame post={post}/>;
}

const frameAuthor=(post:FeedPost):PostAuthorRow|null=>{const row=post as FeedPost&{handle?:string;avatar_media_id?:string|null};return row.user_id?{userId:row.user_id,handle:row.handle??'',avatarMediaId:row.avatar_media_id??null}:null;};
function Header({post,height}:{post:FeedPost;height:string}) {
 const row=post as FeedPost&{handle?:string;avatar_media_id?:string|null};
 const author=usePostAuthor(frameAuthor(post));
 const handle=usePostHandle(row.handle,author.userId?{userId:author.userId,handle:author.handle,avatarMediaId:author.avatarMediaId}:null);
 return <div className={`flex ${height} items-center gap-[10px] px-inset`}><Avatar handle={handle} userId={author.userId} mediaId={author.avatarMediaId} sizePx={32} textClassName="text-avatar"/><span className="min-w-0 flex-1 truncate text-handle">{handle}</span>{post.status==='ready'&&post.visibility==='everyone'&&post.share_code&&<MealShare postId={post.id} code={post.share_code} caption={post.caption}/>}</div>;
}

function Photo({post,desktop=false}:{post:FeedPost;desktop?:boolean}) {
 const t=useTranslations('post');
 const slide=post.slides.find(slide=>slide.kind!=='card');
 const url=slide?.url??post.photoUrl;
 const [failedSharp,setFailedSharp]=useState<string|null>(null);
 // #1848: retry the same address at 1 s, 3 s and 8 s; empty box until the last try fails.
 const retry=usePhotoRetry(url);
 if(!url)return <LiveNutritionCard items={post.items} eatenAt={post.eaten_at} post={post} drink={post.drink}/>;
 // eslint-disable-next-line @next/next/no-img-element
 return <div className="relative w-full overflow-hidden bg-card" style={desktop?undefined:photoBoxStyle(slide)}>{retry.retrying||retry.failed?<div className="size-full bg-card" aria-hidden="true"/>:<img key={retry.key} src={url} srcSet={failedSharp!==imageIdentity(url)?feedPhotoSrcSet(url):undefined} onError={()=>{setFailedSharp(imageIdentity(url));retry.onError();}} onLoad={()=>retry.onLoad()} crossOrigin="anonymous" sizes="(min-width: 1024px) 520px, 100vw" alt={post.caption||t('mealPhoto')} draggable={false} className="h-full w-full object-contain"/>}
  {retry.failed&&<span role="status" className="absolute bottom-3 left-3 rounded-field bg-surface px-2 text-meta text-text">{t('mealPhotoFailed')}</span>}</div>;
}

function Rows() {
 const t=useTranslations('post');
 return <div className="flex flex-col gap-3 px-inset pt-3" role="status" aria-label={t('loadingMeal')}><Shimmer width="70%"/><Shimmer width="45%"/><Shimmer width="60%"/></div>;
}

function PhoneFrame({post}:{post:FeedPost}) {
 const handle=usePostAuthor(frameAuthor(post)).handle;
 return <div className="flex flex-col pb-6" data-post-open-frame>
  <Header post={post} height="h-[52px]"/>
  <Photo post={post}/>
  {post.status==='ready'?<EstimateFeedbackRow postId={post.id} modelCommentId={post.modelCommentId??null} fingerprint={post.analysisFingerprint??null} className="px-inset pt-2"/>:null}
  <PostActions detail owner={(post.follow_state??'self')==='self'} post={post} postId={post.id} modelCommentId={post.modelCommentId??null} fingerprint={post.analysisFingerprint??null} saved={Boolean(post.saved_meal_id)}/>
  <div className="px-inset"><PostCaption postId={post.id} handle={handle} caption={post.caption}/></div>
  <Rows/>
 </div>;
}

function DesktopFrame({post}:{post:FeedPost}) {
 const handle=usePostAuthor(frameAuthor(post)).handle;
 return <div className="desktop-post-content" data-post-open-frame style={desktopPhotoVars(post.slides.find(slide=>slide.kind!=='card'))}>
  <Photo post={post} desktop/>
  <div className="desktop-post-record"><Header post={post} height="h-14"/><div className="desktop-post-scroll"><div className="px-inset"><PostCaption postId={post.id} handle={handle} caption={post.caption}/></div><Rows/></div></div>
 </div>;
}
