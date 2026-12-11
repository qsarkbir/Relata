import { useMemo } from 'react';
import { useStore } from 'zustand';
import type { FilterResult } from '../core/filter';
import type { GeoSource } from '../core/geo';
import type { GraphOptions } from '../core/graph';
import { PLACE_NODE_TYPE } from '../core/graph';
import type { Dataset } from '../core/model';
import { resolveGeoSource } from '../core/project';
import {
  getNetwork,
  getVisibleResult,
  graphViewStore,
  mapViewStore,
  selectFilterState,
  selectGraphOptions,
} from '../state';
import type { Network } from '../state';
import type { MessageKey, MessageParams } from '../i18n';
import { useData, useFilter, useT, useUi } from './hooks';

/** 翻訳の関数（`useT` の戻り値）。 */
type Translate = (key: MessageKey, params?: MessageParams) => string;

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
  const geoSource = useGeoSource();
  return dataset === null ? null : getNetwork(dataset, filter, graphOptions, geoSource);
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
  const geoSource = useGeoSource();
  return dataset === null ? null : getVisibleResult(dataset, filter, graphOptions, geoSource);
}

/**
 * 今の構築の設定（重み、自己ループ、射影）。
 *
 * @returns 構築の設定
 */
export function useGraphOptions(): GraphOptions {
  return useStore(graphViewStore, selectGraphOptions);
}

/**
 * 今の座標の出どころ（地図と共通の設定。D-46）。地点でまとめるときにも使う（D-73）。
 *
 * @returns 座標の出どころ。値が同じなら同じ参照
 */
export function useGeoSource(): GeoSource {
  const stored = useStore(mapViewStore, (s) => s.geoSource);
  const geoAttrs = useStore(graphViewStore, (s) => s.view?.geoAttrs);
  // 【なぜ】`resolveGeoSource` は読み替えのたびに新しいオブジェクトを作る。部品の再計算を減らすため、
  //   入力が変わったときだけ作り直す（`getNetwork` は出どころを文字列にして引くので、参照が違っても結果は同じ）。
  return useMemo(() => resolveGeoSource(stored, { geoAttrs }), [stored, geoAttrs]);
}

// 【TS】WeakMap のキーは元のデータセット（ネットワークごとの表示用データ）。言語ごとに 1 つずつ持つ。
const labelled = new WeakMap<Dataset, Map<string, Dataset>>();

/**
 * グラフのノードに対応するデータセット（地点でまとめたときは地点のデータ。D-73）に、まとめたノードの型の名前を
 * 画面の言語で付けたもの。
 *
 * @param network - `getNetwork` の結果
 * @param t - 翻訳の関数
 * @param locale - 言語（キャッシュのキー）
 * @returns 表示用のデータセット。まとめていなければ元のデータセット（同じ参照）
 */
export function networkDataset(
  network: Pick<Network, 'dataset' | 'grouping'>,
  t: Translate,
  locale: string,
): Dataset {
  const grouping = network.grouping;
  if (grouping.kind !== 'applied') return network.dataset;
  let byLocale = labelled.get(network.dataset);
  if (byLocale === undefined) {
    byLocale = new Map();
    labelled.set(network.dataset, byLocale);
  }
  let out = byLocale.get(locale);
  if (out === undefined) {
    const by = grouping.options;
    const basis =
      by.kind === 'attr'
        ? (network.dataset.schema.find((d) => d.key === by.attr)?.label ?? by.attr)
        : t('build.group.basis.geo');
    out = {
      ...network.dataset,
      nodeTypes: [{ id: PLACE_NODE_TYPE, label: t('build.group.typeLabel', { basis }) }],
    };
    byLocale.set(locale, out);
  }
  return out;
}

/**
 * {@link networkDataset} のフック版。
 *
 * @param network - `useNetwork` の結果
 * @returns 表示用のデータセット。データが無ければ null
 */
export function useNetworkDataset(network: Network | null): Dataset | null {
  const t = useT();
  const locale = useUi((s) => s.locale);
  return network === null ? null : networkDataset(network, t, locale);
}
