import { createStore } from 'zustand/vanilla';
import type { Dataset } from '../../core/model';
import type { WizardWarning } from './model';

/** 読み込みのウィザードで確定したデータと、そのときの警告の組。 */
export interface ImportReportState {
  /** 確定したデータと警告。まだ確定していなければ null。 */
  readonly report: {
    readonly dataset: Dataset;
    readonly warnings: readonly WizardWarning[];
  } | null;
  /**
   * 確定したデータと警告を覚える。
   *
   * @param dataset - 確定したデータ
   * @param warnings - そのときの警告
   */
  readonly set: (dataset: Dataset, warnings: readonly WizardWarning[]) => void;
  /** 問題の知らせを閉じたデータ。同じデータの間は知らせを出さない（保存しない）。 */
  readonly dismissed: Dataset | null;
  /**
   * 問題の知らせを閉じる。
   *
   * @param dataset - 知らせを閉じたときのデータ
   */
  readonly dismiss: (dataset: Dataset) => void;
}

/**
 * 表の読み込みの警告（データの問題の知らせ。D-83）を、ウィザードを閉じた後も示すためのストア。
 *
 * 【なぜ】以前はウィザードの部品の中に持ち、図の上に浮かべていた。狭い画面では検索の候補やズームの
 * ボタンの上に重なって押せなかった（2026-12-12 のレビュー M-06）。ほかのお知らせと同じ欄
 * （`.shell-notices`。狭い画面では図と時間の帯の間に並ぶ）に出すため、ウィザードの外に出した。
 */
// 【TS】`createStore<T>()(…)` の 2 段の呼び出しは、zustand で型引数を明示するときの書き方。
export const importReportStore = createStore<ImportReportState>()((set) => ({
  report: null,
  set: (dataset, warnings) => {
    set({ report: { dataset, warnings } });
  },
  dismissed: null,
  dismiss: (dataset) => {
    set({ dismissed: dataset });
  },
}));
