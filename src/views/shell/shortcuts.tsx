import { useEffect, useRef } from 'react';
import { uiStore } from '../../state';
import { useT, useUi } from '../hooks';

/** 近道の一覧（キーと、説明の翻訳キー）。 */
const KEYS = [
  ['/', 'keys.search'],
  ['↑ ↓ / Enter', 'keys.searchPick'],
  ['Esc', 'keys.escape'],
  ['+', 'keys.zoomIn'],
  ['-', 'keys.zoomOut'],
  ['0', 'keys.fit'],
  ['← → ↑ ↓', 'keys.pan'],
  ['Shift + drag', 'keys.rangeSelect'],
  ['Ctrl/⌘ + S', 'keys.save'],
  ['Ctrl/⌘ + O', 'keys.open'],
  ['Ctrl/⌘ + Z', 'keys.undo'],
  ['Ctrl + Y / Ctrl/⌘ + Shift + Z', 'keys.redo'],
] as const;

/**
 * キーボード操作の一覧のダイアログ（FR-UI-06）。メニューの「キーボード操作」から開く。
 *
 * @returns ダイアログ
 */
export function KeysDialog() {
  const t = useT();
  const open = useUi((s) => s.openDialog === 'keys');
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d === null) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="modal-dialog keys-dialog"
      aria-labelledby="keys-title"
      onClose={(event) => {
        if (!event.currentTarget.open) uiStore.getState().setOpenDialog(null);
      }}
    >
      <h2 id="keys-title">{t('keys.title')}</h2>
      <table className="keys-table">
        <tbody>
          {KEYS.map(([keys, label]) => (
            <tr key={label}>
              <th scope="row">
                <kbd className="shell-kbd">{keys}</kbd>
              </th>
              <td>{t(label)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="hint">{t('keys.note')}</p>
      <form method="dialog">
        <button type="submit">{t('about.close')}</button>
      </form>
    </dialog>
  );
}
