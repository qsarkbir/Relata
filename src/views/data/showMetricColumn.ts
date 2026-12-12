/**
 * 指標の列を、データ表示のノードの表の表示列に足す（D-81）。
 *
 * 【なぜ】大きさに中心性を選んだとき、図の大きさと表の値を同じ指標で見比べられるようにする（2026-12-12 の
 * 利用者の決定）。足すのは選んだ瞬間の 1 回だけで、後から「列」で隠せる（大きさの設定に縛り付けない）。
 * 既に表示列にあれば何もしない。表の対象（ノード／エッジ）や開いているビューは変えない。
 *
 * 列をまだ選んでいない（既定の列の）ときは、既定の列を明示の一覧に置き換えず、「足した列」（`extraColumns`）に
 * 加える。既定の列は表のデータ（地点でまとめた表か元の表か）で決まるので、ここで固めない（PR #83 のレビュー M-03）。
 * 指標の列は計算が終わるまで表に無いが、キーは残しておき、計算が終わると出る（M-02）。
 */
import { workspaceStore } from '../../state';
import { METRIC_COLUMN_PREFIX } from './metricColumns';

/**
 * 列のキーをノードの表の表示列に足す（既にあれば何もしない）。
 *
 * @param keys - 足す列のキー（例: `metric:betweenness.value`）
 */
export function showNodeColumns(keys: readonly string[]): void {
  const ws = workspaceStore.getState();
  const node = ws.table.node;
  if (node.columns === null) {
    const extra = node.extraColumns ?? [];
    const added = keys.filter((k) => !extra.includes(k));
    if (added.length > 0) ws.patchTable({ node: { ...node, extraColumns: [...extra, ...added] } });
    return;
  }
  const current = node.columns;
  const added = keys.filter((k) => !current.includes(k));
  if (added.length > 0) ws.patchTable({ node: { ...node, columns: [...current, ...added] } });
}

/**
 * 指標の列をノードの表の表示列に足す。
 *
 * @param metricId - 指標の列の ID（例: `betweenness.value`）
 */
export function showMetricColumn(metricId: string): void {
  showNodeColumns([METRIC_COLUMN_PREFIX + metricId]);
}
