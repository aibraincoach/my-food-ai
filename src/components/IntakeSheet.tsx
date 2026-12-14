"use client";
import {intakeDaySummary} from '@/lib/intake/day-summary';
import {abortSignals} from '@/lib/cancellation';
import {isPlainDrinkId,drinkReferenceCaffeine} from '@/lib/intake/drink-references';
import {DisplayError} from '@/i18n/display-error';
import {useFailureMessages} from '@/i18n/failure-messages';
import {useLocale,useTranslations} from 'next-intl';
import type {Locale} from '@/i18n/locales';
import {formatNumber} from '@/i18n/format';
import {CaptureFailureError,captureFailureText} from '@/lib/posts/capture-failure';

import { useEffect, useRef, useState } from "react";
import { Sheet } from "@/components/ui/Sheet";
import { Field } from "@/components/ui/Field";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import {uploadManager,type UploadState} from "@/lib/posts/upload-manager";
import {TEA_REFERENCES,teaCaffeine,type TeaId} from "@/lib/intake/tea-references";
import {readLastTea,rememberTea} from "@/lib/intake/last-tea";
import {activeMediaUserId} from "@/lib/posts/media-session";
import { DRINK_TILES, TILE_SIZES } from "@/lib/intake/intake";
import type { DrinkRow } from "@/lib/intake/hydration";
import VoiceButton,{useVoiceActivity} from "@/components/VoiceButton";

type Posted = { id: string; label: string; expires: number };

/** Drawn in Round 55 for a tea post in progress; not a word. */
const TEA_POSTING_MARK="…";
const TEA_TILE=DRINK_TILES.findIndex(tile=>tile.id==='tea-black');
// Mounted once alongside capture. The fan and this sheet meet through open-entry.
export default function IntakeSheet({ embedded = false, onClose }: { initialKind?: "water" | "caffeine"; embedded?: boolean; onClose?: () => void } = {}) {
 const tf=useFailureMessages();
 const t=useTranslations('postMenu'),tc=useTranslations('card'),locale=useLocale() as Locale;
 const number=(value:number)=>formatNumber(locale,value);
 const tileName=(index:number)=>t((['drinkWater','drinkCoffee','drinkEspresso','drinkTea','drinkCola','drinkWater']as const)[index]);
 const sizeName=(index:number,ml:number)=>t(([["sizeGlass","sizeGlass","sizeGlass"],["sizeCup","sizeLarge"],["sizeSingle","sizeDouble"],["sizeMug","sizeLarge"],["sizeCan","sizeBottle"],["sizeBottle","sizeBottle"]]as const)[index][TILE_SIZES[index].findIndex(size=>size.ml===ml)]);
  const [open, setOpen] = useState(embedded);
  const [caption, setCaption] = useState("");
  const [rows, setRows] = useState<DrinkRow[]>([]);
  const [busy, setBusy] = useState(false);
  const voice=useVoiceActivity();
  const [error, setError] = useState("");
  const [readError, setReadError] = useState(false);
  const [posted, setPosted] = useState<Posted[]>([]);
  const [undoing, setUndoing] = useState<string | null>(null);
  const captionPending = useRef(false);
  // Set before the first await: two taps in one frame see the same state.
  const teaPostingRef = useRef(false);
  const [tileCounts, setTileCounts] = useState<number[]>(DRINK_TILES.map(() => 0));
  const [countsReady, setCountsReady] = useState(false);
  const [usualMl, setUsualMl] = useState<number[]>(DRINK_TILES.map(tile => tile.ml));
  const [teaId,setTeaId]=useState<TeaId>("tea-black");
  const [sizeTile, setSizeTile] = useState<number | null>(null);
  // Round 55: the tea panel picks a tea and a size, previews the caffeine, then posts.
  const [teaMl,setTeaMl]=useState<number|null>(null);
  const [teaPosting,setTeaPosting]=useState(false);
  // Where the current error came from: a tea post shows it in the tea panel,
  // anything else under the form that failed.
  const [errorFromTea,setErrorFromTea]=useState(false);
  const clearError=()=>{setError("");setErrorFromTea(false);};
  const hold = useRef<{timer: ReturnType<typeof setTimeout>; x: number; y: number} | null>(null);
  const held = useRef(false);
  const cancelHold = () => { if (hold.current) clearTimeout(hold.current.timer); hold.current = null; };
  useEffect(() => () => { if (hold.current) clearTimeout(hold.current.timer); }, []);
  useEffect(() => {
    const receive = (event: Event) => {
      const entry = (event as CustomEvent<{ entry?: string }>).detail?.entry;
      if (entry === "drink" || entry === "coffee") { clearError(); setCaption(""); setSizeTile(null); setTeaId(readLastTea(activeMediaUserId())); setTeaMl(null); setOpen(true); }
      else if (entry) setOpen(false);
    };
    window.addEventListener("open-entry", receive);
    return () => window.removeEventListener("open-entry", receive);
  }, []);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    void fetch(`/api/intake/post?tz=${encodeURIComponent(zone)}`, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("read");
      const data = await response.json();
      setRows(data.rows); setReadError(false);
    }).catch(() => { if (!controller.signal.aborted) { setRows([]); setReadError(true); } });
    void fetch("/api/intake/tile-counts", {signal: abortSignals.any([controller.signal, abortSignals.timeout(1500)])}).then(async response => {
      if (!response.ok) return;
      const data = await response.json();
      if (Array.isArray(data.counts) && data.counts.length === DRINK_TILES.length && data.counts.every((count: unknown) => typeof count === "number" && Number.isFinite(count) && count >= 0)) setTileCounts(data.counts);
      if (Array.isArray(data.usualMl) && data.usualMl.length === DRINK_TILES.length && data.usualMl.every((ml: unknown, index: number) => TILE_SIZES[index].some(size => size.ml === ml))) setUsualMl(data.usualMl);
    }).catch(() => {}).finally(() => { if (!controller.signal.aborted) setCountsReady(true); });
    return () => controller.abort();
  }, [open]);
  useEffect(() => {
    if (!posted.length) return;
    const timeout = window.setTimeout(() => setPosted(previous => previous.filter(row => row.expires > Date.now())), Math.max(0, Math.min(...posted.map(row => row.expires)) - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [posted]);
  const fail=(reason:unknown,fallback:string,fromTea=false)=>{
    setError(reason instanceof CaptureFailureError ? captureFailureText(reason.failure,tf)! : reason instanceof DisplayError ? reason.message : fallback);
    setErrorFromTea(fromTea);
  };
  const close = () => { cancelHold(); setSizeTile(null); setOpen(false); onClose?.(); window.dispatchEvent(new Event("entry-closed")); };
  // Each tap is a separate request, including two taps before the first settles.
  const postTile = async (tile: number, ml = usualMl[tile]) => {
    if(voice.activeRef.current)return;
    clearError();
    try {
      const choice=DRINK_TILES[tile],size=TILE_SIZES[tile].find(size=>size.ml===ml);
      await uploadManager.postDrink({tile,ml,...(choice.id==='tea-black'?{tea_id:teaId}:{}),eaten_at:new Date().toISOString(),time_zone:Intl.DateTimeFormat().resolvedOptions().timeZone},(choice.id==='tea-black'?TEA_REFERENCES[teaId].name:choice.name)+', '+(size?.word??choice.size)+' · '+ml+' ml');
      if(choice.id==='tea-black')rememberTea(activeMediaUserId(),teaId);
      close();
    } catch (reason) { fail(reason,t('drinkSaveFailed'),tile===TEA_TILE); }
  };
  const chosenTeaMl=teaMl??usualMl[TEA_TILE];
  // One post at a time from the tea panel; a failure keeps the chosen tea and size.
  const postTea=async()=>{
    if(teaPostingRef.current)return;
    teaPostingRef.current=true;setTeaPosting(true);
    try{await postTile(TEA_TILE,chosenTeaMl);}finally{teaPostingRef.current=false;setTeaPosting(false);}
  };
  useEffect(()=>{
    const finished=(event:Event)=>{const drink=(event as CustomEvent<UploadState>).detail;if(drink?.drinkTile&&drink.postId)setPosted(previous=>[...previous,{id:drink.postId!,label:drink.caption,expires:Date.now()+4000}]);};
    window.addEventListener('upload-finished',finished);return()=>window.removeEventListener('upload-finished',finished);
  },[]);
  const postCaption = async () => {
    if (voice.activeRef.current || !caption.trim() || captionPending.current) return;
    captionPending.current = true; setBusy(true); clearError();
    try {
      await uploadManager.postCaption(caption.trim(),new Date().toISOString());
      setCaption(""); close();
    } catch (reason) { fail(reason,t('drinkSaveFailed')); }
    finally { captionPending.current = false; setBusy(false); }
  };
  const undo = async (id: string) => {
    if (undoing) return;
    setUndoing(id); clearError();
    try {
      const response = await fetch(`/api/posts/${id}`, { method: "DELETE" });
      if (!response.ok) throw new DisplayError(t('drinkRemoveFailed'));
      window.dispatchEvent(new CustomEvent("post-deleted", { detail: { id } }));
      setPosted(previous => previous.filter(row => row.id !== id));
    } catch (reason) { fail(reason,t('drinkRemoveFailed')); }
    finally { setUndoing(null); }
  };
  const {ml,caffeine,alcohol,alcoholKnown,alcoholUnavailable,caffeineUnknown}=intakeDaySummary(rows);
  const tileOrder = DRINK_TILES.map((_, index) => index).sort((a, b) => tileCounts[b] - tileCounts[a] || a - b);
  const content = <div className="flex flex-col gap-[14px] pb-2">
    <div className="flex items-center justify-between gap-2"><h2 className="text-sheet-head">{t('drinkTitle')}</h2>
      <span className="text-[13px] text-muted tabular-nums">{readError ? t('drinkReadFailed') : t('drinkTodaySummary',{ml:number(ml),caffeine:number(caffeine),caffeineState:caffeineUnknown?'unknown':'known',alcohol:number(alcohol),alcoholState:alcoholKnown?'present':'other',unavailableState:alcoholUnavailable?'yes':'other'})}</span>
    </div>
    <div className={`grid grid-cols-3 gap-2 ${countsReady?'':'invisible'}`} aria-busy={!countsReady}>{tileOrder.map(index => {
      const tile = DRINK_TILES[index];
      const size = TILE_SIZES[index].find(size => size.ml === (index===TEA_TILE?chosenTeaMl:usualMl[index]))!;
      const caffeineMg = tile.id==='tea-black'?teaCaffeine(teaId,size.ml):isPlainDrinkId(tile.id)?drinkReferenceCaffeine(tile.id,size.ml):0;
      return <button key={index} type="button" disabled={busy||voice.active} onClick={() => { if (held.current) { held.current = false; return; } if(tile.id==='tea-black'){setSizeTile(index);return;} void postTile(index); }}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return;
          cancelHold(); held.current = false;
          const x = event.clientX, y = event.clientY;
          hold.current = {x, y, timer: setTimeout(() => { held.current = true; setSizeTile(index); hold.current = null; }, 500)};
        }}
        onPointerMove={event => { if (hold.current && Math.hypot(event.clientX - hold.current.x, event.clientY - hold.current.y) > 8) cancelHold(); }}
        onPointerUp={cancelHold} onPointerLeave={cancelHold} onPointerCancel={cancelHold} onContextMenu={event => event.preventDefault()}
        onKeyDown={event => { if (event.key === "Enter" || event.key === " ") held.current = false; if (event.key === "ArrowDown") { event.preventDefault(); setSizeTile(index); } }}
        aria-label={t('postDrinkLabel',{name:tileName(index),size:sizeName(index,size.ml)})} aria-expanded={sizeTile === index} aria-controls={sizeTile === index ? "drink-tile-sizes" : undefined}
        className="flex h-[92px] touch-manipulation flex-col justify-between rounded-[14px] border border-line bg-white px-3 py-[10px] text-left active:bg-field disabled:opacity-50">
        <span className="flex flex-col"><span className="text-[14px] font-semibold">{tileName(index)}</span><span className="text-[12px] text-muted">{tile.id==='tea-black'?t(TEA_REFERENCES[teaId].messageKey)+' · ':''}{sizeName(index,size.ml)}</span></span>
        <span className="flex justify-between gap-1 text-[12px] tabular-nums"><span>{formatNumber(locale,size.ml,{useGrouping:false})} ml</span>{caffeineMg > 0 && <span className="text-muted">{formatNumber(locale,Math.round(caffeineMg),{useGrouping:false})} mg</span>}</span>
      </button>;
    })}</div>
    {sizeTile !== null && sizeTile !== TEA_TILE && <div id="drink-tile-sizes" role="group" aria-label={t('drinkSizes',{name:tileName(sizeTile)})} className="flex flex-wrap gap-2">
      {TILE_SIZES[sizeTile].map(size => <button key={size.ml} type="button" disabled={busy||voice.active} className="min-h-tap rounded-field border border-line px-3 py-2 text-detail active:bg-field" onClick={() => { held.current = false; void postTile(sizeTile, size.ml); }}>
        {sizeName(sizeTile,size.ml)} · {formatNumber(locale,size.ml,{useGrouping:false})} ml
      </button>)}
    </div>}
    {sizeTile === TEA_TILE && <div id="drink-tile-sizes" className="flex flex-col gap-2">
      <div role="group" aria-label={t('chooseTea')} className="flex flex-wrap gap-2">
        <p className="w-full text-detail">{t('chooseTea')}</p>
        {Object.values(TEA_REFERENCES).map(tea=><button key={tea.id} type="button" disabled={busy||teaPosting||voice.active} aria-pressed={teaId===tea.id} onClick={()=>{setTeaId(tea.id);clearError();}} className="min-h-tap rounded-field border border-line px-3 py-2 text-detail aria-pressed:bg-field aria-pressed:font-semibold">{t(tea.messageKey)}</button>)}
      </div>
      <div role="group" aria-label={t('drinkSizes',{name:tileName(TEA_TILE)})} className="flex flex-wrap gap-2">
        {TILE_SIZES[TEA_TILE].map(size => <button key={size.ml} type="button" disabled={busy||teaPosting||voice.active} aria-pressed={chosenTeaMl===size.ml} onClick={() => { setTeaMl(size.ml); clearError(); }} className="min-h-tap rounded-field border border-line px-3 py-2 text-detail aria-pressed:bg-field aria-pressed:font-semibold">
          {sizeName(TEA_TILE,size.ml)} · {formatNumber(locale,size.ml,{useGrouping:false})} ml
        </button>)}
      </div>
      <p className="text-detail tabular-nums" aria-live="polite">{tc('caffeineDetail',{amount:formatNumber(locale,Math.round(teaCaffeine(teaId,chosenTeaMl)),{useGrouping:false})})}</p>
      <p className="text-[12px] text-muted">{tc('sourceLead',{sources:tc('sourceUsda')})}</p>
      {error && errorFromTea && <p role="alert" className="text-detail text-muted">{error}</p>}
      <Button type="button" disabled={busy||teaPosting||voice.active} aria-busy={teaPosting||undefined} aria-label={teaPosting?t('posting'):undefined} onClick={()=>{void postTea();}}>{teaPosting?TEA_POSTING_MARK:t('postDrink')}</Button>
    </div>}
    <p className="-mt-1 text-[12px] text-muted">{t('drinkTapHint')}</p>
    <form onSubmit={event => { event.preventDefault(); void postCaption(); }} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2"><Field className="min-w-0 flex-1" aria-label={t('drinkDescription')} placeholder={t('drinkPlaceholder')} maxLength={1000} value={caption} disabled={busy||voice.active} onChange={event => setCaption(event.target.value)} /><VoiceButton value={caption} onChange={setCaption} max={1000} disabled={busy} onActiveChange={voice.onActiveChange} className="contents [&>span]:order-last [&>p]:order-last" />
        <button type="button" aria-label={t('photographDrink')} disabled={busy||voice.active} className="flex size-12 shrink-0 items-center justify-center rounded-field bg-text text-surface" onClick={() => { close(); window.dispatchEvent(new CustomEvent("open-entry", { detail: { entry: "camera" } })); }}><Icon name="camera" size={22} /></button>
      </div>
      {caption.trim() && <Button type="submit" disabled={busy||voice.active}>{busy ? t('posting') : t('postDrink')}</Button>}
    </form>
    {error && !(sizeTile === TEA_TILE && errorFromTea) && <p role="alert" className="text-detail text-muted">{error}</p>}
  </div>;
  return <>{embedded ? content : <Sheet hideClose open={open} onClose={close} label={t('drinkTitle')}>{content}</Sheet>}
    {posted.length > 0 && <div className="fixed inset-x-inset bottom-[100px] z-[80] mx-auto flex max-w-phone flex-col gap-2">{posted.map(row => <div key={row.id} role="status" className="flex items-center justify-between gap-4 rounded-field bg-text px-4 py-3 text-detail text-surface shadow-lg">
      <span>{t('postedDrink',{label:row.label})}</span><button type="button" disabled={undoing !== null} className="min-h-tap shrink-0 font-semibold" onClick={() => { void undo(row.id); }}>{undoing === row.id ? t('removing') : t('undo')}</button>
    </div>)}</div>}
    {!open && error && <p role="alert" className="fixed inset-x-inset bottom-[100px] z-[80] rounded-field bg-text p-4 text-surface">{error}</p>}
  </>;
}
