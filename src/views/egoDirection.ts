import type { Dataset } from '../core/model';
import { assertNever } from '../core/util/assertNever';

/**
 * エゴネットワークで「たどる向き」が意味を持つか。
 *
 * 【なぜ】向きが効くのは有向のエッジだけ。無向のデータと、射影の後（射影したグラフは無向）では欄を出さない。
 *   エゴを当てた後のグラフではなく、データと射影の設定で決める（中心が消えて 0 件のときも欄がちらつかないように）。
 *
 * @param dataset - データセット
 * @param projected - 射影を適用しているか
 * @returns 向きの欄を出すなら true
 */
export function egoDirectionAvailable(dataset: Dataset, projected: boolean): boolean {
  if (projected) return false;
  switch (dataset.graphMode) {
    case 'directed':
      return true;
    case 'undirected':
      return false;
    case 'mixed':
      return dataset.edges.some((e) => e.directed);
    default:
      return assertNever(dataset.graphMode);
  }
}
