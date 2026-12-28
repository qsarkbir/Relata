import { describe, expect, it, vi } from 'vitest';
import { sampleDataset } from '../core/model/fixtures/sampleDataset';
import { createDataStore, createUiStore } from '../state';
import type { PreviousAutosave } from '../state';
import { beginSession } from './startup';

/**
 * 偽の自動保存とストアで起動する。
 *
 * @param options - 保存の有無、設定、保存の有無を調べている間に起きること（`during`）
 * @returns 起動した後の画面の状態と、復元の記録
 */
async function begin(options: {
  readonly saved: PreviousAutosave;
  readonly dialogHidden?: boolean;
  readonly during?: (stores: {
    data: ReturnType<typeof createDataStore>;
    ui: ReturnType<typeof createUiStore>;
  }) => void;
}) {
  const data = createDataStore();
  const ui = createUiStore();
  ui.getState().setStartDialogHidden(options.dialogHidden ?? false);
  const restore = vi.fn(() => Promise.resolve());
  const inspect = vi.fn(() => {
    options.during?.({ data, ui });
    return Promise.resolve(options.saved);
  });
  await beginSession({
    autosave: { inspect, restore },
    data,
    ui,
  });
  return { ui: ui.getState(), restore };
}

describe('beginSession', () => {
  it('FR-PJ-06: ダイアログを開き、復元はしない。前回の自動保存の有無（分からないときを含む）を渡す', async () => {
    for (const saved of ['found', 'none', 'unknown'] as const) {
      const { ui, restore } = await begin({ saved });
      expect(ui.openDialog).toBe('start');
      expect(ui.previousAutosave).toBe(saved);
      expect(restore).not.toHaveBeenCalled();
    }
  });

  it('FR-PJ-06 / FR-PJ-02: 「次回から表示しない」のときは、ダイアログを開かずに復元する', async () => {
    const { ui, restore } = await begin({ saved: 'found', dialogHidden: true });
    expect(ui.openDialog).toBeNull();
    expect(restore).toHaveBeenCalledOnce();
  });

  it('FR-PJ-06: 調べている間に利用者が何かを始めていたら、割り込まない', async () => {
    const opened = await begin({
      saved: 'found',
      during: ({ data }) => {
        data.getState().setDataset(sampleDataset());
      },
    });
    expect(opened.ui.openDialog).toBeNull();
    const importing = await begin({
      saved: 'found',
      during: ({ ui }) => {
        ui.getState().requestImport();
      },
    });
    expect(importing.ui.openDialog).toBeNull();
    const about = await begin({
      saved: 'found',
      during: ({ ui }) => {
        ui.getState().setOpenDialog('about');
      },
    });
    expect(about.ui.openDialog).toBe('about');
  });
});
