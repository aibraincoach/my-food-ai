'use client';
import {Button} from '@/components/ui/Button';
import {Sheet} from '@/components/ui/Sheet';
import {useTranslations} from 'next-intl';
import {useSearchParams} from 'next/navigation';
import {useEffect, useRef, useState} from 'react';
import {buildReportRequest,clampReportNote,initialReportChoice,reportOutcome,type ReportPhase,type ReportRevision} from '@/lib/reports/submit';

// #1468 / Round 53B: report a wrong number on the owner's own meal. The sheet opens
// with a food selected as drawn and no reason until chosen. A failed send keeps
// the note and reuses the same requestId when the content is unchanged.
type ReportItem = {id: string; name: string};
type Revision = ReportRevision;
type Phase = ReportPhase;

export default function ReportWrongNumber({postId, autoOpen = false, showEntry = true}: {postId: string; autoOpen?: boolean; showEntry?: boolean}) {
  const searchParams = useSearchParams();
  const reportDeepLink = searchParams?.get('report') === '1';
  const t = useTranslations('postMenu');
  const support = useTranslations('support');
  const errors = useTranslations('errors');
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>('loading');
  const [items, setItems] = useState<ReportItem[]>([]);
  const [revision, setRevision] = useState<Revision | null>(null);
  const [food, setFood] = useState('whole');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const requestId = useRef('');
  const busy = useRef(false);
  const loadToken = useRef(0);
  const lastAttempt = useRef('');

  const openSheet = async () => {
    if (busy.current) return;
    busy.current = true;
    const token = ++loadToken.current;
    setOpen(true); setPhase('loading'); setFood('whole'); setReason(''); setNote('');
    requestId.current = crypto.randomUUID();
    lastAttempt.current = '';
    try {
      const response = await fetch(`/api/posts/${postId}/reports`, {cache: 'no-store'});
      if (token !== loadToken.current) return;
      if (response.status === 404) { setPhase('gone'); return; }
      if (!response.ok) { setPhase('loadFailed'); return; }
      const data = await response.json().catch(() => null);
      if (token !== loadToken.current) return;
      const modelCommentId = data.revision?.modelCommentId;
      if (!data || typeof data.revision?.fingerprint !== 'string' || !Array.isArray(data.items)
        || (modelCommentId !== null && typeof modelCommentId !== 'string')) { setPhase('loadFailed'); return; }
      setRevision({modelCommentId: modelCommentId ?? null, fingerprint: data.revision.fingerprint});
      const loaded = data.items.filter((item: unknown): item is ReportItem => Boolean(item) && typeof (item as ReportItem).id === 'string' && typeof (item as ReportItem).name === 'string');
      setItems(loaded);
      const initial = initialReportChoice(loaded);
      setFood(initial.food); setReason(initial.reason); setNote(initial.note);
      setPhase('form');
    } catch { if (token === loadToken.current) setPhase('loadFailed'); } finally { if (token === loadToken.current) busy.current = false; }
  };

  useEffect(() => {
    const flag = autoOpen || reportDeepLink;
    if (!flag) return;
    const timer = setTimeout(() => {
      // PLAN-1468: same-post client navigation to ?report=1 must open the sheet.
      // Strip ?report=1 only when this instance actually opens, so StrictMode's
      // second effect run and a second mounted overlay still see the flag.
      if (!autoOpen) {
        if (!reportDeepLink) return;
        if (typeof window !== 'undefined') {
          const url = new URL(window.location.href);
          url.searchParams.delete('report');
          window.history.replaceState(null, '', url.pathname + url.search + url.hash);
        }
      }
      void openSheet();
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpen, postId, reportDeepLink]);

  const submit = async () => {
    if (!revision || busy.current || (phase !== 'form' && phase !== 'failed') || !reason) return;
    busy.current = true;
    // Retrying the same content reuses the requestId (one report, not two); an
    // edit made after a failed send is a new report and gets a new requestId.
    const attempt = JSON.stringify({food, reason, note});
    if (lastAttempt.current && lastAttempt.current !== attempt) requestId.current = crypto.randomUUID();
    lastAttempt.current = attempt;
    setPhase('sending');
    try {
      const response = await fetch(`/api/posts/${postId}/reports`, {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(buildReportRequest(requestId.current, revision, {food, reason, note})),
      });
      setPhase(reportOutcome(response.status));
    } catch { setPhase('failed'); } finally { busy.current = false; }
  };

  const close = () => { if (phase === 'sending') return; loadToken.current++; busy.current = false; setOpen(false); };
  const chars = Array.from(note).length;
  const counter = `${chars}/280`;
  const checkMark = '\u2713';
  const editing = phase === 'form' || phase === 'sending' || phase === 'failed' || phase === 'stale';
  return <>
    {showEntry?<button type="button" onClick={() => void openSheet()} className="min-h-tap text-detail underline">{t('reportWrongNumber')}</button>:null}
    <Sheet open={open} modal onClose={close} label={t('reportWrongNumber')} panelStyle={{paddingTop: 12, paddingBottom: 34}}>
      <h2 className="text-sheet-head text-text">{t('reportWrongNumber')}</h2>
      {phase === 'loading' && <p role="status" className="text-detail text-muted">{t('loadingMeal')}</p>}
      {phase === 'gone' && <><p role="status" className="text-detail">{t('reportGone')}</p><Button variant="secondary" onClick={close}>{t('cancel')}</Button></>}
      {phase === 'loadFailed' && <><p role="alert" className="text-detail text-muted">{support('failed')}</p><div className="flex gap-3"><Button variant="secondary" onClick={close}>{t('cancel')}</Button><Button onClick={() => void openSheet()}>{errors('tryAgain')}</Button></div></>}
      {phase === 'sent' && <><p role="status" className="text-detail">{checkMark} {support('sent')}</p><Button variant="secondary" onClick={close}>{t('cancel')}</Button></>}
      {editing && <>
        <label className="flex flex-col gap-1 text-detail"><span className="text-muted">{t('reportWhichFood')}</span>
          <select value={food} disabled={phase === 'sending' || phase === 'stale'} onChange={event => setFood(event.target.value)} className="min-h-tap rounded-field border border-line bg-white px-3">
            {items.length === 0 ? <option value="whole">{t('reportWholeMeal')}</option> : null}
            {items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <fieldset disabled={phase === 'sending' || phase === 'stale'} className="flex flex-col gap-2">
          <legend className="text-detail text-muted">{t('reportWhatWrong')}</legend>
          {([['high', 'reportTooHigh'], ['low', 'reportTooLow'], ['wrong_food', 'reportWrongFood'], ['other', 'reportOther']] as const).map(([value, key]) =>
            <label key={value} className="flex min-h-tap items-center gap-3 text-body"><input type="radio" name="report-reason" value={value} checked={reason === value} onChange={() => setReason(value)}/>{t(key)}</label>)}
        </fieldset>
        <label className="flex flex-col gap-1 text-detail"><span className="text-muted">{t('reportNotePlaceholder')}</span>
          <textarea value={note} disabled={phase === 'sending' || phase === 'stale'} onChange={event => setNote(clampReportNote(event.target.value))} rows={3} className="rounded-field border border-line bg-white px-3 py-2"/>
          <span className="self-end text-meta text-muted">{counter}</span>
        </label>
        {phase === 'failed' && <p role="alert" className="text-detail text-muted">{support('failed')}</p>}
        {phase === 'stale' && <p role="alert" className="text-detail text-muted">{t('reportChanged')}</p>}
        <div className="flex gap-3">
          <Button variant="secondary" disabled={phase === 'sending'} onClick={close}>{t('cancel')}</Button>
          {phase !== 'stale' && <Button disabled={phase === 'sending' || !reason} onClick={() => void submit()}>{phase === 'sending' ? t('reportSending') : t('reportSend')}</Button>}
        </div>
      </>}
    </Sheet>
  </>;
}
