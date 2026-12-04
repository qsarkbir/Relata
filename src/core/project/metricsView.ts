/**
 * 指標の保存可能な設定（FR-MT-06、D-71、NFR-08）。プロジェクトの `view.metrics` に保存する。
 *
 * 今はコミュニティの検出（Louvain 法）の解像度と乱数の種だけを持つ。計算の結果は保存しない
 * （データと絞り込みと設定から計算し直せるため。FR-MT-03）。
 */
import { DEFAULT_COMMUNITY_OPTIONS, isCommunityOptions } from '../metrics/types';
import type { CommunityOptions } from '../metrics/types';
import type { ParseResult } from '../model';
import { isPlainObject } from '../model';

/** 指標の設定。 */
export interface MetricsViewSettings {
  /** コミュニティの検出の設定（解像度と種）。 */
  readonly community: CommunityOptions;
}

/** 既定の指標の設定（解像度 1、種 1）。 */
export const DEFAULT_METRICS_VIEW: MetricsViewSettings = { community: DEFAULT_COMMUNITY_OPTIONS };

/**
 * 既定と同じ設定かを調べる（同じなら保存しない。D-24）。
 *
 * @param m - 指標の設定
 * @returns 既定と同じなら true
 */
export function isDefaultMetricsView(m: MetricsViewSettings): boolean {
  return (
    m.community.resolution === DEFAULT_COMMUNITY_OPTIONS.resolution &&
    m.community.seed === DEFAULT_COMMUNITY_OPTIONS.seed
  );
}

/**
 * JSON から指標の設定を組み立てる。
 *
 * 【なぜ】任意の項目なので、壊れていてもファイル全体を拒まない。失敗を返し、呼ぶ側が警告にして既定へ戻す
 * （D-24。年表や表の設定と同じ扱い）。項目が無ければ既定で補う。
 *
 * @param x - 任意の入力
 * @returns 設定、または壊れた箇所
 */
// 【TS】`ParseResult<T>` は判別共用体（`ok: true` なら値、`ok: false` なら誤り）。`ok` を調べた分岐で、
//       TypeScript がどちらの形かを絞り込んでくれる。
export function parseMetricsView(x: unknown): ParseResult<MetricsViewSettings> {
  if (!isPlainObject(x)) return { ok: false, path: '', reason: '指標の設定が不正です' };
  const community = Object.hasOwn(x, 'community') ? x.community : undefined;
  if (community === undefined) return { ok: true, value: DEFAULT_METRICS_VIEW };
  if (!isCommunityOptions(community))
    return {
      ok: false,
      path: 'community',
      reason: '解像度（0.1〜10）と種（0 以上の 32 ビットの整数）が必要です',
    };
  // 【なぜ】余計な項目を持ち込まないよう、知っている項目だけで作り直す。
  return {
    ok: true,
    value: { community: { resolution: community.resolution, seed: community.seed } },
  };
}
