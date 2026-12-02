import { useEffect } from 'react';
import { dataStore, uiStore } from '../../state';
import { PROJECT_FILE_INPUT_ID } from './AppMenu';
import { SEARCH_INPUT_ID } from './SearchBox';
import { shellStore } from './shellStore';

/**
 * 文字を打ち込む欄（入力中）かを判定する。入力中は 1 文字の近道（`/` `+` `-` `0`）を効かせない。
 *
 * @param target - キーの対象
 * @returns 入力中なら true
 */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLInputElement) {
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(
      target.type,
    );
  }
  // 【なぜ】年表やスライダーなど、矢印や数字を自分で使う部品（role=application、slider）には渡さない。
  return target.closest('[role="application"], [role="slider"]') !== null;
}

/**
 * 画面全体のキーボードの近道（FR-UI-06。方針 §5）。
 *
 * - `/`: 検索欄へ
 * - `+` `-` `0`: 見えているビューの拡大・縮小・全体表示
 * - Ctrl/⌘+S: 保存（ブラウザの「ページを保存」を止める）
 * - Ctrl/⌘+O: プロジェクトを開く（ブラウザの「ファイルを開く」を止める）
 *
 * 絞り込みの Ctrl/⌘+Z・Y は `useFilterShortcuts`、図の矢印・Esc は各ビューが持つ（衝突しない）。
 * ダイアログが開いている間と、入力中（1 文字の近道）は効かせない。
 */
export function useGlobalShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.altKey) return;
      if (document.querySelector('dialog[open]') !== null) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && !e.shiftKey && key === 's') {
        e.preventDefault();
        uiStore.getState().setOpenDialog('save');
        return;
      }
      if (mod && !e.shiftKey && key === 'o') {
        e.preventDefault();
        document.getElementById(PROJECT_FILE_INPUT_ID)?.click();
        return;
      }
      if (mod || isTyping(e.target)) return;
      if (e.key === '/') {
        const input = document.getElementById(SEARCH_INPUT_ID);
        if (input instanceof HTMLInputElement && !input.disabled) {
          e.preventDefault();
          input.focus();
          input.select();
        }
        return;
      }
      if (dataStore.getState().dataset === null) return;
      const dir =
        e.key === '+' || e.key === '='
          ? 'in'
          : e.key === '-'
            ? 'out'
            : e.key === '0'
              ? 'fit'
              : null;
      if (dir === null) return;
      e.preventDefault();
      shellStore.getState().send({ kind: 'zoom', dir });
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);
}
