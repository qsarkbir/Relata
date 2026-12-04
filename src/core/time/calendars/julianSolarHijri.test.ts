/**
 * ユリウス暦と太陽ヒジュラ暦の換算（T4-01、FR-TM-07、FR-TM-08、D-68、D-69）。
 *
 * 正解値は 2 つの出どころと照らし合わせる（D-69。片方だけに頼らない）。
 * - convertdate（Python）で作った日ごとの行と新年の日（fixtures/generate_calendar_golden_t4.py）
 * - 公式の暦の新年の対応表（fixtures/solar-hijri-nowruz.json。出どころはファイルに書いた）
 */
import { describe, expect, it } from 'vitest';
import golden from '../fixtures/calendar-golden-t4.json';
import nowruzTable from '../fixtures/solar-hijri-nowruz.json';
import {
  JULIAN,
  SOLAR_HIJRI,
  SOLAR_HIJRI_MAX_YEAR,
  SOLAR_HIJRI_MIN_YEAR,
  getCalendar,
  gregorianToJdn,
  isValidDate,
  jdnToGregorian,
  jdnToJulian,
  jdnToSolarHijri,
  julianToJdn,
  shiftYears,
  solarHijriToJdn,
  yearRange,
} from './index';

type Row = readonly [number, number, number, number];

/**
 * JSON の行の配列を検査して、[JDN, 年, 月, 日] の配列にする（形が違えばテストを落とす）。
 *
 * @param rows - JSON の行
 * @returns Row の配列
 */
function toRows(rows: readonly (readonly number[])[]): Row[] {
  return rows.map((r) => {
    const [a, b, c, d] = r;
    if (r.length !== 4 || a === undefined || b === undefined || c === undefined || d === undefined)
      throw new Error(`正解値の行の形が違います: ${r.join(',')}`);
    return [a, b, c, d];
  });
}

/**
 * 1 日ずつ進めて、往復が一致し、日付が途切れないことを確かめる。
 *
 * @param cal - 暦
 * @param start - 最初の JDN
 * @param end - 最後の JDN
 */
function expectContinuous(cal: typeof JULIAN | typeof SOLAR_HIJRI, start: number, end: number) {
  let prev = cal.fromJdn(start - 1);
  for (let jdn = start; jdn <= end; jdn++) {
    const d = cal.fromJdn(jdn);
    const at = `jdn=${String(jdn)}`;
    expect(isValidDate(cal, d.year, d.month, d.day), at).toBe(true);
    expect(cal.toJdn(d.year, d.month, d.day), at).toBe(jdn);
    const next =
      prev.day < cal.monthLength(prev.year, prev.month)
        ? { year: prev.year, month: prev.month, day: prev.day + 1 }
        : prev.month < 12
          ? { year: prev.year, month: prev.month + 1, day: 1 }
          : { year: prev.year + 1, month: 1, day: 1 };
    expect(d, at).toEqual(next);
    prev = d;
  }
}

describe('ユリウス暦の換算', () => {
  const rows = toRows(golden.julian);

  it('FR-TM-07: 正解値（convertdate）のすべてで、暦の日付 → JDN と JDN → 暦の日付が一致する', () => {
    expect(rows.length).toBeGreaterThan(4000);
    for (const [jdn, y, m, d] of rows) {
      expect(julianToJdn(y, m, d), `y=${String(y)}, m=${String(m)}, d=${String(d)}`).toBe(jdn);
      expect(jdnToJulian(jdn), `jdn=${String(jdn)}`).toEqual({ year: y, month: m, day: d });
    }
  });

  it('FR-TM-07: 1582 年 10 月 4 日（ユリウス暦）の翌日が、グレゴリオ暦の 10 月 15 日', () => {
    expect(julianToJdn(1582, 10, 4) + 1).toBe(gregorianToJdn(1582, 10, 15));
    expect(julianToJdn(1, 1, 1)).toBe(1721424);
    // 1700 年はユリウス暦では閏年なので、2 月 29 日がある（グレゴリオ暦では無い）
    expect(isValidDate(JULIAN, 1700, 2, 29)).toBe(true);
    expect(jdnToGregorian(julianToJdn(1700, 2, 29))).toEqual({ year: 1700, month: 3, day: 11 });
  });

  it('FR-TM-07: 閏年は 4 で割れる年だけ（100 年の例外が無い。0 年 ＝ 紀元前 1 年も閏年）', () => {
    const leap = new Set(golden.julianLeapYears);
    for (let y = -50; y <= 100; y++)
      expect(JULIAN.isLeapYear(y), `y=${String(y)}`).toBe(leap.has(y));
    expect(JULIAN.isLeapYear(1900)).toBe(true);
    expect(JULIAN.monthLength(1900, 2)).toBe(29);
    expect(JULIAN.monthLength(1901, 2)).toBe(28);
    expect(() => JULIAN.monthLength(1900, 13)).toThrow(RangeError);
    expect(() => JULIAN.isLeapYear(1640.5)).toThrow(RangeError);
    expect(() => jdnToJulian(2451545.5)).toThrow(RangeError);
  });

  it('FR-TM-07: 紀元前 2 年から紀元 2 年まで、1 日ずつ往復が一致し、日付が途切れない', () => {
    expectContinuous(JULIAN, julianToJdn(-1, 1, 1), julianToJdn(2, 12, 31));
  });
});

describe('太陽ヒジュラ暦の換算', () => {
  const rows = toRows(golden.solarHijri);

  it('FR-TM-08: 正解値（convertdate の天文暦）のすべてで、暦の日付 → JDN と JDN → 暦の日付が一致する', () => {
    expect(rows.length).toBeGreaterThan(2500);
    for (const [jdn, y, m, d] of rows) {
      expect(solarHijriToJdn(y, m, d), `y=${String(y)}, m=${String(m)}, d=${String(d)}`).toBe(jdn);
      expect(jdnToSolarHijri(jdn), `jdn=${String(jdn)}`).toEqual({ year: y, month: m, day: d });
    }
  });

  it('FR-TM-08: 新年の日が、公式の暦の対応表（1354〜1419 年）とすべて一致する', () => {
    expect(nowruzTable.rows.length).toBe(66);
    for (const row of nowruzTable.rows) {
      const [year, gy, gm, gd, leap] = row;
      if (
        typeof year !== 'number' ||
        typeof gy !== 'number' ||
        typeof gm !== 'number' ||
        typeof gd !== 'number' ||
        typeof leap !== 'boolean'
      ) {
        throw new Error(`対応表の行の形が違います: ${row.join(',')}`);
      }
      const at = `year=${String(year)}`;
      expect(solarHijriToJdn(year, 1, 1), at).toBe(gregorianToJdn(gy, gm, gd));
      expect(SOLAR_HIJRI.isLeapYear(year), at).toBe(leap);
    }
  });

  it('FR-TM-08: 新年の日が convertdate の天文暦と 1277〜1502 年で一致し、食い違う年は決まった 10 年だけ', () => {
    // 【歴史の事情】算術の暦（Borkowski）と天文暦は、春分が正午に近い年に 1 日食い違う。
    //   公式の暦の採用（1304 年）から 1502 年までは一致する。食い違う年が増減したら算法の誤りを疑う。
    const differs = [5, 166, 1243, 1255, 1259, 1267, 1271, 1276, 1503, 1602];
    const found: number[] = [];
    expect(golden.solarHijriNowruz.length).toBe(1700);
    for (const [year = 0, jdn] of golden.solarHijriNowruz) {
      const diff = solarHijriToJdn(year, 1, 1) - (jdn ?? 0);
      if (diff !== 0) {
        found.push(year);
        expect(Math.abs(diff), `year=${String(year)}`).toBe(1);
      }
    }
    expect(found).toEqual(differs);
  });

  it('FR-TM-08: 1304 年 1 月 1 日 ＝ 1925 年 3 月 21 日、6 月は 31 日・7 月は 30 日', () => {
    expect(jdnToGregorian(solarHijriToJdn(1304, 1, 1))).toEqual({ year: 1925, month: 3, day: 21 });
    expect(SOLAR_HIJRI.monthLength(1403, 6)).toBe(31);
    expect(SOLAR_HIJRI.monthLength(1403, 7)).toBe(30);
    expect(SOLAR_HIJRI.monthLength(1403, 12)).toBe(30);
    expect(SOLAR_HIJRI.monthLength(1404, 12)).toBe(29);
    expect(() => SOLAR_HIJRI.monthLength(1404, 13)).toThrow(RangeError);
    expect(isValidDate(SOLAR_HIJRI, 1404, 12, 30)).toBe(false);
  });

  it('FR-TM-08: 1402〜1404 年と、換算できる最初と最後の年で、1 日ずつ往復が一致し、日付が途切れない', () => {
    expectContinuous(SOLAR_HIJRI, solarHijriToJdn(1402, 1, 1), solarHijriToJdn(1404, 12, 29));
    expectContinuous(
      SOLAR_HIJRI,
      solarHijriToJdn(SOLAR_HIJRI_MIN_YEAR, 1, 2),
      solarHijriToJdn(SOLAR_HIJRI_MIN_YEAR + 1, 12, 1),
    );
    const lastDay = SOLAR_HIJRI.monthLength(SOLAR_HIJRI_MAX_YEAR, 12);
    expectContinuous(
      SOLAR_HIJRI,
      solarHijriToJdn(SOLAR_HIJRI_MAX_YEAR - 1, 1, 1),
      solarHijriToJdn(SOLAR_HIJRI_MAX_YEAR, 12, lastDay),
    );
  });

  it('FR-TM-08: 換算できる範囲（−61〜3177 年）の外は RangeError、isValidDate は false', () => {
    expect(() => solarHijriToJdn(SOLAR_HIJRI_MAX_YEAR + 1, 1, 1)).toThrow(RangeError);
    expect(() => SOLAR_HIJRI.isLeapYear(SOLAR_HIJRI_MIN_YEAR - 1)).toThrow(RangeError);
    const after = solarHijriToJdn(SOLAR_HIJRI_MAX_YEAR, 12, 1) + 40;
    expect(() => jdnToSolarHijri(after)).toThrow(RangeError);
    expect(() => jdnToSolarHijri(solarHijriToJdn(SOLAR_HIJRI_MIN_YEAR, 1, 1) - 1)).toThrow(
      RangeError,
    );
    expect(isValidDate(SOLAR_HIJRI, SOLAR_HIJRI_MAX_YEAR + 1, 1, 1)).toBe(false);
    expect(() => SOLAR_HIJRI.isLeapYear(NaN)).toThrow(RangeError);
  });
});

describe('暦の補助（ユリウス暦、太陽ヒジュラ暦）', () => {
  it('FR-TM-07 / FR-TM-08: getCalendar は ID から暦を返し、年・月の幅とずらしが使える', () => {
    expect(getCalendar('julian')).toBe(JULIAN);
    expect(getCalendar('solar-hijri')).toBe(SOLAR_HIJRI);
    expect(yearRange(SOLAR_HIJRI, 1403)).toEqual({
      earliest: solarHijriToJdn(1403, 1, 1),
      latest: solarHijriToJdn(1403, 12, 30),
    });
    // 閏日は月末に寄せる
    expect(shiftYears(SOLAR_HIJRI, solarHijriToJdn(1403, 12, 30), 1)).toBe(
      solarHijriToJdn(1404, 12, 29),
    );
    expect(shiftYears(JULIAN, julianToJdn(1700, 2, 29), 1)).toBe(julianToJdn(1701, 2, 28));
  });
});
