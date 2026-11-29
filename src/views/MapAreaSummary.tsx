import type { GeoBBox, GeoSource } from '../core/geo';
import type { NodeTypeId } from '../core/model';
import { filterStore, selectFilterState } from '../state';
import { useFilter, useT, useUi } from './hooks';
import { getNumberFormat } from './intl';
import { GEO_AREA_FILTER_ID } from './filter/filterIds';
import { geoBoundsText } from './filter/geoText';
import { buildGeoAreaFilter, isGeoAreaApplied } from './geoAreaFilter';

/** 地図の選択カードに出す、最後の矩形と地理フィルタを作る操作（FR-MP-04）。 */
interface Props {
  readonly bbox: GeoBBox;
  readonly source: GeoSource;
  readonly viaType: NodeTypeId | undefined;
}

/**
 * 選択カードに、地理フィルタへ変換できる矩形の範囲を示す。
 *
 * @param props - 最後の矩形、座標の出どころ、射影の仲介の型
 * @returns 範囲の説明と適用ボタン
 */
export function MapAreaSummary({ bbox, source, viaType }: Props) {
  const t = useT();
  const nf = getNumberFormat(useUi((s) => s.locale));
  const current = useFilter((s) =>
    selectFilterState(s).filters.find((f) => f.id === GEO_AREA_FILTER_ID),
  );
  // 【なぜ】欠損の扱いは既存のフィルタから引き継ぐ。比較も引き継いだ値で行う（geoAreaFilter.ts）。
  // グラフの選択と同じく、同じ条件を重ねて履歴に積まない。Undo 後は再び適用できる。
  const applied = isGeoAreaApplied(current, bbox, source, viaType);
  return (
    <div className="graph-range-summary">
      <p>{geoBoundsText(t, nf, bbox)}</p>
      <button
        type="button"
        disabled={applied}
        onClick={() => {
          // 【なぜ】クリックの時点のストアから既存を読む（描画後に変わっていても最新を引き継ぐ）。
          const latest = selectFilterState(filterStore.getState()).filters.find(
            (f) => f.id === GEO_AREA_FILTER_ID,
          );
          filterStore.getState().add(buildGeoAreaFilter(latest, bbox, source, viaType));
        }}
      >
        {t(applied ? 'map.selection.areaApplied' : 'map.selection.areaFilter')}
      </button>
    </div>
  );
}
