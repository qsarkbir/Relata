import { uiStore } from '../../state';
import type { PanelTab } from '../../state';

/**
 * 左パネルのタブを開き、その中の要素へフォーカスを移す。
 *
 * @param tab - 開くタブ
 * @param targetId - フォーカスを移す要素の ID
 */
export function revealInPanel(tab: PanelTab, targetId: string): void {
  uiStore.getState().showPanelTab(tab, true);
  // 【なぜ】タブを開いた後の描画を待ってから移る。折りたたんだ節（details）なら開き、見出しへ移る。
  requestAnimationFrame(() => {
    const el = document.getElementById(targetId);
    if (el instanceof HTMLDetailsElement) {
      el.open = true;
      el.querySelector('summary')?.focus();
      return;
    }
    el?.scrollIntoView({ block: 'nearest' });
    el?.focus();
  });
}
