import { DEFAULT_BUNDLING_VIEW, DEFAULT_GRAPH_VIEW } from '../core/project';
import type { BundlingViewSettings } from '../core/project';
import { createStore } from 'zustand/vanilla';
import type { StoreApi } from 'zustand/vanilla';
import type { GraphViewSettings } from '../core/project/graphView';
import type { DataState } from './dataStore';
import { dataStore } from './dataStore';

/** グラフ画面の保存する状態。選択・検索・進行中の計算は含めない。 */
export interface GraphViewState {
  readonly view: GraphViewSettings | null;
  readonly setView: (view: GraphViewSettings | null) => void;
  /**
   * 図の全体を枠に収める要求があるか。保存しない。
   * 【なぜ】読み込みのウィザードがファイルの座標（GEXF・GraphML）を最初の配置にしたとき、配置の計算が
   *   走らないので、計算の後の「全体を収める」も起きない。図の部品が描けるようになった時点で収めるよう頼む。
   */
  readonly fitPending: boolean;
  /** 図の全体を枠に収めるよう頼む（グラフ図が見えて、ノードが描けるようになったら 1 回だけ行う）。 */
  readonly requestFit: () => void;
  /** 要求を済ませたことにする（グラフ図が収めた後に呼ぶ）。 */
  readonly clearFit: () => void;
}
/**
 * グラフ表示設定のストアを作る。
 * @returns 新しいストア
 */
export function createGraphViewStore() {
  return createStore<GraphViewState>()((set) => ({
    view: null,
    setView: (view) => {
      set({ view });
    },
    fitPending: false,
    requestFit: () => {
      set({ fitPending: true });
    },
    clearFit: () => {
      set({ fitPending: false });
    },
  }));
}
/**
 * データの置き換えで、前の配置を引き継がないよう初期化する。
 * @param graph - グラフ表示のストア
 * @param data - データのストア
 * @returns 購読解除
 */
export function bindGraphViewToData(
  graph: StoreApi<GraphViewState>,
  data: StoreApi<DataState>,
): () => void {
  return data.subscribe((s, prev) => {
    if (s.dataset !== prev.dataset) graph.getState().setView(null);
  });
}
/** アプリ全体のグラフ表示設定。 */
export const graphViewStore = createGraphViewStore();
bindGraphViewToData(graphViewStore, dataStore);

/** 指標とグラフで共有する集計の設定。
 * @param state - グラフ表示ストア
 * @returns 重みと自己ループの指定
 */
export function selectGraphOptions(state: GraphViewState) {
  return (state.view ?? DEFAULT_GRAPH_VIEW).graphOptions;
}

/**
 * 束ねる設定が既定と同じか。
 * @param b - 束ねる設定
 * @returns 既定と同じなら true（保存しない）
 */
export function isDefaultBundlingView(b: BundlingViewSettings): boolean {
  return (
    b.enabled === DEFAULT_BUNDLING_VIEW.enabled &&
    b.strength === DEFAULT_BUNDLING_VIEW.strength &&
    b.iterations === undefined &&
    b.epsilonRatio === undefined &&
    b.style === DEFAULT_BUNDLING_VIEW.style
  );
}
