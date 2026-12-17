import { describe, expect, it } from 'vitest';
import { errorText, isLocalizedText, localized, withText } from './localized';

describe('訳す前の文（D-85、T4-19）', () => {
  it('FR-UI-01: 差し込みが無ければ params の項目を作らない', () => {
    expect(localized('a.b')).toEqual({ key: 'a.b' });
    expect(localized('a.b', { x: '1' })).toEqual({ key: 'a.b', params: { x: '1' } });
  });

  it('FR-UI-01: 外から来た値の形を確かめる（入れ子も見る）', () => {
    expect(isLocalizedText({ key: 'k', params: { a: 'x', b: 2, c: { key: 'n' } } })).toBe(true);
    expect(isLocalizedText({ key: '' })).toBe(false);
    expect(isLocalizedText({ key: 'k', extra: 1 })).toBe(false);
    expect(isLocalizedText({ key: 'k', params: { a: null } })).toBe(false);
    expect(isLocalizedText({ key: 'k', params: { a: { key: 1 } } })).toBe(false);
    expect(isLocalizedText({ key: 'k', params: { a: Number.NaN } })).toBe(false);
    expect(isLocalizedText(['k'])).toBe(false);
    expect(isLocalizedText(null)).toBe(false);
  });

  it('FR-UI-01: 例外に訳す前の文を持たせ、種類と message を保つ', () => {
    const error = withText(new RangeError('日本語の文'), localized('io.error.xlsxOnly'));
    expect(error).toBeInstanceOf(RangeError);
    expect(error.message).toBe('日本語の文');
    expect(errorText(error)).toEqual({ key: 'io.error.xlsxOnly' });
    // message が空なら、ログで分かるようにキーを入れる
    expect(withText(new Error(), localized('x.y')).message).toBe('x.y');
    // 持たない例外や例外でない値は undefined
    expect(errorText(new Error('plain'))).toBeUndefined();
    expect(errorText('text')).toBeUndefined();
  });
});
