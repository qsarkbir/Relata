/**
 * ルーミー暦の換算（T4-02、FR-TM-08、D-70）。
 *
 * 正解値は 2 つの出どころと照らし合わせる（設計書 R-46 (4)。片方だけに頼らない）。
 * - D-70 の定義を Python で書き下し、ユリウス暦・グレゴリオ暦の換算を convertdate に任せて作った、
 *   月ごとの初日と日数（fixtures/generate_calendar_golden_rumi.py）
 * - 文献でよく知られた日付の対応（憲法の公布、改暦の前後など。下の HISTORICAL）
 */
import { describe, expect, it } from 'vitest';
import { CALENDAR_IDS } from '../../model';
import golden from '../fixtures/calendar-golden-rumi.json';
import {
  RUMI,
  RUMI_MIN_YEAR,
  getCalendar,
  gregorianToJdn,
  hasMonth,
  isRumiLeapYear,
  isValidDate,
  jdnToRumi,
  julianToJdn,
  monthRange,
  rumiMonthsOfYear,
  rumiToJdn,
  shiftYears,
  yearRange,
  yearWithMonth,
} from './index';

type MonthRow = readonly [number, number, number, number];

/**
 * JSON の行を検査して、[年, 月, 日数, 初日の JDN] の配列にする（形が違えばテストを落とす）。
 *
 * @param rows - JSON の行
 * @returns MonthRow の配列
 */
function toRows(rows: readonly (readonly number[])[]): MonthRow[] {
  return rows.map((r) => {
    const [a, b, c, d] = r;
    if (r.length !== 4 || a === undefined || b === undefined || c === undefined || d === undefined)
      throw new Error(`正解値の行の形が違います: ${r.join(',')}`);
    return [a, b, c, d];
  });
}

const MONTHS = toRows(golden.months);

/**
 * ルーミー暦とグレゴリオ暦の日付の対応。
 * [ルーミー暦の年, 月, 日, グレゴリオ暦の年, 月, 日, 出来事と出どころ]
 *
 * 出どころは 2 種類ある（PR #68 のレビュー C-05）。
 * - 「史料の併記」: 法令や条約の本文が、ルーミー暦の日付とヒジュラ暦の日付を併記し、研究書がその西暦を
 *   挙げている対応。D-70 の定義とは別に伝わる値なので、定義の誤りを見つけられる。ただし、書誌（書名、頁）は
 *   記録しない（利用者の判断、2026-12-04）。
 * - 「D-70 から」: D-70（利用者が示した TBIAS の資料）の定義から導いた値。定義の誤りは見つけられない。
 */
// 【歴史の事情】オスマン朝の公文書は、ヒジュラ暦とルーミー暦を併記することが多い。
const HISTORICAL: readonly (readonly [number, number, number, number, number, number, string])[] = [
  [1256, 3, 1, 1840, 3, 13, '1256 年の年初（ユリウス暦との差は 12 日）。D-70 から'],
  [
    1292,
    12,
    11,
    1876,
    12,
    23,
    '第 1 次立憲制の憲法（カーヌーン・エサースィー）の公布。史料の併記（7 Zilhicce 1293 / 11 Kânûn-ı Evvel 1292）',
  ],
  [1316, 3, 1, 1900, 3, 14, '1900 年（ユリウス暦だけの閏年）の後。差が 13 日になる。D-70 から'],
  [1324, 7, 10, 1908, 7, 23, '第 2 次立憲制の始まり（「テンムーズの 10 日」）。史料の併記'],
  [1332, 2, 15, 1917, 2, 28, '改暦の前の最後の日（D-70）'],
  [1333, 3, 1, 1917, 3, 1, '改暦の最初の日（D-70）'],
  [1334, 1, 1, 1918, 1, 1, '1 月始まりの最初の年の年初（D-70）'],
  [1334, 10, 30, 1918, 10, 30, 'ムドロス休戦協定。史料の併記（改暦の後なので月日は西暦と同じ）'],
];

describe('ルーミー暦の換算（FR-TM-08、D-70）', () => {
  it('FR-TM-08: CalendarId のすべての暦に換算がある（T4-02 で 5 つとも実装）', () => {
    expect(CALENDAR_IDS).toEqual(['gregorian', 'hijri', 'julian', 'solar-hijri', 'rumi']);
    for (const id of CALENDAR_IDS) expect(getCalendar(id).id).toBe(id);
  });

  it('FR-TM-08: 1255〜1345 年の月ごとの初日と日数が、convertdate から作った正解値と一致する', () => {
    expect(MONTHS.length).toBeGreaterThan(1000);
    for (const [year, month, length, first] of MONTHS) {
      expect(rumiToJdn(year, month, 1)).toBe(first);
      expect(RUMI.monthLength(year, month)).toBe(length);
      expect(jdnToRumi(first)).toEqual({ year, month, day: 1 });
      const last = first + length - 1;
      expect(rumiToJdn(year, month, length)).toBe(last);
      expect(jdnToRumi(last)).toEqual({ year, month, day: length });
    }
  });

  it('FR-TM-08: 正解値の月の並びが、年ごとの月の並び（monthsOfYear）と一致する', () => {
    const byYear = new Map<number, number[]>();
    for (const [year, month] of MONTHS) byYear.set(year, [...(byYear.get(year) ?? []), month]);
    for (const [year, months] of byYear) expect(rumiMonthsOfYear(year)).toEqual(months);
  });

  it('FR-TM-08: 文献でよく知られた日付の対応と一致する', () => {
    for (const [ry, rm, rd, gy, gm, gd, event] of HISTORICAL) {
      const jdn = gregorianToJdn(gy, gm, gd);
      expect(rumiToJdn(ry, rm, rd), event).toBe(jdn);
      expect(jdnToRumi(jdn), event).toEqual({ year: ry, month: rm, day: rd });
    }
  });

  it('FR-TM-08: 1332 年までは、ユリウス暦の年 ＝ 年 ＋ 584（1・2 月は ＋ 585）', () => {
    expect(rumiToJdn(1300, 3, 1)).toBe(julianToJdn(1884, 3, 1));
    expect(rumiToJdn(1300, 12, 31)).toBe(julianToJdn(1884, 12, 31));
    expect(rumiToJdn(1300, 1, 1)).toBe(julianToJdn(1885, 1, 1));
    expect(rumiToJdn(1300, 2, 28)).toBe(julianToJdn(1885, 2, 28));
  });

  it('FR-TM-08: 1917 年の改暦で、1332 年シュバト月 15 日の翌日が 1333 年マルト月 1 日', () => {
    expect(rumiToJdn(1333, 3, 1) - rumiToJdn(1332, 2, 15)).toBe(1);
    expect(RUMI.monthLength(1332, 2)).toBe(15);
    expect(isValidDate(RUMI, 1332, 2, 15)).toBe(true);
    expect(isValidDate(RUMI, 1332, 2, 16)).toBe(false);
  });

  it('FR-TM-08: 1333 年はマルト月〜カーヌーン・エヴェル月の 10 か月で、1・2 月は無い', () => {
    expect(rumiMonthsOfYear(1333)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(hasMonth(RUMI, 1333, 1)).toBe(false);
    expect(hasMonth(RUMI, 1333, 2)).toBe(false);
    expect(isValidDate(RUMI, 1333, 1, 1)).toBe(false);
    expect(() => rumiToJdn(1333, 1, 1)).toThrow(RangeError);
    expect(() => RUMI.monthLength(1333, 2)).toThrow(RangeError);
    expect(yearRange(RUMI, 1333)).toEqual({
      earliest: gregorianToJdn(1917, 3, 1),
      latest: gregorianToJdn(1917, 12, 31),
    });
  });

  it('FR-TM-08: 年の幅は、1332 年まではマルト月〜シュバト月、1334 年からは 1〜12 月', () => {
    expect(yearRange(RUMI, 1300)).toEqual({
      earliest: julianToJdn(1884, 3, 1),
      latest: julianToJdn(1885, 2, 28),
    });
    expect(yearRange(RUMI, 1332)).toEqual({
      earliest: julianToJdn(1916, 3, 1),
      latest: julianToJdn(1917, 2, 15),
    });
    expect(yearRange(RUMI, 1340)).toEqual({
      earliest: gregorianToJdn(1924, 1, 1),
      latest: gregorianToJdn(1924, 12, 31),
    });
    // 年の切れ目に、欠けた日も重なった日も無い
    for (let y = RUMI_MIN_YEAR; y < 1400; y++) {
      expect(yearRange(RUMI, y + 1).earliest - yearRange(RUMI, y).latest).toBe(1);
    }
  });

  it('FR-TM-08: 閏年は、シュバト月が 29 日まである年', () => {
    expect(isRumiLeapYear(1315)).toBe(true); // シュバト月 ＝ ユリウス暦 1900 年 2 月
    expect(isRumiLeapYear(1316)).toBe(false);
    expect(isRumiLeapYear(1331)).toBe(true); // 1916 年 2 月
    expect(isRumiLeapYear(1332)).toBe(false); // シュバト月は 15 日まで
    expect(isRumiLeapYear(1333)).toBe(false); // シュバト月が無い
    expect(isRumiLeapYear(1336)).toBe(true); // グレゴリオ暦 1920 年
    expect(isRumiLeapYear(1416)).toBe(true); // 2000 年
    expect(isRumiLeapYear(1316 + 200)).toBe(false); // 2100 年（グレゴリオ暦では平年）
    for (let y = RUMI_MIN_YEAR; y < 1400; y++) {
      if (y === 1332 || y === 1333) continue;
      expect(RUMI.monthLength(y, 2), String(y)).toBe(isRumiLeapYear(y) ? 29 : 28);
    }
  });

  it('FR-TM-08: JDN → ルーミー暦 → JDN が、1255〜1400 年のすべての日で元に戻る', () => {
    const start = yearRange(RUMI, RUMI_MIN_YEAR).earliest;
    const end = yearRange(RUMI, 1400).latest;
    for (let jdn = start; jdn <= end; jdn++) {
      const d = jdnToRumi(jdn);
      expect(isValidDate(RUMI, d.year, d.month, d.day)).toBe(true);
      expect(rumiToJdn(d.year, d.month, d.day)).toBe(jdn);
    }
  });

  it('FR-TM-08: 扱う範囲は 1255 年から（それより前は解析で読まない）', () => {
    expect(RUMI.supportedYears.min).toBe(1255);
    expect(isValidDate(RUMI, 1254, 3, 1)).toBe(false);
    expect(isValidDate(RUMI, 1255, 3, 1)).toBe(true);
    expect(isValidDate(RUMI, 1500, 3, 1)).toBe(true);
  });

  it('FR-TM-08: 年・月・JDN が整数でないか、月が 1〜12 の外なら RangeError', () => {
    expect(() => rumiToJdn(1300.5, 3, 1)).toThrow(RangeError);
    expect(() => rumiToJdn(1300, 13, 1)).toThrow(RangeError);
    expect(() => RUMI.monthLength(1300, 0)).toThrow(RangeError);
    expect(() => isRumiLeapYear(Number.NaN)).toThrow(RangeError);
    expect(() => jdnToRumi(2400000.5)).toThrow(RangeError);
    expect(hasMonth(RUMI, 1300, 13)).toBe(false);
    expect(hasMonth(RUMI, 1300, 2.5)).toBe(false);
  });

  it('FR-TM-08: 年をずらした先に月が無ければ（1333 年の 1・2 月）、さらに外側の年の同じ月にする', () => {
    expect(yearWithMonth(RUMI, 1333, 2, -5)).toBe(1332);
    expect(yearWithMonth(RUMI, 1333, 2, 5)).toBe(1334);
    expect(yearWithMonth(RUMI, 1333, 3, 5)).toBe(1333);
    // 1328 年シュバト月 20 日の 5 年後は、1334 年シュバト月 20 日
    expect(jdnToRumi(shiftYears(RUMI, rumiToJdn(1328, 2, 20), 5))).toEqual({
      year: 1334,
      month: 2,
      day: 20,
    });
    // 1338 年シュバト月 20 日の 5 年前は、1332 年シュバト月の末日（15 日）に寄せる
    expect(jdnToRumi(shiftYears(RUMI, rumiToJdn(1338, 2, 20), -5))).toEqual({
      year: 1332,
      month: 2,
      day: 15,
    });
    expect(monthRange(RUMI, 1332, 2)).toEqual({
      earliest: julianToJdn(1917, 2, 1),
      latest: julianToJdn(1917, 2, 15),
    });
  });
});
