import type { StoreApi } from 'zustand/vanilla';
import type { DataState, UiState } from '../state';
import type { Autosave } from './autosave';

const STORAGE_KEY = 'relata.startDialog';
const HIDDEN = 'hidden';

/**
 * 起動時のダイアログを出さない設定か（「次回から表示しない」。FR-PJ-06）。
 *
 * @returns 出さないなら true。設定が無い、または読めないときは false
 */
export function isStartDialogHidden(): boolean {
  // 【なぜ】プライベートモードや設定によっては localStorage に触れただけで例外になる。使えなくても動かす。
  try {
    return window.localStorage.getItem(STORAGE_KEY) === HIDDEN;
  } catch {
    return false;
  }
}

/**
 * 「次回から表示しない」の選択を、このブラウザに保存する。失敗しても無視する（次回もダイアログが出るだけ）。
 *
 * @param hidden - 出さないなら true
 */
export function saveStartDialogHidden(hidden: boolean): void {
  try {
    if (hidden) window.localStorage.setItem(STORAGE_KEY, HIDDEN);
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 保存できなくても、この回の動作には影響しない。
  }
}

/** {@link beginSession} の部品。 */
export interface SessionDeps {
  readonly autosave: Pick<Autosave, 'inspect' | 'restore'>;
  readonly data: StoreApi<DataState>;
  readonly ui: StoreApi<UiState>;
  /** 起動時のダイアログを出さない設定か。 */
  readonly dialogHidden: boolean;
}

/**
 * アプリの起動時に、何から始めるかを決める（FR-PJ-06、D-95）。
 *
 * - ダイアログを出さない設定なら、前回の自動保存があればそのまま復元する（FR-PJ-02）。
 * - それ以外は、前回の自動保存の有無を調べてから、起動時のダイアログを開く。復元は利用者が選んでから行う。
 *
 * @param deps - 自動保存、ストア、設定
 */
// 【TS】`Pick<Autosave, 'inspect' | 'restore'>` は、型から指定した項目だけを取り出すユーティリティ型。
//       使う操作だけを求めるので、テストで偽物を作りやすい。
export async function beginSession({
  autosave,
  data,
  ui,
  dialogHidden,
}: SessionDeps): Promise<void> {
  if (dialogHidden) {
    await autosave.restore();
    return;
  }
  // 【なぜ】有無が分かってから開く。先に開くと、「前回の続き」が後から押せるようになり、フォーカスも動く。
  const canResume = await autosave.inspect();
  // 【なぜ】調べている間に利用者が何かを始めていたら、その作業に割り込まない（D-33 (2) と同じ考え方）。
  const { openDialog, importRequest, showStartDialog } = ui.getState();
  if (data.getState().dataset !== null || openDialog !== null || importRequest > 0) return;
  showStartDialog(canResume);
}
