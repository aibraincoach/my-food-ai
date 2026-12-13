'use client';

import Link from 'next/link';
import {useFormatter, useTranslations} from 'next-intl';
import {useCallback, useEffect, useImperativeHandle, useRef, useState, type FormEvent, type Ref} from 'react';
import {ActionButton} from '@/components/ui/ActionButton';
import {Icon} from '@/components/ui/Icon';
import {Sheet} from '@/components/ui/Sheet';
import {withSharedReturn} from '@/lib/auth/shared-return';

type MealComment = {
  id: string;
  created_at: string;
  handle: string | null;
  body: string | null;
  screen_status: 'allowed' | 'pending' | 'blocked';
  can_delete: boolean;
};

type Reactions = {
  like_count: number;
  liked_by_me: boolean;
  comment_count: number;
  comment_full: boolean;
  can_write: boolean;
  comments: MealComment[];
  has_more: boolean;
};

export type MealReactionActions = {like: () => void};

const changeEvent = 'meal-reactions-changed';
const reactionError = {like: 1, comment: 2, delete: 3, refused: 4, likeLimit: 5, commentLimit: 6} as const;

class ReactionWriteError extends Error {
  constructor(readonly code: unknown) { super('Reaction not saved'); }
}
const field = 'min-h-tap rounded-field border border-hairline px-3';

export default function MealReactions({
  ref, postId, href, discussion = false, showCounts = true, owner = false,
}: {
  ref?: Ref<MealReactionActions>; postId: string; href: string; discussion?: boolean; showCounts?: boolean; owner?: boolean;
}) {
  const t = useTranslations('mealReactions');
  const thread = useTranslations('thread');
  const format = useFormatter();
  const endpoint = '/api/social/reactions/' + postId;
  const anchor = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(discussion);
  const [data, setData] = useState<Reactions>();
  const [error, setError] = useState<typeof reactionError[keyof typeof reactionError]>();
  const [deleted, setDeleted] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const readVersion = useRef(0);
  const likeLock = useRef(false);
  const [likeBusy, setLikeBusy] = useState(false);
  const [likeDone, setLikeDone] = useState(false);
  const [join, setJoin] = useState(false);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const [menu, setMenu] = useState<MealComment>();
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [paging, setPaging] = useState(false);

  useEffect(() => {
    if (discussion || !anchor.current) return;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      setVisible(true);
      observer.disconnect();
    });
    observer.observe(anchor.current.parentElement ?? anchor.current);
    return () => observer.disconnect();
  }, [discussion]);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const version = ++readVersion.current;
    try {
      const reply = await fetch(endpoint + (discussion ? '' : '?summary=1'), {signal});
      if (!reply.ok && reply.status !== 404) throw Error('Reactions unavailable');
      const next = reply.ok ? await reply.json() as Reactions : undefined;
      if (signal?.aborted || version !== readVersion.current) return;
      setData(next);
      setLoadFailed(false);
      return next;
    } catch {
      if (!signal?.aborted && version === readVersion.current) setLoadFailed(true);
    }
  }, [endpoint, discussion]);

  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    const load = () => { void refresh(controller.signal); };
    const changed = (event: Event) => {
      if ((event as CustomEvent<string>).detail === postId) load();
    };
    load();
    window.addEventListener(changeEvent, changed);
    return () => {
      controller.abort();
      window.removeEventListener(changeEvent, changed);
    };
  }, [postId, refresh, visible]);

  useEffect(() => {
    if (!pending) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const reply = await fetch(endpoint + '?status=' + encodeURIComponent(pending), {signal: controller.signal});
        if (reply.ok && (await reply.json()).status === 'allowed') {
          setPending(undefined);
          setDraft('');
          window.dispatchEvent(new CustomEvent(changeEvent, {detail: postId}));
          return;
        }
        if (reply.status === 422 && (await reply.json()).code === 'moderation_refused') {
          setPending(undefined);
          setError(reactionError.refused);
          void refresh(controller.signal);
          return;
        }
        if (reply.status === 404) {
          setPending(undefined);
          setError(reactionError.comment);
          return;
        }
      } catch {}
      if (!controller.signal.aborted) timer = setTimeout(() => void poll(), 4000);
    };
    timer = setTimeout(() => void poll(), 1500);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [endpoint, pending, postId, refresh]);

  async function write(action: object) {
    const reply = await fetch(endpoint, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(action),
    });
    if (!reply.ok) throw new ReactionWriteError((await reply.json().catch(() => null))?.code);
    return reply.json();
  }

  async function changeLike(forceLike = false) {
    if (likeLock.current) return;
    likeLock.current = true;
    setLikeBusy(true);
    try {
      const current = data ?? await refresh();
      if (!current) return;
      if (!current.can_write) { setJoin(true); return; }
      const liked = forceLike || !current.liked_by_me;
      if (liked === current.liked_by_me) return;
      setError(undefined);
      setLikeDone(false);
      // Ignore reads that started before this local change.
      readVersion.current++;
      setData({...current, liked_by_me: liked, like_count: current.like_count + (liked ? 1 : -1)});
      try {
        await write({kind: 'like', liked});
        setLikeDone(liked);
        window.dispatchEvent(new CustomEvent(changeEvent, {detail: postId}));
      } catch (failure) {
        setData(previous => previous && {...previous, liked_by_me: current.liked_by_me, like_count: current.like_count});
        setError(failure instanceof ReactionWriteError && failure.code === 'rate_limited' ? reactionError.likeLimit : reactionError.like);
      }
    } finally {
      likeLock.current = false;
      setLikeBusy(false);
    }
  }

  useImperativeHandle(ref, () => ({like: () => void changeLike(true)}));

  async function sendComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.trim() || data?.comment_full || pending || submitting) return;
    setError(undefined);
    setSubmitting(true);
    try {
      const result = await write({kind: 'comment', text: draft});
      setPending(result.id);
      void refresh();
    } catch (failure) {
      const code = failure instanceof ReactionWriteError ? failure.code : undefined;
      if (code === 'meal_comment_limit') {
        setData(current => current && {...current, comment_full: true});
        return;
      }
      setError(code === 'rate_limited' ? reactionError.commentLimit : code === 'moderation_refused' ? reactionError.refused : reactionError.comment);
    }
    finally { setSubmitting(false); }
  }

  async function deleteComment() {
    if (!menu || deleting) return;
    setDeleting(true);
    setError(undefined);
    setDeleted(false);
    try {
      await write({kind: 'delete', commentId: menu.id});
      setMenu(undefined);
      setConfirming(false);
      setDeleted(true);
      window.dispatchEvent(new CustomEvent(changeEvent, {detail: postId}));
    } catch {
      setMenu(undefined);
      setConfirming(false);
      setError(reactionError.delete);
    } finally { setDeleting(false); }
  }

  async function loadMore() {
    const last = data?.comments.at(-1);
    if (!last || paging) return;
    setPaging(true);
    setError(undefined);
    try {
      const params = new URLSearchParams({beforeAt: last.created_at, beforeId: last.id});
      const response = await fetch(endpoint + '?' + params);
      if (!response.ok) throw Error('Comments unavailable');
      const page = await response.json() as Reactions;
      setData(previous => previous && {
        ...previous,
        comments: [...previous.comments, ...page.comments.filter(comment => !previous.comments.some(row => row.id === comment.id))],
        has_more: page.has_more,
      });
    } catch { setError(reactionError.comment); }
    finally { setPaging(false); }
  }

  const errorMessage = error === reactionError.likeLimit ? t('likeLimit')
    : error === reactionError.commentLimit ? t('commentLimit')
    : error === reactionError.refused ? t('commentRefused')
    : error === reactionError.delete ? t('deleteFailed')
    : error === reactionError.like ? t('likeFailed')
    : error ? thread('commentSendFailed') : null;
  const likeError = error === reactionError.like || error === reactionError.likeLimit;
  const retry = <div role="alert" className="flex items-center gap-2 text-detail text-muted">
    <span>{t('loadFailed')}</span>
    <button type="button" className="min-h-tap underline" onClick={() => void refresh()}>{t('tryAgain')}</button>
  </div>;

  return <div ref={anchor} className="px-inset">
    {showCounts && data && <div className="flex items-center gap-4 text-detail">
      <ActionButton variant="icon" aria-label={t('like') + ' ' + format.number(data.like_count)} aria-pressed={data.liked_by_me} pending={likeBusy} onClick={() => void changeLike()}>
        <Icon name="heart" size={22} active={data.liked_by_me} className={`motion-safe:transition-transform motion-safe:group-active/action:scale-90 ${data.liked_by_me ? 'text-accent' : ''} ${likeDone && data.liked_by_me ? 'motion-safe:animate-[meal-like-pop_120ms_ease-out]' : ''}`}/>
        {format.number(data.like_count)}
      </ActionButton>
      <Link href={href + '#meal-comments'} prefetch={false} className="flex min-h-tap items-center gap-2" aria-label={t('comments') + ' ' + format.number(data.comment_count)}>
        <Icon name="comment" size={22}/>{format.number(data.comment_count)}
      </Link>
    </div>}
    {likeError && <p role="alert" className="rounded-field bg-text px-3 py-2 text-detail text-surface">{errorMessage}</p>}
    {!discussion && loadFailed && retry}
    {discussion && <section id="meal-comments" className="flex scroll-mt-20 flex-col gap-3 py-4">
      <h2 className="text-title">{t('comments')}</h2>
      {loadFailed && retry}
      {data && <>
      {data.comments.length === 0 && <div className="py-5 text-center">
        <p className="font-semibold">{t('empty')}</p>
        <p className="text-muted">{owner ? t('emptyOwner') : t('emptyVisitor')}</p>
      </div>}
      <ul className="divide-y divide-hairline">
        {data.comments.map(comment => <li key={comment.id} className="flex items-start gap-3 py-3">
          <div className="min-w-0 flex-1">
            {comment.handle && <span className="font-semibold" data-i18n-stored="handle">@{comment.handle}</span>}
            <time dateTime={comment.created_at} className="ml-2 text-meta text-muted">{format.relativeTime(new Date(comment.created_at))}</time>
            <CommentBody body={comment.body ?? thread('commentSendFailed')} muted={comment.screen_status !== 'allowed'} more={t('readMore')}/>
          </div>
          {comment.can_delete && <button type="button" className="min-h-tap px-2" aria-label={t('delete')} onClick={() => setMenu(comment)}><Icon name="more" size={20}/></button>}
        </li>)}
      </ul>
      {data.has_more && <button type="button" className="min-h-tap self-start underline" disabled={paging} onClick={() => void loadMore()}>{t('readMore')}</button>}
      {errorMessage && !likeError && <p role="alert" className="text-detail text-accent">{errorMessage}</p>}
      {deleted && <p role="status" className="text-detail">{t('deleted')}</p>}
      {data.can_write && data.comment_full && <p role="status" className="text-detail text-muted">{t('mealCommentLimit')}</p>}
      {data.can_write && <form aria-busy={submitting || Boolean(pending)} className="flex items-end gap-2" onSubmit={event => void sendComment(event)}>
        <textarea className={field + ' min-w-0 flex-1 bg-surface py-2 disabled:opacity-40'} rows={2} maxLength={1000} value={draft} readOnly={Boolean(pending) || submitting}
          disabled={data.comment_full} aria-label={t('addComment')} placeholder={t('addComment')} onChange={event => setDraft(Array.from(event.target.value).slice(0, 500).join(''))}/>
        <button type="submit" className={field + ' bg-text font-semibold text-surface disabled:opacity-50'} disabled={data.comment_full || !draft.trim() || Boolean(pending) || submitting}>
          {thread('sendComment')}
        </button>
      </form>}
      </>}
    </section>}
    {join && <Sheet open onClose={() => setJoin(false)} label={t('join')} modal>
      <h2 className="text-title">{t('join')}</h2>
      <p>{t('joinBody')}</p>
      <Link href={withSharedReturn('/sign-up', href)} className="flex min-h-tap items-center justify-center rounded-field bg-text text-surface">{t('createAccount')}</Link>
      <Link href={withSharedReturn('/sign-in', href)} className="text-center underline">{t('signIn')}</Link>
    </Sheet>}
    {menu && <Sheet open onClose={() => {setMenu(undefined);setConfirming(false);}} label={t('delete')} confirmation>
      {confirming && <><h2 className="text-title">{t('deleteQuestion')}</h2><p>{t('deleteBody')}</p></>}
      <button type="button" className="min-h-tap text-accent" disabled={deleting} onClick={() => confirming ? void deleteComment() : setConfirming(true)}>{t(confirming ? 'confirmDelete' : 'delete')}</button>
      <button type="button" className="min-h-tap" onClick={() => {setMenu(undefined);setConfirming(false);}}>{t('cancel')}</button>
    </Sheet>}
  </div>;
}


function CommentBody({body, muted, more}: {body: string; muted: boolean; more: string}) {
  const text = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflow, setOverflow] = useState(false);

  useEffect(() => {
    const node = text.current;
    if (!node || expanded) return;
    const measure = () => setOverflow(node.scrollHeight > node.clientHeight);
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    measure();
    return () => observer.disconnect();
  }, [body, expanded]);

  return <>
    <p ref={text} className={'whitespace-pre-wrap [overflow-wrap:anywhere]' + (muted ? ' text-muted' : '') + (expanded ? '' : ' line-clamp-3')}>{body}</p>
    {overflow && !expanded && <button type="button" className="min-h-tap underline" onClick={() => setExpanded(true)}>{more}</button>}
  </>;
}
