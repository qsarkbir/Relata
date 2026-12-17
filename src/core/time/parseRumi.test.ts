/**
 * ルーミー暦の日付の解析（T4-02、FR-TM-08、D-70）。
 *
 * 列の暦、印（R、Rumi、رومی など）、月名（オスマン語・トルコ語・シリア語由来の別名）、
 * 1917 年の改暦の前後、扱う範囲、併記を確かめる。
 */
import { describe, expect, it } from 'vitest';
import { gregorianToJdn, hijriToJdn, julianToJdn, rumiToJdn } from './calendars';
import { hasRumiMark, replaceMonthNames, rumiMonthFromName } from './months';
import type { ParseDateOptions } from './parse';
import { parseDate, parseTimeSpan } from './parse';
import { matchKey } from '../text';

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

const RUMI_COLUMN: ParseDateOptions = { calendar: 'rumi' };

describe('ルーミー暦の列（FR-TM-08、D-70）', () => {
  it('FR-TM-08: 年だけの値は、マルト月 1 日からシュバト月の末日まで', () => {
    expect(ok('1300', RUMI_COLUMN).value).toMatchObject({
      earliest: julianToJdn(1884, 3, 1),
      latest: julianToJdn(1885, 2, 28),
      calendar: 'rumi',
      certainty: 'certain',
      label: '1300',
    });
  });

  it('FR-TM-08: 1332 年は改暦の前日（シュバト月 15 日）まで、1333 年は 3〜12 月、1334 年は 1 月始まり', () => {
    expect(ok('1332', RUMI_COLUMN).value).toMatchObject({
      earliest: julianToJdn(1916, 3, 1),
      latest: gregorianToJdn(1917, 2, 28),
    });
    expect(ok('1333', RUMI_COLUMN).value).toMatchObject({
      earliest: gregorianToJdn(1917, 3, 1),
      latest: gregorianToJdn(1917, 12, 31),
    });
    expect(ok('1334', RUMI_COLUMN).value).toMatchObject({
      earliest: gregorianToJdn(1918, 1, 1),
      latest: gregorianToJdn(1918, 12, 31),
    });
  });

  it('FR-TM-08: 数字の月は西暦と同じ番号（02 はシュバト月）', () => {
    const r = ok('1332-02-15', RUMI_COLUMN).value;
    expect(r.earliest).toBe(gregorianToJdn(1917, 2, 28));
    expect(r.latest).toBe(r.earliest);
    expect(ok('1333-03-01', RUMI_COLUMN).value.earliest).toBe(gregorianToJdn(1917, 3, 1));
  });

  it('FR-TM-08: ルーミー暦の日付には、ヒジュラ暦のような前後の幅を付けない', () => {
    const r = ok('1324-07-10', RUMI_COLUMN).value;
    expect(r.earliest).toBe(gregorianToJdn(1908, 7, 23));
    expect(r.latest).toBe(r.earliest);
  });

  it('FR-TM-08: 改暦で無くなった日（1332 年シュバト月 16 日以後）と、1333 年の 1・2 月は読めない', () => {
    expect(ng('1332-02-16', RUMI_COLUMN)).toMatchObject({
      code: 'invalid-day',
      text: {
        key: 'date.reason.noDay',
        params: {
          calendar: { key: 'date.calendarName.rumi' },
          year: '1332',
          month: '2',
          day: '16',
        },
      },
    });
    expect(ng('1333-01-15', RUMI_COLUMN)).toMatchObject({
      code: 'invalid-month',
      text: {
        key: 'date.reason.noMonth',
        params: { calendar: { key: 'date.calendarName.rumi' }, year: '1333', month: '1' },
      },
    });
    expect(ng('Şubat 1333', RUMI_COLUMN).code).toBe('invalid-month');
  });

  it('FR-TM-08: 1255 年より前は、解析できない日付にする', () => {
    expect(ok('1255', RUMI_COLUMN).value.earliest).toBe(julianToJdn(1839, 3, 1));
    expect(ng('1254', RUMI_COLUMN)).toMatchObject({
      code: 'invalid-year',
      text: {
        key: 'date.reason.yearFrom',
        params: { calendar: { key: 'date.calendarName.rumi' }, min: '1255' },
      },
    });
    // 「頃」の幅が 1255 年より前に及ぶときも読まない
    expect(ng('c.1258', RUMI_COLUMN).code).toBe('invalid-year');
  });

  it('FR-TM-08: 「頃」の幅は、月の無い 1333 年の 1・2 月を避けて外側の年に広げる', () => {
    const r = ok('c. 15 Şubat 1328', RUMI_COLUMN).value;
    expect(r.earliest).toBe(rumiToJdn(1323, 2, 15));
    expect(r.latest).toBe(rumiToJdn(1334, 2, 15));
    expect(r.certainty).toBe('probable');
    const m = ok('c. Şubat 1338', RUMI_COLUMN).value;
    expect(m.earliest).toBe(julianToJdn(1917, 2, 1));
    expect(m.latest).toBe(gregorianToJdn(1927, 2, 28));
  });

  it('FR-TM-08: 紀元前の印は付けられない', () => {
    // 暦の印と紀元の印は 1 つの日付に重ねられない（ユリウス暦の `44 BC O.S.` と同じ）
    expect(ng('BC 1300 R').code).toBe('unrecognized');
    expect(ng('R 1300 BC').code).toBe('unrecognized');
  });
});

describe('ルーミー暦の印（FR-TM-08、D-70）', () => {
  it('FR-TM-08: R、R.、Rumi、رومی、ルーミー暦 の印があれば、西暦の列でもルーミー暦で読む', () => {
    const expected = { earliest: julianToJdn(1916, 3, 1), calendar: 'rumi' };
    for (const text of [
      '1332 R',
      '1332 R.',
      'R.1332',
      'R 1332',
      '1332 Rumi',
      '1332 Rumî',
      '1332 رومی',
      '۱۳۳۲ رومی',
      '1332年ルーミー暦',
      'ルーミー暦1332',
    ]) {
      expect(ok(text).value, text).toMatchObject(expected);
    }
  });

  it('FR-TM-08: ルーミー暦の印と紀元の印（CE・BC）を重ねた日付は読まない', () => {
    expect(ng('1332 CE R').code).toBe('unrecognized');
    expect(ng('R 1332 CE').code).toBe('unrecognized');
  });

  it('FR-TM-08: ヒジュラ暦の月名にルーミー暦の印が付いていれば、暦の食い違い', () => {
    expect(ng('15 Ramazan 1300 R')).toMatchObject({ code: 'calendar-conflict' });
  });
});

describe('暦の印の位置（FR-TM-08、要件定義書 §6.4 の入力の規則）', () => {
  it('FR-TM-08: 印は年の数字の直前か日付の末尾に置き、月名の前の印は読まない', () => {
    for (const text of ['AH 1050', '1050 AH', '15 Ramaḍān 1050 AH', 'R 1332', '15 Şubat 1332 R']) {
      expect(parseDate(text).ok, text).toBe(true);
    }
    for (const text of ['AH Ramadan 1050', 'R Şubat 1332']) {
      expect(parseDate(text).ok, text).toBe(false);
    }
  });
});

describe('ルーミー暦の月名（FR-TM-08、D-70）', () => {
  it('FR-TM-08: オスマン語・トルコ語の転写・シリア語由来の別名を、ユリウス暦と同じ月の番号で読む', () => {
    const cases: readonly (readonly [string, number])[] = [
      ['Kânûn-ı Sânî', 1],
      ['Kanunusani', 1],
      ['كانون ثانی', 1],
      ['Şubat', 2],
      ['شباط', 2],
      ['Mart', 3],
      ['مارت', 3],
      ['Nisan', 4],
      ['نیسان', 4],
      ['Mayıs', 5],
      ['Ayyar', 5],
      ['مایس', 5],
      ['Haziran', 6],
      ['حزیران', 6],
      ['Temmuz', 7],
      ['Tammuz', 7],
      ['تموز', 7],
      ['Ağustos', 8],
      ['Ab', 8],
      ['اغستوس', 8],
      ['Eylül', 9],
      ['Aylul', 9],
      ['ایلول', 9],
      ['Teşrin-i Evvel', 10],
      ['Teşrinievvel', 10],
      ['تشرین اول', 10],
      ['تشرين الأول', 10],
      ['Teşrin-i Sânî', 11],
      ['تشرین ثانی', 11],
      ['Kânûn-ı Evvel', 12],
      ['Kanun-i Evvel', 12],
      ['كانون اول', 12],
    ];
    for (const [name, month] of cases) expect(rumiMonthFromName(name), name).toBe(month);
    expect(rumiMonthFromName('Ramazan')).toBeUndefined();
  });

  it('FR-TM-08: ルーミー暦の列では、月名の日付を読む（日 月名 年、月名 年）', () => {
    expect(ok('11 Kânûn-ı Evvel 1292', RUMI_COLUMN).value.earliest).toBe(
      gregorianToJdn(1876, 12, 23),
    );
    expect(ok('10 Temmuz 1324', RUMI_COLUMN).value.earliest).toBe(gregorianToJdn(1908, 7, 23));
    expect(ok('1 كانون ثانی 1330', RUMI_COLUMN).value.earliest).toBe(julianToJdn(1915, 1, 1));
    expect(ok('Şubat 1332', RUMI_COLUMN).value).toMatchObject({
      earliest: julianToJdn(1917, 2, 1),
      latest: julianToJdn(1917, 2, 15),
      calendar: 'rumi',
    });
    expect(ok('29 Şubat 1315', RUMI_COLUMN).value.earliest).toBe(julianToJdn(1900, 2, 29));
    expect(ng('29 Şubat 1316', RUMI_COLUMN).code).toBe('invalid-day');
  });

  it('FR-TM-08: 西暦の列でも、印があれば月名をルーミー暦として読む', () => {
    expect(ok('15 Mart 1332 R').value).toMatchObject({
      earliest: julianToJdn(1916, 3, 15),
      calendar: 'rumi',
    });
    expect(ok('1 تشرين الأول 1330 R').value.earliest).toBe(julianToJdn(1914, 10, 1));
  });

  it('FR-TM-08: 西暦の列で印が無ければ、ルーミー暦の月名は読まない（西暦の月名と同じ綴りのため）', () => {
    for (const text of [
      '15 Mart 1920',
      '1 Nisan 1920',
      '1 تشرين الأول 1920',
      'Teşrin-i Evvel 1330',
    ]) {
      expect(ng(text).code, text).toBe('unrecognized');
    }
    expect(ng('15 Mart 1332', { calendar: 'hijri' }).code).toBe('unrecognized');
  });

  it('FR-TM-08: ルーミー暦の列でも、ヒジュラ暦・太陽ヒジュラ暦の月名はその暦で読む', () => {
    expect(ok('15 Ramazan 1300', RUMI_COLUMN).value.calendar).toBe('hijri');
    expect(ok('Rajab 1300', RUMI_COLUMN).value.calendar).toBe('hijri');
    expect(ok('1 Farvardin 1304', RUMI_COLUMN).value.calendar).toBe('solar-hijri');
    expect(ok('Aban 1304', RUMI_COLUMN).value.calendar).toBe('solar-hijri');
  });

  it('FR-TM-08: 印の有無の判定は語として行う（他の語の一部の r は印ではない）', () => {
    expect(hasRumiMark(matchKey('1332 R.'))).toBe(true);
    expect(hasRumiMark(matchKey('1332 رومی'))).toBe(true);
    expect(hasRumiMark(matchKey('Rajab 1300'))).toBe(false);
    expect(hasRumiMark(matchKey('3rd Ramadan 1300'))).toBe(false);
    // 既定（印も列も無い）では、ルーミー暦の月名を置き換えない
    expect(replaceMonthNames(matchKey('15 Mart 1332'))).toBe('15 mart 1332');
  });
});

describe('ルーミー暦の併記と期間（FR-TM-08、D-29）', () => {
  it('FR-TM-08: 印の無い側のルーミー暦の月名は、もう片側の印では読まない（PR #68 のレビュー H-01）', () => {
    // 【なぜ】印の無い側の Nisan は西暦の換算である見込みが高い。ルーミー暦 1917 年（西暦 2501 年）と読むと、
    //   順序によっては数百年の範囲として黙って入るので、どちらの順でも失敗にする。
    for (const text of ['Nisan 1917 / 1333 R', '1333 R / Nisan 1917', '1333 R (Nisan 1917)']) {
      expect(ng(text).code, text).toBe('unrecognized');
      expect(ng(text).text.key, text).toBe('date.reason.rumiMonthNoMark');
    }
    // 同じ側に印があれば読む
    expect(ok('15 Mart 1332 R').value).toMatchObject({
      earliest: julianToJdn(1916, 3, 15),
      calendar: 'rumi',
    });
    // 両側に印のある範囲は正当な範囲
    expect(ok('1332 R / 1334 R').value).toMatchObject({
      earliest: julianToJdn(1916, 3, 1),
      latest: gregorianToJdn(1918, 12, 31),
      calendar: 'rumi',
    });
    // 範囲（`–`）は印を両端で共有する（`1050–1060 AH` と同じ）
    expect(ok('1 Mart 1330 – 15 Şubat 1332 R').value).toMatchObject({
      earliest: julianToJdn(1914, 3, 1),
      latest: gregorianToJdn(1917, 2, 28),
    });
    // ルーミー暦の列では、印が無くても両側をルーミー暦で読む
    expect(ok('1 Mart 1330 / 1 Nisan 1330', RUMI_COLUMN).value.calendar).toBe('rumi');
  });

  it('FR-TM-08: ルーミー暦の列の印の無い括弧の併記は、西暦との併記として読み、ルーミー暦の値を採る', () => {
    const r = ok('1332 (1916)', RUMI_COLUMN);
    expect(r.value).toMatchObject({ earliest: julianToJdn(1916, 3, 1), calendar: 'rumi' });
    expect(r.warnings).toEqual([]);
  });

  it('FR-TM-08: ヒジュラ暦との併記では、ヒジュラ暦の値を採る（D-29 の優先順）', () => {
    const r = ok('11 Kânûn-ı Evvel 1292 / 7 Zilhicce 1293', RUMI_COLUMN);
    expect(r.value.calendar).toBe('hijri');
    expect(r.value.earliest).toBe(hijriToJdn(1293, 12, 7) - 2);
    expect(r.warnings).toEqual([]);
  });

  it('FR-TM-08: 期間の始点と終点をルーミー暦で読む', () => {
    const r = parseTimeSpan('1 Mart 1330', '15 Şubat 1332', RUMI_COLUMN);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.start.earliest).toBe(julianToJdn(1914, 3, 1));
      expect(r.value.end).toMatchObject({ latest: gregorianToJdn(1917, 2, 28) });
    }
  });

  it('FR-TM-08: 範囲（1330-1335）は、1330 年の年初から 1335 年の年末まで', () => {
    expect(ok('1330-1335', RUMI_COLUMN).value).toMatchObject({
      earliest: julianToJdn(1914, 3, 1),
      latest: gregorianToJdn(1919, 12, 31),
    });
  });
});
