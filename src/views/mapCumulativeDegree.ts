/**
 * 地図の再生中の「累積次数でノードの大きさを変える」を、凡例と要約に反映する（D-56、D-81 の補足）。
 *
 * 【なぜ】再生の時刻があり、この設定が有効なとき、地図はノードの半径を累積次数から決め直す（`src/map/playback.ts`）。
 * 大きさの設定（中心性など）とは別の値で描くので、凡例と左下の要約もそのときは「累積次数」に切り替える
 * （PR #83 のレビュー M-01。描いた図と凡例が食い違うと、研究の図として誤読される）。
 * 地図の部品（src/map/）の値は views から静的に import できない（D-50）ので、目盛りの上端（全期間の最大の
 * 累積次数）はここで同じ数え方で求める。
 */
import { encodeNodeSizes, type NodeSizeEncoding } from '../core/encode';
import type { RelataGraph } from '../core/graph';
import { useMemo } from 'react';
import { toNodeId, type Dataset, type NodeId } from '../core/model';
import { placeNodes } from '../state';
import type { EncodingLegends } from './graphEncoding';
import { useTime } from './hooks';
import { useGeoSource } from './useNetwork';

/**
 * 全期間を通した累積次数の最大（地図の再生の目盛りの上端。`indexMapPlayback` の `maxDegree` と同じ数え方）。
 *
 * 地図に両端を描けるエッジ（両端に座標がある）を 1 本ずつ数え、自己ループは 2 と数える。
 * 計算量: エッジ数を m として O(m)。
 *
 * @param graph - 絞り込み・集約・射影後のグラフ
 * @param located - 座標のあるノード
 * @returns 最大の累積次数（描けるノードが無ければ 0）
 */
export function cumulativeMaxDegree(
  graph: RelataGraph,
  located: { has(id: NodeId): boolean },
): number {
  const counts = new Map<string, number>();
  graph.forEachEdge((_, __, source, target) => {
    if (!located.has(toNodeId(source)) || !located.has(toNodeId(target))) return;
    counts.set(source, (counts.get(source) ?? 0) + 1);
    counts.set(target, (counts.get(target) ?? 0) + 1);
  });
  let max = 0;
  for (const n of counts.values()) max = Math.max(max, n);
  return max;
}

/**
 * 凡例の大きさを、累積次数の目盛りに差し替える。
 *
 * @param legends - 大きさの設定から作った凡例
 * @param nodeSize - 大きさの設定（目盛りの種類と px の範囲は、地図の再生と同じくこれを使う）
 * @param maxDegree - 全期間の最大の累積次数
 * @returns 大きさを累積次数にした凡例
 */
export function cumulativeDegreeLegends(
  legends: EncodingLegends,
  nodeSize: NodeSizeEncoding,
  maxDegree: number,
): EncodingLegends {
  // 【なぜ】地図の半径は `makeScale([maxDegree], …)`（0 を含む定義域）で決まる。値 1 つの割り当てから凡例を作ると、
  //   同じ定義域と目盛りになる。
  const id = toNodeId('max');
  const { legend } = encodeNodeSizes([id], new Map([[id, maxDegree]]), {
    ...nodeSize,
    source: { kind: 'metric', metric: 'cumulativeDegree' },
  });
  return { ...legends, size: legend, sizeUnavailable: null, sizeOverride: 'cumulativeDegree' };
}

/**
 * 地図が今、累積次数で大きさを描いているなら、その目盛りの上端（最大の累積次数）を返す。
 *
 * 地図の再生（`src/map/engine.ts`）と同じ条件: 再生の時刻がある（`at` が null でない）、かつ「累積次数で
 * ノードの大きさを変える」が有効。
 *
 * @param nodeData - 図のノードのデータ（地点でまとめたときは地点のデータ）
 * @param graph - 図のグラフ
 * @param enabled - 地図を表示していて、累積次数の設定が有効か
 * @returns 最大の累積次数。累積次数で描いていなければ null
 */
export function useCumulativeDegreeMax(
  nodeData: Dataset | null,
  graph: RelataGraph | null,
  enabled: boolean,
): number | null {
  const timed = useTime((s) => s.at !== null);
  const source = useGeoSource();
  const active = enabled && timed;
  return useMemo(() => {
    if (!active || nodeData === null || graph === null) return null;
    const located = new Set(placeNodes(nodeData, graph, source).placed.map((node) => node.id));
    return cumulativeMaxDegree(graph, located);
  }, [active, nodeData, graph, source]);
}
