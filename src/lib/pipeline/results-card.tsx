import {serviceWriteMediaStore,mediaDualWriteEnabled} from '@/lib/media/store/write-server';
import {cardTranslator} from '@/i18n/card';
import {nutritionTranslator} from '@/i18n/nutrition';
import { readStoredCardData } from "./render-zone";
import { ioError } from "@/lib/worker/errors";
import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ResultsCard } from "@/components/ResultsCard";
import { tokens } from "@/lib/theme/tokens";
import { isOwnedGeneratedCardPath } from "@/lib/media/paths";
import { requireStoredNutrition, type CurrentItem } from "@/lib/nutrition/totals";

import { type DrinkCardData } from "@/lib/intake/hydration";
import type { CardData } from "./card-data";
import type { Locale } from "@/i18n/locales";

// Stored pipeline cards stay English until #1220; share cards pass the sharer's locale.
const STORED_CARD_LOCALE: Locale = 'en';

type Snapshot = {
  user_id: string;
  eaten_at: string;
  fingerprint: string;
  items: { item: CurrentItem; nutrition: (CurrentItem & { post_item_id: string }) | null }[];
};
type CardFonts = { manrope: [Buffer, Buffer, Buffer, Buffer]; japanese: Buffer };
let fontData: Promise<CardFonts> | undefined;
function fonts(): Promise<CardFonts> {
  fontData ??= Promise.all([
    readFile(join(process.cwd(), "src/assets/fonts/Manrope-300.ttf")),
    readFile(join(process.cwd(), "src/assets/fonts/Manrope-400.ttf")),
    readFile(join(process.cwd(), "src/assets/fonts/Manrope-500.ttf")),
    readFile(join(process.cwd(), "src/assets/fonts/Manrope-600.ttf")),
    readFile(join(process.cwd(), "src/assets/fonts/NotoSansJP-400.ttf")),
  ]).then(([light, regular, medium, semibold, japanese]) => ({
    manrope: [light, regular, medium, semibold], japanese,
  }));
  fontData.catch(() => { fontData = undefined; });
  return fontData;
}

/** One card renderer for stored meal cards and shared card pictures. Manrope
 * covers Latin; Noto Sans JP supplies Japanese glyphs as the fallback family. */
export async function renderCardPng({ data, locale, brand, itemLimit }: { data: CardData; locale: Locale; brand?: string; itemLimit?: number }): Promise<ArrayBuffer> {
  const { manrope, japanese } = await fonts();
  const [light, regular, medium, semibold] = manrope;
  const size = tokens.card.outputSize;
  const response = new ImageResponse(
    <ResultsCard t={cardTranslator(locale)} tn={nutritionTranslator(locale)} locale={locale} data={data}
      size={size} fontFamily="Manrope, Noto Sans JP" brand={brand} itemLimit={itemLimit}
    />,
    { width: size, height: size, fonts: [
      { name: "Manrope", data: light, weight: 300, style: "normal" },
      { name: "Manrope", data: regular, weight: 400, style: "normal" },
      { name: "Manrope", data: medium, weight: 500, style: "normal" },
      { name: "Manrope", data: semibold, weight: 600, style: "normal" },
      { name: "Noto Sans JP", data: japanese, weight: 400, style: "normal" },
    ] },
  );
  return response.arrayBuffer();
}

// Publication is authoritative once its RPC returns. Cleanup only handles an
// unreferenced immutable object; record its owned key for orphan follow-up.
async function cleanupUnreferencedCard(admin: SupabaseClient,path: string): Promise<void> {
  try {
    const removed=await (await serviceWriteMediaStore(admin)).remove([path]);
    if(removed.error)throw removed.error;
  } catch {
    console.warn("Unreferenced generated card cleanup deferred", {path});
  }
}

export async function renderResultsCard(admin: SupabaseClient, postId: string, jobId?: string, variant?: DrinkCardData): Promise<boolean> {
  if(mediaDualWriteEnabled()){const {ensureMirroredPostPhotos}=await import('./photo-mirror');await ensureMirroredPostPhotos(admin,postId);}
  const { data, error, status } = await admin.rpc("results_card_snapshot", { p_post_id: postId });
  if (error) throw ioError(`Card snapshot failed: ${error.message}`, error, status);
  const snapshot = data as Snapshot | null;
  if (!snapshot || snapshot.items.some(({ nutrition }) => !nutrition)) return false;
  const nutrition = snapshot.items.map(({ item, nutrition }) => ({...requireStoredNutrition(nutrition!),name:item.name}));
  const source = { id: postId, eaten_at: snapshot.eaten_at,
    items: snapshot.items.map(({item}, index) => ({ ...item, ...nutrition[index] })) };
  // Model-free drinks have just read this timeline after their atomic commit.
  // Reuse that record while still rendering nutrition from this fingerprinted snapshot.
  const cardData = await readStoredCardData(admin,snapshot.user_id,source,variant);
  const size = tokens.card.outputSize;
  // Stored artefacts stay English until #1220; live cards use the reader's locale.
  const bytes = await renderCardPng({ data: cardData, locale: STORED_CARD_LOCALE });
  // A fixed overwritten card.png can show stale bytes after a correction or
  // racing render. Each generation is immutable; only its DB pointer changes.
  const path = `${snapshot.user_id}/${postId}/cards/${randomUUID()}/card.png`;
  const upload = await (await serviceWriteMediaStore(admin)).put(path, bytes, { contentType: "image/png", cacheControl: "3600", upsert: false });
  if (upload.error) throw ioError(`Card upload failed: ${upload.error.message}`, upload.error);
  const published = await admin.rpc("publish_results_card", { p_post_id: postId, p_fingerprint: snapshot.fingerprint, p_storage_path: path, p_size: size, p_job_id: jobId ?? null });
  if (published.error) {
    // An ambiguous network response may have committed publication. Keep its
    // object rather than break a successfully committed media pointer.
    throw ioError(`Card publication failed: ${published.error.message}`, published.error, published.status);
  }
  if (!published.data?.published) {
    await cleanupUnreferencedCard(admin,path);
    return false;
  }
  // Treat stored metadata as untrusted: historical client-writable rows must
  // never turn service-role cleanup into deletion of another meal's object.
  if (published.data.old_path !== path && isOwnedGeneratedCardPath(published.data.old_path, snapshot.user_id, postId)) {
    await cleanupUnreferencedCard(admin,published.data.old_path);
  }
  return true;
}
