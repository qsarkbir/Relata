import type { MetricsResult } from '../../core/metrics';
import type { TableCell, TableColumn, TableItem } from '../../state';
import { metricColumns } from '../metrics/columns';

/** 指標の列のキーの接頭辞（方針 §8.2。属性の列 `attr:` と衝突しない）。 */
export const METRIC_COLUMN_PREFIX = 'metric:';

/**
 * 表に出す指標の値を、有効数字 6 桁に丸める（指標タブの全体の指標と同じ桁。D-81）。
 *
 * 【なぜ】中心性は浮動小数点の計算の誤差で `0.6000000000000001` のような末尾が付く。表のセルは数を全桁で
 * 出す（属性の値を丸めないため）ので、指標の列だけここで丸める。整数（次数、k-core など）は丸めない。
 * 並べ替えは丸める前の値で行う（`sortKey`）。
 *
 * @param v - 有限な値
 * @returns 表に出す値
 */
export function shownValue(v: number): number {
  return Number.isInteger(v) ? v : Number(v.toPrecision(6));
}

/** 同じ計算結果なら同じ列の配列を返す（表の並べ替えと描画で使い回す）。 */
const cache = new WeakMap<MetricsResult, readonly TableColumn[]>();

/**
 * ノードごとの指標を、データ表示のノードの表の列にする（方針 §3.6、決定 Q2）。
 *
 * 【なぜ】旧版は指標の表（右のパネル）と、データの表（下の段）が別の部品で、並べ替え・列の表示・
 * ページ送りが違っていた（P8）。指標を表の列にすれば、表は 1 つになる。値は今の計算結果（射影の後のグラフ）
 * から取り、グラフに無いノード（射影で除いた型など）と、計算できなかった指標は欠損にする（0 と偽らない）。
 * 列は既定では出さない（利用者が「列」で選ぶか、「指標」のタブから表を開く）。
 *
 * @param result - 指標の計算結果
 * @returns 指標の列（キーは `metric:` ＋ 列の ID）
 */
export function metricTableColumns(result: MetricsResult): readonly TableColumn[] {
  const cached = cache.get(result);
  if (cached !== undefined) return cached;
  const index = new Map(result.nodeIds.map((id, i) => [id, i]));
  const valueOf = (values: readonly number[] | null, row: TableItem): number | null => {
    if (values === null) return null;
    const i = index.get(String(row.id));
    const v = i === undefined ? undefined : values[i];
    return v !== undefined && Number.isFinite(v) ? v : null;
  };
  const columns = metricColumns(result).map((column): TableColumn => {
    const cell = (row: TableItem): TableCell => {
      const v = valueOf(column.values, row);
      return v === null
        ? { kind: 'missing', reason: null }
        : { kind: 'values', items: [{ kind: 'number', value: shownValue(v) }] };
    };
    return {
      key: METRIC_COLUMN_PREFIX + column.id,
      header: { kind: 'message', key: column.name },
      numeric: true,
      defaultVisible: false,
      cell,
      sortKey: (row) => valueOf(column.values, row),
    };
  });
  cache.set(result, columns);
  return columns;
}
