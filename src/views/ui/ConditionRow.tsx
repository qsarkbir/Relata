import type { ReactNode } from 'react';
import { useT } from '../hooks';
import './ui.css';

/** {@link ConditionRow} の props。 */
interface ConditionRowProps {
  /** 条件の名前（列の名前など）。 */
  readonly name: ReactNode;
  /** 今の値。条件を使っていなければ省略する（「すべて」と出す）。 */
  readonly value?: ReactNode;
  /** 要素の id。チップなど、ほかの場所からこの行へ移るときに使う。 */
  readonly id?: string;
  /** 開閉が変わったときの処理。中身の計算を、開いている間だけにしたいときに使う。 */
  readonly onToggle?: (open: boolean) => void;
  /** 編集欄。 */
  readonly children: ReactNode;
}

/**
 * 絞り込みの条件 1 つを、1 行に畳んで見せる（デザイン仕様書 §3「条件の行」）。
 * 左に名前、右に今の値と矢印を置き、押すと編集欄が開く。
 *
 * 【なぜ】以前は、使っていない条件の入力欄まで開いたまま並び、どれを使っているかが分かりにくかった（D-88）。
 * 【なぜ】標準の `<details>` を使う。キーボードでの開閉と、開閉の状態の読み上げが、そのまま付く（NFR-07）。
 * 畳んでも中身は画面から外れるだけで残るので、入力の途中の文字は消えない。
 *
 * @param props - 名前、今の値、編集欄
 * @returns 開閉できる行
 */
export function ConditionRow({ name, value, id, onToggle, children }: ConditionRowProps) {
  const t = useT();
  const active = value !== undefined;
  return (
    <details
      className="cond-row"
      id={id}
      onToggle={(e) => {
        onToggle?.(e.currentTarget.open);
      }}
    >
      <summary>
        <span className="cond-row-name">{name}</span>
        <span className="cond-row-value" data-active={active}>
          {active ? value : t('filter.row.all')}
        </span>
      </summary>
      <div className="cond-row-body">{children}</div>
    </details>
  );
}
