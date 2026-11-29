import { useState } from 'react';
import { parseDraftNumber } from './draftNumber';
import type { DraftNumberRule } from './draftNumber';

/** {@link DraftNumberInput} の props。 */
interface DraftNumberInputProps extends DraftNumberRule {
  /** いまの確定した値。入力中でないときに表示する。 */
  readonly value: number;
  /** 表示のための数の文字列にする（例: 0.01 を百分率の 1 にする）。 */
  readonly format?: (value: number) => string;
  /** 有効な値になったときに呼ぶ。 */
  readonly onCommit: (value: number) => void;
  readonly step?: string;
  readonly disabled?: boolean;
}

/**
 * 範囲のある数の入力欄。入力中の文字列は局所の状態に持ち、有効な値だけを確定する。
 *
 * 【なぜ】制御された number 入力で、範囲外の途中値（「0.5」を打つときの「0」）を捨てて表示を元の値へ
 * 戻すと、利用者は先へ打てない。入力中の文字列をこの部品が持ち、有効なときに通知し、
 * 欄を離れたとき（blur）に無効なら確定した値へ戻す。
 *
 * @param props - 値、範囲、通知の関数
 * @returns number 入力
 */
export function DraftNumberInput({
  value,
  min,
  max,
  integer,
  step,
  disabled,
  format = String,
  onCommit,
}: DraftNumberInputProps) {
  // 【TS】`string | null` で「入力中でない」を null で表す。null のときは確定した値から表示を作る。
  const [draft, setDraft] = useState<string | null>(null);
  const rule: DraftNumberRule = { min, max, ...(integer === undefined ? {} : { integer }) };
  return (
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      value={draft ?? format(value)}
      onChange={(e) => {
        const text = e.currentTarget.value;
        setDraft(text);
        const parsed = parseDraftNumber(text, rule);
        if (parsed !== null) onCommit(parsed);
      }}
      onBlur={() => {
        // 有効な値はすでに通知済み。無効な途中の文字列は捨てて、確定した値の表示へ戻す。
        setDraft(null);
      }}
    />
  );
}
