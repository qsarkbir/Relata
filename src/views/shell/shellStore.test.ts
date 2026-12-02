import { describe, expect, it } from 'vitest';
import { toNodeId } from '../../core/model';
import { createShellStore } from './shellStore';

describe('shellStore（D-62、D-63）', () => {
  it('FR-UI-06: 命令は送るたびに通し番号が増える（見えているビューが 1 回だけ実行する）', () => {
    const s = createShellStore();
    s.getState().send({ kind: 'zoom', dir: 'in' });
    const first = s.getState().command;
    s.getState().send({ kind: 'focus', id: toNodeId('p1') });
    const second = s.getState().command;
    expect(first?.seq).toBe(1);
    expect(second).toEqual({ kind: 'focus', id: 'p1', seq: 2 });
  });

  it('D-63: 描き場所は登録・解除でき、同じ値なら購読を呼ばない', () => {
    const s = createShellStore();
    let calls = 0;
    s.subscribe(() => {
      calls += 1;
    });
    // 【TS】DOM の無い環境なので、要素の代わりの値を「要素」として渡す（登録と解除の検査だけに使う）。
    const el = {} as HTMLElement; // 理由: 中身は読まない。参照の同一性だけを見る
    s.getState().setSlot('detail-graph', el);
    s.getState().setSlot('detail-graph', el);
    expect(s.getState().slots['detail-graph']).toBe(el);
    s.getState().setSlot('detail-graph', null);
    expect('detail-graph' in s.getState().slots).toBe(false);
    expect(calls).toBe(2);
  });

  it('FR-UI-08: 検索語と最後に見た図を持つ（同じ値なら変えない）', () => {
    const s = createShellStore();
    s.getState().setQuery('ابن');
    expect(s.getState().query).toBe('ابن');
    expect(s.getState().lastFigure).toBe('graph');
    s.getState().setLastFigure('map');
    expect(s.getState().lastFigure).toBe('map');
  });
});
