/**
 * 太陽ヒジュラ暦（イラン暦。FR-TM-08、設計書 §5.1、D-69）。
 *
 * 1 年は春分の頃のノウルーズ（ファルヴァルディーン月 1 日）に始まる。1〜6 月は 31 日、7〜11 月は 30 日、
 * 12 月（エスファンド月）は平年 29 日・閏年 30 日。年の数え方は、ヒジュラ（622 年）を紀元にする。
 *
 * 算法: Borkowski, K. M. (1996). "The Persian calendar for 3000 years".
 * *Earth, Moon, and Planets* 74, 223–230。33 年周期を基本に、閏年の周期が切り替わる年（breaks）の
 * 表で天文暦に合わせる方法。広く使われる jalaali（jalaali-js、MIT）と同じ算法を、依存を足さずに
 * 書き直した。計算量は、表の長さを B（20）として、どの換算も O(B)。B は定数なので実質 O(1)。
 *
 * 【歴史の事情】
 * - 公式の暦（1304 年 ＝ 1925 年に採用）は、テヘランの子午線（東経 52.5 度）で春分が正午より前なら
 *   その日、後ならその翌日を新年とする天文暦。算術の暦は、春分が正午に近い年に 1 日食い違うことがある。
 *   この実装の新年の日は、convertdate の天文暦の計算（Meeus の算法）と 1277〜1502 年（西暦 1898〜2124 年）の
 *   すべての年で一致し、公式の暦の新年の対応表（1354〜1419 年）とも一致する（テストで確かめる）。
 *   1〜1700 年の中で食い違うのは 5、166、1243、1255、1259、1267、1271、1276、1503、1602 年の 10 年（1 日）。
 * - 採用より前（1304 年より前）の日付も、計算上の暦として読む（グレゴリオ暦をさかのぼって当てるのと同じ）。
 *   それより前の時代の太陽暦（ジャラーリー暦など）は月の長さが違うので、この暦では読めない。
 * - アフガニスタンも同じ構造の暦を使い、月名に黄道十二宮の名（ハマル月など）を使う（months.ts）。
 * - 換算できる年は、表の範囲の −61〜3177 年。外の年は RangeError（解析では解析できない日付になる）。
 */
import type { CalendarId, DayNumber } from '../../model';
import { gregorianToJdn, jdnToGregorian } from './gregorian';
import type { CalendarDate, CalendarSystem } from './types';
import { assertIntegerJdn, assertIntegerYear, floorDiv, mod } from './types';

/**
 * 閏年の周期が切り替わる年の表（Borkowski 1996）。隣り合う年の差が、その区間の周期の長さの和になる。
 * 表の最初の年から、最後の年の前年までが換算できる範囲。
 */
const BREAKS = [
  -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394,
  2456, 3178,
] as const;

/** 換算できる最初の年。 */
export const SOLAR_HIJRI_MIN_YEAR = -61;
/** 換算できる最後の年。 */
export const SOLAR_HIJRI_MAX_YEAR = 3177;

/** 1 年の情報（Borkowski の `jalCal` の結果）。 */
interface YearInfo {
  /** 33 年周期の中で、直前の閏年から何年目か（0 なら閏年、1 なら閏年の翌年…）。 */
  readonly leap: number;
  /** この年の新年が属するグレゴリオ暦の年（年 ＋ 621）。 */
  readonly gregorianYear: number;
  /** 新年（ファルヴァルディーン月 1 日）が、グレゴリオ暦の 3 月の何日か。 */
  readonly marchDay: number;
}

/**
 * 年が換算できる範囲にあるかを確かめる。
 *
 * @param year - 太陽ヒジュラ暦の年（整数）
 * @throws RangeError 範囲の外のとき
 */
function assertSupportedYear(year: number): void {
  assertIntegerYear(year, '太陽ヒジュラ暦');
  if (year < SOLAR_HIJRI_MIN_YEAR || year > SOLAR_HIJRI_MAX_YEAR) {
    throw new RangeError(
      `太陽ヒジュラ暦の年は ${String(SOLAR_HIJRI_MIN_YEAR)}〜${String(SOLAR_HIJRI_MAX_YEAR)} で換算できます: ${String(year)}`,
    );
  }
}

/**
 * Borkowski の `jalCal`: その年が閏年の周期のどこにあるかと、新年の日を求める。
 *
 * 手順:
 * 1. 表をたどり、その年より前の区間ごとに閏年の数を足す（33 年に 8 回、端数の年は 4 年に 1 回）。
 * 2. その年の区間の中の閏年の数を足す。
 * 3. グレゴリオ暦の閏年の数との差から、新年が 3 月の何日かを求める。
 * 4. 33 年周期の中の位置から、直前の閏年から何年目かを求める。
 *
 * 【なぜ】元の算法は 0 方向の除算（JavaScript の `~~(a / b)`）で書かれている。この範囲では
 * 割られる数がすべて 0 以上なので、floorDiv と mod で同じ結果になる。例外は手順 4 の −1 だけで、
 * そこは個別に扱う。
 *
 * @param year - 太陽ヒジュラ暦の年（範囲の中の整数）
 * @returns その年の情報
 */
function yearInfo(year: number): YearInfo {
  assertSupportedYear(year);
  const gregorianYear = year + 621;
  let leapJ = -14;
  let jp: number = BREAKS[0];
  let jump = 0;
  // 手順 1: その年を含む区間まで、表をたどる。
  for (let i = 1; i < BREAKS.length; i++) {
    const jm = BREAKS[i] ?? jp;
    jump = jm - jp;
    if (year < jm) break;
    leapJ += floorDiv(jump, 33) * 8 + floorDiv(mod(jump, 33), 4);
    jp = jm;
  }
  // 手順 2: 区間の中の閏年。
  let n = year - jp;
  leapJ += floorDiv(n, 33) * 8 + floorDiv(mod(n, 33) + 3, 4);
  if (mod(jump, 33) === 4 && jump - n === 4) leapJ += 1;
  // 手順 3: グレゴリオ暦の閏年の数（同じ起点から）との差が、新年の日のずれになる。
  const leapG =
    floorDiv(gregorianYear, 4) - floorDiv((floorDiv(gregorianYear, 100) + 1) * 3, 4) - 150;
  const marchDay = 20 + leapJ - leapG;
  // 手順 4: 33 年周期の中の位置。区間の終わり近くは次の区間の周期で数える。
  if (jump - n < 6) n = n - jump + floorDiv(jump + 4, 33) * 33;
  const r = mod(n + 1, 33) - 1;
  // 【なぜ】元の算法では r が −1 のとき、0 方向の剰余が −1 を返し、それを 4 に読み替える。
  const leap = r === -1 ? 4 : mod(r, 4);
  return { leap, gregorianYear, marchDay };
}

/**
 * 閏年か（12 月が 30 日の年）。
 *
 * @param year - 太陽ヒジュラ暦の年（整数。−61〜3177）
 * @returns 閏年なら true
 * @throws RangeError 年が整数でないか、範囲の外のとき
 *
 * @example
 * ```ts
 * isSolarHijriLeapYear(1403); // true
 * isSolarHijriLeapYear(1404); // false
 * ```
 */
export function isSolarHijriLeapYear(year: number): boolean {
  return yearInfo(year).leap === 0;
}

/**
 * その月の日数。
 *
 * @param year - 年（整数。−61〜3177。外なら RangeError）
 * @param month - 月（1〜12。外なら RangeError）
 * @returns 29〜31
 */
export function solarHijriMonthLength(year: number, month: number): number {
  assertSupportedYear(year);
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError(`太陽ヒジュラ暦の月は 1〜12 です: ${String(month)}`);
  }
  if (month <= 6) return 31;
  if (month <= 11) return 30;
  return isSolarHijriLeapYear(year) ? 30 : 29;
}

/**
 * 太陽ヒジュラ暦の日付 → JDN。
 *
 * 新年の JDN に、月の初めまでの日数（1〜6 月は 31 日ずつ、7 月からは 30 日ずつ）と日を足す。
 *
 * @param year - 年（−61〜3177）
 * @param month - 月（1〜12。1 がファルヴァルディーン月）
 * @param day - 日
 * @returns JDN
 * @throws RangeError 年が整数でないか、範囲の外のとき
 *
 * @example
 * ```ts
 * solarHijriToJdn(1304, 1, 1); // 2424231（1925 年 3 月 21 日）
 * ```
 */
export function solarHijriToJdn(year: number, month: number, day: number): DayNumber {
  const newYear = newYearJdn(year);
  const beforeMonth = month <= 7 ? (month - 1) * 31 : (month - 1) * 30 + 6;
  return newYear + beforeMonth + day - 1;
}

/**
 * その年の新年（ファルヴァルディーン月 1 日）の JDN。
 *
 * @param year - 太陽ヒジュラ暦の年（範囲の中の整数）
 * @returns JDN
 */
function newYearJdn(year: number): DayNumber {
  const info = yearInfo(year);
  return gregorianToJdn(info.gregorianYear, 3, info.marchDay);
}

/**
 * JDN → 太陽ヒジュラ暦の日付。
 *
 * その日のグレゴリオ暦の年から太陽ヒジュラ暦の年を見積もり（年 ＝ 西暦の年 − 621）、その年の新年より
 * 前なら前年にする。年内の通し日から、1〜6 月（31 日ずつ、186 日）と 7 月以降（30 日ずつ）に分ける。
 *
 * 【なぜ】jalaali の `d2j` は、前年の後半を「見積もった年」の情報から逆算する。それだと換算できる
 * 最後の年（3177 年）の 1〜3 月（西暦の年では次の年）で、範囲の外の 3178 年を引いてしまう。
 * 前年の新年から数え直す形にして、範囲の端まで換算できるようにした。結果は同じ。
 *
 * @param jdn - JDN（整数）
 * @returns 暦の日付
 * @throws RangeError JDN が整数でないか、換算できる範囲の外のとき
 */
export function jdnToSolarHijri(jdn: DayNumber): CalendarDate {
  assertIntegerJdn(jdn);
  let year = jdnToGregorian(jdn).year - 621;
  if (year > SOLAR_HIJRI_MAX_YEAR || (year >= SOLAR_HIJRI_MIN_YEAR && jdn < newYearJdn(year))) {
    year -= 1;
  }
  let k = jdn - newYearJdn(year);
  const length = isSolarHijriLeapYear(year) ? 366 : 365;
  if (k < 0 || k >= length) {
    throw new RangeError(`太陽ヒジュラ暦で換算できる範囲の外の日です: JDN ${String(jdn)}`);
  }
  if (k < 186) return { year, month: 1 + floorDiv(k, 31), day: mod(k, 31) + 1 };
  k -= 186;
  return { year, month: 7 + floorDiv(k, 30), day: mod(k, 30) + 1 };
}

/** 太陽ヒジュラ暦の換算をまとめたもの。 */
export const SOLAR_HIJRI = {
  id: 'solar-hijri' satisfies CalendarId,
  monthsPerYear: 12,
  supportedYears: { min: SOLAR_HIJRI_MIN_YEAR, max: SOLAR_HIJRI_MAX_YEAR },
  isLeapYear: isSolarHijriLeapYear,
  monthLength: solarHijriMonthLength,
  toJdn: solarHijriToJdn,
  fromJdn: jdnToSolarHijri,
} as const satisfies CalendarSystem;
