'use client';

import { Button } from '@/components/ui/Button';
import { Icon } from '@/components/ui/Icon';
import { Sheet } from '@/components/ui/Sheet';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { clampReportNote, reportOutcome, type ReportRevision } from '@/lib/reports/submit';
import { buildEstimateFeedbackRequest } from '@/lib/reports/estimate-feedback';

const REASONS = ['too_slow', 'wrong_food', 'wrong_numbers', 'confusing', 'other'] as const;
type Reason = (typeof REASONS)[number];

export default function EstimateFeedbackSheet({
  postId,
  revision,
  open,
  onClose,
  onSent,
}: {
  postId: string;
  revision: ReportRevision | null;
  open: boolean;
  onClose: () => void;
  onSent?: (reasons: Reason[]) => void;
}) {
  const t = useTranslations('postMenu');
  const [selected, setSelected] = useState<Set<Reason>>(() => new Set());
  const [note, setNote] = useState('');
  const [phase, setPhase] = useState<'form' | 'sending' | 'sent' | 'failed'>('form');
  const requestId = useRef('');
  const busy = useRef(false);
  const lastAttempt = useRef('');

  const toggle = (reason: Reason) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(reason)) next.delete(reason);
      else next.add(reason);
      return next;
    });
  };

  const close = () => {
    if (phase === 'sending') return;
    busy.current = false;
    setPhase('form');
    setSelected(new Set());
    setNote('');
    requestId.current = '';
    lastAttempt.current = '';
    onClose();
  };

  const submit = async () => {
    if (!revision || busy.current || phase !== 'form' && phase !== 'failed') return;
    const reasons = [...selected];
    if (!reasons.length) return;
    busy.current = true;
    const attempt = JSON.stringify({ reasons, note });
    if (!requestId.current || (lastAttempt.current && lastAttempt.current !== attempt)) {
      requestId.current = crypto.randomUUID();
    }
    lastAttempt.current = attempt;
    setPhase('sending');
    try {
      const response = await fetch(`/api/posts/${postId}/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          buildEstimateFeedbackRequest(requestId.current, revision, {
            reasons,
            note: clampReportNote(note),
          }),
        ),
      });
      const outcome = reportOutcome(response.status);
      if (outcome === 'sent') {
        onSent?.(reasons);
        close();
        return;
      }
      setPhase('failed');
    } catch {
      setPhase('failed');
    } finally {
      busy.current = false;
    }
  };

  const chars = Array.from(note).length;

  return (
    <Sheet open={open} onClose={close} label={t('estimateWhatWrong')} modal panelStyle={{ paddingBottom: 'calc(24px + env(safe-area-inset-bottom))' }}>
      <h2 className="pr-11 text-[18px] font-semibold text-text">{t('estimateWhatWrong')}</h2>
      <p className="text-detail text-muted">{t('estimateChooseReasons')}</p>
      <ul className="flex flex-col">
        {REASONS.map((reason) => (
          <li key={reason}>
            <label className="flex min-h-[52px] cursor-pointer items-center gap-3">
              <span className="relative flex size-5 shrink-0">
              <input
                type="checkbox"
                className="peer size-5 appearance-none rounded-[4px] border-[1.5px] border-text checked:bg-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text"
                checked={selected.has(reason)}
                onChange={() => toggle(reason)}
              />
              <span aria-hidden="true" className="pointer-events-none absolute inset-0 hidden items-center justify-center text-white peer-checked:flex"><Icon name="check" size={14} /></span>
              </span>
              <span>{t(`estimateReason_${reason}`)}</span>
            </label>
          </li>
        ))}
      </ul>
      <label className="mt-3 block rounded-field border border-line bg-white px-3 pb-2 pt-2 focus-within:outline focus-within:outline-2 focus-within:outline-text">
        <span className="block text-[12px] text-muted">{t('estimateNoteOptional')}</span>
        <textarea
          className="block w-full resize-none bg-transparent text-[16px] leading-[1.4] outline-none"
          rows={2}
          value={note}
          aria-describedby="estimate-note-count"
          onChange={(event) => setNote(clampReportNote(event.target.value))}
        />
      </label>
      <p id="estimate-note-count" className="mt-1 text-right text-[12px] tabular-nums text-muted">{t('estimateNoteChars', {chars})}</p>
      {phase === 'failed' && (
        <p role="alert" className="phrases mt-2 flex items-center gap-2 rounded-[12px] bg-[oklch(0.97_0.025_25)] px-3.5 py-3 text-[13px] text-text">
          <Icon name="alert" size={18} className="shrink-0 text-accent-deep" />
          <span className="min-w-0">{t('estimateSaveFailed')}</span>
        </p>
      )}
      <div className="mt-4 grid grid-cols-2 gap-2">
        <Button type="button" variant="secondary" className="!rounded-thumb" onClick={close}>
          {t('estimateSkip')}
        </Button>
        <Button
          type="button"
          className="!rounded-thumb"
          disabled={!selected.size || phase === 'sending' || phase === 'sent'}
          onClick={() => void submit()}
        >
          {phase === 'sending' ? t('estimateSending') : t('estimateSend')}
        </Button>
      </div>
    </Sheet>
  );
}