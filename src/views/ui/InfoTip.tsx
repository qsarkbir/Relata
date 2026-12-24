import { useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../hooks';
import { Icon } from './icons';
import './dialog.css';

/** {@link InfoTip} の props。 */
interface InfoTipProps {
  /** 何についての説明か。ダイアログの見出しと、ボタンの名前に使う。 */
  readonly topic: string;
  /** 説明の本文。 */
  readonly children: ReactNode;
  /** アイコンの横に小さく示す件数（注意の数など）。0 や省略なら出さない。 */
  readonly count?: number;
}

/**
 * 〇の中に「i」のアイコンを押すと、説明のダイアログが開く。注意（件数）があるときだけ「！」にする。
 *
 * 【なぜ】画面に説明の文を並べると、操作の部品が間延びして見える（利用者の指摘、2026-11-22）。
 * 以前はいつも「！」だったので、説明を開くだけの印が警告のように見えていた（D-88）。
 * 説明はアイコンにまとめ、ダイアログでは場所を気にせず詳しく書く。
 * 開閉はこの部品の中だけの状態なので、ストアには入れない（フィルタなどの共有する状態ではないため）。
 * ネイティブの `<dialog>` を使い、Esc で閉じる・フォーカスを戻す、を標準の動きに任せる（NFR-07）。
 * @param props - 話題、本文、件数
 * @returns アイコンのボタンとダイアログ
 */
export function InfoTip({ topic, children, count }: InfoTipProps) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // 【なぜ】閉じている間は見出しと本文を描かない。画面の中に同じ文が隠れて二重に存在すると、
  // 支援技術の検索や文字での探索が紛らわしくなるため。
  const [open, setOpen] = useState(false);
  const attention = count !== undefined && count > 0;
  const label = attention ? t('info.openWithCount', { topic, count }) : t('info.open', { topic });
  return (
    <>
      <button
        type="button"
        className="info-tip"
        data-attention={attention}
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
          ref.current?.showModal();
        }}
      >
        <Icon name={attention ? 'attention' : 'info'} />
        {attention && (
          <span className="info-count" aria-hidden="true">
            {count}
          </span>
        )}
      </button>
      {/* 【なぜ】ダイアログは body の直下へ描く（portal）。見出し・legend・フォームの中にアイコンを
          置いても、dialog とその見出しが入れ子にならず、HTML として正しい構造を保つため。 */}
      {createPortal(
        <dialog
          ref={ref}
          className="rl-dialog info-dialog"
          data-size="md"
          aria-labelledby={titleId}
          // 【なぜ】portal で描いても、React のイベントは部品の親（読み込みのウィザードなど）へ伝わる。
          // そのままだと、このダイアログを Esc で閉じたとき、親のダイアログの close や cancel の
          // 処理まで動き、親も閉じてしまう。ここで止める。
          onCancel={(event) => {
            event.stopPropagation();
          }}
          onKeyDown={(event) => {
            event.stopPropagation();
          }}
          onClick={(event) => {
            event.stopPropagation();
          }}
          onClose={(event) => {
            event.stopPropagation();
            // 【なぜ】close イベントは遅れて届く。開き直した後の古い close では本文を消さない。
            if (!event.currentTarget.open) setOpen(false);
          }}
        >
          {/* 【なぜ】共通のダイアログ（Dialog）と同じ 3 段の見た目にする（D-84）。ただし、親のダイアログへ
              イベントを伝えない処理が要るので、骨格の部品は使わず、同じクラス名で組む。 */}
          <header className="rl-dialog-head">
            <h2 id={titleId} className="rl-dialog-title">
              {open ? topic : ''}
            </h2>
            <button
              type="button"
              className="rl-dialog-close"
              aria-label={t('dialog.close')}
              title={t('dialog.close')}
              onClick={() => {
                ref.current?.close();
              }}
            >
              <Icon name="close" />
            </button>
          </header>
          <div className="rl-dialog-body">
            {open && <div className="info-body">{children}</div>}
          </div>
          {/* 【なぜ】form method="dialog" を使わない。この部品は検索のフォームの中にも置くので、
            form を入れ子にしないため。 */}
          <footer className="rl-dialog-foot">
            <button
              type="button"
              onClick={() => {
                ref.current?.close();
              }}
            >
              {t('dialog.close')}
            </button>
          </footer>
        </dialog>,
        document.body,
      )}
    </>
  );
}
