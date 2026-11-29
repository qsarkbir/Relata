import { describeGeoBBox, type GeoBBox } from '../../core/geo';
import type { Translate } from './labels';

/**
 * 地理範囲を、選択カードと適用中のフィルタに共通の文言で示す（FR-MP-04）。
 *
 * @param t - 翻訳の関数
 * @param nf - 表示言語の数の書式
 * @param bbox - 緯度・経度の矩形
 * @returns 緯度経度の範囲。180° をまたぐときはその注記を含む
 */
export function geoBoundsText(
  t: Translate,
  nf: Pick<Intl.NumberFormat, 'format'>,
  bbox: GeoBBox,
): string {
  const d = describeGeoBBox(bbox);
  return t('filter.summary.geo', {
    south: nf.format(d.lat.south),
    north: nf.format(d.lat.north),
    west: nf.format(d.lon.west),
    east: nf.format(d.lon.east),
    across: d.crossesAntimeridian ? t('filter.summary.geoAcross') : '',
  });
}
