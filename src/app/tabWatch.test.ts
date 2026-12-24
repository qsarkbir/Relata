import { describe, expect, it, vi } from 'vitest';
import { createTabPresence, watchOtherTabs } from './tabWatch';
import type { TabChannel, TabLocks } from './tabWatch';

function fakeChannel() {
  const sent: unknown[] = [];
  const ch: TabChannel = {
    postMessage: (m) => {
      sent.push(m);
    },
    onmessage: null,
    close: vi.fn(),
  };
  return { ch, sent };
}

describe('watchOtherTabs', () => {
  it('FR-PJ-02: 起動時に hello を送り、hello を受けたら present を返して知らせる', () => {
    const { ch, sent } = fakeChannel();
    const on = vi.fn();
    const stop = watchOtherTabs(() => ch, on);
    expect(sent).toEqual(['hello']);
    ch.onmessage?.(new MessageEvent('message', { data: 'hello' }));
    expect(sent).toEqual(['hello', 'present']);
    expect(on).toHaveBeenCalledTimes(1);
    ch.onmessage?.(new MessageEvent('message', { data: 'present' }));
    expect(on).toHaveBeenCalledTimes(2);
    stop();
    expect(ch.close).toHaveBeenCalled();
  });

  it('FR-PJ-02: BroadcastChannel が無い環境や作れない環境では何もしない', () => {
    const on = vi.fn();
    expect(() => {
      watchOtherTabs(() => undefined, on)();
    }).not.toThrow();
    expect(() => {
      watchOtherTabs(() => {
        throw new Error('x');
      }, on)();
    }).not.toThrow();
    expect(on).not.toHaveBeenCalled();
  });
});

/**
 * 共有のロックの偽物。`held` に、持っているロックの名前が並ぶ。
 *
 * @returns 偽物と、その中身
 */
function fakeLocks() {
  const held: { name: string }[] = [];
  const locks: TabLocks = {
    request: (name, _options, callback) => {
      held.push({ name });
      return callback();
    },
    query: () => Promise.resolve({ held }),
  };
  return { held, locks };
}

describe('createTabPresence', () => {
  it('FR-PJ-05: ロックの数で、別のタブが今も開いているかを調べる（閉じれば「無い」に戻る）', async () => {
    const { held, locks } = fakeLocks();
    const a = createTabPresence(locks);
    held.push({ name: '別の用途のロック' });
    await expect(a.othersOpen()).resolves.toBe(false);
    createTabPresence(locks); // 2 つめのタブ
    a.noteOther();
    await expect(a.othersOpen()).resolves.toBe(true);
    held.pop(); // 2 つめのタブを閉じる
    await expect(a.othersOpen()).resolves.toBe(false);
  });

  it('FR-PJ-05: Web Locks が無い、または失敗する環境では、別のタブを見つけたことがあれば「開いている」とみなす', async () => {
    const failing: TabLocks = {
      request: () => Promise.reject(new Error('x')),
      query: () => Promise.reject(new Error('x')),
    };
    for (const locks of [undefined, failing]) {
      const presence = createTabPresence(locks);
      await expect(presence.othersOpen()).resolves.toBe(false);
      presence.noteOther();
      await expect(presence.othersOpen()).resolves.toBe(true);
    }
  });
});
