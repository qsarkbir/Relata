/**
 * 暦の入口。暦の ID から換算の関数を引き、年・月の幅を作る補助も置く。
 */
import type { CalendarId, DayNumber } from '../../model';
import { assertNever } from '../../util';
import { GREGORIAN } from './gregorian';
import { HIJRI } from './hijri';
import { JULIAN } from './julian';
import { RUMI } from './rumi';
import { SOLAR_HIJRI } from './solarHijri';
import type { CalendarSystem } from './types';
import { hasMonth, monthsOfYear } from './types';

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
export {
  RUMI,
  RUMI_LAST_JULIAN_YEAR,
  RUMI_MIN_YEAR,
  RUMI_REFORM_YEAR,
  rumiToJdn,
  jdnToRumi,
  isRumiLeapYear,
  rumiMonthsOfYear,
} from './rumi';
export type { CalendarDate, CalendarSystem } from './types';
export { hasMonth, isSupportedYear, isValidDate, monthsOfYear } from './types';

/**
 * 暦の ID から暦の換算を引く。
 *
 * 【なぜ】T4-00〜T4-01 では、換算の無い暦（ルーミー暦）を型（`ImplementedCalendarId`）で分けていた。
 * T4-02 ですべての暦を実装したので、その型をまとめ、`CalendarId` をそのまま受ける（設計書 §5.1 の T4-00 の補足）。
 *
 * @param id - 暦の ID
 * @returns その暦の CalendarSystem
 */
export function getCalendar(id: CalendarId): CalendarSystem {
  // 【TS】CalendarId を足したのに分岐を書き忘れると、assertNever でコンパイルエラーになる。
  switch (id) {
    case 'gregorian':
      return GREGORIAN;
    case 'hijri':
      return HIJRI;
    case 'julian':
      return JULIAN;
    case 'solar-hijri':
      return SOLAR_HIJRI;
    case 'rumi':
      return RUMI;
    default:
      return assertNever(id, 'CalendarId');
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
  // 【なぜ】年の最初と最後の月は、番号の 1 と 12 とは限らない（ルーミー暦は 1332 年までマルト月〔3 月〕に
  //   始まり、シュバト月〔2 月〕に終わる。1333 年はカーヌーン・エヴェル月〔12 月〕に終わる）。
  const months = monthsOfYear(cal, year);
  return monthSpan(cal, year, months[0] ?? 1, months[months.length - 1] ?? cal.monthsPerYear);
}

/**
 * ある月の初日から末日までの幅。
 *
 * @param cal - 暦
 * @param year - 年
 * @param month - 月（その年にある月。無い月は換算が RangeError を投げる。先に `hasMonth` で確かめる）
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
  const y = yearWithMonth(cal, d.year + years, d.month, years);
  return cal.toJdn(y, d.month, Math.min(d.day, cal.monthLength(y, d.month)));
}

/**
 * その月がある年を、指定の年から `direction` の向きに探す。指定の年にあればその年。
 *
 * 【なぜ】ルーミー暦の 1333 年には 1・2 月が無い（D-70）。「頃」の幅で年をずらした先がその月に当たったら、
 * さらに 1 年外側（過去へずらすときは前年、未来へずらすときは翌年）の同じ月にする。幅が狭まらない向きに
 * 寄せるので、「前後 n 年」を必ず含む。月の欠けた年は続かないので、ループは高々 1 回で終わる。
 *
 * @param cal - 暦
 * @param year - 年（整数）
 * @param month - 月
 * @param direction - ずらす向き（負なら過去へ、0 以上なら未来へ）
 * @returns その月がある年
 *
 * @example
 * ```ts
 * yearWithMonth(RUMI, 1333, 2, -5); // 1332
 * yearWithMonth(RUMI, 1333, 2, 5); // 1334
 * ```
 */
export function yearWithMonth(
  cal: CalendarSystem,
  year: number,
  month: number,
  direction: number,
): number {
  const step = direction < 0 ? -1 : 1;
  let y = year;
  // 【なぜ】念のため回数に上限を置く（暦の定義の誤りで無限に回らないように）。
  for (let i = 0; i < 12 && !hasMonth(cal, y, month); i++) y += step;
  return y;
}
