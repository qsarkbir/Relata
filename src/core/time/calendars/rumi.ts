/**
 * ルーミー暦（オスマン朝の財務暦。FR-TM-08、設計書 §5.1、D-70）。
 *
 * ユリウス暦の月日を使い、年は 3 月（マルト月）1 日に始まる。1332 年までは、
 * ルーミー暦の年 ＋ 584 ＝ ユリウス暦の年（1・2 月は ＋ 585）。
 *
 * 【歴史の事情】（D-70。利用者が示した TBIAS の参考ツールの「ルーミー暦 / 財務暦」による）
 * - 扱う範囲は施行の 1255 年（1839/40 年）から。それより前の財務暦は、年の数え方の跳び（スヴシュ）が
 *   あるので読まない（`supportedYears` で解析できない日付にする）。
 * - **1917 年の改暦**: 1332 年シュバト月 15 日（ユリウス暦 1917 年 2 月 15 日）の翌日を、
 *   1333 年マルト月 1 日（グレゴリオ暦 1917 年 3 月 1 日）とした。以後の月日はグレゴリオ暦と同じ。
 *   1332 年のシュバト月は 15 日まで。
 * - 1333 年はマルト月〜カーヌーン・エヴェル月の 10 か月で、1333 年のカーヌーン・サーニー月（1 月）と
 *   シュバト月（2 月）は無い。
 * - **1334 年はカーヌーン・サーニー月 1 日（1918 年 1 月 1 日）に始まる**。以後は年 ＋ 584 ＝ 西暦の年。
 *
 * 月の番号: ユリウス暦・グレゴリオ暦と同じ番号を使う（1 ＝ カーヌーン・サーニー月、2 ＝ シュバト月、
 * 3 ＝ マルト月、…、12 ＝ カーヌーン・エヴェル月）。
 * 【なぜ】資料の「1・2 月は ＋ 585」のように、ルーミー暦の月は西暦の月の番号で呼ばれる。年の最初の月を
 * 1 とする数え方にすると、1334 年からの 1 月始まりで番号の意味が変わってしまう。そのかわり、
 * 年の最初の月が 1 とは限らないので、年の月の並びを `monthsOfYear` で示す。
 *
 * 【なぜ】資料の換算法は、ユリウス暦との差を 13 日に固定した近似なので、正解値にはしない（D-70）。
 * ここではユリウス暦（julian.ts）とグレゴリオ暦（gregorian.ts）の正確な換算を使う
 * （1900 年 2 月までは両暦の差は 12 日）。どの換算も計算量は O(1)。
 */
import type { CalendarId, DayNumber } from '../../model';
import {
  gregorianMonthLength,
  gregorianToJdn,
  isGregorianLeapYear,
  jdnToGregorian,
} from './gregorian';
import { isJulianLeapYear, jdnToJulian, julianMonthLength, julianToJdn } from './julian';
import type { CalendarDate, CalendarSystem } from './types';
import { assertIntegerJdn, assertIntegerYear } from './types';

/** 扱う最初の年（施行の 1255 年。D-70）。 */
export const RUMI_MIN_YEAR = 1255;
/** 改暦の前の最後の年（ユリウス暦の月日を使う最後の年）。 */
export const RUMI_LAST_JULIAN_YEAR = 1332;
/** 改暦の年（マルト月〜カーヌーン・エヴェル月の 10 か月だけの年）。 */
export const RUMI_REFORM_YEAR = 1333;
/** 1332 年のシュバト月の最後の日（翌日が改暦）。 */
const LAST_SHUBAT_DAY = 15;
/** ルーミー暦の年に足すと西暦（ユリウス暦・グレゴリオ暦）の年になる差（3〜12 月。1334 年からはすべての月）。 */
const OFFSET = 584;

/** 改暦の日（1333 年マルト月 1 日 ＝ グレゴリオ暦 1917 年 3 月 1 日）の JDN。 */
const REFORM_JDN = gregorianToJdn(RUMI_REFORM_YEAR + OFFSET, 3, 1);
/** 1334 年の初日（カーヌーン・サーニー月 1 日 ＝ 1918 年 1 月 1 日）の JDN。 */
const YEAR_1334_JDN = gregorianToJdn(RUMI_REFORM_YEAR + 1 + OFFSET, 1, 1);

// 年の月の並び。年の最初の月から順に並べる。
// 【TS】`as const` で、要素も配列も書き換えられない読み取り専用の型になる。
const MARCH_FIRST = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2] as const;
const REFORM_YEAR_MONTHS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;
const JANUARY_FIRST = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

/**
 * 月の番号が 1〜12 の整数であることを確かめる。
 *
 * @param month - 月
 * @throws RangeError 1〜12 の整数でないとき
 */
function assertMonth(month: number): void {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError(`ルーミー暦の月は 1〜12 です: ${String(month)}`);
  }
}

/**
 * その年の月の並び（年の最初の月から順）。
 *
 * @param year - 年（整数）
 * @returns 1332 年まではマルト月（3）〜シュバト月（2）、1333 年はマルト月〜カーヌーン・エヴェル月（12）、
 *   1334 年からはカーヌーン・サーニー月（1）〜カーヌーン・エヴェル月
 * @throws RangeError 年が整数でないとき
 *
 * @example
 * ```ts
 * rumiMonthsOfYear(1300); // [3, 4, …, 12, 1, 2]
 * rumiMonthsOfYear(1333); // [3, 4, …, 12]
 * ```
 */
export function rumiMonthsOfYear(year: number): readonly number[] {
  assertIntegerYear(year, 'ルーミー暦');
  if (year <= RUMI_LAST_JULIAN_YEAR) return MARCH_FIRST;
  if (year === RUMI_REFORM_YEAR) return REFORM_YEAR_MONTHS;
  return JANUARY_FIRST;
}

/**
 * 閏年か（その年のシュバト月が 29 日まであるか）。
 *
 * 1332 年まではシュバト月が属するユリウス暦の年（年 ＋ 585）、1334 年からはグレゴリオ暦の年（年 ＋ 584）の
 * 閏年の規則による。1332 年（シュバト月は 15 日まで）と 1333 年（シュバト月が無い）は閏年でない。
 *
 * @param year - 年（整数）
 * @returns 閏年なら true
 * @throws RangeError 年が整数でないとき
 *
 * @example
 * ```ts
 * isRumiLeapYear(1315); // true（シュバト月が 1900 年 2 月。ユリウス暦では閏年）
 * isRumiLeapYear(1336); // true（1920 年。グレゴリオ暦の閏年）
 * ```
 */
export function isRumiLeapYear(year: number): boolean {
  assertIntegerYear(year, 'ルーミー暦');
  if (year < RUMI_LAST_JULIAN_YEAR) return isJulianLeapYear(year + OFFSET + 1);
  if (year <= RUMI_REFORM_YEAR) return false;
  return isGregorianLeapYear(year + OFFSET);
}

/**
 * その月の日数。
 *
 * @param year - 年（整数。でなければ RangeError）
 * @param month - 月（1〜12。外なら RangeError）
 * @returns 15〜31（1332 年のシュバト月は 15）
 * @throws RangeError 年が整数でないか、月が 1〜12 の外か、その年に無い月（1333 年の 1・2 月）のとき
 */
export function rumiMonthLength(year: number, month: number): number {
  assertIntegerYear(year, 'ルーミー暦');
  assertMonth(month);
  if (year <= RUMI_LAST_JULIAN_YEAR) {
    if (month >= 3) return julianMonthLength(year + OFFSET, month);
    if (year === RUMI_LAST_JULIAN_YEAR && month === 2) return LAST_SHUBAT_DAY;
    return julianMonthLength(year + OFFSET + 1, month);
  }
  if (year === RUMI_REFORM_YEAR && month <= 2) {
    throw new RangeError(`ルーミー暦の ${String(year)} 年に ${String(month)} 月はありません`);
  }
  return gregorianMonthLength(year + OFFSET, month);
}

/**
 * ルーミー暦の日付 → JDN。日付が存在するかは検査しない（`isValidDate` を使う）。
 *
 * 1332 年まではユリウス暦、1333 年からはグレゴリオ暦の日付にして換算する。
 *
 * @param year - 年
 * @param month - 月（1〜12。ユリウス暦・グレゴリオ暦と同じ番号）
 * @param day - 日
 * @returns JDN
 * @throws RangeError 年が整数でないか、月が 1〜12 の外か、1333 年の 1・2 月のとき
 *
 * @example
 * ```ts
 * rumiToJdn(1332, 2, 15); // ユリウス暦 1917 年 2 月 15 日
 * rumiToJdn(1333, 3, 1); // グレゴリオ暦 1917 年 3 月 1 日（その翌日）
 * ```
 */
export function rumiToJdn(year: number, month: number, day: number): DayNumber {
  assertIntegerYear(year, 'ルーミー暦');
  assertMonth(month);
  if (year <= RUMI_LAST_JULIAN_YEAR) {
    return julianToJdn(month >= 3 ? year + OFFSET : year + OFFSET + 1, month, day);
  }
  if (year === RUMI_REFORM_YEAR && month <= 2) {
    // 【なぜ】黙って別の年の 1・2 月にすると、存在しない日付が別の日付に化ける。
    throw new RangeError(`ルーミー暦の ${String(year)} 年に ${String(month)} 月はありません`);
  }
  return gregorianToJdn(year + OFFSET, month, day);
}

/**
 * JDN → ルーミー暦の日付。
 *
 * 1334 年の初日より後はグレゴリオ暦の年 − 584、改暦の日からはグレゴリオ暦の月日で 1333 年、
 * それより前はユリウス暦の日付から年を決める（3〜12 月は − 584、1・2 月は − 585）。
 * 施行（1255 年）より前の日も、同じ規則を過去へ延ばして返す（解析は `supportedYears` で読まない）。
 *
 * @param jdn - JDN（整数）
 * @returns 暦の日付
 * @throws RangeError JDN が整数でないとき
 */
export function jdnToRumi(jdn: DayNumber): CalendarDate {
  assertIntegerJdn(jdn);
  if (jdn >= REFORM_JDN) {
    const g = jdnToGregorian(jdn);
    const year = jdn >= YEAR_1334_JDN ? g.year - OFFSET : RUMI_REFORM_YEAR;
    return { year, month: g.month, day: g.day };
  }
  const j = jdnToJulian(jdn);
  return { year: j.month >= 3 ? j.year - OFFSET : j.year - OFFSET - 1, month: j.month, day: j.day };
}

/** ルーミー暦の換算をまとめたもの。 */
export const RUMI = {
  id: 'rumi' satisfies CalendarId,
  monthsPerYear: 12,
  // 【なぜ】上限は置かない（D-70 は 1334 年以後を「年 ＋ 584 ＝ 西暦の年」とだけ定める）。
  supportedYears: { min: RUMI_MIN_YEAR, max: Number.POSITIVE_INFINITY },
  monthsOfYear: rumiMonthsOfYear,
  isLeapYear: isRumiLeapYear,
  monthLength: rumiMonthLength,
  toJdn: rumiToJdn,
  fromJdn: jdnToRumi,
} as const satisfies CalendarSystem;
