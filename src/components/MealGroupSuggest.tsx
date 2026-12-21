'use client';
import {Button} from '@/components/ui/Button';
import {Sheet} from '@/components/ui/Sheet';
import UndoToast from '@/components/UndoToast';
import {deviceTimeZone} from '@/components/LocalTime';
import {useTranslations} from 'next-intl';
import {usePathname,useRouter} from 'next/navigation';
import {useCallback, useEffect, useRef, useState} from 'react';

// #1810 Part 2: the grouping question after a photo becomes ready, on an older
// day's page, and from a notification (?mealGroup=1). Joining shows Undo.

export type MealGroupSuggestion = {anchorPostId: string; postIds: string[]; count: number};

function deviceZone(): string {
  try { return deviceTimeZone() || 'UTC'; } catch { return 'UTC'; }
}

async function postAction(body: object): Promise<void> {
  const response = await fetch('/api/meal-groups', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.ok !== true) throw new Error('failed');
}

function parseSuggestion(data: unknown): MealGroupSuggestion | null {
  if (!data || typeof data !== 'object') return null;
  const row = data as Record<string, unknown>;
  if (row.ok !== true || row.action !== 'suggest' || typeof row.anchorPostId !== 'string' || !Array.isArray(row.postIds)) return null;
  const postIds = row.postIds.filter((id): id is string => typeof id === 'string');
  const count = Number(row.count);
  if (postIds.length < 3 || !Number.isSafeInteger(count) || count !== postIds.length) return null;
  return {anchorPostId: row.anchorPostId, postIds, count};
}

export function MealGroupQuestionSheet({suggestion, onClose, onDone}: {suggestion: MealGroupSuggestion | null; onClose: () => void; onDone: () => void}) {
  const t = useTranslations('social');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  if (!suggestion) return null;
  const make = async () => {
    setBusy(true); setError(false);
    try {
      await postAction({action: 'group', postIds: suggestion.postIds, timeZone: deviceZone()});
      onDone();
    } catch { setError(true); } finally { setBusy(false); }
  };
  const keep = async () => {
    setBusy(true); setError(false);
    try {
      await postAction({action: 'dismiss', anchorPostId: suggestion.anchorPostId});
      onClose();
    } catch { setError(true); } finally { setBusy(false); }
  };
  return <Sheet open modal onClose={() => { if (!busy) onClose(); }} label={t('groupQuestion', {count: suggestion.count})} panelStyle={{paddingTop: 12, paddingBottom: 34}}>
    <h2 className="text-sheet-head text-text">{t('groupQuestion', {count: suggestion.count})}</h2>
    {error && <p role="alert" className="text-detail text-muted">{t('saveFailed')}</p>}
    <Button disabled={busy} onClick={() => void make()}>{t('makeOneMeal')}</Button>
    <Button variant="secondary" disabled={busy} onClick={() => void keep()}>{t('keepSeparate')}</Button>
  </Sheet>;
}

/** Listens for ready photo posts (and ?mealGroup=1) and shows the question or the join Undo toast. */
export default function MealGroupListener() {
  const t = useTranslations('social');
  const router = useRouter();
  const pathname = usePathname();
  const [question, setQuestion] = useState<MealGroupSuggestion | null>(null);
  const [joined, setJoined] = useState<{postId: string; key: number} | null>(null);
  const [busy, setBusy] = useState(false);
  const seen = useRef(new Set<string>());

  const checkPost = useCallback(async (postId: string) => {
    if (!postId || seen.current.has(postId)) return;
    try {
      const response = await fetch(`/api/meal-groups?postId=${encodeURIComponent(postId)}&tz=${encodeURIComponent(deviceZone())}`, {cache: 'no-store'});
      if (!response.ok) return;
      const data = await response.json().catch(() => null);
      if (data?.ok === true && data.action === 'suggest') {
        const suggestion = parseSuggestion(data);
        if (suggestion) {seen.current.add(postId);setQuestion(suggestion);}
      } else if (data?.ok === true && data.action === 'join' && typeof data.groupId === 'string') {
        if (data.alreadyJoined !== true) {
          await postAction({action: 'join', groupId: data.groupId, postId, timeZone: deviceZone()});
        }
        seen.current.add(postId);
        setJoined({postId, key: Date.now()});
        void fetch('/api/meal-groups', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({action: 'ackAutoJoin', postId})}).catch(() => undefined);
        window.dispatchEvent(new CustomEvent('post-updated', {detail: {id: postId}}));
        router.refresh();
      }
    } catch { /* Suggestion is optional; a failed read can be retried on the next event. */ }
  }, [router]);

  useEffect(() => {
    const ready = (event: Event) => {
      const id = (event as CustomEvent<{id?: unknown}>).detail?.id;
      if (typeof id === 'string') void checkPost(id);
    };
    window.addEventListener('post-ready', ready);
    // A notification tap opens /posts/<id>?mealGroup=1, including client-side navigation.
    let mealGroupTimer: ReturnType<typeof setTimeout> | undefined;
    const match = /^\/posts\/([0-9a-f-]{36})$/i.exec(pathname ?? '');
    if (match && new URLSearchParams(window.location.search).get('mealGroup') === '1') mealGroupTimer = setTimeout(() => void checkPost(match[1]), 0);
    return () => {
      if (mealGroupTimer !== undefined) clearTimeout(mealGroupTimer);
      window.removeEventListener('post-ready', ready);
    };
  }, [checkPost, pathname]);

  const grouped = (postIds: string[]) => {
    setQuestion(null);
    for (const id of postIds) window.dispatchEvent(new CustomEvent('post-updated', {detail: {id}}));
    router.refresh();
  };

  const undoJoin = async () => {
    if (!joined || busy) return;
    setBusy(true);
    try {
      await postAction({action: 'remove', postId: joined.postId});
      window.dispatchEvent(new CustomEvent('post-updated', {detail: {id: joined.postId}}));
      setJoined(null);
      router.refresh();
    } catch { /* Leave the toast visible so the person can retry. */ } finally { setBusy(false); }
  };

  return <>
    <MealGroupQuestionSheet key={question?.anchorPostId ?? 'none'} suggestion={question} onClose={() => setQuestion(null)} onDone={() => grouped(question?.postIds ?? [])}/>
    {joined && <UndoToast key={joined.key} text={t('joinedToast')} ms={8000} placement="social" onUndo={undoJoin}/>}
  </>;
}

/** The one-time past-day question shown when a day page opens. */
export function DayMealGroupQuestion({day, zone}: {day: string; zone: string}) {
  const router = useRouter();
  const [question, setQuestion] = useState<MealGroupSuggestion | null>(null);
  useEffect(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
    let live = true;
    void (async () => {
      try {
        const response = await fetch(`/api/meal-groups?day=${encodeURIComponent(day)}&tz=${encodeURIComponent(zone)}`, {cache: 'no-store'});
        if (!response.ok) return;
        const suggestion = parseSuggestion(await response.json().catch(() => null));
        if (live && suggestion) setQuestion(suggestion);
      } catch { /* Optional. */ }
    })();
    return () => { live = false; };
  }, [day, zone]);
  const done = (postIds: string[]) => {
    setQuestion(null);
    for (const id of postIds) window.dispatchEvent(new CustomEvent('post-updated', {detail: {id}}));
    router.refresh();
  };
  return <MealGroupQuestionSheet key={question?.anchorPostId ?? 'none'} suggestion={question} onClose={() => setQuestion(null)} onDone={() => done(question?.postIds ?? [])}/>;
}
