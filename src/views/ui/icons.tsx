/**
 * 画面で使う小さなアイコン（SVG）。
 *
 * 【なぜ】アイコンの書体やライブラリを読み込まず、線だけの SVG を自前で持つ。外部への通信を増やさず
 * （CLAUDE.md「データの扱い」）、色は文字色（currentColor）に従うので、ボタンの状態と揃う。
 * アイコンだけのボタンには、必ず aria-label と title を付けて、読み上げと説明を補う（NFR-07）。
 */
import type { ReactNode } from 'react';

/** アイコンの種類。 */
export type IconName =
  | 'info'
  | 'attention'
  | 'zoomIn'
  | 'zoomOut'
  | 'fit'
  | 'undo'
  | 'redo'
  | 'collapseStart'
  | 'collapseEnd'
  | 'settings'
  | 'close'
  | 'chevronUp'
  | 'chevronDown'
  | 'chevronLeft'
  | 'chevronRight'
  | 'menu'
  | 'check'
  | 'search'
  | 'plus'
  | 'minus'
  | 'viewGraph'
  | 'viewMap'
  | 'viewData'
  | 'warning'
  | 'back'
  | 'play'
  | 'pause'
  | 'stepBack'
  | 'stepForward'
  | 'nodes'
  | 'edges'
  | 'missing'
  | 'columns'
  | 'locate'
  | 'pin'
  | 'filter'
  | 'help'
  | 'download'
  | 'table'
  | 'samples'
  | 'folderOpen'
  | 'upload'
  | 'globe'
  | 'keyboard'
  | 'file'
  | 'spinner';

// 【TS】`Record<IconName, ReactNode>` は、IconName のすべての値をキーに持つことを型で強制する。
//       種類を足して図を書き忘れると、型検査で分かる。
const PATHS: Record<IconName, ReactNode> = {
  // 〇の中に「i」。説明を開くアイコン（D-88）。
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5.5" />
      <circle cx="12" cy="7.8" r="0.6" fill="currentColor" />
    </>
  ),
  // 〇の中に「！」。説明のうち、注意があるときだけ使う（D-88）。
  attention: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5v5.5" />
      <circle cx="12" cy="16.2" r="0.6" fill="currentColor" />
    </>
  ),
  zoomIn: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <line x1="15.5" y1="15.5" x2="20.5" y2="20.5" />
      <line x1="7.5" y1="10.5" x2="13.5" y2="10.5" />
      <line x1="10.5" y1="7.5" x2="10.5" y2="13.5" />
    </>
  ),
  zoomOut: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <line x1="15.5" y1="15.5" x2="20.5" y2="20.5" />
      <line x1="7.5" y1="10.5" x2="13.5" y2="10.5" />
    </>
  ),
  // 四隅の角。図の全体を枠に収める。
  fit: <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />,
  undo: <path d="M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3" />,
  redo: <path d="M15 14l5-5-5-5M20 9H9a5 5 0 0 0 0 10h3" />,
  // 二重の山括弧。パネルを左（行の始め）へ畳む／右（行の終わり）へ畳む向きを示す。
  collapseStart: <path d="M12 6l-6 6 6 6M18 6l-6 6 6 6" />,
  collapseEnd: <path d="M6 6l6 6-6 6M12 6l6 6-6 6" />,
  // 3 本の線とつまみ（調整のスライダー）。「表示の設定」を開くボタン。
  settings: (
    <>
      <path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="12" r="2" />
      <circle cx="17" cy="17" r="2" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6L6 18" />,
  chevronUp: <path d="M6 15l6-6 6 6" />,
  chevronDown: <path d="M6 9l6 6 6-6" />,
  chevronLeft: <path d="M14 6l-6 6 6 6" />,
  chevronRight: <path d="M10 6l6 6-6 6" />,
  // 3 本の線。メニューを開く（D-64）。
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4 4" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  // 3 つの点と線（グラフ）、折りたたんだ紙の地図、表。右上の「グラフ｜地図｜データ」（アイコンのみ）。
  viewGraph: (
    <>
      <circle cx="6" cy="7" r="2.2" />
      <circle cx="18" cy="6" r="2.2" />
      <circle cx="12" cy="17" r="2.2" />
      <path d="M8 8l3 7M16 7.5l-3 7.5M8.2 7h7.6" />
    </>
  ),
  viewMap: <path d="M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2zM9 4v14M15 6v14" />,
  viewData: (
    <>
      <rect x="4" y="5" width="16" height="14" rx="1.5" />
      <path d="M4 10h16M4 14.5h16M10 10v9" />
    </>
  ),
  // 三角に「！」。注意（色だけで伝えない記号）。
  warning: <path d="M12 4l9 16H3zM12 10v4M12 17v.2" />,
  back: <path d="M10 6l-6 6 6 6M4 12h16" />,
  play: <path d="M8 5.5v13l10-6.5z" fill="currentColor" />,
  pause: <path d="M8 5v14M16 5v14" />,
  stepBack: <path d="M17 6v12l-8-6zM7 6v12" />,
  stepForward: <path d="M7 6v12l8-6zM17 6v12" />,
  nodes: (
    <>
      <circle cx="7" cy="8" r="2.5" />
      <circle cx="17" cy="8" r="2.5" />
      <circle cx="12" cy="17" r="2.5" />
    </>
  ),
  edges: (
    <>
      <circle cx="5.5" cy="17.5" r="2" />
      <circle cx="18.5" cy="6.5" r="2" />
      <path d="M7 16l10-8" />
    </>
  ),
  // 欠けた格子（欠損）。
  missing: (
    <>
      <rect x="4" y="5" width="16" height="14" rx="1.5" />
      <path d="M4 10h16M10 10v9" />
      <path d="M13 13l4 4M17 13l-4 4" />
    </>
  ),
  columns: (
    <>
      <rect x="4" y="5" width="16" height="14" rx="1.5" />
      <path d="M9.5 5v14M14.5 5v14" />
    </>
  ),
  // 照準（図の中央に表示）。
  locate: (
    <>
      <circle cx="12" cy="12" r="6" />
      <path d="M12 3v3M12 18v3M3 12h3M18 12h3" />
    </>
  ),
  pin: <path d="M9 4h6l-1 6 3 3H7l3-3zM12 13v7" />,
  filter: <path d="M4 5h16l-6 7v6l-4 2v-8z" />,
  help: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17v.2" />
    </>
  ),
  // 下向きの矢印と受け皿。ファイルの保存（見本の CSV など）。
  download: (
    <>
      <path d="M12 4v11" />
      <path d="M7 10.5l5 5 5-5" />
      <path d="M5 19.5h14" />
    </>
  ),
  // 以下は UI 改善 第二弾（D-84）で足したメニューとダイアログのアイコン。線の太さと角の丸めは上と同じ。
  // 表（見出しの行と列）。表データを読み込む。
  table: (
    <>
      <rect x="4" y="5" width="16" height="14" rx="1.5" />
      <path d="M4 10h16M4 14.5h16M10 10v9" />
    </>
  ),
  // 4 つの四角。サンプルを開く。
  samples: (
    <>
      <rect x="4.5" y="4.5" width="6" height="6" rx="1" />
      <rect x="13.5" y="4.5" width="6" height="6" rx="1" />
      <rect x="4.5" y="13.5" width="6" height="6" rx="1" />
      <rect x="13.5" y="13.5" width="6" height="6" rx="1" />
    </>
  ),
  // 開いたフォルダ。プロジェクトを開く。
  folderOpen: (
    <path d="M4 18V6.5A1.5 1.5 0 0 1 5.5 5H9l2 2h6.5A1.5 1.5 0 0 1 19 8.5V10M4 18l2.6-7.2A1.5 1.5 0 0 1 8 9.8h12.2a.8.8 0 0 1 .75 1.07L18.4 18H4z" />
  ),
  // 上向きの矢印と受け皿。書き出す。
  upload: (
    <>
      <path d="M12 15.5V4.5" />
      <path d="M7 9l5-5 5 5" />
      <path d="M5 19.5h14" />
    </>
  ),
  // 地球儀。言語。
  globe: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5c2.4 2.4 3.6 5.2 3.6 8.5s-1.2 6.1-3.6 8.5c-2.4-2.4-3.6-5.2-3.6-8.5s1.2-6.1 3.6-8.5z" />
    </>
  ),
  // キーボード。キーボード操作。
  keyboard: (
    <>
      <rect x="3" y="6.5" width="18" height="11" rx="1.5" />
      <path d="M7 10h.01M10 10h.01M13 10h.01M16 10h.01M7 13.5h.01M17 13.5h.01M9.5 13.5h5" />
    </>
  ),
  // 〇の中に「i」。Relata について（info は「！」で注意書きに使うので別にする）。
  // 書類。選んだファイル。
  file: (
    <>
      <path d="M7 3.5h7l4 4v13H7z" />
      <path d="M14 3.5v4h4M9.5 12h6M9.5 15.5h6" />
    </>
  ),
  // 4 分の 3 の円。読み込み中（CSS で回す。動きを減らす設定では回さない）。
  spinner: <path d="M12 4a8 8 0 1 1-8 8" />,
};

/**
 * アイコンを描く。読み上げからは隠す（意味はボタンの aria-label で伝える）。
 *
 * @param props - アイコンの種類
 * @returns 24×24 の SVG
 */
export function Icon({ name }: { readonly name: IconName }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}

/** {@link IconButton} の props。 */
interface IconButtonProps {
  readonly icon: IconName;
  /** 読み上げとツールチップに使う名前。 */
  readonly label: string;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  /** 押せないときの理由など、名前に添える説明。ツールチップだけに足す（読み上げの名前は変えない）。 */
  readonly description?: string | undefined;
}

/**
 * アイコンだけのボタン。名前は aria-label と title（マウスを重ねたときの説明）で示す。
 *
 * @param props - アイコン、名前、押したときの処理
 * @returns button 要素
 */
export function IconButton({ icon, label, onClick, disabled, description }: IconButtonProps) {
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={label}
      title={description === undefined ? label : `${label}: ${description}`}
      aria-description={description}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={icon} />
    </button>
  );
}
