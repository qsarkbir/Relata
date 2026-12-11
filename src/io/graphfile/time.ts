/**
 * GEXF・GraphML の時刻の値の小さな処理（FR-IN-10）。
 *
 * 時刻は文字列のまま表に入れ、ウィザードの日付の解析（`parseDate`）に任せる。ここでは、
 * ISO 8601 の日付を JDN にする、GEXF の `dateTime` の時刻の部分を落とす、複数の期間を 1 つにまとめる、
 * といった前処理だけを行う。暦の換算は `core/time` の関数だけを使う（CLAUDE.md）。
 */
import { gregorianToJdn, isValidDate, getCalendar } from '../../core/time';
import type { RawTime } from './raw';

/**
 * ISO 8601 の日付（`YYYY-MM-DD`）を JDN にする。
 *
 * 年は天文学的な数え方（0 年 ＝ 紀元前 1 年、`-0044` ＝ 紀元前 45 年）。書き出し（`jdnToIso`）の逆。
 * @param text - 日付の文字列
 * @returns JDN。この形でなければ undefined
 * @example
 * isoToJdn('2000-01-01'); // 2451545
 */
export function isoToJdn(text: string): number | undefined {
  const m = /^([+-]?\d{4,})-(\d{2})-(\d{2})$/u.exec(text.trim());
  if (m === null) return undefined;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // 【なぜ】2 月 30 日などの存在しない日は、換算の関数に渡さない（例外を投げるため）。
  if (!isValidDate(getCalendar('gregorian'), year, month, day)) return undefined;
  return gregorianToJdn(year, month, day);
}

/**
 * ファイルの時刻の値を、ウィザードに渡す文字列にする。
 *
 * - 日付（GEXF の `timeformat` が `date`・`dateTime`、GraphML の文字列）: `2000-01-01T12:00:00` の
 *   時刻の部分を落とす（Relata は日単位で持つ。設計書 §5.1）。
 * - 数値（`double`・`integer`）: `1650.0` のような整数の値は `1650` にし、年として読めるようにする。
 *   小数の値はそのまま返す（年としては読めない。呼び出し側が属性の列にする）。
 * @param value - 元の値
 * @param numeric - 数値の時刻か
 * @returns 表に入れる文字列
 */
export function normalizeTime(value: string, numeric: boolean): string {
  const text = value.trim();
  if (numeric) {
    const m = /^([+-]?\d+)(?:\.0*)?$/u.exec(text);
    return m?.[1] ?? text;
  }
  // 【なぜ】日付の後ろの `T` からが時刻（ISO 8601）。日付の書式でなければ触らない。
  return /^[+-]?\d{4,}-\d{2}-\d{2}T/u.test(text) ? (text.split('T')[0] ?? text) : text;
}

/**
 * 時刻の前後を比べるための数を返す。数値の時刻は数、日付は JDN。読めなければ undefined。
 *
 * @param value - `normalizeTime` の後の値
 * @param numeric - 数値の時刻か
 * @returns 比べるための数
 */
function orderOf(value: string, numeric: boolean): number | undefined {
  if (numeric) {
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
  }
  return isoToJdn(value);
}

/**
 * 複数の期間（GEXF の `spells`）を、最も広い 1 つの期間にまとめる。
 *
 * 【なぜ】Relata のノードとエッジの時期は 1 つの期間（D-18）。「1650〜1660 と 1670〜1680」は
 * 「1650〜1680」になり、間の空白は失われる（画面の一覧で知らせる）。
 * 読めない値（比べられない値）があれば、最初の期間をそのまま使う。
 * 計算量: 期間の数に比例。
 * @param spans - 期間の一覧（`normalizeTime` の後の値）
 * @param numeric - 数値の時刻か
 * @returns まとめた期間
 */
export function unionTimes(spans: readonly RawTime[], numeric: boolean): RawTime {
  let start: { value: string; order: number } | undefined;
  let end: { value: string; order: number } | undefined;
  for (const span of spans) {
    for (const [value, isStart] of [
      [span.start, true],
      [span.end, false],
    ] as const) {
      if (value === undefined) continue;
      const order = orderOf(value, numeric);
      if (order === undefined) return spans[0] ?? {};
      if (isStart && (start === undefined || order < start.order)) start = { value, order };
      if (!isStart && (end === undefined || order > end.order)) end = { value, order };
    }
  }
  return {
    ...(start === undefined ? {} : { start: start.value }),
    ...(end === undefined ? {} : { end: end.value }),
  };
}
