/**
 * ユリウス暦と太陽ヒジュラ暦の日付の解析（T4-01、FR-TM-07、FR-TM-08、D-68、D-69）。
 *
 * 印（O.S.、SH など）、月名（ペルシアの月名、アフガニスタンの黄道十二宮の名）、列の暦、併記を確かめる。
 */
import { describe, expect, it } from 'vitest';
import {
  gregorianToJdn,
  hijriToJdn,
  julianToJdn,
  solarHijriToJdn,
  SOLAR_HIJRI_MAX_YEAR,
} from './calendars';
import { solarHijriMonthFromName } from './months';
import type { ParseDateOptions } from './parse';
import { parseDate } from './parse';

/**
 * 成功を確かめて、値を返す。
 *
 * @param text - 日付の文字列
 * @param options - 解析の選択肢
 * @returns 解析した値と警告
 */
function ok(text: string, options: ParseDateOptions = {}) {
  const r = parseDate(text, options);
  if (!r.ok) throw new Error(`「${text}」が失敗しました: ${r.reason.code} ${r.reason.text.key}`);
  return r;
}

/**
 * 失敗を確かめて、理由を返す。
 *
 * @param text - 日付の文字列
 * @param options - 解析の選択肢
 * @returns 失敗の理由
 */
function ng(text: string, options: ParseDateOptions = {}) {
  const r = parseDate(text, options);
  if (r.ok) throw new Error(`「${text}」が成功しました`);
  return r.reason;
}

const JULIAN_COLUMN: ParseDateOptions = { calendar: 'julian' };
const SH_COLUMN: ParseDateOptions = { calendar: 'solar-hijri' };

describe('ユリウス暦の解析（FR-TM-07）', () => {
  it('FR-TM-07: ユリウス暦の列では、印の無い日付をユリウス暦で読む（1700 年 2 月 29 日もある）', () => {
    const r = ok('1700-02-29', JULIAN_COLUMN);
    expect(r.value).toMatchObject({
      calendar: 'julian',
      earliest: julianToJdn(1700, 2, 29),
      latest: julianToJdn(1700, 2, 29),
    });
    // 年だけは、ユリウス暦の年の初日から末日まで
    expect(ok('1582', JULIAN_COLUMN).value).toMatchObject({
      earliest: julianToJdn(1582, 1, 1),
      latest: julianToJdn(1582, 12, 31),
    });
    // 西暦の列では、同じ日付は無い（グレゴリオ暦の 1700 年は平年）
    expect(ng('1700-02-29').code).toBe('invalid-day');
  });

  it('FR-TM-07: 印（O.S.、OS、Julian、ユリウス暦）があれば、西暦の列でもユリウス暦で読む', () => {
    const expected = { calendar: 'julian', earliest: julianToJdn(1700, 1, 1) };
    for (const text of [
      '1700 O.S.',
      '1700 OS',
      '1700 os.',
      'O.S. 1700',
      'Julian 1700',
      '1700 Julian',
      'ユリウス暦1700年',
      '1700年ユリウス暦',
      '1700年 ユリウス暦',
    ]) {
      expect(ok(text).value, text).toMatchObject(expected);
    }
    expect(ok('1582-10-04 O.S.').value.earliest).toBe(gregorianToJdn(1582, 10, 14));
  });

  it('FR-TM-07: ユリウス暦の列では、紀元の印（BC、CE、AD）もユリウス暦で読む（T4-01 の決定）', () => {
    // 紀元前 44 年 ＝ 天文学的な -43 年
    expect(ok('44 BC', JULIAN_COLUMN).value).toMatchObject({
      calendar: 'julian',
      earliest: julianToJdn(-43, 1, 1),
    });
    expect(ok('44-03-15 BC', JULIAN_COLUMN).value.earliest).toBe(julianToJdn(-43, 3, 15));
    expect(ok('AD 1640', JULIAN_COLUMN).value.calendar).toBe('julian');
    // 範囲の片方の BC は、もう片方にも及ぶ（グレゴリオ暦と同じ）
    expect(ok('44/40 BC', JULIAN_COLUMN).value).toMatchObject({
      earliest: julianToJdn(-43, 1, 1),
      latest: julianToJdn(-39, 12, 31),
    });
    // 西暦の列の BC・CE は、今までどおりグレゴリオ暦
    expect(ok('44 BC').value).toMatchObject({
      calendar: 'gregorian',
      earliest: gregorianToJdn(-43, 1, 1),
    });
  });

  it('FR-TM-07: ユリウス暦の列でも、ヒジュラ暦の印や月名はヒジュラ暦で読み、併記の印の無い側はユリウス暦', () => {
    expect(ok('Ramadan 1050', JULIAN_COLUMN).value.calendar).toBe('hijri');
    const r = ok('1050 AH / 1640', JULIAN_COLUMN);
    expect(r.value).toMatchObject({ calendar: 'hijri', earliest: hijriToJdn(1050, 1, 1) });
    expect(r.warnings.map((w) => w.code)).toEqual(['parallel-inferred']);
  });

  it('FR-TM-07: ユリウス暦の列の印の無い括弧の併記は、旧暦と新暦の併記として読み、ユリウス暦の値を採る', () => {
    const r = ok('1700-02-11 (1700-02-21)', JULIAN_COLUMN);
    expect(r.value).toMatchObject({ calendar: 'julian', earliest: julianToJdn(1700, 2, 11) });
    expect(r.warnings).toEqual([]);
  });

  it('FR-TM-07: 二重の年は「1649–50」「1649/1650」なら範囲、「1649/50」は決められず失敗する', () => {
    const range = { earliest: julianToJdn(1649, 1, 1), latest: julianToJdn(1650, 12, 31) };
    expect(ok('1649–50', JULIAN_COLUMN).value).toMatchObject(range);
    expect(ok('1649/1650', JULIAN_COLUMN).value).toMatchObject(range);
    expect(ng('1649/50', JULIAN_COLUMN).code).toBe('ambiguous-slash');
  });

  it('FR-TM-07: 旧暦（O.S.）と新暦の併記はユリウス暦の値を採る', () => {
    // 【歴史の事情】1700 年 2 月末（ユリウス暦）までは、両暦の差は 10 日（3 月から 11 日）。
    const r = ok('1700-02-11 O.S. (1700-02-21 CE)');
    expect(r.value).toMatchObject({ calendar: 'julian', earliest: julianToJdn(1700, 2, 11) });
    expect(r.warnings).toEqual([]);
  });
});

describe('太陽ヒジュラ暦の解析（FR-TM-08）', () => {
  it('FR-TM-08: 太陽ヒジュラ暦の列では、印の無い日付を太陽ヒジュラ暦で読む（日付に幅を足さない）', () => {
    expect(ok('1304', SH_COLUMN).value).toMatchObject({
      calendar: 'solar-hijri',
      earliest: solarHijriToJdn(1304, 1, 1),
      latest: solarHijriToJdn(1305, 1, 1) - 1,
    });
    // 【なぜ】ヒジュラ暦（太陰暦）の前後 2 日の幅は、新月の観測によるずれのため。太陽暦には足さない。
    expect(ok('1403-12-30', SH_COLUMN).value).toMatchObject({
      earliest: solarHijriToJdn(1403, 12, 30),
      latest: solarHijriToJdn(1403, 12, 30),
    });
    const day = ng('1404-12-30', SH_COLUMN);
    expect(day.code).toBe('invalid-day');
    // 理由に暦の名前と年月を入れる（暦の選び間違いに気づけるように）
    expect(day.text).toEqual({
      key: 'date.reason.noDay',
      params: {
        calendar: { key: 'date.calendarName.solarHijri' },
        year: '1404',
        month: '12',
        day: '30',
      },
    });
  });

  it('FR-TM-08: 印（SH、HS、AHS、ه‍.ش、هـ ش、太陽ヒジュラ暦）があれば、西暦の列でも太陽ヒジュラ暦で読む', () => {
    const expected = { calendar: 'solar-hijri', earliest: solarHijriToJdn(1304, 1, 1) };
    for (const text of [
      '1304 SH',
      '1304 S.H.',
      '1304 HS',
      '1304 AHS',
      '1304 A.H.S.',
      'SH 1304',
      '1304 ه‍.ش',
      '۱۳۰۴ ه‍.ش',
      '1304 هـ ش',
      '1304 هـ.ش',
      '太陽ヒジュラ暦1304年',
      '1304年 太陽ヒジュラ暦',
    ]) {
      expect(ok(text).value, text).toMatchObject(expected);
    }
    // ペルシア語の書き方（「ش」「هجری شمسی」。利用者の指示、2026-12-04）
    for (const text of ['۱۳۰۴ ش', '1304 ش', '۱۳۰۴ هجری شمسی', '1304 هجري شمسي', 'ش ۱۳۰۴']) {
      expect(ok(text).value, text).toMatchObject(expected);
    }
    // ヒジュラ暦の印（AH、هـ）とは取り違えない
    expect(ok('1304 AH').value.calendar).toBe('hijri');
    expect(ok('1304 هـ').value.calendar).toBe('hijri');
    // ヒジュラ暦の「ق」だけの印は、今までどおり読まない（D-29 の補足 (15)）
    expect(ng('1343 ق').code).toBe('unrecognized');
  });

  it('FR-TM-08: ペルシアの月名とアフガニスタンの黄道十二宮の名で、太陽ヒジュラ暦の日付として読む', () => {
    const day = { calendar: 'solar-hijri', earliest: solarHijriToJdn(1304, 1, 1) };
    for (const text of [
      '1 Farvardin 1304',
      '1 Farvardīn 1304',
      '۱ فروردین ۱۳۰۴',
      'Farvardin 1, 1304',
      '1 Hamal 1304',
      '1 حمل 1304',
    ]) {
      expect(ok(text).value, text).toMatchObject({ ...day, latest: day.earliest });
    }
    expect(ok('Esfand 1403').value).toMatchObject({
      earliest: solarHijriToJdn(1403, 12, 1),
      latest: solarHijriToJdn(1403, 12, 30),
    });
    expect(ok('Dey 1320').value.earliest).toBe(solarHijriToJdn(1320, 10, 1));
    expect(ok('اردیبهشت 1320').value.earliest).toBe(solarHijriToJdn(1320, 2, 1));
    expect(ok('Sonbola 1320').value.earliest).toBe(solarHijriToJdn(1320, 6, 1));
    const names = [
      ['Farvardin', 'Hamal'],
      ['Ordibehesht', 'Sawr'],
      ['Khordad', 'Jawza'],
      ['Tir', 'Saratan'],
      ['Mordad', 'Asad'],
      ['Shahrivar', 'Sonbola'],
      ['Mehr', 'Mizan'],
      ['Aban', 'Aqrab'],
      ['Azar', 'Qaws'],
      ['Dey', 'Jadi'],
      ['Bahman', 'Dalw'],
      ['Esfand', 'Hut'],
    ];
    names.forEach((pair, i) => {
      for (const n of pair) expect(solarHijriMonthFromName(n), n).toBe(i + 1);
    });
    expect(solarHijriMonthFromName('Ramadan')).toBeUndefined();
  });

  it('FR-TM-08: 月名と暦の印が食い違えば失敗する', () => {
    expect(ng('Farvardin 1304 AH').code).toBe('calendar-conflict');
    expect(ng('Ramadan 1343 SH').code).toBe('calendar-conflict');
    expect(ng('Farvardin 1304 CE').code).toBe('calendar-conflict');
    expect(ng('BC 1304 SH').code).toBe('unrecognized');
    // 太陽ヒジュラ暦の列でも、紀元の印は西暦（グレゴリオ暦）を示す
    expect(ok('44 BC', SH_COLUMN).value.calendar).toBe('gregorian');
  });

  it('FR-TM-08: 読めない日付の説明には、月名の内部の印ではなく利用者の入力を出す', () => {
    const r = ng('Asad Khan 1300');
    expect(r.code).toBe('unrecognized');
    expect(r.text).toEqual({
      key: 'date.reason.unreadableLabel',
      params: { label: 'Asad Khan 1300' },
    });
  });

  it('FR-TM-08: 換算できる範囲（3177 年まで）の外は、例外ではなく解析できない日付になる', () => {
    expect(ng(`${String(SOLAR_HIJRI_MAX_YEAR + 1)} SH`).code).toBe('invalid-year');
    expect(ng(`c.${String(SOLAR_HIJRI_MAX_YEAR - 2)} SH`).code).toBe('invalid-year');
    expect(ok(`${String(SOLAR_HIJRI_MAX_YEAR)} SH`).value.calendar).toBe('solar-hijri');
  });

  it('FR-TM-08: 西暦や太陽ヒジュラ暦との併記は、太陽ヒジュラ暦の値を採る', () => {
    const paren = ok('1304 SH (1925 CE)');
    expect(paren.value).toMatchObject({
      calendar: 'solar-hijri',
      earliest: solarHijriToJdn(1304, 1, 1),
    });
    expect(paren.warnings).toEqual([]);
    // 片側だけの印: 印の無い側は列の暦（西暦）で読み、重なれば併記と推測する
    const inferred = ok('1304 SH / 1925');
    expect(inferred.value.calendar).toBe('solar-hijri');
    expect(inferred.warnings.map((w) => w.code)).toEqual(['parallel-inferred']);
    expect(inferred.warnings[0]?.text.params?.calendar).toEqual({
      key: 'date.calendarName.solarHijri',
    });
    // 太陽ヒジュラ暦の列の印の無い側
    expect(ok('1925 CE / 1304', SH_COLUMN).value.calendar).toBe('solar-hijri');
    // 重ならなければ警告
    const mismatch = ok('1304 SH (1930 CE)');
    expect(mismatch.warnings.map((w) => w.code)).toEqual(['parallel-mismatch']);
    expect(mismatch.warnings[0]?.text.params).toMatchObject({
      calendar: { key: 'date.calendarName.solarHijri' },
      other: { key: 'date.calendarName.gregorian' },
    });
    // ヒジュラ暦との併記はヒジュラ暦の値
    expect(ok('1343 AH / 1303 SH').value.calendar).toBe('hijri');
    // 両側に同じ暦の印があれば範囲
    expect(ok('1304/1310 SH').value).toMatchObject({
      calendar: 'solar-hijri',
      earliest: solarHijriToJdn(1304, 1, 1),
      latest: solarHijriToJdn(1311, 1, 1) - 1,
    });
  });
});
