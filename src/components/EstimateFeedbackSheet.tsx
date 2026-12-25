'use client';

import { Button } from '@/components/ui/Button';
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
    <Sheet open={open} onClose={close} label={t('estimateWhatWrong')}>
      <p className="text-detail text-muted">{t('estimateChooseReasons')}</p>
      <ul className="mt-3 flex flex-col gap-2">
        {REASONS.map((reason) => (
          <li key={reason}>
            <label className="flex min-h-tap items-center gap-3">
              <input
                type="checkbox"
                checked={selected.has(reason)}
                onChange={() => toggle(reason)}
              />
              <span>{t(`estimateReason_${reason}`)}</span>
            </label>
          </li>
        ))}
      </ul>
      <label className="mt-4 block">
        <span className="text-detail text-muted">{t('estimateNoteOptional')}</span>
        <textarea
          className="mt-2 w-full rounded-lg border border-hairline bg-surface p-3 text-[15px]"
          rows={3}
          value={note}
          onChange={(event) => setNote(clampReportNote(event.target.value))}
        />
        <span className="text-meta text-faint">{t('estimateNoteChars', {chars})}</span>
      </label>
      {phase === 'failed' && (
        <p role="alert" className="mt-2 text-detail">
          {t('estimateSaveFailed')}
        </p>
      )}
      <div className="mt-4 grid grid-cols-2 gap-2">
        <Button type="button" variant="secondary" className="w-full" onClick={close}>
          {t('estimateSkip')}
        </Button>
        <Button
          type="button"
          className="w-full"
          disabled={!selected.size || phase === 'sending' || phase === 'sent'}
          onClick={() => void submit()}
        >
          {phase === 'sending' ? t('estimateSending') : t('estimateSend')}
        </Button>
      </div>
    </Sheet>
  );
}