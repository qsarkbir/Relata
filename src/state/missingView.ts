/**
 * 欠損率の一覧の計算結果を覚えておく（D-32 と同じ考え方）。
 *
 * 集計そのものは `core/missing` の純粋な関数。ここでは、絞り込みの結果（`FilterResult`）を
 * 引数に渡して呼び、同じ入力（同じ参照）なら前の結果を返す。ストアには入れない（保存しない計算結果）。
 */
import { countMissingByAttribute } from '../core/missing';
import type { AttrMissingRow } from '../core/missing';
import type { FilterResult } from '../core/filter';
import type { Dataset } from '../core/model';

const cache = new WeakMap<Dataset, WeakMap<FilterResult, readonly AttrMissingRow[]>>();

/**
 * 属性ごとの欠損率の一覧（絞り込み後と全体）。
 *
 * 【なぜ】絞り込みの結果（`FilterResult`）を受け取る。エゴネットワーク（構築・射影の後で決まる）を反映した
 *   `getVisibleResult` の結果を渡せるようにするため（D-72）。同じ結果の参照なら前の行を返す。
 *
 * @param dataset - データセット
 * @param result - 表示中の要素（`getVisibleResult` の結果）
 * @returns 属性ごとの行
 */
export function getMissingRows(dataset: Dataset, result: FilterResult): readonly AttrMissingRow[] {
  let inner = cache.get(dataset);
  if (inner === undefined) {
    inner = new WeakMap();
    cache.set(dataset, inner);
  }
  let rows = inner.get(result);
  if (rows === undefined) {
    rows = countMissingByAttribute(dataset, { nodeIds: result.nodeIds, edgeIds: result.edgeIds });
    inner.set(result, rows);
  }
  return rows;
}
