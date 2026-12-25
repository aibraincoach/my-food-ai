'use client';
import {avatarMediaUrl, pickAvatarVariant} from '@/lib/profile/avatar-url';

type Props = {
  handle: string;
  userId?: string | null;
  publicUrl?: string | null;
  mediaId?: string | null;
  sizePx: number;
  className?: string;
  textClassName?: string;
  emptyPlaceholder?: boolean;
};

export default function Avatar({handle, userId, mediaId, publicUrl, sizePx, className = '', textClassName = '', emptyPlaceholder=false}: Props) {
  const initial = handle.slice(0, 1).toUpperCase() || '?';
  const variant = pickAvatarVariant(sizePx);
  const src = publicUrl===undefined?(userId&&mediaId?avatarMediaUrl(userId,mediaId,variant):null):publicUrl?.startsWith('/a/')?`${publicUrl}?size=${variant}`:publicUrl;
  const style = {width: sizePx, height: sizePx};
  // Round 111: a letter is 38% of its circle, whatever the size.
  const letter = {...style, fontSize: Math.round(sizePx * .38), fontWeight: 600, letterSpacing: 0};
  if (src) {
    return (
      <img
        src={src}
        alt=""
        width={sizePx}
        height={sizePx}
        className={`shrink-0 rounded-circle object-cover ${className}`}
        style={style}
      />
    );
  }
  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-circle ${emptyPlaceholder?'bg-ring':'bg-text text-surface'} ${textClassName} ${className}`}
      style={letter}
      aria-hidden={Boolean(handle)}
    >
      {emptyPlaceholder?null:initial}
    </span>
  );
}
