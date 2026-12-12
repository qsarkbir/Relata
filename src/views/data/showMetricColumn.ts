/**
 * 指標の列を、データ表示のノードの表の表示列に足す（D-81）。
 *
 * 【なぜ】大きさに中心性を選んだとき、図の大きさと表の値を同じ指標で見比べられるようにする（2026-12-12 の
 * 利用者の決定）。足すのは選んだ瞬間の 1 回だけで、後から「列」で隠せる（大きさの設定に縛り付けない）。
 * 既に表示列にあれば何もしない。表の対象（ノード／エッジ）や開いているビューは変えない。
 */
import type { Dataset } from '../../core/model';
import { getTableColumns, workspaceStore } from '../../state';
import { METRIC_COLUMN_PREFIX } from './metricColumns';

/**
 * 指標の列をノードの表の表示列に足す。
 *
 * @param dataset - 元のデータ（表の既定の列を求めるのに使う）
 * @param metricId - 指標の列の ID（例: `betweenness.value`）
 */
export function showMetricColumn(dataset: Dataset, metricId: string): void {
  const ws = workspaceStore.getState();
  const node = ws.table.node;
  const key = METRIC_COLUMN_PREFIX + metricId;
  // 【なぜ】列を一度も選んでいない（null）ときは、既定の列に足す。null のままだと既定の列だけが出るため。
  const current =
    node.columns ??
    getTableColumns(dataset, 'node')
      .filter((c) => c.defaultVisible)
      .map((c) => c.key);
  if (current.includes(key)) return;
  ws.patchTable({ node: { ...node, columns: [...current, key] } });
}
