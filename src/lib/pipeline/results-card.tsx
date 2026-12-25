import {cardTranslator} from '@/i18n/card';
import {nutritionTranslator} from '@/i18n/nutrition';
import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ResultsCard } from "@/components/ResultsCard";
import { tokens } from "@/lib/theme/tokens";

import type { CardData } from "./card-data";
import type { Locale } from "@/i18n/locales";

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

/** Draws the picture of a meal's results that a person shares. Manrope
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
