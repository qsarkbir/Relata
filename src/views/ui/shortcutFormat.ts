/**
 * 近道の表記（UI 改善 第二弾 §6.6。設計書 D-84）。メニューとキーボード操作の一覧で共通に使う。
 *
 * 【なぜ】修飾キーは OS に合わせて示す（Mac は ⌘、ほかは Ctrl）。表記を 1 か所で作り、メニューの
 * ショートカットと一覧の表記が食い違わないようにする。
 */

/**
 * 利用者の端末が Apple の OS（macOS、iPadOS、iOS）かを判定する。
 *
 * @returns Apple の OS なら true
 */
export function isApplePlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  // 【なぜ】`navigator.platform` は非推奨だが、すべての対応ブラウザで値を返す。userAgentData は
  //   Safari と Firefox に無いので、こちらを使う。
  return /Mac|iPhone|iPad|iPod/u.test(navigator.platform);
}

/**
 * 近道の書き方（`Mod+O` など）を、表示の文字列にする。`Mod` は Mac で ⌘、ほかで Ctrl。
 *
 * @param keys - `+` でつないだキー（`Mod+S`、`Shift+Mod+Z` など）
 * @param apple - Apple の OS か
 * @returns 表示の文字列（Mac は `⌘S`、ほかは `Ctrl+S`）
 * @example
 * formatShortcut('Mod+O', true); // '⌘O'
 * formatShortcut('Mod+O', false); // 'Ctrl+O'
 */
export function formatShortcut(keys: string, apple: boolean): string {
  const parts = keys
    .split('+')
    .map((k) => (k === 'Mod' ? (apple ? '⌘' : 'Ctrl') : k === 'Shift' && apple ? '⇧' : k));
  // 【なぜ】Mac の慣習では修飾キーの記号を詰めて書く（⇧⌘Z）。ほかは + でつなぐ。
  return apple ? parts.join('') : parts.join('+');
}

/**
 * `aria-keyshortcuts` に入れる値にする（`Mod` を OS の修飾キーの名前にする）。
 *
 * @param keys - `+` でつないだキー
 * @param apple - Apple の OS か
 * @returns `Control+O`、`Meta+O` など
 */
export function ariaShortcut(keys: string, apple: boolean): string {
  return keys
    .split('+')
    .map((k) => (k === 'Mod' ? (apple ? 'Meta' : 'Control') : k))
    .join('+');
}
