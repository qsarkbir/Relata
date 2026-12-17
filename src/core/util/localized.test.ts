import { describe, expect, it } from 'vitest';
import {
  errorText,
  isLocalizedText,
  localized,
  MAX_LOCALIZED_DEPTH,
  withText,
  type LocalizedText,
} from './localized';

/**
 * 根から depth 段の入れ子の訳す前の文を作る（根の深さは 0）。
 *
 * @param depth - いちばん内側の深さ
 * @returns 入れ子の訳す前の文
 */
function nested(depth: number): LocalizedText {
  let text: LocalizedText = { key: 'io.what.empty' };
  for (let i = 0; i < depth; i += 1)
    text = { key: 'io.issue.edgeSkipped', params: { problem: text } };
  return text;
}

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

  it('FR-PJ-02: 入れ子は深さ 8 まで受け付け、9 以上は再帰を溢れさせずに断る（PR #88 のレビュー）', () => {
    expect(MAX_LOCALIZED_DEPTH).toBe(8);
    expect(isLocalizedText(nested(8))).toBe(true);
    expect(isLocalizedText(nested(9))).toBe(false);
    expect(() => isLocalizedText(nested(4000))).not.toThrow();
    expect(isLocalizedText(nested(4000))).toBe(false);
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
