import { sameGeoSource, type GeoBBox, type GeoSource } from '../core/geo';
import type { FilterDef } from '../core/filter';
import type { NodeTypeId } from '../core/model';
import { GEO_AREA_FILTER_ID } from './filter/filterIds';

/** 地理フィルタ（`kind: 'geo'`）だけを取り出した型。 */
// 【TS】`Extract<共用体, 条件>` は、共用体のうち条件に合う要素だけを残すユーティリティ型。
type GeoFilterDef = Extract<FilterDef, { kind: 'geo' }>;

/**
 * 地図の矩形から作る地理フィルタ。同じ ID の既存フィルタがあれば `missing` を引き継ぐ。
 *
 * 【なぜ】年表の範囲選択（D-35、D-42 補足）と同じ。利用者が適用中の一覧で「欠損を含める」に
 * 変えていたのに、矩形を描き直すたびに「除く」へ戻ってしまうと、欠損の扱いが黙って変わる（FR-FL-06、FR-MP-04）。
 * 既存が無いときだけ `'exclude'`（FR-FL-06 の既定）にする。
 *
 * @param current - 同じ ID（`GEO_AREA_FILTER_ID`）の既存フィルタ。無ければ undefined
 * @param bbox - 矩形
 * @param source - 座標の出どころ
 * @param viaType - 射影の仲介の型。無ければ undefined
 * @returns 追加（置き換え）するフィルタ
 */
export function buildGeoAreaFilter(
  current: FilterDef | undefined,
  bbox: GeoBBox,
  source: GeoSource,
  viaType: NodeTypeId | undefined,
): GeoFilterDef {
  return {
    id: GEO_AREA_FILTER_ID,
    kind: 'geo',
    bbox,
    source,
    missing: current?.kind === 'geo' ? current.missing : 'exclude',
    ...(viaType === undefined ? {} : { passTypes: [viaType] }),
  };
}

/**
 * 既存の地理フィルタが、いま作ろうとするフィルタと同じ条件か。
 *
 * 【なぜ】`missing` は既存の値を引き継ぐので（引き継いだ値と比べると常に同じ）比べない。比べると、「含める」に変えた後は常に未適用に見え、
 * 同じ条件を履歴に重ねて積んでしまう。Undo 後（既存が無い）は再び適用できる。
 *
 * @param current - 同じ ID の既存フィルタ
 * @param bbox - 矩形
 * @param source - 座標の出どころ
 * @param viaType - 射影の仲介の型
 * @returns 適用済みなら true
 */
export function isGeoAreaApplied(
  current: FilterDef | undefined,
  bbox: GeoBBox,
  source: GeoSource,
  viaType: NodeTypeId | undefined,
): boolean {
  if (current?.kind !== 'geo') return false;
  const pass = current.passTypes ?? [];
  return (
    sameGeoSource(current.source, source) &&
    current.bbox.west === bbox.west &&
    current.bbox.east === bbox.east &&
    current.bbox.south === bbox.south &&
    current.bbox.north === bbox.north &&
    (viaType === undefined ? pass.length === 0 : pass.length === 1 && pass[0] === viaType)
  );
}
