/** GEXF・GraphML の座標を、グラフ図の最初の配置にする（FR-IN-10、R-52）。 */
import type { LayoutPosition } from '../../core/layout';
import type { Dataset } from '../../core/model';
import { parseNodeId } from '../../core/model';
import type { GraphFilePosition } from '../../io/graphfile';

/**
 * 読み込んだデータセットのノードに、ファイルの座標を当てる。
 *
 * ウィザードはノードの ID を型ごとの名前空間に入れる（`makeNodeIdFromTypeAndKey`）ので、
 * データセットの ID から元の ID の列の値（`parseNodeId` の `text`）を取り出して、ファイルの ID と突き合わせる。
 * 利用者が ID の列を替えたときなど、当たらないノードには座標を付けない（グラフ図がそのノードだけ計算する）。
 * 座標は固定しない（「配置を計算し直す」で動かせるようにする）。
 * 計算量: ノード数に比例。
 * @param dataset - 読み込んだデータセット
 * @param positions - ファイルのノードの ID → 座標
 * @returns グラフ図の配置
 */
export function positionsForDataset(
  dataset: Dataset,
  positions: ReadonlyMap<string, GraphFilePosition>,
): LayoutPosition[] {
  return dataset.nodes.flatMap((node): LayoutPosition[] => {
    const key = parseNodeId(node.id)?.text ?? node.id;
    const p = positions.get(key);
    return p === undefined ? [] : [{ id: node.id, x: p.x, y: p.y, fixed: false }];
  });
}
