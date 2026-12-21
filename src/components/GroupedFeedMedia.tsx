'use client';
import DoubleTap from '@/components/DoubleTap';
import {MealPhoto, SharedPhotoLink} from '@/components/Carousel';
import {useLocale, useTranslations} from 'next-intl';
import {formatNumber} from '@/i18n/format';
import type {FeedPost} from '@/lib/posts/feed';

type Slide = FeedPost['slides'][number];

/** Round 106 §5: one large photo, two small, and a +N badge for the rest. */
export default function GroupedFeedMedia({
  slides,
  caption,
  postId,
  href,
  readOnly,
  modelCommentId,
  fingerprint,
  priority,
}: {
  slides: Slide[];
  caption: string;
  postId: string;
  href?: string;
  readOnly?: boolean;
  modelCommentId: string | null;
  fingerprint: string | null;
  priority?: boolean;
}) {
  const t = useTranslations('post');
  const locale = useLocale();
  const photos = slides.filter(s => s.kind !== 'card' && s.url);
  const [hero, second, third] = photos;
  if (!hero) return null;
  const extra = Math.max(0, photos.length - 3);
  const wrap = (index: number, url: string, className: string, alt: string) => {
    const img = <MealPhoto url={url} priority={priority && index === 0} alt={alt} className={className} />;
    if (readOnly) return href ? <SharedPhotoLink href={href} label={t('openMealDetails')}>{img}</SharedPhotoLink> : img;
    return <DoubleTap postId={postId} href={href} modelCommentId={modelCommentId} fingerprint={fingerprint}>{img}</DoubleTap>;
  };
  return (
    <div className="relative aspect-square w-full overflow-hidden bg-card" aria-label={t('mealPhotos')}>
      <div className="grid h-full w-full grid-cols-3 grid-rows-2 gap-0.5">
        <div className="col-span-2 row-span-2 relative overflow-hidden">
          {wrap(0, hero.url, 'size-full object-cover', caption || t('mealPhoto'))}
        </div>
        {second && !third && <div className="col-span-1 row-span-2 relative overflow-hidden">{wrap(1, second.url, 'size-full object-cover', t('mealPhotoNumber', {number: formatNumber(locale, 2, {useGrouping: false})}))}</div>}
        {second && third && <div className="relative overflow-hidden">{wrap(1, second.url, 'size-full object-cover', t('mealPhotoNumber', {number: formatNumber(locale, 2, {useGrouping: false})}))}</div>}
        {third && (
          <div className="relative overflow-hidden">
            {wrap(2, third.url, 'size-full object-cover', t('mealPhotoNumber', {number: formatNumber(locale, 3, {useGrouping: false})}))}
            {extra > 0 && <span className="absolute inset-0 flex items-center justify-center bg-text/55 text-[15px] font-semibold text-surface" aria-hidden>+{formatNumber(locale, extra, {useGrouping: false})}</span>}
          </div>
        )}
      </div>
    </div>
  );
}