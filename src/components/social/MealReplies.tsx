'use client';

import {fetchAs} from '@/lib/auth/fetch-as';
import Link from 'next/link';
import {useCallback, useEffect, useRef, useState} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import type {Locale} from '@/i18n/locales';
import {formatNumber} from '@/i18n/format';
import {Sheet} from '@/components/ui/Sheet';
import {abortSignals} from '@/lib/cancellation';
import {adjustCommentCount} from '@/lib/social/comment-count';
import {storedSessionOwner} from '@/lib/auth/stored-session-owner';
import Avatar from '@/components/Avatar';
import {Icon} from '@/components/ui/Icon';
import {LocalTime} from '@/components/LocalTime';
import {useProfileIdentity} from '@/components/PostHandle';

type Reply = {id: string; handle: string; body: string; created_at: string; can_delete: boolean; media_id?: string | null};
type ReplyPage = {replies: Reply[]; next: string | null};

function dispatchCommentMedia(postId: string, mediaId: string | null | undefined) {
  if (!mediaId) return;
  window.dispatchEvent(new CustomEvent('meal-comment-media', {detail: {postId, mediaId}}));
}

export default function MealReplies({postId, signedIn, photoOrder = []}: {postId: string; signedIn: boolean; photoOrder?: string[]}) {
  const t = useTranslations('discover');
  const tt = useTranslations('thread');
  const locale = useLocale() as Locale;
  const {handle: viewerHandle} = useProfileIdentity();
  const [page, setPage] = useState<ReplyPage>({replies: [], next: null});
  const [body, setBody] = useState('');
  const [loading, setLoading] = useState(signedIn);
  const [loadFailed, setLoadFailed] = useState(false);
  const [action, setAction] = useState<'send' | 'delete' | null>(null);
  const [sendError, setSendError] = useState(false);
  const [deleteError, setDeleteError] = useState(false);
  const [removed, setRemoved] = useState(false);
  const [selected, setSelected] = useState<Reply | null>(null);
  const [composerMediaId, setComposerMediaId] = useState<string | null>(() => photoOrder.length > 1 ? photoOrder[0] ?? null : null);
  const mutation = useRef(false);
  const writer = useRef<string | null>(null); // Who began these words; the server refuses them from anyone else.
  const path = '/api/social/' + postId + '/replies';
  const multiPhoto = photoOrder.length > 1;

  const photoNumber = useCallback((mediaId: string | null | undefined) => {
    if (!mediaId) return null;
    const index = photoOrder.indexOf(mediaId);
    return index >= 0 ? index + 1 : null;
  }, [photoOrder]);

  useEffect(() => {
    if (!multiPhoto) return;
    const onPhoto = (event: Event) => {
      const detail = (event as CustomEvent<{postId: string; index: number; mediaId: string | null}>).detail;
      if (detail.postId !== postId) return;
      setComposerMediaId(detail.mediaId);
    };
    window.addEventListener('meal-photo-active', onPhoto);
    return () => window.removeEventListener('meal-photo-active', onPhoto);
  }, [postId, multiPhoto]);

  const load = useCallback(async (after: string | null, signal?: AbortSignal) => {
    const budget = abortSignals.scope(signal ? [signal] : [], 8000);
    try {
      const response = await fetch(path + (after ? '?after=' + encodeURIComponent(after) : ''), {
        cache: 'no-store', signal: budget.signal,
      });
      if (!response.ok) throw Error();
      const result = await response.json() as ReplyPage;
      if (!Array.isArray(result.replies) || (result.next !== null && typeof result.next !== 'string')) throw Error();
      if (!signal?.aborted) setPage(old => {
        const replies = after
          ? [...old.replies, ...result.replies.filter(reply => !old.replies.some(other => other.id === reply.id))]
          : result.replies;
        return {replies, next: result.next};
      });
    } catch {
      if (!signal?.aborted) setLoadFailed(true);
    } finally {
      budget.dispose();
      if (!signal?.aborted) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    if (!signedIn) return;
    const controller = new AbortController();
    void Promise.resolve().then(() => { if (!controller.signal.aborted) return load(null, controller.signal); });
    return () => controller.abort();
  }, [load, signedIn]);

  function reload(after: string | null) {
    setLoading(true);
    setLoadFailed(false);
    void load(after);
  }

  async function send() {
    const text = body.trim();
    if (!viewerHandle || !text || Array.from(text).length > 1000 || mutation.current) return;
    mutation.current = true;
    setAction('send');
    setSendError(false);
    setRemoved(false);
    const mediaId = multiPhoto ? composerMediaId : null;
    try {
      const response = await fetchAs(writer.current, path, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({body: text, ...(mediaId ? {mediaId} : {})}),
        signal: abortSignals.timeout(8000),
      });
      if (!response.ok) throw Error();
      const {id} = await response.json();
      if (typeof id !== 'string') throw Error();
      setPage(old => ({
        ...old,
        replies: [...old.replies, {
          id, handle: viewerHandle, body: text, created_at: new Date().toISOString(), can_delete: true, media_id: mediaId,
        }],
      }));
      setBody('');
      dispatchCommentMedia(postId, mediaId);
      adjustCommentCount(postId, 1);
    } catch {
      setSendError(true);
    } finally {
      mutation.current = false;
      setAction(null);
    }
  }

  async function remove() {
    if (!selected || !selected.can_delete || mutation.current) return;
    mutation.current = true;
    setAction('delete');
    setDeleteError(false);
    setRemoved(false);
    try {
      const response = await fetch(path + '/' + encodeURIComponent(selected.id), {method: 'DELETE', signal: abortSignals.timeout(8000)});
      if (!response.ok) throw Error();
      setPage(old => ({...old, replies: old.replies.filter(reply => reply.id !== selected.id)}));
      setSelected(null);
      setRemoved(true);
      adjustCommentCount(postId, -1);
    } catch {
      setDeleteError(true);
    } finally {
      mutation.current = false;
      setAction(null);
    }
  }

  const aboutPhotoLabel = multiPhoto && composerMediaId
    ? (() => { const n = photoNumber(composerMediaId); return n ? tt('aboutPhoto', {number: formatNumber(locale, n, {useGrouping: false})}) : null; })()
    : null;

  if (!signedIn) return null;
  return <section id="meal-comments" aria-label={t('comments')} className="space-y-3 border-t border-hairline px-screen-x py-4">
    <h2 className="text-[17px] font-semibold">{t('comments')}</h2>
    {loading && <p role="status" className="text-[13px] text-muted">{t('loading')}</p>}
    {loadFailed && <div role="alert" className="flex flex-wrap items-center gap-3 text-[13px] text-muted">
      {t('commentLoadFailed')}<button type="button" className="min-h-11 font-semibold underline" onClick={() => reload(page.replies.length ? page.next : null)}>{t('tryAgain')}</button>
    </div>}
    {!loading && !loadFailed && !page.replies.length && <p className="text-[14px] text-muted">{t('noComments')}</p>}
    <ul>{page.replies.map(reply => <ReplyRow key={reply.id} reply={reply} postId={postId} photoNumber={photoNumber(reply.media_id)} locale={locale} onDelete={() => { setSelected(reply); setDeleteError(false); }}/>)}</ul>
    {page.next && !loadFailed && <button type="button" className="min-h-11 font-semibold underline" disabled={loading} onClick={() => reload(page.next)}>{t('moreComments')}</button>}
    {removed && <p role="status" className="text-[13px] text-muted">{t('commentDeleted')}</p>}
    <form className="flex flex-col gap-2" onSubmit={event => { event.preventDefault(); void send(); }}>
      {aboutPhotoLabel && <p className="flex items-center gap-2 text-[13px] text-muted">
        <span>{aboutPhotoLabel}</span>
        <button type="button" className="min-h-11 px-1" aria-label={tt('clearAboutPhoto')} onClick={() => setComposerMediaId(null)}>×</button>
      </p>}
      <div className="flex items-end gap-2">
        <textarea aria-label={t('addComment')} placeholder={t('addComment')} value={body} onChange={event => { if (!body) writer.current = storedSessionOwner(); setBody(event.target.value); }}
          maxLength={1000} rows={1} className="max-h-40 min-h-11 min-w-0 flex-1 resize-none [field-sizing:content] rounded-field bg-field px-3 py-2.5 text-[14px]"/>
        <button type="submit" disabled={!body.trim() || !viewerHandle || action !== null || loading}
          aria-label={t('sendComment')} className="flex size-11 shrink-0 items-center justify-center rounded-field bg-text text-surface disabled:opacity-40">
          <Icon name="arrow-up" size={18}/>
        </button>
      </div>
    </form>
    {sendError && <p role="alert" className="text-[13px] text-muted">{t('commentFailed')}</p>}
    <Sheet confirmation open={Boolean(selected)} label={t('deleteQuestion')} onClose={() => { if (!action) setSelected(null); }}>
      <h3 className="text-sheet-head">{t('deleteQuestion')}</h3>
      {deleteError && <p role="alert" className="text-[13px] text-muted">{t('deleteFailed')}</p>}
      <button type="button" disabled={Boolean(action)} onClick={() => void remove()} className="min-h-11 rounded-field bg-accent px-4 font-semibold text-white">{t('deleteComment')}</button>
      <button type="button" disabled={Boolean(action)} onClick={() => setSelected(null)} className="min-h-11 rounded-field bg-field px-4 font-semibold">{t('cancel')}</button>
    </Sheet>
  </section>;
}

function ReplyRow({reply, postId, photoNumber, locale, onDelete}: {
  reply: Reply; postId: string; photoNumber: number | null; locale: Locale; onDelete: () => void;
}) {
  const t = useTranslations('discover');
  const tt = useTranslations('thread');
  const [expanded, setExpanded] = useState(false);
  const long = reply.body.length > 140 || reply.body.split('\n').length > 3;
  return <li id={'meal-comment-' + reply.id} className="flex gap-2 border-b border-hairline py-3 last:border-0">
    <Avatar handle={reply.handle} sizePx={32}/>
    <div className="min-w-0 flex-1">
      <p className="flex flex-wrap items-baseline gap-2 text-[13px]">
        <Link href={'/people/' + encodeURIComponent(reply.handle)} className="font-semibold" data-i18n-stored="handle">@{reply.handle}</Link>
        {photoNumber != null && <button type="button" className="text-accent underline" onClick={() => window.dispatchEvent(new CustomEvent('meal-photo-go', {detail: {postId, mediaId: reply.media_id}}))}>{tt('photoMark', {number: formatNumber(locale, photoNumber, {useGrouping: false})})}</button>}
        <span className="text-muted"><LocalTime value={reply.created_at}/></span>
      </p>
      <p className={'mt-1 whitespace-pre-wrap break-words text-[14px] ' + (long && !expanded ? 'line-clamp-3' : '')}>{reply.body}</p>
      {long && !expanded && <button type="button" onClick={() => setExpanded(true)} className="mt-1 text-[13px] font-semibold">{t('showFullComment')}</button>}
    </div>
    {reply.can_delete && <details className="relative">
      <summary aria-label={t('deleteComment')} className="flex min-h-11 min-w-11 cursor-pointer list-none items-center justify-center">···</summary>
      <button type="button" onClick={onDelete} className="absolute right-0 top-full z-10 min-h-11 whitespace-nowrap rounded-field border border-line bg-surface px-3 text-[14px] font-semibold shadow-sm">{t('deleteComment')}</button>
    </details>}
  </li>;
}