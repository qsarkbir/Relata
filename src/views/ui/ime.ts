import type { KeyboardEvent } from 'react';

/**
 * キーの入力が、日本語などの入力方式（IME）の変換中のものかを調べる。
 *
 * 【なぜ】変換を確定する Enter や、候補を選ぶ上下キー・Esc は、IME が使うキーで、検索の確定や
 * 絞り込みの操作として扱ってはいけない（2026-12-12 のレビュー M-09）。`isComposing` は変換中に true。
 * Safari は変換を確定する Enter を、変換が終わった後の keydown として `isComposing: false` で送るが、
 * そのときの `keyCode` は 229（「IME が処理した」の印）になるので、それも変換中とみなす。
 *
 * @param e - React のキーボードのイベント
 * @returns 変換中のキーなら true（呼ぶ側はそのキーを無視する）
 * @example
 * onKeyDown={(e) => {
 *   if (isImeComposing(e)) return;
 *   if (e.key === 'Enter') submit();
 * }}
 */
// 【TS】`KeyboardEvent` の型引数（どの要素のイベントか）を省くと、いちばん広い Element になる。
//       どの要素のイベントでも受けられる。
export function isImeComposing(e: KeyboardEvent): boolean {
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- keyCode は非推奨だが、Safari の確定の Enter を見分ける手段がほかに無い
  return e.nativeEvent.isComposing || e.keyCode === 229;
}
