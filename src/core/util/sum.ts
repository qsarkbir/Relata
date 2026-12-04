/**
 * 数の並びの順に左右されない和を求める。小さい順に並べてから足す。計算量 O(k log k)。
 *
 * 【なぜ】浮動小数点の足し算は結合法則が成り立たない（`(0.1 + 0.2) + 0.3` は 0.6000000000000001、
 * `(0.3 + 0.2) + 0.1` は 0.6）。データの行の順が違うだけのファイルで、重みの和が末尾の桁で変わると、
 * Louvain 法の判定の境目で分割まで変わりうる（NFR-08）。決まった順（数の小さい順）に足せば、入力の
 * 順によらず同じ値になる。並べ替えの順は数の大小だけで決まるので、同じ値の組なら必ず同じ順になる。
 *
 * @param values - 足す数（書き換えない）
 * @returns 和。空なら 0
 *
 * @example
 * ```ts
 * orderIndependentSum([0.3, 0.2, 0.1]) === orderIndependentSum([0.1, 0.2, 0.3]); // true
 * ```
 */
// 【TS】`readonly number[]` は、書き換えられない配列の型。引数を並べ替えて壊さないことを型で約束する
//       （`sort` は配列そのものを並べ替えるので、写しを作ってから並べる）。
export function orderIndependentSum(values: readonly number[]): number {
  if (values.length === 1) return values[0] ?? 0;
  let sum = 0;
  for (const v of [...values].sort((a, b) => a - b)) sum += v;
  return sum;
}
