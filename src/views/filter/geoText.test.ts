import { expect, it } from 'vitest';
import { translate } from '../../i18n';
import { geoBoundsText } from './geoText';
import type { Translate } from './labels';

const ja: Translate = (key, params) => translate('ja', key, params);
const en: Translate = (key, params) => translate('en', key, params);
// 【なぜ】数の書式は表示言語ごとに作って渡す設計。ここでは日英とも同じ書式（en）で、文の組み立てだけを確かめる。
const nf = new Intl.NumberFormat('en');

it('FR-MP-04: 地理範囲を日本語の文にする', () => {
  expect(geoBoundsText(ja, nf, { west: 10, east: 20, south: 30, north: 40 })).toBe(
    '緯度 30〜40°、経度 10〜20°',
  );
});
it('FR-MP-04: 地理範囲を英語の文にする', () => {
  expect(geoBoundsText(en, nf, { west: 10, east: 20, south: 30, north: 40 })).toBe(
    'Latitude 30 to 40°, longitude 10 to 20°',
  );
});
it('FR-MP-04: 180° をまたぐ範囲（西端が東端より大きい）には注記が付く', () => {
  const bbox = { west: 170, east: -170, south: -10, north: 10 };
  expect(geoBoundsText(ja, nf, bbox)).toBe('緯度 -10〜10°、経度 170〜-170°（180°をまたぐ）');
  expect(geoBoundsText(en, nf, bbox)).toBe(
    'Latitude -10 to 10°, longitude 170 to -170° (crosses 180°)',
  );
});
it('FR-MP-04: またがない範囲には注記が付かない（負の値でも）', () => {
  const bbox = { west: -20, east: -10, south: -40, north: -30 };
  expect(geoBoundsText(ja, nf, bbox)).not.toContain('180');
  expect(geoBoundsText(ja, nf, bbox)).toBe('緯度 -40〜-30°、経度 -20〜-10°');
  expect(geoBoundsText(en, nf, bbox)).toBe('Latitude -40 to -30°, longitude -20 to -10°');
});
