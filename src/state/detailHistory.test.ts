import { describe, expect, it } from 'vitest';
import { toEdgeId, toNodeId } from '../core/model';
import { sampleDataset } from '../core/model/fixtures/sampleDataset';
import { createDataStore } from './dataStore';
import {
  bindDetailHistoryToData,
  createDetailHistory,
  DETAIL_HISTORY_LIMIT,
} from './detailHistory';
import { bindSelectionToData, createSelectionStore } from './selectionStore';

const a = toNodeId('a');
const b = toNodeId('b');
const c = toNodeId('c');
const e1 = toEdgeId('e1');

/**
 * 選択と履歴を新しく作る。
 *
 * @returns 選択のストア、履歴のストア、購読の解除
 */
function setup() {
  const selection = createSelectionStore();
  const { store, unbind } = createDetailHistory(selection);
  return { selection, history: store, unbind };
}

describe('detailHistory（T4-05）', () => {
  it('FR-UI-02: 隣接ノードへ移った後、「戻る」で前の対象へ順に戻る', () => {
    const { selection, history } = setup();
    selection.getState().select({ nodes: [a] });
    history.getState().goToNeighbor(b);
    history.getState().goToNeighbor(c);
    expect([...selection.getState().nodes]).toEqual([c]);
    expect(history.getState().entries).toHaveLength(2);
    expect(history.getState().goBack()).toBe(true);
    expect([...selection.getState().nodes]).toEqual([b]);
    expect(history.getState().goBack()).toBe(true);
    expect([...selection.getState().nodes]).toEqual([a]);
    // 履歴が空なら何もせず false（呼ぶ側はタブの「戻る」に任せる）。
    expect(history.getState().goBack()).toBe(false);
    expect([...selection.getState().nodes]).toEqual([a]);
  });

  it('FR-UI-02: 戻ると、移る前のエッジの選択も元どおりになる', () => {
    const { selection, history } = setup();
    selection.getState().select({ nodes: [a], edges: [e1] });
    history.getState().goToNeighbor(b);
    expect(selection.getState().edges.size).toBe(0);
    history.getState().goBack();
    expect([...selection.getState().nodes]).toEqual([a]);
    expect([...selection.getState().edges]).toEqual([e1]);
  });

  it('FR-UI-02: 図・検索・表など隣接の一覧以外で選択が変わったら、履歴を消す', () => {
    const { selection, history } = setup();
    selection.getState().select({ nodes: [a] });
    history.getState().goToNeighbor(b);
    selection.getState().select({ nodes: [c] });
    expect(history.getState().entries).toHaveLength(0);
    // 選択の解除でも消える。
    history.getState().goToNeighbor(a);
    selection.getState().clear();
    expect(history.getState().entries).toHaveLength(0);
  });

  it('FR-UI-02: 今の選択と同じノードへは移らず、履歴も積まない', () => {
    const { selection, history } = setup();
    selection.getState().select({ nodes: [a] });
    const before = selection.getState().nodes;
    history.getState().goToNeighbor(a);
    expect(selection.getState().nodes).toBe(before);
    expect(history.getState().entries).toHaveLength(0);
  });

  it('FR-UI-02: 覚えるのは上限の段数までで、古い方から捨てる', () => {
    const { selection, history } = setup();
    selection.getState().select({ nodes: [toNodeId('n0')] });
    for (let i = 1; i <= DETAIL_HISTORY_LIMIT + 5; i += 1) {
      history.getState().goToNeighbor(toNodeId(`n${String(i)}`));
    }
    const entries = history.getState().entries;
    expect(entries).toHaveLength(DETAIL_HISTORY_LIMIT);
    expect([...(entries[0]?.nodes ?? [])]).toEqual([toNodeId('n5')]);
  });

  it('FR-UI-02: 購読を解除すると、選択の変化で履歴を消さない', () => {
    const { selection, history, unbind } = setup();
    selection.getState().select({ nodes: [a] });
    history.getState().goToNeighbor(b);
    unbind();
    selection.getState().select({ nodes: [c] });
    expect(history.getState().entries).toHaveLength(1);
  });

  it('FR-UI-02: 今選んでいるノードを図・検索・表から選び直しても、履歴を消す（PR #72 の C-03）', () => {
    const { selection, history } = setup();
    selection.getState().select({ nodes: [a] });
    history.getState().goToNeighbor(b);
    // 【なぜ】図・検索・表・地図はどれも select() で選ぶ。select() は同じ中身でも新しい Set に置き換える。
    selection.getState().select({ nodes: [b] });
    expect(history.getState().entries).toHaveLength(0);
  });

  it('FR-UI-02: 別のデータを開くと、選択が空のままでも履歴を消す（PR #72 の C-02）', () => {
    const data = createDataStore();
    const selection = createSelectionStore();
    bindSelectionToData(selection, data);
    const { store: history } = createDetailHistory(selection);
    bindDetailHistoryToData(history, data);
    data.getState().setDataset(sampleDataset());
    selection.getState().select({ nodes: [a] });
    history.getState().goToNeighbor(b);
    expect(history.getState().entries).toHaveLength(1);
    data.getState().setDataset(sampleDataset());
    expect(selection.getState().nodes.size).toBe(0);
    expect(history.getState().entries).toHaveLength(0);

    // 選択だけ先に空にしていても（選択の購読では気づけない場合）、データの置き換えで消える。
    const { store: only } = createDetailHistory(createSelectionStore());
    bindDetailHistoryToData(only, data);
    only.setState({ entries: [{ nodes: new Set([a]), edges: new Set() }] });
    data.getState().setDataset(sampleDataset());
    expect(only.getState().entries).toHaveLength(0);
  });
});
