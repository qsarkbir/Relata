/**
 * キーの表示（UI 改善 第二弾 §6.6。設計書 D-84）。キーボード操作の一覧で使う。
 * 表記の作り方は shortcutFormat.ts にある。
 */
import './dialog.css';

/**
 * キーの並び（1 つの組み合わせ）をキートップの形で描く。
 *
 * @param props - 押すキーの並び（`['Ctrl', 'O']` など）
 * @returns kbd 要素の並び
 */
export function Kbd({ keys }: { readonly keys: readonly string[] }) {
  return (
    <span className="rl-kbd-group">
      {keys.map((k, i) => (
        <kbd key={`${k}-${String(i)}`} className="rl-kbd">
          {k}
        </kbd>
      ))}
    </span>
  );
}
