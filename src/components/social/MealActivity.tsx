import Link from 'next/link';
import {getTranslations} from 'next-intl/server';
import Avatar from '@/components/Avatar';
import {LocalTime} from '@/components/LocalTime';
import type {MealActivity as Row} from '@/lib/social/activity';

export default async function MealActivity({rows,images,reportLabels,reportablePostIds}:{rows:Row[]|null;images:Record<string,string>;reportLabels?:Record<string,string>;reportablePostIds?:ReadonlySet<string>}) {
  const t=await getTranslations('discover');
  if(rows===null)return <p role="alert" className="px-screen-x py-6 text-[14px] text-muted">{t('loadFailed')}</p>;
  if(!rows.length)return <p className="px-screen-x py-8 text-center text-[14px] text-muted">{t('emptyActivity')}</p>;
  return <ul className="px-screen-x">{rows.map(row=><li key={row.reply_id??row.post_id} className="border-b border-hairline">
    <Link href={'/posts/'+row.post_id+(row.reply_id?'#meal-comment-'+row.reply_id:'#meal-comments')}
      className="flex min-h-[72px] items-center gap-3 py-2.5">
      <Avatar handle={row.actor_handle} sizePx={38}/>
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-[14px]">
          {row.kind==='reply'
            ?t('commentActivity',{handle:'@'+row.actor_handle,body:row.reply_body??''})
            :row.other_likes?t('groupedLikeActivity',{handle:'@'+row.actor_handle,count:row.other_likes})
              :t('likeActivity',{handle:'@'+row.actor_handle})}
        </p>
        <p className="mt-1 text-[12px] text-muted"><LocalTime value={row.occurred_at}/></p>
      </div>
      {images[row.post_id]&&<img className="size-11 rounded-[8px] object-cover" src={images[row.post_id]} width={44} height={44} alt="" loading="lazy"/>}
    </Link>
    {reportablePostIds?.has(row.post_id)?<Link href={'/posts/'+row.post_id+'?report=1'} aria-label={reportLabels?.[row.post_id]?t('reportWrongNumberAccessible',{meal:reportLabels[row.post_id]}):t('reportWrongNumber')} className="inline-flex min-h-tap items-center px-screen-x pb-2.5 text-[13px] underline">{t('reportWrongNumber')}</Link>:null}
  </li>)}</ul>;
}
