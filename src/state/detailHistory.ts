import { createStore } from 'zustand/vanilla';
import type { StoreApi } from 'zustand/vanilla';
import type { NodeId } from '../core/model';
import type { DataState } from './dataStore';
import { dataStore } from './dataStore';
import type { SelectionSets, SelectionState } from './selectionStore';
import { groupingChanged, selectionStore } from './selectionStore';
import type { GraphViewState } from './graphViewStore';
import { graphViewStore } from './graphViewStore';

/**
 * 「詳細」で覚えておく前の対象の数の上限。
 *
 * 【なぜ】人物から人物へ隣接をたどる調べ方では、数段より深く戻ることもある。一方で、無限に覚えると
 *   長い作業の間に古い選択が溜まる。選択の写しは小さいので、余裕を持って 20 段とした（T4-05）。
 */
export const DETAIL_HISTORY_LIMIT = 20;

/** 前の対象の履歴（「詳細」の「戻る」。T4-05、UI 刷新の方針 §6）の状態と操作。 */
export interface DetailHistoryState {
  /**
   * 前の対象（古い順）。末尾が「戻る」で戻る先。
   * 【なぜ】選択はノードとエッジの集合なので、その写しをそのまま持つ。戻ったときに、移る前と同じ選択
   *   （エッジの選択も含む）を再現できる。
   */
  readonly entries: readonly SelectionSets[];
  /**
   * 隣接ノードへ移る。今の選択を履歴に積んでから、そのノードだけを選ぶ。
   * 今の選択がすでにそのノードだけなら何もしない（自己ループの相手として自分を押したときなど）。
   *
   * @param id - 移る先のノード
   */
  readonly goToNeighbor: (id: NodeId) => void;
  /**
   * 前の対象へ戻る。履歴が空なら何もしない。
   * 前の対象が今の絞り込み（エゴを含む）で見えなくなっていても、そのまま選ぶ。選択はフィルタで消さず、
   * 「詳細」が「表示されていません」と示す既存の扱い（D-40）にそろえるため（PR #72 の C-01）。
   *
   * @returns 戻ったなら true（呼ぶ側は、false ならタブの「戻る」に任せる）
   */
  readonly goBack: () => boolean;
  /** 履歴を消す。 */
  readonly clear: () => void;
}

/**
 * 選択の写しを作る。
 *
 * @param s - 写す選択
 * @returns 新しい Set を持つ写し
 */
function copySelection(s: SelectionSets): SelectionSets {
  // 【なぜ】ストアの Set は置き換えで更新される（書き換えない）ので参照を持つだけでも壊れないが、
  //   写しにしておくと、履歴が選択のストアの作りに依存しない。
  return { nodes: new Set(s.nodes), edges: new Set(s.edges) };
}

/**
 * 「詳細」の前の対象の履歴を作る。テストごとに新しいストアを作れるよう、関数にしてある。
 *
 * 隣接ノードの一覧から移ったときだけ前の対象を覚え、それ以外の方法（図で押す、検索、表、選択の解除、
 * データの置き換え）で選択が変わったら履歴を消す。
 *
 * 【なぜ】「戻る」は、隣接をたどって移った道筋を引き返すための操作（方針 §6）。図で別のノードを押すのは
 *   新しい調べ物の始まりなので、前の道筋に戻すと利用者の予想と違う。選択が変わるたびに覚える案も考えたが、
 *   範囲選択や表からの選択まで履歴に入り、どこへ戻るのか分かりにくくなるため採らなかった。
 * 【なぜ】選択のストアとは別のストアにした。選択はグラフ・地図・表で共有する基本の状態で、移り方の
 *   履歴は「詳細」の操作のためだけのもの。選択のストアを小さく保つ。保存はしない（一時的な UI の状態。設計書 §10）。
 *
 * @param selection - 選択のストア
 * @returns Zustand のストアと、購読を解除する関数
 * @example
 * ```ts
 * const { store } = createDetailHistory(selectionStore);
 * store.getState().goToNeighbor(toNodeId('n2')); // n1 → n2
 * store.getState().goBack(); // n1 に戻る
 * ```
 */
export function createDetailHistory(selection: StoreApi<SelectionState>): {
  readonly store: StoreApi<DetailHistoryState>;
  readonly unbind: () => void;
} {
  // 【なぜ】自分が選択を変えている間は、選択の変化で履歴を消さない。Zustand の購読は `set` の中で
  //   同期的に呼ばれるので、呼ぶ前後で旗を立てれば、自分の変更とそれ以外を見分けられる。
  let navigating = false;
  const run = (fn: () => void) => {
    navigating = true;
    try {
      fn();
    } finally {
      navigating = false;
    }
  };
  const store = createStore<DetailHistoryState>()((set, get) => ({
    entries: [],
    goToNeighbor: (id) => {
      const current = selection.getState();
      if (current.nodes.size === 1 && current.nodes.has(id) && current.edges.size === 0) return;
      // 【なぜ】上限を超えたら古い方から捨てる（最近の道筋ほど戻る見込みが高い）。
      const entries = [...get().entries, copySelection(current)].slice(-DETAIL_HISTORY_LIMIT);
      run(() => {
        selection.getState().select({ nodes: [id] });
      });
      set({ entries });
    },
    goBack: () => {
      const entries = get().entries;
      const previous = entries.at(-1);
      if (previous === undefined) return false;
      run(() => {
        selection.getState().select(previous);
      });
      set({ entries: entries.slice(0, -1) });
      return true;
    },
    clear: () => {
      // 【なぜ】空なら置き換えない。購読している画面を無駄に再描画させない。
      if (get().entries.length > 0) set({ entries: [] });
    },
  }));
  const unbind = selection.subscribe((s, prev) => {
    if (navigating) return;
    if (s.nodes === prev.nodes && s.edges === prev.edges) return;
    store.getState().clear();
  });
  return { store, unbind };
}

/**
 * データの置き換えで履歴を消す。
 *
 * 【なぜ】選択は `bindSelectionToData` がデータの置き換えで空にするので、ふつうはそれで履歴も消える。
 *   ただし、それは「選択が空でなかった」ときだけ働く（空のままなら選択は変わらない）。別のプロジェクトに
 *   同じ ID のノードがあると、前のデータの履歴から無関係なノードへ戻ってしまうので、データの置き換えを
 *   直接見て、選択の状態にかかわらず消す（PR #72 の C-02）。
 *
 * @param history - 前の対象の履歴のストア
 * @param data - データのストア
 * @returns 購読解除
 */
export function bindDetailHistoryToData(
  history: StoreApi<DetailHistoryState>,
  data: StoreApi<DataState>,
): () => void {
  return data.subscribe((s, prev) => {
    if (s.dataset !== prev.dataset) history.getState().clear();
  });
}

/**
 * 地点でまとめる前後を切り替えたら履歴を消す（D-73。選択が空のままでも、前の ID へ戻らないように）。
 *
 * @param history - 前の対象の履歴のストア
 * @param graphView - グラフの設定のストア
 * @returns 購読解除
 */
export function bindDetailHistoryToGrouping(
  history: StoreApi<DetailHistoryState>,
  graphView: StoreApi<GraphViewState>,
): () => void {
  return graphView.subscribe((s, prev) => {
    if (groupingChanged(prev, s)) history.getState().clear();
  });
}

/** アプリ全体の「詳細」の前の対象の履歴。 */
export const detailHistoryStore = createDetailHistory(selectionStore).store;
bindDetailHistoryToData(detailHistoryStore, dataStore);
bindDetailHistoryToGrouping(detailHistoryStore, graphViewStore);
