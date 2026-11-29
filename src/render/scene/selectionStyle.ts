/**
 * 選択の強調の色と太さ（グラフ図と地図で共通。FR-VG-09、FR-MP-04）。
 *
 * 【なぜ】グラフ図と地図で同じ選択を同じ見た目にするため、定数を 1 か所に置く。グラフ図は SVG、地図は
 * WebGL と描画の仕組みは違うが、「選んだ関係は紫で太く、出る関係は青、入る関係は朱、関係のないものは
 * 薄く」という約束は共通で読めるようにする。色は Okabe-Ito の配色（色覚の多様性に配慮した 8 色）から選び、
 * 色だけで伝えないよう、選んだエッジは太さも変える。
 */

/** 選んだエッジ、両端が選択に入るエッジ、無向で片端が選択に入るエッジの色。 */
export const SELECTION_EDGE_COLOR = '#7b3294';
/** 選んだノードから出る有向エッジの色（Okabe-Ito の青）。 */
export const SELECTION_OUT_COLOR = '#0072b2';
/** 選んだノードへ入る有向エッジの色（Okabe-Ito の朱）。 */
export const SELECTION_IN_COLOR = '#d55e00';
/** 選択があるとき、選択と関係のないエッジの不透明度。 */
export const UNRELATED_EDGE_OPACITY = 0.12;
/** 選んだエッジの太さの倍率。 */
export const SELECTED_EDGE_WIDTH_FACTOR = 2;
/** 選んだエッジの太さの下限（px）。細い線でも太さの違いが見えるようにする。 */
export const SELECTED_EDGE_MIN_WIDTH = 3;

/**
 * 選んだエッジの太さを返す。
 *
 * @param width - 通常の太さ（px）
 * @returns 強調した太さ（px）。倍率をかけ、下限より細くはしない
 */
export function selectedEdgeWidth(width: number): number {
  return Math.max(width * SELECTED_EDGE_WIDTH_FACTOR, SELECTED_EDGE_MIN_WIDTH);
}
