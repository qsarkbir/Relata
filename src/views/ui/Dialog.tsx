import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../hooks';
import { Icon } from './icons';
import './dialog.css';

/**
 * ダイアログの幅の種類（UI 改善 第二弾 §5.2。設計書 D-84）。
 *
 * - `confirm`: 確認・警告（440〜460px）
 * - `sm`: 保存（460px）
 * - `md`: 書き出し・キーボード操作（520px）
 * - `samples`: サンプル選択（560px）
 * - `input`: 表データの入力（620px）
 * - `about`: Relata について（640px）
 * - `wide`: 列の設定・大きなプレビュー（1,080px まで）
 */
// 【TS】文字列リテラルの共用体。ここに無い値を渡すと型エラーになるので、幅の種類が勝手に増えない。
export type DialogSize = 'confirm' | 'sm' | 'md' | 'samples' | 'input' | 'about' | 'wide';

/** {@link Dialog} の props。 */
export interface DialogProps {
  /** 開いているか。 */
  readonly open: boolean;
  /**
   * 閉じる要求（右上の ×、Esc、フッターの「キャンセル」「閉じる」）。呼ぶ側が `open` を false にする。
   * 【なぜ】開閉の状態は呼ぶ側の 1 か所だけで持つ。ダイアログが自分で閉じて状態と食い違わないようにする。
   */
  readonly onClose: () => void;
  /** 見出し（タイトル）。省略記号「…」は付けない（§7.2）。 */
  readonly title: ReactNode;
  /** 幅の種類。 */
  readonly size?: DialogSize;
  /** dialog 要素に足すクラス名。 */
  readonly className?: string;
  /** フッター（戻る・キャンセル・確定）。省略すると、フッターの帯を出さない（サンプル選択など）。 */
  readonly footer?: ReactNode;
  /**
   * フッターを本文の中から描くか（{@link DialogFooter} で差し込む）。
   * 【なぜ】書き出しのように、フッターのボタンの文言（「PNG で書き出す」）が本文の選択で変わる画面では、
   *   状態を本文の部品に置いたまま、ボタンだけをフッターの位置に描きたい。
   */
  readonly footerSlot?: boolean;
  /** 本文。 */
  readonly children: ReactNode;
  /** 閉じているときも本文を描いたままにするか（既定は描かない。開くまで計算や購読を始めないため）。 */
  readonly keepMounted?: boolean;
  /** 本文を説明する要素の ID（確認のダイアログの本文など）。 */
  readonly describedBy?: string;
  /** 見出しの要素の ID（外から参照するとき）。省略すると自動で作る。 */
  readonly titleId?: string;
  /** dialog 要素に付ける `data-testid`。 */
  readonly testId?: string;
  /**
   * 開いたときにフォーカスを移す要素。省略すると本文の最初の操作部（無ければ右上の ×）。
   * 【なぜ】置き換えの確認では「キャンセル」に置く。Enter を押しただけで置き換えないため（§6.3）。
   */
  // 【TS】`RefObject<HTMLElement | null>` は useRef で作った「中身が後から入る箱」の型。
  readonly initialFocus?: RefObject<HTMLElement | null>;
}

/** 本文から差し込むフッターの要素（`footerSlot` のとき）。 */
const FooterSlot = createContext<HTMLElement | null>(null);

/**
 * 本文の部品から、ダイアログのフッターへ操作を差し込む（`footerSlot` を指定したダイアログの中で使う）。
 *
 * @param props - フッターに描く操作
 * @returns フッターへのポータル
 */
export function DialogFooter({ children }: { readonly children: ReactNode }) {
  const slot = useContext(FooterSlot);
  return slot === null ? null : createPortal(children, slot);
}

/** 本文の中でフォーカスを受け取れる要素の選び方。 */
const FOCUSABLE =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';

/**
 * すべてのダイアログの共通の骨格（UI 改善 第二弾 §5.1。設計書 D-84）。
 *
 * ヘッダー（タイトルと右上の ×）、本文、フッター（操作）の 3 段に分ける。本文が長いときは本文だけが
 * スクロールし、ヘッダーとフッターはいつも押せる。
 *
 * 【なぜ】ネイティブの `<dialog>` と `showModal()` を使う。Esc で閉じる、フォーカスを中に閉じ込める、
 * 閉じたら元のボタンへフォーカスを戻す、が標準で働く（NFR-07）。Esc は `cancel` イベントで受けて既定の
 * 動き（その場で閉じる）を止め、呼ぶ側の `onClose` に任せる。閉じる前に確かめたい画面（読み込みの途中など）
 * でも、同じ道を通るようにするため。
 *
 * @param props - 開閉、見出し、幅、フッター、本文
 * @returns `<dialog>` 要素
 * @example
 * <Dialog open={open} onClose={() => setOpen(false)} title="プロジェクトを保存" size="sm"
 *   footer={<><button onClick={...}>キャンセル</button><button className="rl-primary">ダウンロード</button></>}>
 *   …
 * </Dialog>
 */
export function Dialog({
  open,
  onClose,
  title,
  size = 'md',
  className,
  footer,
  children,
  keepMounted = false,
  describedBy,
  titleId,
  testId,
  initialFocus,
  footerSlot = false,
}: DialogProps) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const autoId = useId();
  const headingId = titleId ?? `${autoId}-title`;
  // 【TS】`useState<HTMLElement | null>` に要素を入れる。ref ではなく state にするのは、要素ができたときに
  //       描き直して、DialogFooter がその要素へ差し込めるようにするため。
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const d = ref.current;
    if (d === null) return;
    if (open && !d.open) {
      d.showModal();
      // 【なぜ】showModal は最初の操作部（右上の ×）にフォーカスを置く。作業はたいてい本文から始まるので、
      //   本文の最初の操作部へ移す。
      //   指定された要素が押せない（データが無くて「ダウンロード」が無効など）ときも、本文の最初へ。
      const wanted = initialFocus?.current ?? null;
      const target =
        wanted !== null && !wanted.matches(':disabled')
          ? wanted
          : d.querySelector<HTMLElement>(`.rl-dialog-body :is(${FOCUSABLE})`);
      target?.focus();
    }
    if (!open && d.open) d.close();
  }, [open, initialFocus]);
  return (
    <dialog
      ref={ref}
      className={['rl-dialog', className].filter(Boolean).join(' ')}
      data-size={size}
      data-testid={testId}
      aria-labelledby={headingId}
      aria-describedby={describedBy}
      onCancel={(event) => {
        // Esc: 既定ではその場で閉じるが、閉じるかどうかは呼ぶ側が決める。
        event.preventDefault();
        onClose();
      }}
      onClose={(event) => {
        // 【なぜ】`<form method="dialog">` などで閉じたとき、状態がまだ「開いている」なら呼ぶ側に知らせる。
        //   close イベントは閉じた後に遅れて届くので、その間に開き直していたら（open が true で dialog も開いて
        //   いる）何もしない。
        if (!event.currentTarget.open && open) onClose();
      }}
    >
      <header className="rl-dialog-head">
        <h2 id={headingId} className="rl-dialog-title">
          {title}
        </h2>
        <button
          type="button"
          className="rl-dialog-close"
          aria-label={t('dialog.close')}
          title={t('dialog.close')}
          onClick={() => {
            onClose();
          }}
        >
          <Icon name="close" />
        </button>
      </header>
      <FooterSlot.Provider value={slot}>
        <div className="rl-dialog-body">{(open || keepMounted) && children}</div>
      </FooterSlot.Provider>
      {footerSlot ? (
        <footer ref={setSlot} className="rl-dialog-foot" />
      ) : (
        footer !== undefined && <footer className="rl-dialog-foot">{footer}</footer>
      )}
    </dialog>
  );
}

/**
 * フッターの左端に寄せる操作（「戻る」など）と、右端の操作を分ける空き。
 *
 * @returns 伸びる空き要素
 */
export function DialogFooterSpacer() {
  return <span className="rl-dialog-foot-spacer" aria-hidden="true" />;
}
