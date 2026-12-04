/**
 * 暦の共通の型（設計書 §5.1、D-29）。
 *
 * 暦ごとに「暦の日付 → JDN」「JDN → 暦の日付」を持ち、解析（parse.ts）は暦の違いを
 * この型の裏に隠して扱う。フェーズ 4 でユリウス暦などを足すときも、この型を実装するだけでよい。
 */
import type { CalendarId, DayNumber } from '../../model';

/**
 * 暦の日付。年は天文学的な数え方（紀元前 1 年 ＝ 0 年、紀元前 2 年 ＝ -1 年）。
 */
// 【TS】`readonly` の項目は、作ったあとで書き換えられない。日付を値として安全に受け渡すため。
export interface CalendarDate {
  readonly year: number;
  /** 1 から始まる月 */
  readonly month: number;
  /** 1 から始まる日 */
  readonly day: number;
}

/**
 * 1 つの暦の換算の関数をまとめたもの。すべて副作用のない純粋関数。
 */
export interface CalendarSystem {
  readonly id: CalendarId;
  /**
   * 月の番号の上限（グレゴリオ暦もヒジュラ暦も 12）。その年の月数とは限らない
   * （ルーミー暦の 1333 年は 10 か月。`monthsOfYear` を見る）。
   */
  readonly monthsPerYear: number;
  /**
   * 換算できる年の範囲（両端を含む）。無ければ、どの整数の年も換算できる。
   *
   * 【なぜ】太陽ヒジュラ暦（Borkowski の算法）は、閏年の表がある −61〜3177 年だけを換算できる。
   * 解析（parse.ts）は、範囲の外の年を例外ではなく解析できない日付にするため、先にこれを見る。
   */
  // 【TS】`?` は省略できる項目。グレゴリオ暦などは書かずに済む。
  readonly supportedYears?: { readonly min: number; readonly max: number };
  /**
   * その年の月の並び（年の最初の月から順）。無ければ 1〜monthsPerYear の順。
   *
   * 【なぜ】ルーミー暦は月をユリウス暦と同じ番号で呼び、1332 年まではマルト月（3 月）に始まる。
   * 1333 年は 1・2 月が無い（1917 年の改暦。D-70）。年の幅（`yearRange`）と、月が実在するか
   * （`hasMonth`）を、番号の順ではなくこの並びで決める。
   */
  // 【TS】`名前?(引数): 型` は省略できるメソッド。呼ぶ前に `cal.monthsOfYear !== undefined` を確かめる。
  monthsOfYear?(year: number): readonly number[];
  /** 閏年か。年が整数でなければ RangeError。 */
  isLeapYear(year: number): boolean;
  /** その月の日数。年が整数でないか、月が 1〜monthsPerYear の外か、その年に無い月（`hasMonth` が false）なら RangeError。 */
  monthLength(year: number, month: number): number;
  /**
   * 暦の日付 → JDN。日が月の長さに収まるかは検査しない（isValidDate を使う）。
   * その年に無い月（`hasMonth` が false）は RangeError（別の日付に化けさせないため）。
   */
  toJdn(year: number, month: number, day: number): DayNumber;
  /** JDN → 暦の日付。JDN が整数でなければ RangeError。 */
  fromJdn(jdn: DayNumber): CalendarDate;
}

/**
 * 年が整数であることを確かめる。整数でなければ RangeError を投げる。
 *
 * @param year - 年
 * @param calendar - 暦の名前（誤りの文に入れる）
 * @throws RangeError 年が整数でない（NaN、Infinity、小数）とき
 */
// 【なぜ】閏年の式は剰余で書いているので、NaN や小数を渡すと例外も出さずに false を返す。
//       「閏年でない」と区別がつかず、誤りが黙って先へ流れるため、入り口で止める。
export function assertIntegerYear(year: number, calendar: string): void {
  if (!Number.isInteger(year)) {
    throw new RangeError(`${calendar}の年は整数です: ${String(year)}`);
  }
}

/**
 * JDN が整数であることを確かめる。整数でなければ RangeError を投げる。
 *
 * @param jdn - ユリウス通日
 * @throws RangeError JDN が整数でない（NaN、Infinity、小数）とき
 */
// 【なぜ】内部の日付は JDN の整数で持つ（設計書 §5.1）。小数（天文学の「正午からの日の端数」など）を
//       渡すと、日が小数になり、そこから戻した JDN もずれる。誤りを黙って先へ流さないため止める。
export function assertIntegerJdn(jdn: DayNumber): void {
  if (!Number.isInteger(jdn)) {
    throw new RangeError(`JDN は整数です: ${String(jdn)}`);
  }
}

/**
 * 日付が実在するかを判定する。
 *
 * @param cal - 暦
 * @param year - 年（天文学的な数え方）
 * @param month - 月
 * @param day - 日
 * @returns 年が整数で、月が 1〜12、日が 1〜その月の日数なら true
 */
export function isValidDate(
  cal: CalendarSystem,
  year: number,
  month: number,
  day: number,
): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (!isSupportedYear(cal, year)) return false;
  if (!hasMonth(cal, year, month)) return false;
  return day >= 1 && day <= cal.monthLength(year, month);
}

/**
 * その年にその月があるかを判定する。
 *
 * @param cal - 暦
 * @param year - 年（整数）
 * @param month - 月
 * @returns 月が 1〜monthsPerYear の整数で、その年の月の並び（`monthsOfYear`）にあれば true
 *
 * @example
 * ```ts
 * hasMonth(RUMI, 1333, 1); // false（1917 年の改暦で、1333 年に 1・2 月は無い）
 * hasMonth(GREGORIAN, 1650, 2); // true
 * ```
 */
export function hasMonth(cal: CalendarSystem, year: number, month: number): boolean {
  if (!Number.isInteger(month) || month < 1 || month > cal.monthsPerYear) return false;
  return cal.monthsOfYear === undefined || cal.monthsOfYear(year).includes(month);
}

/**
 * その年の月の並び（年の最初の月から順）。
 *
 * @param cal - 暦
 * @param year - 年（整数）
 * @returns `monthsOfYear` があればその結果、無ければ 1〜monthsPerYear
 */
export function monthsOfYear(cal: CalendarSystem, year: number): readonly number[] {
  if (cal.monthsOfYear !== undefined) return cal.monthsOfYear(year);
  return Array.from({ length: cal.monthsPerYear }, (_, i) => i + 1);
}

/**
 * 年が、その暦で換算できる範囲にあるかを判定する。
 *
 * @param cal - 暦
 * @param year - 年（天文学的な数え方）
 * @returns 範囲の指定が無いか、範囲の中なら true
 */
export function isSupportedYear(cal: CalendarSystem, year: number): boolean {
  const r = cal.supportedYears;
  return r === undefined || (year >= r.min && year <= r.max);
}

/**
 * 切り捨て除算（負の数でも -∞ 方向に丸める）。
 *
 * @param a - 割られる数
 * @param b - 割る数
 * @returns floor(a / b)
 *
 * 【なぜ】Reingold & Dershowitz の算法は floor（-∞ 方向）を前提にしている。JavaScript の
 * `Math.trunc` は 0 方向に丸め、`%` の余りは負の数で負になるので、紀元前（負の数）で 1 日ずれる。
 * `/` は小数を返すので、整数にするには floor が要る。
 */
export function floorDiv(a: number, b: number): number {
  return Math.floor(a / b);
}

/**
 * 常に 0 以上の剰余（`a - b * floor(a / b)`）。JavaScript の `%` は負の数で負になる。
 *
 * @param a - 割られる数
 * @param b - 割る数（正）
 * @returns 0 以上 b 未満の剰余
 */
export function mod(a: number, b: number): number {
  return a - b * Math.floor(a / b);
}
