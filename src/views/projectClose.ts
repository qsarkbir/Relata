import { clearProject, uiStore } from '../state';
import { mapGateStore } from './mapGate';
import { DEFAULT_TARGETS } from './projectLoad';

/**
 * 今のプロジェクトを閉じ、最初の画面（データを読み込む前の画面）に戻す（FR-PJ-05、D-89）。
 *
 * 【なぜ】自動保存は app が持つので、ここでは消さない（views は app を import しない。D-26）。
 * 呼ぶ側が、閉じた後に消す。読み込み中のファイルや見本は、データが替わったことに気づいて自分で止まる。
 */
export function closeProject(): void {
  // 前のプロジェクトの地図のタイルの許可待ちも終える（次のデータには関係しない）。
  mapGateStore.getState().release();
  const { data, filter, notice, ...views } = DEFAULT_TARGETS;
  clearProject(data, filter, views);
  notice.getState().projectClosed();
  uiStore.getState().showPanelTab('filter');
}
