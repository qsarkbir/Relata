import { createStore } from 'zustand/vanilla';
import type { Locale, MessageKey, MessageParams } from '../i18n';
import { DEFAULT_LOCALE } from '../i18n';

/**
 * 開いているダイアログの種類。
 *
 * - `about`: このツールについて
 * - `export`: 書き出し（図、グラフのデータ、CSV）
 * - `save`: 保存（プロジェクトの保存と、自動保存を消す操作）
 * - `keys`: キーボード操作の一覧（FR-UI-06）
 * - `start`: スタート画面（FR-PJ-06）。{@link UiState.showStartDialog} で開く
 */
export type DialogId = 'about' | 'export' | 'save' | 'keys' | 'new' | 'samples' | 'start';

/**
 * 起動時に調べた、前回の自動保存の有無（D-95）。
 *
 * - `found`: ある
 * - `none`: 無い
 * - `unknown`: 保存先を読めず、分からない。【なぜ】「無い」と示すと、あるのに気づかず上書きさせてしまう
 */
export type PreviousAutosave = 'found' | 'none' | 'unknown';

/**
 * 処理の名前。翻訳キーと差し込みの値で持つ。
 *
 * 【なぜ】翻訳済みの文字列を持つと、言語を切り替えても進行表示が前の言語のまま残る。
 * キーで持てば、画面が表示するときの言語で翻訳できる。
 */
export interface TaskLabel {
  readonly key: MessageKey;
  readonly params?: MessageParams;
}

/** 進行中の処理 1 件（FR-UI-03）。 */
// 【TS】interface の `readonly` は「代入できない」印。状態は新しいオブジェクトで置き換える（不変）ので、書き換えの誤りを型で防ぐ。
export interface Task {
  /** `startTask` が採番した ID。 */
  readonly id: number;
  /** 画面に出す名前（翻訳キー）。 */
  readonly label: TaskLabel;
  /** 進み具合（0〜1）。分からないときは undefined で、画面は「不定」の表示にする。 */
  readonly fraction: number | undefined;
  /** 取り消す関数。無い処理は取り消しボタンを出さない。 */
  // 【TS】`(() => void) | undefined` は「引数なしで何も返さない関数、または undefined」。括弧が無いと、関数の戻り値の型の一部と読まれる。
  readonly cancel: (() => void) | undefined;
}

/**
 * 左パネルのタブ（D-63）。絞り込み・詳細（選択中の対象）・指標・表示（ビューの設定）。
 */
export type PanelTab = 'filter' | 'detail' | 'metrics' | 'display';

/** 左パネルのタブの一覧（並びの順）。 */
export const PANEL_TABS = [
  'filter',
  'detail',
  'metrics',
  'display',
] as const satisfies readonly PanelTab[];

/** uiStore の状態と操作。 */
export interface UiState {
  /** 表示言語。 */
  readonly locale: Locale;
  /** 進行中の処理の一覧（開始順）。 */
  readonly tasks: readonly Task[];
  /** 開いているダイアログ。無ければ null。 */
  readonly openDialog: DialogId | null;
  /** 起動時に調べた、前回の自動保存の有無。`found` のときだけ「前回の続き」を選べる。 */
  readonly previousAutosave: PreviousAutosave;
  /**
   * スタート画面を出さない設定か（「次回から表示しない」。D-95）。
   * 【なぜ】スタート画面と「Relata について」の 2 か所から変えるので、値はここの 1 か所で持つ。
   */
  readonly startDialogHidden: boolean;
  /**
   * 左パネル（D-62）を開いているか。
   * 【なぜ】人ごとの画面の好みで、プロジェクトの内容ではないので保存しない（D-44、方針 Q4）。
   */
  readonly panelOpen: boolean;
  /** 左パネルで開いているタブ。 */
  readonly panelTab: PanelTab;
  /**
   * 「戻る」で戻る先のタブ（直前のタブ）。無ければ null（`panelHistory` の末尾）。
   */
  readonly panelBack: PanelTab | null;
  /**
   * 「戻る」の履歴（古い順）。
   * 【なぜ】ノードを選ぶと「詳細」に、「表示・レイアウト」を押すと「表示」に移る。用が済んだら、
   *   利用者が見ていたタブへ戻す（D-63）。「指標 → 詳細 → 表示」と移ったときに、表示を閉じると詳細へ、
   *   詳細の「戻る」で指標へ戻れるよう、数段だけ覚える。利用者がタブを選んだら消す。
   */
  readonly panelHistory: readonly PanelTab[];
  /**
   * 表データの読み込み（ウィザード）を開く要求の通し番号。増えたらウィザードが開く。
   * 【なぜ】ウィザードは自分の状態（下書き）を持つ部品なので、開く操作だけを外（メニュー、空の画面）から送る。
   */
  readonly importRequest: number;
  /**
   * 左パネルを開く、または畳む。
   *
   * @param open - 開くなら true
   */
  readonly setPanelOpen: (open: boolean) => void;
  /**
   * 左パネルのタブを選ぶ（パネルが畳まれていれば開く）。
   *
   * @param tab - 選ぶタブ
   * @param remember - 今のタブを「戻る」先として覚えるなら true（選択や設定のボタンから移るとき）
   */
  readonly showPanelTab: (tab: PanelTab, remember?: boolean) => void;
  /** 「戻る」: 覚えておいたタブへ戻る。覚えていなければ「絞り込み」へ。 */
  readonly panelGoBack: () => void;
  /** 表データの読み込みを開く。 */
  readonly requestImport: () => void;
  /** 言語を変える。`localStorage` への保存と `<html lang>` の更新は app 側が `subscribe` で行う。 */
  readonly setLocale: (locale: Locale) => void;
  /**
   * 進行中の処理を登録する。
   *
   * @param label - 画面に出す名前（翻訳キーと差し込みの値）
   * @param cancel - 取り消す関数（任意）
   * @returns 処理の ID
   */
  readonly startTask: (label: TaskLabel, cancel?: () => void) => number;
  /**
   * 進み具合を更新する。未知の ID は無視し、`set` も呼ばない（終わった後に遅れて届く更新があるため。無駄な再描画も避ける）。
   *
   * @param id - `startTask` が返した ID
   * @param fraction - 0〜1 の進み具合。範囲外は丸める。省略または有限でない値（NaN など）は「不定」にする
   */
  readonly updateTask: (id: number, fraction?: number) => void;
  /**
   * 処理を一覧から外す。未知の ID は無視する。
   *
   * @param id - `startTask` が返した ID
   */
  readonly endTask: (id: number) => void;
  /**
   * 処理を取り消す。cancel を呼び、一覧から外す。cancel が無い処理は何もしない。
   *
   * @param id - `startTask` が返した ID
   */
  readonly cancelTask: (id: number) => void;
  /**
   * ダイアログを開く、または閉じる。
   *
   * @param dialog - 開くダイアログ。閉じるときは null
   */
  readonly setOpenDialog: (dialog: DialogId | null) => void;
  /**
   * スタート画面を開く。
   *
   * @param previousAutosave - 前回の自動保存の有無
   */
  readonly showStartDialog: (previousAutosave: PreviousAutosave) => void;
  /**
   * 次の起動から、スタート画面を出すかを変える。ブラウザへの保存は app 側が `subscribe` で行う。
   *
   * @param hidden - 出さないなら true
   */
  readonly setStartDialogHidden: (hidden: boolean) => void;
}

/**
 * uiStore を作る。テストごとに新しいストアを作れるよう、関数にしてある。
 *
 * @param initialLocale - 最初の言語。呼ぶ側（app）が localStorage と navigator から決めて渡す
 * @returns Zustand のストア
 */
// 【なぜ】`zustand/vanilla` を使い、React に依存しない（設計書 §4.1）。React 側は app で `useStore` から読む。
// 【なぜ】一時的な UI 状態だけを持つ。プロジェクトに保存しない（設計書 §10）。
export function createUiStore(initialLocale: Locale = DEFAULT_LOCALE) {
  // 【なぜ】ID はストアごとの連番。Date や乱数に頼らず、テストで予測できる。
  let nextId = 1;
  // 【TS】`createStore<UiState>()(…)` と呼び出しが 2 回続くのは、型引数だけを手で指定し、残りの型は推論に任せるための書き方（カリー化）。
  return createStore<UiState>()((set, get) => ({
    locale: initialLocale,
    tasks: [],
    openDialog: null,
    previousAutosave: 'none',
    startDialogHidden: false,
    panelOpen: true,
    panelTab: 'filter',
    panelBack: null,
    panelHistory: [],
    importRequest: 0,
    setPanelOpen: (open) => {
      if (get().panelOpen === open) return;
      set({ panelOpen: open });
    },
    showPanelTab: (tab, remember = false) => {
      const s = get();
      if (s.panelTab === tab && s.panelOpen) return;
      // 【なぜ】同じタブを覚えると「戻る」が何もしないので、違うタブのときだけ覚える。履歴は 4 段まで。
      const history = !remember
        ? []
        : s.panelTab === tab
          ? s.panelHistory
          : [...s.panelHistory.filter((x) => x !== s.panelTab && x !== tab), s.panelTab].slice(-4);
      set({
        panelOpen: true,
        panelTab: tab,
        panelHistory: history,
        panelBack: history.at(-1) ?? null,
      });
    },
    panelGoBack: () => {
      set((s) => {
        const history = s.panelHistory.slice(0, -1);
        return {
          panelTab: s.panelHistory.at(-1) ?? 'filter',
          panelHistory: history,
          panelBack: history.at(-1) ?? null,
          panelOpen: true,
        };
      });
    },
    requestImport: () => {
      set((s) => ({ importRequest: s.importRequest + 1 }));
    },
    setLocale: (locale) => {
      set({ locale });
    },
    startTask: (label, cancel) => {
      const id = nextId++;
      set((s) => ({ tasks: [...s.tasks, { id, label, fraction: undefined, cancel }] }));
      return id;
    },
    updateTask: (id, fraction) => {
      // 【なぜ】NaN や Infinity は進み具合として意味が無い。`<progress>` に渡すと例外や表示崩れになるので、不定にする。
      const f =
        fraction === undefined || !Number.isFinite(fraction)
          ? undefined
          : Math.min(1, Math.max(0, fraction));
      if (!get().tasks.some((t) => t.id === id)) return;
      set((s) => ({ tasks: s.tasks.map((t) => (t.id === id ? { ...t, fraction: f } : t)) }));
    },
    endTask: (id) => {
      set((s) => ({ tasks: s.tasks.filter((t) => t.id !== id) }));
    },
    cancelTask: (id) => {
      const task = get().tasks.find((t) => t.id === id);
      if (task?.cancel === undefined) return;
      // 【なぜ】先に一覧から外す。cancel が例外を投げても、画面に取り消せない処理が残らない。
      get().endTask(id);
      task.cancel();
    },
    setOpenDialog: (dialog) => {
      set({ openDialog: dialog });
    },
    showStartDialog: (previousAutosave) => {
      set({ openDialog: 'start', previousAutosave });
    },
    setStartDialogHidden: (hidden) => {
      set({ startDialogHidden: hidden });
    },
  }));
}

/** アプリ全体で使う uiStore。最初の言語は app の起動時に `setLocale` で入れる。 */
export const uiStore = createUiStore();
