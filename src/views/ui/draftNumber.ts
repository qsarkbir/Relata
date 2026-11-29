import { parseNumber } from '../filter/parseNumber';

/** 数の入力欄の、入力中の文字列の検査の条件。 */
export interface DraftNumberRule {
  /** 受け入れる最小値（この値を含む）。 */
  readonly min: number;
  /** 受け入れる最大値（この値を含む）。 */
  readonly max: number;
  /** true なら整数だけを受け入れる。 */
  readonly integer?: boolean;
}

/**
 * 入力中の文字列を、条件を満たす数にする。満たさなければ null。
 *
 * 【なぜ】「0.5」を打つ途中の「0」は範囲外（ε の最小は 0.1）だが、利用者の入力としては自然な途中経過。
 * 検査の結果を「確定してよいか」だけに使い、画面の文字列は別に持つ（`DraftNumberInput`）。
 *
 * @param text - 入力欄の文字列
 * @param rule - 範囲と整数かどうか
 * @returns 有効な数。空、数でない、範囲外、整数でないときは null
 * @example
 * parseDraftNumber('0.5', { min: 0.1, max: 10 }); // 0.5
 * parseDraftNumber('0', { min: 0.1, max: 10 }); // null（途中の値）
 */
export function parseDraftNumber(text: string, rule: DraftNumberRule): number | null {
  const n = parseNumber(text);
  // 【TS】parseNumber の戻りは number | undefined | 'invalid'。number だけを通す型の絞り込み。
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  if (n < rule.min || n > rule.max) return null;
  if (rule.integer === true && !Number.isInteger(n)) return null;
  return n;
}
