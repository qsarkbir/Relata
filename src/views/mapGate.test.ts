import { describe, expect, it } from 'vitest';
import { sampleDataset } from '../core/model/fixtures/sampleDataset';
import { createMapGateStore } from './mapGate';
import type { GateMemory } from './mapGate';

/**
 * 偽物の覚え。
 *
 * @param initial - 最初に覚えているホスト名（undefined は「読めない」）
 * @returns 覚え
 */
function memory(initial: string | null | undefined): GateMemory {
  let held = initial;
  return {
    read: () => held,
    write: (host) => {
      held = host;
    },
  };
}

describe('mapGate（D-51 補足、NFR-02）', () => {
  it('NFR-02: 待ったままのホストは次のページでも覚えていて、許すと忘れる', () => {
    const shared = memory(null);
    const first = createMapGateStore(shared);
    first.getState().holdFor('tiles.example.org', sampleDataset());
    const next = createMapGateStore(shared);
    expect(next.getState().heldBefore('tiles.example.org')).toBe(true);
    expect(next.getState().heldBefore('other.example.org')).toBe(false);
    next.getState().release();
    expect(createMapGateStore(shared).getState().heldBefore('tiles.example.org')).toBe(false);
  });

  it('NFR-02: 覚えを読めないときは、安全な側に倒して待つ', () => {
    expect(createMapGateStore(memory(undefined)).getState().heldBefore('a.example.org')).toBe(true);
  });
});
