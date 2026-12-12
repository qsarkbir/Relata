import { useSyncExternalStore } from 'react';
import { useStore } from 'zustand';
import type { Dataset } from '../../core/model';
import type { FilterState } from '../../core/filter';
import type { GraphOptions } from '../../core/graph';
import type { CommunityOptions, MetricsResult } from '../../core/metrics';
import { sameGeoSource, type GeoSource } from '../../core/geo';
import {
  graphViewStore,
  metricsController,
  metricsSettingsStore,
  selectCommunityOptions,
  selectFilterState,
  selectGraphOptions,
  type MetricsView,
} from '../../state';
import type { EncodingSettings } from '../../core/encode';
import { useData, useFilter } from '../hooks';
import { centralityValuesOf, isCentralitySizeMetric } from './sizeMetrics';
import { useGeoSource } from '../useNetwork';

/** 今のデータと絞り込みに対応する指標の状態。 */
export interface CurrentMetrics {
  readonly dataset: Dataset | null;
  readonly filter: FilterState;
  readonly graphOptions: GraphOptions;
  /** コミュニティの検出の設定（解像度と種。D-71）。 */
  readonly community: CommunityOptions;
  /** 座標の出どころ（地点でまとめるときに使う。D-73）。 */
  readonly geoSource: GeoSource;
  /** 計算の段階。controller が古い入力の結果を持っていれば 'waiting' とみなす。 */
  readonly phase: MetricsView['phase'];
  /** 今の入力に対して計算が終わった結果。それ以外は null。 */
  readonly result: MetricsResult | null;
  /** 失敗したときの説明。 */
  readonly error: string | null;
}

/**
 * 指標の controller を購読し、今のデータ・絞り込み・グラフの設定に対応する結果だけを返す。
 *
 * 【なぜ】指標パネルと CSV のダイアログが同じ判定を使う。前のデータやフィルタで計算した
 * 古い数値を、表示にも書き出しにも使わないため（D-17）。計算の開始は指標パネルが行う。
 * @returns データ、フィルタ、段階、結果
 */
export function useCurrentMetrics(): CurrentMetrics {
  const dataset = useData((s) => s.dataset);
  const filter = useFilter(selectFilterState);
  const graphOptions = useStore(graphViewStore, selectGraphOptions);
  const community = useStore(metricsSettingsStore, selectCommunityOptions);
  const geoSource = useGeoSource();
  const view = useSyncExternalStore(metricsController.subscribe, metricsController.getSnapshot);
  // 【なぜ】effect が次の入力を渡す前の描画でも、前のデータ・フィルタの数値を見せない。
  const current =
    view.input?.dataset === dataset &&
    view.input.filter === filter &&
    view.input.graphOptions === graphOptions &&
    view.input.community === community &&
    sameGeoSource(view.input.geoSource, geoSource);
  const phase = dataset === null ? 'empty' : current ? view.phase : 'waiting';
  return {
    dataset,
    filter,
    graphOptions,
    community,
    geoSource,
    phase,
    result: current && phase === 'ready' ? view.result : null,
    error: current ? view.error : null,
  };
}

/**
 * 計算できなかったときの番号の写像（空）。
 *
 * 【なぜ】null（計算中）と区別する。空の写像なら、図はすべて欠損の色で塗り、凡例は「計算中」ではなく
 * 「値なし」を出す（計算が終わっているのに「計算中」と出し続けないため）。
 */
const NO_COMMUNITIES: ReadonlyMap<string, number> = new Map();

/** 同じ計算結果なら同じ写像を返す（図の割り当てを無駄に作り直さないため）。 */
// 【TS】`WeakMap` は、キーのオブジェクトが他から参照されなくなると、項目ごと自動で消える表。
//       古い計算結果をキャッシュに残し続けない（メモリを食わない）ために使う。
const communityCache = new WeakMap<MetricsResult, ReadonlyMap<string, number> | null>();

/**
 * 指標の結果から、コミュニティの番号の写像（ノード ID → 1 から始まる番号）を取り出す。
 *
 * @param result - 指標の計算結果。無ければ null
 * @returns 番号の写像。計算中（結果が無い）なら null、コミュニティを計算できなかったなら空の写像
 */
export function communityValuesOf(
  result: MetricsResult | null,
): ReadonlyMap<string, number> | null {
  if (result === null) return null;
  const cached = communityCache.get(result);
  if (cached !== undefined) return cached;
  const outcome = result.node.community;
  const values = outcome?.ok
    ? new Map(result.nodeIds.map((id, i): [string, number] => [id, outcome.value[i] ?? 0]))
    : NO_COMMUNITIES;
  communityCache.set(result, values);
  return values;
}

/**
 * 今のデータと絞り込みに対応するコミュニティの番号（図の色に使う。FR-MT-06）。
 *
 * 【なぜ】図の色、凡例、書き出しが同じ値を使う。前の絞り込みや設定で計算した番号は使わない
 * （`useCurrentMetrics` が今の入力の結果だけを返す）。計算の開始は指標パネルが行う。
 *
 * @returns 番号の写像。計算中は null。失敗・中止したときは空の写像
 */
export function useCommunityValues(): ReadonlyMap<string, number> | null {
  const { phase, result } = useCurrentMetrics();
  // 【なぜ】中止や Worker の失敗のときは結果が null でも「計算中」ではない。空の写像で「値なし」にする。
  if (phase === 'error' || phase === 'cancelled') return NO_COMMUNITIES;
  return communityValuesOf(result);
}

/** 計算できなかったときの中心性の値（空）。null（計算中）と区別する。 */
const NO_SIZE_VALUES: ReadonlyMap<string, number> = new Map();

/**
 * 今のデータと絞り込みに対応する、大きさに使う中心性の値（FR-VG-03、D-81）。
 *
 * 【なぜ】コミュニティの番号（`useCommunityValues`）と同じく、図、凡例、書き出しが同じ値を使い、前の絞り込みで
 * 計算した値は使わない。大きさが中心性でなければ null を返し、指標の計算が終わっても図を描き直さない。
 *
 * @param settings - 図の見た目の割り当て
 * @returns 値の写像。中心性でない、または計算中なら null。失敗・中止したときは空の写像
 */
export function useSizeMetricValues(
  settings: EncodingSettings,
): ReadonlyMap<string, number> | null {
  const { phase, result } = useCurrentMetrics();
  const source = settings.nodeSize.source;
  if (source.kind !== 'metric' || !isCentralitySizeMetric(source.metric)) return null;
  if (phase === 'error' || phase === 'cancelled') return NO_SIZE_VALUES;
  return centralityValuesOf(result, source.metric);
}
