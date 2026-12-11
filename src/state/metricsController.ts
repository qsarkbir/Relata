/** 指標の版番号・200 ms の待ち・古い結果の破棄（FR-MT-03、D-17、D-30）。 */
import { toSnapshot, DEFAULT_GRAPH_OPTIONS, type GraphOptions } from '../core/graph';
import type { Dataset } from '../core/model';
import type { FilterState } from '../core/filter';
import { DEFAULT_GEO_SOURCE, sameGeoSource, type GeoSource } from '../core/geo';
import { DEFAULT_COMMUNITY_OPTIONS } from '../core/metrics/types';
import type { CommunityOptions, MetricsRequest, MetricsResult } from '../core/metrics';
import { metricsClient, type MetricsClient } from '../workers/metrics.client';
import { getNetwork } from './networkView';

/** 計算の入力。参照が替わった時点で古い結果を表示しないため、結果と組にする。 */
export interface MetricsInput {
  readonly dataset: Dataset;
  readonly filter: FilterState;
  readonly graphOptions: GraphOptions;
  /** コミュニティの検出の設定（解像度と種。D-71）。 */
  readonly community: CommunityOptions;
  /** 座標の出どころ（地点でまとめるときに使う。D-73）。 */
  readonly geoSource: GeoSource;
}
/** 保存しない一時キャッシュの状態。 */
export interface MetricsView {
  readonly phase: 'empty' | 'waiting' | 'running' | 'ready' | 'cancelled' | 'error';
  readonly input: MetricsInput | null;
  readonly result: MetricsResult | null;
  readonly error: string | null;
}
/** 時計は引数で受け取る。テストで偽の時計に差し替えるため。 */
export interface MetricsScheduler {
  delay(callback: () => void, milliseconds: number): () => void;
}
/** 指標計算の寿命と購読を管理する口。 */
export interface MetricsController {
  readonly getSnapshot: () => MetricsView;
  readonly subscribe: (listener: () => void) => () => void;
  update(
    dataset: Dataset | null,
    filter: FilterState,
    graphOptions?: GraphOptions,
    community?: CommunityOptions,
    geoSource?: GeoSource,
  ): void;
  cancel(): void;
  retry(): void;
}

/**
 * 計算し直したコミュニティの番号を、前の結果のノードの順に並べる。
 *
 * 【なぜ】同じデータ・絞り込み・グラフの設定なら、グラフはキャッシュ（`getNetwork`）から同じものが返り、
 * ノードの順も同じになる。それでも順が食い違えば、別のノードの番号が付いて表・図・CSV を誤らせる。
 * 並びが同じならそのまま使い、違えばノード ID で対応させる（計算量 O(V)）。
 *
 * @param nodeIds - 前の結果のノードの順
 * @param community - コミュニティだけを計算し直した結果
 * @returns 前の結果の順に並んだ、コミュニティの指標
 */
function alignToNodes(
  nodeIds: readonly string[],
  community: MetricsResult,
): MetricsResult['node']['community'] {
  const outcome = community.node.community;
  const same =
    nodeIds.length === community.nodeIds.length &&
    nodeIds.every((id, i) => id === community.nodeIds[i]);
  if (outcome === undefined || !outcome.ok || same) return outcome;
  const byId = new Map(community.nodeIds.map((id, i) => [id, outcome.value[i]]));
  const value: number[] = [];
  for (const id of nodeIds) {
    const n = byId.get(id);
    // 【なぜ】前の結果にあって新しい結果に無いノードは、同じグラフならありえない。重ねずに失敗とする。
    if (n === undefined)
      return {
        ok: false,
        code: 'unexpected',
        message: `ノード ${id} のコミュニティの番号がありません`,
      };
    value.push(n);
  }
  return { ok: true, value };
}

/**
 * 前の結果に、計算し直したコミュニティの値だけを重ねる。
 *
 * 【なぜ】注意（notes）は前の結果のものを使う。すべての指標を計算したときの注意に、コミュニティの分も
 * 含まれているため（グラフが同じなら変わらない）。
 *
 * @param base - すべての指標を計算した前の結果（同じグラフ）
 * @param community - コミュニティだけを計算し直した結果
 * @returns 重ねた結果
 */
function mergeCommunity(base: MetricsResult, community: MetricsResult): MetricsResult {
  return {
    ...base,
    node: { ...base.node, community: alignToNodes(base.nodeIds, community) },
    global: {
      ...base.global,
      modularity: community.global.modularity,
      communityCount: community.global.communityCount,
    },
  };
}

/**
 * コミュニティの設定（解像度と種）が同じかを、値で比べる。
 *
 * @param a - 一方の設定
 * @param b - もう一方の設定
 * @returns 解像度と種がどちらも等しければ true
 */
function sameCommunityOptions(a: CommunityOptions, b: CommunityOptions): boolean {
  return a.resolution === b.resolution && a.seed === b.seed;
}

/**
 * 指標の非同期計算を管理する。
 *
 * 【なぜ】結果は Dataset と FilterState から導出できるので、保存するストアに入れない。
 * Worker が中止を無視して完了しても、版番号で古い結果を捨てる。待ちは呼び出し回数でなく最後の入力から測る。
 * @param client - 本物またはテスト用 Worker client
 * @param scheduler - 遅延とその中止を提供する時計
 * @returns 入力の更新、中止、再試行と、一時結果の購読口
 */
export function createMetricsController(
  client: MetricsClient,
  scheduler: MetricsScheduler,
): MetricsController {
  let revision = 0;
  let cancelTimer: (() => void) | null = null;
  let view: MetricsView = { phase: 'empty', input: null, result: null, error: null };
  // 【なぜ】最後に計算し終えた入力と結果の組を、公開する状態（view）とは別に持つ。設定を続けて変えると
  // （解像度に「1.5」と打つ、「別の種で試す」を続けて押す）、2 回目の更新は view が `waiting` の間に来る。
  // view だけを見ると前の結果が無いように見え、すべての指標を計算し直してしまう。保存もしない内部の一時
  // キャッシュなので、FilterState を二重に持つことにはならない。
  let lastReady: { readonly input: MetricsInput; readonly result: MetricsResult } | null = null;
  const listeners = new Set<() => void>();
  const publish = (next: MetricsView): void => {
    view = next;
    for (const listener of listeners) listener();
  };
  const stop = (): void => {
    revision++;
    cancelTimer?.();
    cancelTimer = null;
    client.cancel();
  };
  const update: MetricsController['update'] = (
    dataset,
    filter,
    graphOptions = DEFAULT_GRAPH_OPTIONS,
    community = DEFAULT_COMMUNITY_OPTIONS,
    geoSource = DEFAULT_GEO_SOURCE,
  ) => {
    // 【なぜ】コミュニティの設定（解像度・種）だけが変わったときは、Louvain 法だけを計算し直して前の結果に
    // 重ねる。媒介中心性などは同じグラフなら同じ値なので、5,000 ノード規模で数秒かかる計算を繰り返さない。
    // 【なぜ】コミュニティの設定が前と同じなら、利用者が「再計算」や「再試行」を押したということなので、
    // すべての指標を計算し直す（前に失敗した指標の結果を残し続けない）。設定が変わったときだけ重ねる。
    const base =
      lastReady !== null &&
      lastReady.input.dataset === dataset &&
      lastReady.input.filter === filter &&
      lastReady.input.graphOptions === graphOptions &&
      sameGeoSource(lastReady.input.geoSource, geoSource) &&
      !sameCommunityOptions(lastReady.input.community, community)
        ? lastReady.result
        : null;
    // 【なぜ】重ねる元にならない結果は手放す。データを閉じたり別のデータに替えたりした後まで、前の
    // データセットをメモリに残さないため。
    if (base === null) lastReady = null;
    stop();
    if (dataset === null) {
      publish({ phase: 'empty', input: null, result: null, error: null });
      return;
    }
    const input: MetricsInput = { dataset, filter, graphOptions, community, geoSource };
    const version = revision;
    publish({ phase: 'waiting', input, result: null, error: null });
    cancelTimer = scheduler.delay(() => {
      if (version !== revision) return;
      cancelTimer = null;
      publish({ phase: 'running', input, result: null, error: null });
      void (async () => {
        try {
          // 【なぜ】描画・配置と同じ射影後のグラフを使う（getNetwork が 1 か所で計算し共有する）。
          const graph = getNetwork(dataset, filter, graphOptions, geoSource).graph;
          const request: MetricsRequest =
            base === null
              ? { community }
              : {
                  nodeMetrics: ['community'],
                  globalMetrics: ['modularity', 'communityCount'],
                  community,
                };
          const computed = await client.run({ snapshot: toSnapshot(graph), request });
          const result = base === null ? computed : mergeCommunity(base, computed);
          if (version === revision) {
            lastReady = { input, result };
            publish({ phase: 'ready', input, result, error: null });
          }
        } catch (error) {
          if (version === revision)
            publish({
              phase: 'error',
              input,
              result: null,
              error: error instanceof Error ? error.message : String(error),
            });
        }
      })();
    }, 200);
  };
  return {
    getSnapshot: () => view,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    update,
    cancel: () => {
      stop();
      publish({
        phase: view.input === null ? 'empty' : 'cancelled',
        input: view.input,
        result: null,
        error: null,
      });
    },
    retry: () => {
      const input = view.input;
      if (input !== null)
        update(input.dataset, input.filter, input.graphOptions, input.community, input.geoSource);
    },
  };
}
/**
 * アプリ全体で共有する指標の一時キャッシュ。
 *
 * 【なぜ】views が Worker の client を直接 import しないため、組み立てを state に置く（§4.1、D-17）。
 * `setTimeout` は Node でも使えるタイマーで、DOM の API ではない。
 */
export const metricsController: MetricsController = createMetricsController(metricsClient, {
  delay: (callback, milliseconds) => {
    const timer = setTimeout(callback, milliseconds);
    return () => {
      clearTimeout(timer);
    };
  },
});
