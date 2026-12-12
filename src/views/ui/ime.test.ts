import type { KeyboardEvent } from 'react';
import { describe, expect, it } from 'vitest';
import { isImeComposing } from './ime';

/**
 * 判定に使う 2 つの項目だけを持つ、キーのイベントの偽物を作る。
 *
 * @param isComposing - 変換中か
 * @param keyCode - キーの番号
 * @returns イベント
 */
function key(isComposing: boolean, keyCode: number): KeyboardEvent {
  // 【なぜ】`as` を使う。React のイベントの全項目を作る必要はなく、関数が読む 2 項目だけで足りるため。
  return { nativeEvent: { isComposing }, keyCode } as unknown as KeyboardEvent;
}

describe('isImeComposing（FR-UI-08、FR-VG-11）', () => {
  it('FR-UI-08: 変換中の Enter と、Safari の確定の Enter（keyCode 229）を変換中とみなす', () => {
    expect(isImeComposing(key(true, 13))).toBe(true);
    expect(isImeComposing(key(false, 229))).toBe(true);
    expect(isImeComposing(key(false, 13))).toBe(false);
  });
});
