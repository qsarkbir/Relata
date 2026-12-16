import { useId, useRef, type ReactNode } from 'react';
import { useT } from '../hooks';
import { Dialog } from './Dialog';

/** {@link ConfirmDialog} の props。 */
export interface ConfirmDialogProps {
  /** 開いているか。 */
  readonly open: boolean;
  /** 見出し（問いの形。「データを置き換えますか？」など）。 */
  readonly title: string;
  /** 確定のボタンの文言（何が起きるかを書く。「置き換えて開く」「削除する」など）。 */
  readonly confirmLabel: string;
  /** 確定した。 */
  readonly onConfirm: () => void;
  /** キャンセルした（「キャンセル」、×、Esc）。確定したときは呼ばれない。 */
  readonly onCancel: () => void;
  /** 消す操作など、取り返しのつかない操作か（確定のボタンを赤にする）。 */
  readonly danger?: boolean;
  /** 本文。 */
  readonly children: ReactNode;
}

/**
 * 確認のダイアログの共通の形（UI 改善 第二弾 §5、§6.3、§6.4。設計書 D-84）。
 *
 * 【なぜ】最初のフォーカスは「キャンセル」に置く。Enter を押しただけで置き換えや削除をしないため。
 * 確定の操作は、何が起きるかをボタンの文言に書く（「開く」ではなく「置き換えて開く」）。
 *
 * @param props - 見出し、確定の文言、操作、本文
 * @returns 確認のダイアログ
 */
export function ConfirmDialog({
  open,
  title,
  confirmLabel,
  onConfirm,
  onCancel,
  danger = false,
  children,
}: ConfirmDialogProps) {
  const t = useT();
  const cancel = useRef<HTMLButtonElement>(null);
  const bodyId = useId();
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={title}
      size="confirm"
      className="rl-confirm"
      describedBy={bodyId}
      initialFocus={cancel}
      footer={
        <>
          <button ref={cancel} type="button" onClick={onCancel}>
            {t('dialog.cancel')}
          </button>
          <button
            type="button"
            className={danger ? 'rl-danger-fill' : 'rl-primary'}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <div id={bodyId}>{children}</div>
    </Dialog>
  );
}
