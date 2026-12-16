import type { ReactNode, RefObject } from 'react';
import { uiStore, type DialogId } from '../state';
import { useT, useUi } from './hooks';
import { Dialog, type DialogSize } from './ui/Dialog';

/** {@link ModalDialog} の props。 */
interface ModalDialogProps {
  /** ストアで開閉を管理するダイアログの種類。 */
  readonly id: DialogId;
  /** 見出しの文字列。 */
  readonly title: string;
  /** 幅の種類（UI 改善 第二弾 §5.2）。 */
  readonly size?: DialogSize;
  /** dialog 要素に付けるクラス名。 */
  readonly className?: string;
  /**
   * フッター。省略すると「閉じる」だけのフッター。`null` ならフッターを出さない（サンプル選択など、
   * 項目から直接操作する画面。§5.1）。
   */
  readonly footer?: ReactNode;
  /** フッターを本文から {@link DialogFooter} で差し込むか。 */
  readonly footerSlot?: boolean;
  /** 開いたときにフォーカスを置く要素（省略すると本文の最初の操作部）。 */
  readonly initialFocus?: RefObject<HTMLElement | null>;
  /** 本文。 */
  readonly children: ReactNode;
}

/**
 * ストアの `openDialog` で開閉する、モーダルのダイアログ。骨格は共通の {@link Dialog}（D-84）。
 *
 * 【なぜ】開閉の状態は uiStore の 1 か所で持つ。メニューや近道（Ctrl/⌘+S）から同じダイアログを開くため。
 * @param props - 種類、見出し、幅、フッター、本文
 * @returns `<dialog>` 要素
 */
export function ModalDialog({
  id,
  title,
  size,
  className,
  footer,
  footerSlot = false,
  initialFocus,
  children,
}: ModalDialogProps) {
  const t = useT();
  const open = useUi((s) => s.openDialog === id);
  const setOpenDialog = useUi((s) => s.setOpenDialog);
  const close = (): void => {
    // 【なぜ】別のダイアログへ移った後（openDialog が他の値）の閉じる要求では、そちらを閉じない。
    if (uiStore.getState().openDialog === id) setOpenDialog(null);
  };
  return (
    <Dialog
      open={open}
      onClose={close}
      title={title}
      {...(size === undefined ? {} : { size })}
      {...(className === undefined ? {} : { className })}
      titleId={`${id}-dialog-title`}
      footerSlot={footerSlot}
      {...(initialFocus === undefined ? {} : { initialFocus })}
      footer={
        footer === undefined ? (
          <button type="button" onClick={close}>
            {t('dialog.close')}
          </button>
        ) : (
          (footer ?? undefined)
        )
      }
    >
      {children}
    </Dialog>
  );
}
