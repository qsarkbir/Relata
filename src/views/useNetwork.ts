import { useStore } from 'zustand';
import type { FilterResult } from '../core/filter';
import type { GraphOptions } from '../core/graph';
import {
  getNetwork,
  getVisibleResult,
  graphViewStore,
  selectFilterState,
  selectGraphOptions,
} from '../state';
import type { Network } from '../state';
import { useData, useFilter } from './hooks';

/**
 * 今のデータ・フィルタ・構築の設定から、射影後のグラフを返す。
 *
 * 【なぜ】計算は state の `getNetwork` に 1 か所だけある（指標の controller も同じ関数を呼ぶ）。
 * 同じ入力なら同じ結果の参照が返るので、描画の度に作り直さない。
 * @returns グラフと射影の状態。データが無ければ null
 */
export function useNetwork(): Network | null {
  const dataset = useData((s) => s.dataset);
  const filter = useFilter(selectFilterState);
  const graphOptions = useStore(graphViewStore, selectGraphOptions);
  return dataset === null ? null : getNetwork(dataset, filter, graphOptions);
}

/**
 * 表・年表・件数・欠損率が使う「表示中の要素」の集合（エゴネットワークも反映。D-72）。
 *
 * @returns 絞り込みの結果。データが無ければ null
 */
export function useVisibleResult(): FilterResult | null {
  const dataset = useData((s) => s.dataset);
  const filter = useFilter(selectFilterState);
  const graphOptions = useStore(graphViewStore, selectGraphOptions);
  return dataset === null ? null : getVisibleResult(dataset, filter, graphOptions);
}

/**
 * 今の構築の設定（重み、自己ループ、射影）。
 *
 * @returns 構築の設定
 */
export function useGraphOptions(): GraphOptions {
  return useStore(graphViewStore, selectGraphOptions);
}
