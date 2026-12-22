'use client';
import {useCallback, useState} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {formatNumber} from '@/i18n/format';
import {useLocale} from 'next-intl';
import type {Locale} from '@/i18n/locales';
import type {MealPlaceView} from '@/lib/places/types';
import ChoosePlaceSheet from '@/components/places/ChoosePlaceSheet';
import NamePlaceSheet from '@/components/places/NamePlaceSheet';
import RemovePlaceSheet from '@/components/places/RemovePlaceSheet';
import RenamePlaceSheet from '@/components/places/RenamePlaceSheet';

export default function MealPlaceSection({
  postId,
  initial,
}: {
  postId: string;
  initial: MealPlaceView;
}) {
  const t = useTranslations('place');
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [view, setView] = useState(initial);
  const [chooseOpen, setChooseOpen] = useState(false);
  const [nameOpen, setNameOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [nameCoords, setNameCoords] = useState<{lat: number; lng: number; accuracy_m?: number} | null>(null);

  const refresh = useCallback(async () => {
    const response = await fetch(`/api/posts/${postId}/place`, {cache: 'no-store'});
    if (!response.ok) return;
    const data = await response.json();
    setView({
      place_id: data.place_id ?? null,
      name: data.name ?? null,
      meal_count: data.meal_count ?? null,
      has_location: Boolean(data.has_location),
    });
    router.refresh();
  }, [postId, router]);

  const openAddOrChange = () => setChooseOpen(true);
  const hasName = Boolean(view.name?.trim());

  return (
    <section className="border-b border-hairline px-screen-x py-3" data-meal-place aria-label={t('sectionLabel')}>
      <MotionLine hasName={hasName} name={view.name} onChange={openAddOrChange} t={t}/>
      {hasName && view.meal_count !== null && view.meal_count > 0 && (
        <p className="mt-1 text-detail text-muted">
          {t('eatenHere', {count: formatNumber(locale, view.meal_count, {useGrouping: false})})}
        </p>
      )}
      <p className="mt-1 text-meta text-muted">{t('onlyYouSee')}</p>
      {hasName && view.place_id && (
        <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-meta">
          <button type="button" className="min-h-tap text-muted underline" onClick={() => setRenameOpen(true)}>{t('renamePlace')}</button>
          <button type="button" className="min-h-tap text-muted underline" onClick={() => setRemoveOpen(true)}>{t('removePlace')}</button>
        </p>
      )}
      <ChoosePlaceSheet
        open={chooseOpen}
        postId={postId}
        currentPlaceId={view.place_id}
        hasMealLocation={view.has_location}
        onClose={() => setChooseOpen(false)}
        onPick={async placeId => {
          const response = await fetch(`/api/posts/${postId}/place`, {
            method: 'POST', headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({action: 'move', placeId}),
          });
          if (!response.ok) throw Error('move failed');
          setChooseOpen(false);
          await refresh();
        }}
        onWhereIAmNow={coords => {
          setChooseOpen(false);
          setNameCoords(coords);
          setNameOpen(true);
        }}
        onNameAtPoint={() => {
          setChooseOpen(false);
          setNameCoords(null);
          setNameOpen(true);
        }}
      />
      <NamePlaceSheet
        open={nameOpen}
        postId={postId}
        coords={nameCoords}
        onClose={() => { setNameOpen(false); setNameCoords(null); }}
        onSaved={async () => { setNameOpen(false); setNameCoords(null); await refresh(); }}
      />
      <RemovePlaceSheet
        open={removeOpen}
        postId={postId}
        onClose={() => setRemoveOpen(false)}
        onRemoved={async () => { setRemoveOpen(false); await refresh(); }}
      />
      {view.place_id && view.name && (
        <RenamePlaceSheet
          open={renameOpen}
          placeId={view.place_id}
          initialName={view.name}
          onClose={() => setRenameOpen(false)}
          onRenamed={async () => { setRenameOpen(false); await refresh(); }}
        />
      )}
    </section>
  );
}

function MotionLine({hasName, name, onChange, t}: {hasName: boolean; name: string | null; onChange: () => void; t: ReturnType<typeof useTranslations>}) {
  if (hasName && name) {
    return (
      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-detail text-text">
        <span className="shrink-0 font-semibold">{t('placeLabel')}</span>
        <span className="min-w-0 [overflow-wrap:anywhere] font-semibold">{name}</span>
        <button type="button" className="shrink-0 text-accent underline" onClick={onChange}>{t('change')}</button>
      </p>
    );
  }
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 text-detail text-muted">
      <span>{t('noPlaceSaved')}</span>
      <button type="button" className="text-accent underline" onClick={onChange}>{t('addPlace')}</button>
    </p>
  );
}