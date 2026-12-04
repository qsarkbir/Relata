/**
 * フェーズ 4 の暦の型の追加（T4-00、D-67、D-68）: 型だけを足し、換算の無い暦は解析できない日付にする。
 *
 * 換算そのもの（ユリウス暦と太陽ヒジュラ暦は T4-01 で実装済み、ルーミー暦は T4-02）は、ここでは確かめない。
 * 暦を実装したら、その暦をこのファイルの「未実装」の一覧から外す。
 */
import { describe, expect, it } from 'vitest';
import { CALENDAR_IDS, type CalendarId } from '../model';
import { hijriToJdn } from './calendars';
import { IMPLEMENTED_CALENDAR_IDS, isImplementedCalendar } from './calendars';
import { parseDate, parseTimeSpan } from './parse';

/** T4-01 の時点で、型はあるが換算の無い暦。 */
const UNIMPLEMENTED: readonly CalendarId[] = ['rumi'];

describe('暦の ID の一覧（FR-TM-07、FR-TM-08 の型。D-68）', () => {
  it('FR-TM-07 / FR-TM-08: CalendarId にユリウス暦、太陽ヒジュラ暦、ルーミー暦がある', () => {
    expect(CALENDAR_IDS).toEqual(['gregorian', 'hijri', 'julian', 'solar-hijri', 'rumi']);
  });

  it('FR-TM-07 / FR-TM-08: 実装済みはルーミー暦のほかすべてで、ルーミー暦は未実装と判定する', () => {
    expect(IMPLEMENTED_CALENDAR_IDS).toEqual(['gregorian', 'hijri', 'julian', 'solar-hijri']);
    for (const id of IMPLEMENTED_CALENDAR_IDS) expect(isImplementedCalendar(id)).toBe(true);
    for (const id of UNIMPLEMENTED) expect(isImplementedCalendar(id)).toBe(false);
    // 一覧の漏れが無い（実装済みと未実装で、すべての暦をちょうど覆う）
    expect([...IMPLEMENTED_CALENDAR_IDS, ...UNIMPLEMENTED].sort()).toEqual(
      [...CALENDAR_IDS].sort(),
    );
  });
});

describe('換算の無い暦の日付の解析（FR-IN-05、D-68）', () => {
  it('FR-IN-05: 列の暦が未実装なら、印の無い日付は calendar-unsupported で失敗する（別の暦に読み替えない）', () => {
    for (const calendar of UNIMPLEMENTED) {
      for (const text of ['1650', '1650-03-15', 'c.1650', '1640-1660']) {
        const r = parseDate(text, { calendar });
        expect(r.ok).toBe(false);
        if (!r.ok) {
          expect(r.reason.code).toBe('calendar-unsupported');
          expect(r.reason.message).toContain(calendar);
        }
      }
    }
  });

  it('FR-IN-05: 列の暦が未実装でも、ヒジュラ暦の印のある日付はヒジュラ暦で読む', () => {
    const r = parseDate('1050 AH', { calendar: 'rumi' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.calendar).toBe('hijri');
      expect(r.value.earliest).toBe(hijriToJdn(1050, 1, 1));
    }
  });

  it('FR-IN-05: 列の暦が未実装なら、ヒジュラ暦との併記の印の無い側も西暦に読み替えず失敗する', () => {
    for (const calendar of UNIMPLEMENTED) {
      for (const text of ['1050 AH / 1640', '1050 AH (1640)', '1640 / 1050 AH']) {
        expect(parseDate(text, { calendar })).toMatchObject({
          ok: false,
          reason: { code: 'calendar-unsupported' },
        });
      }
    }
  });

  it('FR-IN-05: 西暦とヒジュラ暦の列での併記の推測は変わらない', () => {
    for (const calendar of ['gregorian', 'hijri'] as const) {
      const r = parseDate('1050 AH / 1640', { calendar });
      expect(r.ok && r.value.calendar).toBe('hijri');
    }
  });

  it('FR-IN-05: 期間の解析でも、未実装の暦の失敗は始点・終点のどちらかを示す', () => {
    const r = parseTimeSpan('1050 AH', '1660', { calendar: 'rumi' });
    expect(r).toMatchObject({ ok: false, reason: { code: 'calendar-unsupported', field: 'end' } });
  });

  it('FR-IN-05: 既存の暦（西暦、ヒジュラ暦）の解析は変わらない', () => {
    expect(parseDate('1650', { calendar: 'gregorian' }).ok).toBe(true);
    expect(parseDate('1050', { calendar: 'hijri' }).ok).toBe(true);
  });
});
