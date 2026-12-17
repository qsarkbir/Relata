/**
 * 訳す前の文（core と io が返す `LocalizedText`）を、指定した言語の文にする（設計書 D-85）。
 */
import type { DateTextKey } from '../core/time';
import { MAX_LOCALIZED_DEPTH, type LocalizedText } from '../core/util/localized';
import type { Locale } from './locale';
import type { MessageKey } from './messages/ja';
import { en } from './messages/en';
import { ja } from './messages/ja';
import { interpolate } from './translate';

// 【TS】型の上だけの検査。core の DateTextKey（core は i18n を import できないので、core 側でキーを列挙している）が
//       すべて辞書のキーに含まれなければ、`true` を代入できず型エラーになる。`[A] extends [B]` と角括弧で囲むのは、
//       和集合が 1 つずつ分けて判定される（分配される）のを止め、「A 全体が B に含まれるか」を見るため。
// 【なぜ】辞書からキーを消したり、core にキーを足して辞書に書き忘れたりすると、画面にキーがそのまま出る。
//       それを型検査（npm run typecheck）で見つけるため。テスト（i18n.test.ts）でも値を確かめる。
/** core の日付の説明のキーが、すべて辞書にあること（型検査のための値。常に true）。 */
export const DATE_TEXT_KEYS_IN_DICTIONARY: [DateTextKey] extends [MessageKey] ? true : never = true;

const DICTIONARIES: Readonly<Record<Locale, Readonly<Record<string, string>>>> = { ja, en };

/**
 * 訳す前の文を、指定した言語の文にする。
 *
 * 差し込む値のうち、それ自体が訳す前の文（「始点」「西暦」など）は先に同じ言語の文にしてから入れる。
 * 辞書に無いキー（新しい版のアプリで保存したファイルなど）と、入れ子が深すぎるもの（根を 0 として
 * core の MAX_LOCALIZED_DEPTH を超えるもの。検査と同じ上限）は undefined を返す。呼ぶ側は、
 * 保存されている日本語の文（`DataIssue.message`）などで代える。
 *
 * 計算量: O(入れ子の値の数 × 文の長さ)。
 *
 * @param locale - 表示言語
 * @param text - 訳す前の文
 * @returns 文。辞書に無いキーを含めば undefined
 * @example
 * translateText('en', { key: 'io.issue.columnCount' });
 * // 'The number of columns differs from the header. The row was kept.'
 */
export function translateText(locale: Locale, text: LocalizedText): string | undefined {
  return render(locale, text, 0);
}

/**
 * translateText の本体（入れ子の深さを数える）。
 *
 * @param locale - 表示言語
 * @param text - 訳す前の文
 * @param depth - 今の入れ子の深さ
 * @returns 文。辞書に無いキーを含めば undefined
 */
function render(locale: Locale, text: LocalizedText, depth: number): string | undefined {
  // 【なぜ】`Object.hasOwn` で見る。`text.key` が 'toString' などのとき、継承した関数を文言と取り違えないため。
  const dictionary = DICTIONARIES[locale];
  if (depth > MAX_LOCALIZED_DEPTH || !Object.hasOwn(dictionary, text.key)) return undefined;
  const template = dictionary[text.key];
  if (template === undefined) return undefined;
  if (text.params === undefined) return template;
  const params: Record<string, string> = {};
  for (const [name, value] of Object.entries(text.params)) {
    if (typeof value === 'object') {
      const inner = render(locale, value, depth + 1);
      if (inner === undefined) return undefined;
      params[name] = inner;
    } else params[name] = String(value);
  }
  return interpolate(template, params);
}
