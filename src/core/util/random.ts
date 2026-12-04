/**
 * 種から決まる乱数（mulberry32）。0 以上 1 未満の数を返す関数を作る。
 *
 * 出典: Tommy Ettinger, mulberry32（2017、パブリックドメイン）。1 回 O(1)。
 *
 * 【なぜ】`Math.random` は種を決められず、同じファイルを開き直すたびに結果（見本の表、Louvain の分割）が
 * 変わってしまうため使わない（NFR-08）。見本の生成（`io/samples/letters.ts`）とコミュニティの検出
 * （`core/metrics/community.ts`）で同じ関数を使う。
 *
 * @param seed - 種（32 ビットの整数。範囲の外は下位 32 ビットに丸める）
 * @returns 呼ぶたびに次の乱数を返す関数
 *
 * @example
 * ```ts
 * const random = mulberry32(1);
 * random(); // 毎回同じ並びの数が出る
 * ```
 */
export function mulberry32(seed: number): () => number {
  // 【なぜ】`>>> 0` で符号なし 32 ビットの整数にそろえる（負の数や小数の種でも同じ規則で丸める）。
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
