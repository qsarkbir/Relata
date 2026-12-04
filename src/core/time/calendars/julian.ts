/**
 * ユリウス暦（FR-TM-07、設計書 §5.1、D-68）。
 *
 * 4 年ごとに閏年を置くだけの暦（100 年・400 年の例外が無い）。1582 年の改暦の前の西欧、
 * ビザンツ、正教会、ロシア（1918 年まで）などの史料の日付に使われる。
 *
 * 出典: Reingold, E. M. & Dershowitz, N. (2018). *Calendrical Calculations: The Ultimate Edition*,
 * Cambridge University Press（`fixed-from-julian`、`julian-from-fixed`）。
 * どちらの換算も計算量は O(1)。
 *
 * 【歴史の事情】
 * - 年は天文学的な数え方（紀元前 1 年 ＝ 0 年）。R&D は 0 年の無い数え方で書いているが、
 *   ここではグレゴリオ暦（gregorian.ts）とそろえて 0 年を持つ数え方にする。紀元前の閏年は
 *   天文学的な年が 4 で割れる年（紀元前 1 年、5 年、9 年…）になる。
 * - 年の始まりは 1 月 1 日とする（D-68）。イングランドなどの「3 月 25 日始まり」は扱わない。
 *   二重の年は、`1649–50`（en ダッシュ）や `1649/1650` と書けば、解析（parse.ts）で 1649〜1650 年の
 *   範囲として読む。`1649/50` は、月/年か範囲か決められないので読めない（`ambiguous-slash`。D-29 の補足）。
 * - 紀元前 45 年の導入から紀元 8 年ごろまでは、閏年の置き方が乱れていた（Scaliger 以来の議論がある）。
 *   ここでは規則を過去へ延ばした計算上の暦（先発ユリウス暦）として扱う。
 */
import type { CalendarId, DayNumber } from '../../model';
import type { CalendarDate, CalendarSystem } from './types';
import { assertIntegerJdn, assertIntegerYear, floorDiv, mod } from './types';

/**
 * R&D の「RD」（グレゴリオ暦の 1 年 1 月 1 日 ＝ 1 の通し番号）を JDN にするための差。
 * gregorian.ts と同じ値（JDN ＝ RD ＋ 1721425）。
 */
const RD_TO_JDN = 1721425;

/**
 * ユリウス暦の紀元（1 年 1 月 1 日）の RD（R&D の `julian-epoch`）。
 * グレゴリオ暦の 0 年 12 月 30 日 ＝ RD −1 に当たる。
 */
const JULIAN_EPOCH_RD = -1;

/**
 * 閏年か（天文学的な年が 4 で割れる年）。
 *
 * @param year - 年（天文学的な数え方。整数）
 * @returns 閏年なら true
 * @throws RangeError 年が整数でない（NaN、Infinity、小数）とき
 *
 * @example
 * ```ts
 * isJulianLeapYear(1900); // true（グレゴリオ暦では平年）
 * isJulianLeapYear(0); // true（紀元前 1 年）
 * ```
 */
export function isJulianLeapYear(year: number): boolean {
  assertIntegerYear(year, 'ユリウス暦');
  return mod(year, 4) === 0;
}

/**
 * その月の日数。月の長さはグレゴリオ暦と同じで、2 月だけ閏年の規則が違う。
 *
 * @param year - 年（整数。でなければ RangeError）
 * @param month - 月（1〜12。外なら RangeError）
 * @returns 28〜31
 */
export function julianMonthLength(year: number, month: number): number {
  assertIntegerYear(year, 'ユリウス暦');
  switch (month) {
    case 2:
      return isJulianLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    case 1:
    case 3:
    case 5:
    case 7:
    case 8:
    case 10:
    case 12:
      return 31;
    default:
      throw new RangeError(`ユリウス暦の月は 1〜12 です: ${String(month)}`);
  }
}

/**
 * R&D の fixed-from-julian（年は天文学的な数え方）。年月日 → RD。
 *
 * @param year - 年
 * @param month - 月
 * @param day - 日
 * @returns RD
 */
function fixedFromJulian(year: number, month: number, day: number): number {
  const y = year - 1;
  // 3 月以降は、2 月の長さ（閏年 29 日、平年 28 日）が 30 日に足りない分を引く。
  const feb = month <= 2 ? 0 : isJulianLeapYear(year) ? -1 : -2;
  return (
    JULIAN_EPOCH_RD - 1 + 365 * y + floorDiv(y, 4) + floorDiv(367 * month - 362, 12) + feb + day
  );
}

/**
 * ユリウス暦の日付 → JDN。
 *
 * @param year - 年（天文学的な数え方。紀元前 1 年 ＝ 0 年）
 * @param month - 月（1〜12）
 * @param day - 日
 * @returns JDN
 *
 * @example
 * ```ts
 * julianToJdn(1582, 10, 4); // 2299160（翌日がグレゴリオ暦の 1582 年 10 月 15 日）
 * julianToJdn(1, 1, 1); // 1721424
 * ```
 */
export function julianToJdn(year: number, month: number, day: number): DayNumber {
  return fixedFromJulian(year, month, day) + RD_TO_JDN;
}

/**
 * JDN → ユリウス暦の日付。
 *
 * 4 年（1461 日）の周期で年を見積もり、年内の通し日から月を求める（R&D の julian-from-fixed）。
 *
 * @param jdn - JDN（整数）
 * @returns 暦の日付（年は天文学的な数え方）
 * @throws RangeError JDN が整数でないとき
 */
export function jdnToJulian(jdn: DayNumber): CalendarDate {
  assertIntegerJdn(jdn);
  const rd = jdn - RD_TO_JDN;
  // 【なぜ】R&D の approx は 0 年の無い数え方で、0 以下なら 1 を引く。ここは 0 年を持つ数え方なので引かない。
  const year = floorDiv(4 * (rd - JULIAN_EPOCH_RD) + 1464, 1461);
  const prior = jdn - julianToJdn(year, 1, 1);
  const correction = jdn < julianToJdn(year, 3, 1) ? 0 : isJulianLeapYear(year) ? 1 : 2;
  const month = floorDiv(12 * (prior + correction) + 373, 367);
  const day = jdn - julianToJdn(year, month, 1) + 1;
  return { year, month, day };
}

/** ユリウス暦の換算をまとめたもの。 */
// 【TS】`satisfies` で CalendarSystem に合うかを検査し、`as const` で値の型を狭いまま残す。
export const JULIAN = {
  id: 'julian' satisfies CalendarId,
  monthsPerYear: 12,
  isLeapYear: isJulianLeapYear,
  monthLength: julianMonthLength,
  toJdn: julianToJdn,
  fromJdn: jdnToJulian,
} as const satisfies CalendarSystem;
