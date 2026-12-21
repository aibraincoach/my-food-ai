'use client';
import {Button} from '@/components/ui/Button';
import {Sheet} from '@/components/ui/Sheet';
import UndoToast from '@/components/UndoToast';
import {deviceTimeZone, useLocalTime} from '@/components/LocalTime';
import {useLocale, useTranslations} from 'next-intl';
import {usePathname,useRouter} from 'next/navigation';
import {useCallback, useEffect, useRef, useState} from 'react';
import {createClient} from '@/lib/supabase/client';
import {formatDayTotalLine} from '@/lib/meal-groups/group-display';

export type MealGroupSuggestion = {anchorPostId: string; postIds: string[]; count: number; dayTotalKcal?: number};

function deviceZone(): string {
  try { return deviceTimeZone() || 'UTC'; } catch { return 'UTC'; }
}

async function postAction(body: object): Promise<Record<string, unknown>> {
  const response = await fetch('/api/meal-groups', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.ok !== true) throw new Error('failed');
  return data as Record<string, unknown>;
}

function parseSuggestion(data: unknown): MealGroupSuggestion | null {
  if (!data || typeof data !== 'object') return null;
  const row = data as Record<string, unknown>;
  if (row.ok !== true || row.action !== 'suggest' || typeof row.anchorPostId !== 'string' || !Array.isArray(row.postIds)) return null;
  const postIds = row.postIds.filter((id): id is string => typeof id === 'string');
  const count = Number(row.count);
  if (postIds.length < 3 || !Number.isSafeInteger(count) || count !== postIds.length) return null;
  const dayTotalKcal = Number(row.dayTotalKcal);
  return {
    anchorPostId: row.anchorPostId, postIds, count,
    ...(Number.isFinite(dayTotalKcal) ? {dayTotalKcal: Math.round(dayTotalKcal)} : {}),
  };
}

export function MealGroupQuestionSheet({
  suggestion, variant = 'home', onClose, onDone, onKeptSeparate,
}: {
  suggestion: MealGroupSuggestion | null;
  variant?: 'home' | 'day';
  onClose: () => void;
  onDone: (result: {postIds: string[]; groupId: string}) => Promise<void> | void;
  onKeptSeparate?: () => void;
}) {
  const t = useTranslations('social');
  const tn = useTranslations('nutrition');
  const locale = useLocale();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  if (!suggestion) return null;
  const make = async () => {
    setBusy(true); setError(false);
    try {
      const data = await postAction({action: 'group', postIds: suggestion.postIds, timeZone: deviceZone()});
      const groupId = typeof data.groupId === 'string' ? data.groupId : typeof data.group_id === 'string' ? data.group_id : '';
      if (!groupId) throw new Error('failed');
      await onDone({postIds: suggestion.postIds, groupId});
    } catch { setError(true); } finally { setBusy(false); }
  };
  const keep = async () => {
    setBusy(true); setError(false);
    try {
      await postAction({action: 'dismiss', anchorPostId: suggestion.anchorPostId});
      onKeptSeparate?.();
      onClose();
    } catch { setError(true); } finally { setBusy(false); }
  };
  const dayLine = variant === 'day' && suggestion.dayTotalKcal !== undefined
    ? formatDayTotalLine(locale, {calories: suggestion.dayTotalKcal, protein_g: 0, carbs_g: 0, fat_g: 0, fibre_g: 0, sugar_g: 0, sodium_mg: 0}, tn, (values) => t('dayTotalStays', values))
    : null;
  return <Sheet open modal onClose={() => { if (!busy) onClose(); }} label={t('groupQuestion', {count: suggestion.count})} panelStyle={{paddingTop: 12, paddingBottom: 34}}>
    <h2 className="text-sheet-head text-text">{t('groupQuestion', {count: suggestion.count})}</h2>
    {dayLine && <p className="text-detail text-muted">{dayLine}</p>}
    {error && <p role="alert" className="text-detail text-muted">{t('saveFailed')}</p>}
    <Button disabled={busy} onClick={() => void make()}>{t('makeOneMeal')}</Button>
    <Button variant="secondary" disabled={busy} onClick={() => void keep()}>{t('keepSeparate')}</Button>
  </Sheet>;
}

function JoinedMealToast({mealFrom, onUndo}: {mealFrom: string; onUndo: () => void}) {
  const t = useTranslations('social');
  const time = useLocalTime(mealFrom);
  return <UndoToast text={t('addedToMealToast', {time: time || '—'})} ms={8000} placement="social" onUndo={onUndo}/>;
}

export default function MealGroupListener() {
  const t = useTranslations('social');
  const router = useRouter();
  const pathname = usePathname();
  const [question, setQuestion] = useState<MealGroupSuggestion | null>(null);
  const [joined, setJoined] = useState<{postId: string; mealFrom: string; key: number} | null>(null);
  const [madeGroup, setMadeGroup] = useState<{groupId: string; postIds: string[]; count: number; key: number} | null>(null);
  const [keptLine, setKeptLine] = useState<number | null>(null);
  const keptTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const seen = useRef(new Set<string>());
  const showKeptLine = useCallback(() => {
    setKeptLine(Date.now());
    if (keptTimer.current) clearTimeout(keptTimer.current);
    keptTimer.current = setTimeout(() => setKeptLine(null), 4500);
  }, []);
  useEffect(() => () => { if (keptTimer.current) clearTimeout(keptTimer.current); }, []);

  const readMealFrom = useCallback(async (postIds: string[]) => {
    const anchor = postIds[0];
    if (!anchor) return new Date().toISOString();
    try {
      const {data} = await createClient().from('posts').select('eaten_at').eq('id', anchor).maybeSingle();
      return typeof data?.eaten_at === 'string' ? data.eaten_at : new Date().toISOString();
    } catch { return new Date().toISOString(); }
  }, []);

  const checkPost = useCallback(async (postId: string) => {
    if (!postId || seen.current.has(postId)) return;
    try {
      const response = await fetch(`/api/meal-groups?postId=${encodeURIComponent(postId)}&tz=${encodeURIComponent(deviceZone())}`, {cache: 'no-store'});
      if (!response.ok) return;
      const data = await response.json().catch(() => null);
      if (data?.ok === true && data.action === 'suggest') {
        const suggestion = parseSuggestion(data);
        if (suggestion) {seen.current.add(postId);setQuestion(suggestion);}
      } else if (data?.ok === true && data.action === 'join' && typeof data.groupId === 'string' && Array.isArray(data.postIds)) {
        if (data.alreadyJoined !== true) {
          await postAction({action: 'join', groupId: data.groupId, postId, timeZone: deviceZone()});
        }
        seen.current.add(postId);
        const mealFrom = await readMealFrom(data.postIds);
        setJoined({postId, mealFrom, key: Date.now()});
        void fetch('/api/meal-groups', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({action: 'ackAutoJoin', postId})}).catch(() => undefined);
        window.dispatchEvent(new CustomEvent('post-updated', {detail: {id: postId}}));
        router.refresh();
      }
    } catch { /* optional */ }
  }, [router, readMealFrom]);

  useEffect(() => {
    const ready = (event: Event) => {
      const id = (event as CustomEvent<{id?: unknown}>).detail?.id;
      if (typeof id === 'string') void checkPost(id);
    };
    window.addEventListener('post-ready', ready);
    let mealGroupTimer: ReturnType<typeof setTimeout> | undefined;
    const match = /^\/posts\/([0-9a-f-]{36})$/i.exec(pathname ?? '');
    if (match && new URLSearchParams(window.location.search).get('mealGroup') === '1') mealGroupTimer = setTimeout(() => void checkPost(match[1]), 0);
    return () => {
      if (mealGroupTimer !== undefined) clearTimeout(mealGroupTimer);
      window.removeEventListener('post-ready', ready);
    };
  }, [checkPost, pathname]);

  const grouped = async ({postIds, groupId}: {postIds: string[]; groupId: string}) => {
    setQuestion(null);
    setMadeGroup({groupId, postIds, count: postIds.length, key: Date.now()});
    for (const id of postIds) window.dispatchEvent(new CustomEvent('post-updated', {detail: {id}}));
    router.refresh();
  };

  const undoMake = async () => {
    if (!madeGroup || busy) return;
    setBusy(true);
    try {
      await postAction({action: 'split', groupId: madeGroup.groupId, timeZone: deviceZone()});
      for (const id of madeGroup.postIds) window.dispatchEvent(new CustomEvent('post-updated', {detail: {id}}));
      setMadeGroup(null);
      router.refresh();
    } catch { /* keep toast for retry */ } finally { setBusy(false); }
  };

  const undoJoin = async () => {
    if (!joined || busy) return;
    setBusy(true);
    try {
      await postAction({action: 'remove', postId: joined.postId});
      window.dispatchEvent(new CustomEvent('post-updated', {detail: {id: joined.postId}}));
      setJoined(null);
      router.refresh();
    } catch { /* keep toast for retry */ } finally { setBusy(false); }
  };

  return <>
    <MealGroupQuestionSheet
      key={question?.anchorPostId ?? 'none'}
      suggestion={question}
      onClose={() => setQuestion(null)}
      onDone={grouped}
      onKeptSeparate={showKeptLine}
    />
    {keptLine !== null && <p role="status" className="fixed inset-x-screen-x bottom-[calc(168px+env(safe-area-inset-bottom))] z-[75] rounded-[12px] bg-text px-4 py-3 text-comment text-surface">{t('keptSeparateLine')}</p>}
    {madeGroup && <UndoToast key={madeGroup.key} text={t('madeOneMealToast', {count: madeGroup.count})} ms={8000} placement="social" onUndo={() => void undoMake()}/>}
    {joined && <JoinedMealToast key={joined.key} mealFrom={joined.mealFrom} onUndo={() => void undoJoin()}/>}
  </>;
}

export function DayMealGroupQuestion({day, zone}: {day: string; zone: string}) {
  const t = useTranslations('social');
  const router = useRouter();
  const [question, setQuestion] = useState<MealGroupSuggestion | null>(null);
  const [madeGroup, setMadeGroup] = useState<{groupId: string; postIds: string[]; count: number; key: number} | null>(null);
  const [keptLine, setKeptLine] = useState<number | null>(null);
  const keptTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const showKeptLine = useCallback(() => {
    setKeptLine(Date.now());
    if (keptTimer.current) clearTimeout(keptTimer.current);
    keptTimer.current = setTimeout(() => setKeptLine(null), 4500);
  }, []);
  useEffect(() => () => { if (keptTimer.current) clearTimeout(keptTimer.current); }, []);
  useEffect(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
    let live = true;
    void (async () => {
      try {
        const [suggestRes, dayRes] = await Promise.all([
          fetch(`/api/meal-groups?day=${encodeURIComponent(day)}&tz=${encodeURIComponent(zone)}`, {cache: 'no-store'}),
          fetch(`/api/days?date=${encodeURIComponent(day)}&tz=${encodeURIComponent(zone)}`, {cache: 'no-store'}),
        ]);
        if (!suggestRes.ok) return;
        const base = parseSuggestion(await suggestRes.json().catch(() => null));
        if (!live || !base) return;
        let dayTotalKcal: number | undefined;
        if (dayRes.ok) {
          const dayJson = await dayRes.json().catch(() => null);
          const kcal = Number(dayJson?.day?.totals?.calories);
          if (Number.isFinite(kcal)) dayTotalKcal = Math.round(kcal);
        }
        setQuestion({...base, ...(dayTotalKcal !== undefined ? {dayTotalKcal} : {})});
      } catch { /* optional */ }
    })();
    return () => { live = false; };
  }, [day, zone]);
  const grouped = async ({postIds, groupId}: {postIds: string[]; groupId: string}) => {
    setQuestion(null);
    setMadeGroup({groupId, postIds, count: postIds.length, key: Date.now()});
    for (const id of postIds) window.dispatchEvent(new CustomEvent('post-updated', {detail: {id}}));
    router.refresh();
  };
  return <>
    <MealGroupQuestionSheet variant="day" key={question?.anchorPostId ?? 'none'} suggestion={question} onClose={() => setQuestion(null)} onDone={grouped}
      onKeptSeparate={showKeptLine}
    />
    {keptLine !== null && <p role="status" className="fixed inset-x-screen-x bottom-[calc(168px+env(safe-area-inset-bottom))] z-[75] rounded-[12px] bg-text px-4 py-3 text-comment text-surface">{t('keptSeparateLine')}</p>}
    {madeGroup && <UndoToast key={madeGroup.key} text={t('madeOneMealToast', {count: madeGroup.count})} ms={8000} placement="social" onUndo={() => void (async () => {
      if (busy) return;
      setBusy(true);
      try {
        await postAction({action: 'split', groupId: madeGroup.groupId, timeZone: zone});
        for (const id of madeGroup.postIds) window.dispatchEvent(new CustomEvent('post-updated', {detail: {id}}));
        setMadeGroup(null);
        router.refresh();
      } catch { /* keep toast for retry */ } finally { setBusy(false); }
    })()}/>}
  </>;
}