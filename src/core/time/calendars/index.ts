/**
 * 暦の入口。暦の ID から換算の関数を引き、年・月の幅を作る補助も置く。
 */
import type { CalendarId, DayNumber } from '../../model';
import { assertNever } from '../../util';
import { GREGORIAN } from './gregorian';
import { HIJRI } from './hijri';
import { JULIAN } from './julian';
import { SOLAR_HIJRI } from './solarHijri';
import type { CalendarSystem } from './types';

export { GREGORIAN, gregorianToJdn, jdnToGregorian, isGregorianLeapYear } from './gregorian';
export { HIJRI, HIJRI_EPOCH_JDN, hijriToJdn, jdnToHijri, isHijriLeapYear } from './hijri';
export { JULIAN, julianToJdn, jdnToJulian, isJulianLeapYear } from './julian';
export {
  SOLAR_HIJRI,
  SOLAR_HIJRI_MAX_YEAR,
  SOLAR_HIJRI_MIN_YEAR,
  solarHijriToJdn,
  jdnToSolarHijri,
  isSolarHijriLeapYear,
} from './solarHijri';
export type { CalendarDate, CalendarSystem } from './types';
export { isSupportedYear, isValidDate } from './types';

/**
 * 換算を実装済みの暦の一覧（T4-01 の時点では、ルーミー暦のほかすべて）。
 *
 * 【なぜ】フェーズ 4 の暦（ユリウス暦、太陽ヒジュラ暦、ルーミー暦）は、型（`CalendarId`）だけを
 * T4-00 で先に足し、換算は T4-01・T4-02 で書く（D-67、D-68）。その間、換算の無い暦を
 * `getCalendar` に渡せないよう、型で分ける。暦を実装したら、ここに足す。
 */
export const IMPLEMENTED_CALENDAR_IDS = [
  'gregorian',
  'hijri',
  'julian',
  'solar-hijri',
] as const satisfies readonly CalendarId[];

// 【TS】`(typeof X)[number]` は「配列 X の要素の型」。`as const` で固めた配列から、
//       `'gregorian' | 'hijri' | …` という文字列リテラルの合併型を取り出す。一覧と型が 1 か所で決まる。
/** 換算を実装済みの暦の ID。 */
export type ImplementedCalendarId = (typeof IMPLEMENTED_CALENDAR_IDS)[number];

/**
 * 暦の換算が実装済みかを判定する。
 *
 * @param id - 暦の ID
 * @returns 実装済みなら true
 *
 * @example
 * ```ts
 * isImplementedCalendar('hijri'); // true
 * isImplementedCalendar('rumi'); // false（T4-02 で実装する）
 * ```
 */
// 【TS】`id is ImplementedCalendarId` は型ガード。true の分岐では、`id` を `getCalendar` に渡せる。
export function isImplementedCalendar(id: CalendarId): id is ImplementedCalendarId {
  return IMPLEMENTED_CALENDAR_IDS.some((c) => c === id);
}

/**
 * 暦の ID から暦の換算を引く。
 *
 * 換算の無い暦（T4-01 の時点のルーミー暦）は受け付けない。
 * `CalendarId` を持っているときは、先に `isImplementedCalendar` で確かめる。
 *
 * @param id - 換算を実装済みの暦の ID
 * @returns その暦の CalendarSystem
 */
export function getCalendar(id: ImplementedCalendarId): CalendarSystem {
  // 【TS】ImplementedCalendarId を足したのに分岐を書き忘れると、assertNever でコンパイルエラーになる。
  switch (id) {
    case 'gregorian':
      return GREGORIAN;
    case 'hijri':
      return HIJRI;
    case 'julian':
      return JULIAN;
    case 'solar-hijri':
      return SOLAR_HIJRI;
    default:
      return assertNever(id, 'ImplementedCalendarId');
  }
}

/** 日の幅（JDN の閉区間）。 */
export interface DayRange {
  readonly earliest: DayNumber;
  readonly latest: DayNumber;
}

/**
 * ある年の初日から末日までの幅。
 *
 * @param cal - 暦
 * @param year - 年
 * @returns その年の JDN の幅
 */
export function yearRange(cal: CalendarSystem, year: number): DayRange {
  return monthSpan(cal, year, 1, cal.monthsPerYear);
}

/**
 * ある月の初日から末日までの幅。
 *
 * @param cal - 暦
 * @param year - 年
 * @param month - 月
 * @returns その月の JDN の幅
 */
export function monthRange(cal: CalendarSystem, year: number, month: number): DayRange {
  return monthSpan(cal, year, month, month);
}

function monthSpan(cal: CalendarSystem, year: number, first: number, last: number): DayRange {
  return {
    earliest: cal.toJdn(year, first, 1),
    latest: cal.toJdn(year, last, cal.monthLength(year, last)),
  };
}

/**
 * JDN を、同じ暦の「n 年前後」の同じ月日にずらす。
 *
 * その月にその日が無ければ（閏日など）月末に寄せる。
 *
 * @param cal - 暦
 * @param jdn - もとの日（整数。でなければ RangeError）
 * @param years - ずらす年数（負なら過去。整数）
 * @returns ずらした JDN
 */
export function shiftYears(cal: CalendarSystem, jdn: DayNumber, years: number): DayNumber {
  const d = cal.fromJdn(jdn);
  const y = d.year + years;
  return cal.toJdn(y, d.month, Math.min(d.day, cal.monthLength(y, d.month)));
}
