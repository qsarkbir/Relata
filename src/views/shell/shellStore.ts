import { createStore } from 'zustand/vanilla';
import { useStore } from 'zustand';
import type { NodeId } from '../../core/model';

/**
 * 左パネルの中で、各ビュー（グラフ・地図）が自分の中身を描く場所（D-63）。
 *
 * - `detail-graph`／`detail-map`: 「詳細」のタブ（選択中の対象）
 * - `display-graph`／`display-map`: 「表示」のタブ（ビューだけの設定）
 */
export type PanelSlotId = 'detail-graph' | 'detail-map' | 'display-graph' | 'display-map';

/**
 * 画面の骨格から、見えているビューへ送る命令（キーボードの近道と検索から）。
 *
 * 【TS】判別共用体。`kind` の値で、どの項目を持つかが決まる。
 */
export type ViewCommand =
  | { readonly kind: 'zoom'; readonly dir: 'in' | 'out' | 'fit'; readonly seq: number }
  | { readonly kind: 'focus'; readonly id: NodeId; readonly seq: number };

/** 骨格の一時的な状態（保存しない。設計書 §10）。 */
export interface ShellState {
  /**
   * 左上の検索欄の語。
   * 【なぜ】グラフ図は入力中の語に合うノードを強調する（今までの GraphSearch と同じ）。検索欄と図が
   *   別の部品になったので、語をここで共有する。フィルタではない（絞り込みは FilterState の 1 か所だけ）。
   */
  readonly query: string;
  /** パネルの中の描き場所の要素。描かれる前は無い。 */
  readonly slots: Readonly<Partial<Record<PanelSlotId, HTMLElement>>>;
  /** 最後に送った命令。`seq` が増えたものだけを、見えているビューが 1 回実行する。 */
  readonly command: ViewCommand | null;
  /**
   * 最後に見ていた図（グラフか地図）。データ表示の「図で表示」で戻る先（方針 §7）。
   */
  readonly lastFigure: 'graph' | 'map';
  /**
   * 最後に見ていた図を記録する。
   *
   * @param view - グラフか地図
   */
  readonly setLastFigure: (view: 'graph' | 'map') => void;
  readonly setQuery: (query: string) => void;
  /**
   * 描き場所の要素を登録する（ref のコールバックから呼ぶ）。
   *
   * @param id - 描き場所
   * @param el - 要素。外れたら null
   */
  readonly setSlot: (id: PanelSlotId, el: HTMLElement | null) => void;
  /**
   * 見えているビューへ命令を送る。
   *
   * @param command - 命令（`seq` は自動で付ける）
   */
  readonly send: (
    command:
      | { readonly kind: 'zoom'; readonly dir: 'in' | 'out' | 'fit' }
      | { readonly kind: 'focus'; readonly id: NodeId },
  ) => void;
}

/**
 * 骨格のストアを作る（テストごとに新しく作れるよう関数にする）。
 *
 * @returns Zustand のストア
 */
export function createShellStore() {
  let seq = 0;
  return createStore<ShellState>()((set, get) => ({
    query: '',
    slots: {},
    command: null,
    lastFigure: 'graph',
    setLastFigure: (view) => {
      if (get().lastFigure !== view) set({ lastFigure: view });
    },
    setQuery: (query) => {
      if (get().query !== query) set({ query });
    },
    setSlot: (id, el) => {
      const slots = get().slots;
      if ((slots[id] ?? null) === el) return;
      // 【なぜ】外れた描き場所は項目ごと除く（undefined を残さない）。
      const rest = Object.fromEntries(Object.entries(slots).filter(([key]) => key !== id));
      set({ slots: el === null ? rest : { ...rest, [id]: el } });
    },
    send: (command) => {
      seq += 1;
      set({ command: { ...command, seq } });
    },
  }));
}

/** アプリ全体の骨格のストア。 */
export const shellStore = createShellStore();

/**
 * 骨格のストアの一部を購読する。
 *
 * @param selector - 取り出す値を選ぶ関数
 * @returns 選んだ値
 */
export function useShell<T>(selector: (s: ShellState) => T): T {
  return useStore(shellStore, selector);
}
