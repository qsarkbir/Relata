import type { ReactNode } from 'react';
import { InfoTip } from './InfoTip';
import './ui.css';

/** {@link CollapsibleSection} の props。 */
interface CollapsibleSectionProps {
  /** 見出し（利用者に見える名前）。 */
  readonly title: string;
  /** 最初から開いておくか。 */
  readonly defaultOpen?: boolean;
  /** 見出しの下に添える一言（例: 「グラフと指標に共通」）。 */
  readonly note?: string;
  /** 要素の ID。「適用中の条件」の行など、外から開いてフォーカスを移すときに使う。 */
  readonly id?: string;
  readonly children: ReactNode;
}

/**
 * 見出しつきの折りたたみの節。
 *
 * 【なぜ】標準の `<details>` を使う。Enter と Space で開閉でき、読み上げにも対応する（NFR-07）。
 * 閉じても中身は DOM に残る（描いたまま隠す）ので、入力の途中の値や下書きは失われない。
 * 開閉の状態は DOM が持つため、親が再描画されても勝手に変わらない。
 * @param props - 見出し、既定の開閉、注記、ID、中身
 * @returns details 要素
 */
export function CollapsibleSection({
  title,
  defaultOpen,
  note,
  id,
  children,
}: CollapsibleSectionProps) {
  return (
    <details className="rl-section" id={id} open={defaultOpen}>
      <summary>{title}</summary>
      <div className="rl-section-body">
        {note !== undefined && <p className="rl-section-note">{note}</p>}
        {children}
      </div>
    </details>
  );
}

/** {@link PanelSection} の props。 */
interface PanelSectionProps {
  /** 見出し。 */
  readonly title: string;
  /** 見出しの下に添える一言。 */
  readonly note?: string;
  /**
   * 節の説明。見出しの横の ⓘ を押すと、この節だけのダイアログで開く（D-63 補足）。
   * 【なぜ】パネルに説明の段落を並べると、操作の部品が埋もれる（2026-12 の利用者の確認）。説明は節ごとの
   * ダイアログに移し、パネルには操作と、今の状態を示す短い文だけを残す。
   */
  readonly info?: ReactNode;
  /** 要素の ID（カテゴリの見出しから移るとき、外からフォーカスを移すときに使う）。 */
  readonly id?: string;
  readonly children: ReactNode;
}

/**
 * 左パネルの「表示」の節（D-63）。見出しつきで、畳まない。
 *
 * 【なぜ】設定はカテゴリ（構築・レイアウト・表示・スタイル・束ね・共通）の見出しで並べ、上のカテゴリの
 * 一覧から移る（Design の配置図）。畳むと、どこに何があるかが見えなくなるので、畳まない。
 * `tabIndex={-1}` は、Tab の順には入れず、カテゴリの一覧からフォーカスを移せるようにするため。
 *
 * @param props - 見出し、注記、ID、中身
 * @returns section 要素
 */
export function PanelSection({ title, note, info, id, children }: PanelSectionProps) {
  const headingId = id === undefined ? undefined : `${id}-title`;
  return (
    <section className="rl-panel-section" id={id} tabIndex={-1} aria-labelledby={headingId}>
      <div className="rl-panel-section-head">
        <h3 className="rl-panel-section-title" id={headingId}>
          {title}
        </h3>
        {info !== undefined && <InfoTip topic={title}>{info}</InfoTip>}
      </div>
      {note !== undefined && <p className="rl-section-note">{note}</p>}
      {children}
    </section>
  );
}
