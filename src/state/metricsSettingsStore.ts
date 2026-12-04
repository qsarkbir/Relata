/**
 * 指標の保存する設定（コミュニティの解像度と種。FR-MT-06、D-71）。プロジェクトの `view.metrics` に保存する。
 *
 * 計算の結果は持たない（`metricsController` の一時キャッシュ）。ここは利用者が選んだ設定だけ。
 */
import { createStore } from 'zustand/vanilla';
import type { StoreApi } from 'zustand/vanilla';
import { DEFAULT_METRICS_VIEW } from '../core/project';
import type { MetricsViewSettings } from '../core/project';
import type { CommunityOptions } from '../core/metrics';
import type { DataState } from './dataStore';
import { dataStore } from './dataStore';

/** 指標の設定のストアの状態。 */
export interface MetricsSettingsState {
  readonly settings: MetricsViewSettings;
  /**
   * コミュニティの設定を変える。同じ値なら何もしない（参照を変えず、計算し直さない）。
   *
   * @param community - 新しい解像度と種
   */
  readonly setCommunity: (community: CommunityOptions) => void;
  /**
   * 読み込んだプロジェクトの設定に置き換える。無ければ既定に戻す。
   *
   * @param settings - 保存されていた設定
   */
  readonly reset: (settings?: MetricsViewSettings) => void;
}

/**
 * 指標の設定のストアを作る。
 *
 * @returns Zustand のストア
 */
export function createMetricsSettingsStore() {
  // 【TS】`createStore<T>()(…)` と 2 回呼ぶのは、型引数 T だけを先に明示し、残り（中間処理の型）は
  //       TypeScript に推論させるため（Zustand が勧める書き方）。
  return createStore<MetricsSettingsState>()((set) => ({
    settings: DEFAULT_METRICS_VIEW,
    setCommunity: (community) => {
      set((s) =>
        s.settings.community.resolution === community.resolution &&
        s.settings.community.seed === community.seed
          ? s
          : { settings: { ...s.settings, community } },
      );
    },
    reset: (settings) => {
      set({ settings: settings ?? DEFAULT_METRICS_VIEW });
    },
  }));
}

/**
 * データを置き換えたら、前のデータの設定を引き継がないよう既定に戻す（グラフの表示設定と同じ扱い）。
 *
 * 【なぜ】プロジェクトを開くときは `applySnapshot` がデータを入れた後に設定を入れるので、ここで消えても戻る。
 *
 * @param metrics - 指標の設定のストア
 * @param data - データのストア
 * @returns 購読の解除
 */
export function bindMetricsSettingsToData(
  metrics: StoreApi<MetricsSettingsState>,
  data: StoreApi<DataState>,
): () => void {
  return data.subscribe((s, prev) => {
    if (s.dataset !== prev.dataset) metrics.getState().reset();
  });
}

/** アプリ全体の指標の設定。 */
export const metricsSettingsStore = createMetricsSettingsStore();
bindMetricsSettingsToData(metricsSettingsStore, dataStore);

/**
 * コミュニティの設定を取り出す（購読の選択関数）。
 *
 * @param s - ストアの状態
 * @returns 解像度と種
 */
export function selectCommunityOptions(s: MetricsSettingsState): CommunityOptions {
  return s.settings.community;
}
