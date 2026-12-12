import type { VisibleInsets } from './insets';

/** 図の枠の中の長方形（CSS ピクセル）。 */
export interface VisibleArea {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** 全体表示に使う範囲の最小の幅（CSS ピクセル）。 */
export const MIN_VISIBLE_WIDTH = 120;
/** 全体表示に使う範囲の最小の高さ（CSS ピクセル）。 */
export const MIN_VISIBLE_HEIGHT = 80;

/**
 * 2 つの差し引き（前と後）を、残りが最小の長さになるまで減らす。前から先に減らす。
 *
 * @param size - 枠の長さ
 * @param start - 前（上か左）の差し引き
 * @param end - 後（下か右）の差し引き
 * @param min - 残したい最小の長さ
 * @returns 減らした後の前の差し引きと、残りの長さ
 */
function fitAxis(
  size: number,
  start: number,
  end: number,
  min: number,
): { readonly start: number; readonly length: number } {
  const want = Math.min(min, size);
  let shortage = Math.max(0, want - (size - start - end));
  const s = start - Math.min(start, shortage);
  shortage -= start - s;
  const e = end - Math.min(end, shortage);
  return { start: s, length: Math.max(0, size - s - e) };
}

/**
 * 全体表示と、選んだ対象へのフォーカスに使う「見える範囲」を求める（D-62）。
 *
 * 枠から浮いた操作部の分（`insets`）を差し引く。残りが最小の大きさ（幅 120px、高さ 80px）に
 * 足りないときは、足りない分だけ差し引きを減らす（上と左から先に）。
 *
 * 【なぜ】以前は、残りが小さすぎると差し引きをやめて枠の全体を使っていた。小さなスマートフォン
 * （320×568 など）では、図のほとんどが上の検索やズームの裏に置かれ、ノードを押せなかった
 * （2026-12-12 のレビュー H-10）。差し引きを全部やめず、足りない分だけ減らすと、操作部に隠れる
 * 部分が最小で済む。
 *
 * @param canvas - 図の枠の大きさ
 * @param insets - 浮いた操作部に隠れる幅
 * @returns 見える範囲
 * @example
 * visibleArea({ width: 320, height: 150 }, { top: 110, right: 0, bottom: 8, left: 0 });
 * // → { x: 0, y: 62, width: 320, height: 80 }（上の差し引きを 110 から 62 に減らす）
 */
export function visibleArea(
  canvas: { readonly width: number; readonly height: number },
  insets: VisibleInsets,
): VisibleArea {
  const x = fitAxis(canvas.width, insets.left, insets.right, MIN_VISIBLE_WIDTH);
  const y = fitAxis(canvas.height, insets.top, insets.bottom, MIN_VISIBLE_HEIGHT);
  return { x: x.start, y: y.start, width: x.length, height: y.length };
}
