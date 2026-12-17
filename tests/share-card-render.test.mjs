// node --import ./scripts/lib/server-only.mjs --import tsx --test tests/share-card-render.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import React from 'react';
import {ImageResponse} from 'next/og.js';
import {PNG} from 'pngjs';
import {renderCardPng} from '../src/lib/pipeline/results-card.tsx';
import {cardDataFromRow} from '../src/lib/pipeline/card-data.ts';
import {cardTranslators} from './fixtures/card-translators.mjs';
import {ResultsCard} from '../src/components/ResultsCard.tsx';
import {APP_NAME} from '../src/lib/brand.ts';

const fixture = JSON.parse(await readFile(new URL('./fixtures/share-card-png.json', import.meta.url), 'utf8'));
const source = name => ({items: [{name, portion_grams: 150, calories: 252, protein_g: 5.6, carbs_g: 55.5, fat_g: 0.5, fibre_g: 0.5, sugar_g: 0.1, sodium_mg: 2, micronutrients: []}]});
const buildData = (locale, name) => cardDataFromRow(source(name), locale, cardTranslators(locale));

for (const row of fixture.cases) test(`share card ${row.locale} matches its stored reference picture`, async () => {
  const bytes = Buffer.from(await renderCardPng({data: buildData(row.locale, row.item), locale: row.locale, brand: APP_NAME}));
  assert.equal(bytes.length, row.bytes);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), row.sha256);
});

function hasGlyph(font, codePoint) {
  const tableCount = font.readUInt16BE(4);
  let cmap = null;
  for (let index = 0; index < tableCount; index++) {
    if (font.toString('ascii', 12 + index * 16, 16 + index * 16) === 'cmap') cmap = font.readUInt32BE(20 + index * 16);
  }
  if (cmap === null) return false;
  const subtables = font.readUInt16BE(cmap + 2);
  for (let index = 0; index < subtables; index++) {
    const record = cmap + 4 + index * 8;
    const offset = cmap + font.readUInt32BE(record + 4);
    const format = font.readUInt16BE(offset);
    if (format === 12) {
      const groups = font.readUInt32BE(offset + 12);
      for (let group = 0; group < groups; group++) {
        const start = font.readUInt32BE(offset + 16 + group * 12);
        const end = font.readUInt32BE(offset + 20 + group * 12);
        if (codePoint >= start && codePoint <= end) return true;
      }
    } else if (format === 4) {
      const segments = font.readUInt16BE(offset + 6) / 2;
      for (let segment = 0; segment < segments; segment++) {
        const end = font.readUInt16BE(offset + 14 + segment * 2);
        const start = font.readUInt16BE(offset + 16 + segments * 2 + segment * 2);
        if (codePoint >= start && codePoint <= end) return true;
      }
    }
  }
  return false;
}

function strings(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (value && typeof value === 'object') for (const entry of Object.values(value)) strings(entry, out);
  return out;
}

test('Japanese share card uses Noto Sans JP glyphs and renders ink instead of empty boxes', async () => {
  const data = buildData('ja', 'ご飯');
  const png = Buffer.from(await renderCardPng({data, locale: 'ja', brand: APP_NAME}));
  const text = strings(data).join('');
  const japanese = [...new Set([...text].filter(char => char.codePointAt(0) > 0x7f))];
  assert.ok(japanese.includes('ご') && japanese.includes('飯'), 'fixture must contain Japanese glyphs');
  const font = await readFile(new URL('../src/assets/fonts/NotoSansJP-400.ttf', import.meta.url));
  for (const char of japanese) assert.ok(hasGlyph(font, char.codePointAt(0)), `Noto Sans JP lacks U+${char.codePointAt(0).toString(16)}`);
  // Without the Japanese fallback the same card is a different raster.
  const manrope = await Promise.all([300, 400, 500, 600].map(async weight => ({name: 'Manrope', data: await readFile(new URL(`../src/assets/fonts/Manrope-${weight}.ttf`, import.meta.url)), weight, style: 'normal'})));
  const fallbackOff = new ImageResponse(React.createElement(ResultsCard, {...cardTranslators('ja'), locale: 'ja', data, size: 1080, fontFamily: 'Manrope', brand: APP_NAME}), {width: 1080, height: 1080, fonts: manrope});
  const withoutFallback = Buffer.from(await fallbackOff.arrayBuffer());
  assert.notEqual(createHash('sha256').update(withoutFallback).digest('hex'), createHash('sha256').update(png).digest('hex'));
  // Rasterized ink in the Japanese item row proves glyphs were drawn.
  const raster = PNG.sync.read(png);
  let ink = 0;
  for (let y = 945; y < 1000; y++) for (let x = 85; x < 450; x++) {
    const index = (y * raster.width + x) * 4;
    if (raster.data[index] < 180 && raster.data[index + 1] < 180 && raster.data[index + 2] < 180) ink++;
  }
  assert.ok(ink > 300, 'Japanese item row must show glyph ink');
});

test('worst-case long Japanese meal keeps the app name inside the 1080 square', async () => {
  const longNames = ['特製辛口麻辣火鍋スープ（大盛り）', '霜降り和牛の薄切りロース肉', '国産豚バラ肉のしゃぶしゃぶ用', '北海道産生ラム肉のジンギスカン用', '有機栽培ほうれん草と絹ごし豆腐の盛り合わせ', '自家製ごまだれとピリ辛ラー油の合わせだれ', 'つるつる食感の太め春雨とえのき茸', '冷たい麦茶と梅ジュースのセット'];
  const items = longNames.map((name, index) => ({name, portion_grams: 100 + index * 10, calories: 500 - index * 40, protein_g: 12, carbs_g: 20, fat_g: 9, fibre_g: 1, sugar_g: 2, sodium_mg: 300, micronutrients: []}));
  const data = cardDataFromRow({items: [...items].reverse(), eatenAt: '2026-12-17T12:00:00Z', footer: '残りは明日の昼に'}, 'ja', cardTranslators('ja'), {itemCalories: true});
  const png = Buffer.from(await renderCardPng({data, locale: 'ja', brand: APP_NAME, itemLimit: 5}));
  const raster = PNG.sync.read(png);
  assert.equal(raster.width, 1080);
  assert.equal(raster.height, 1080);
  let bottomInk = 0;
  for (let y = 960; y < 1080; y++) for (let x = 40; x < 1040; x++) {
    const index = (y * raster.width + x) * 4;
    if (raster.data[index] < 180 && raster.data[index + 1] < 180 && raster.data[index + 2] < 180) bottomInk++;
  }
  assert.ok(bottomInk > 150, 'brand row at the bottom is rendered and not clipped');
});


test('drink picture draws no visible label text, EN and JA, and keeps the accessible name', async () => {
  const {renderToStaticMarkup} = await import('react-dom/server');
  for (const locale of ['en', 'ja']) {
    const data = cardDataFromRow({items: [], eatenAt: '2026-12-17T12:00:00Z', drink: {ml: 250, label: 'Water, glass', source: 'tile', caffeineMg: 0}}, locale, cardTranslators(locale));
    const html = renderToStaticMarkup(React.createElement(ResultsCard, {...cardTranslators(locale), locale, data, size: 1080, fontFamily: 'Manrope', brand: APP_NAME}));
    assert.ok(html.includes('aria-label='), locale + ': accessible name kept');
    assert.equal(html.includes('<title>'), false, locale + ': no title text drawn into the picture');
    const labels = locale === 'en' ? ['>water<', '>Water<'] : ['>水<'];
    for (const label of labels) assert.equal(html.includes(label), false, locale + ': label ' + label + ' must not be drawn');
  }
});
