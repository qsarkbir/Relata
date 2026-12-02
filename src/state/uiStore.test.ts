import { describe, expect, it, vi } from 'vitest';
import { createUiStore } from './uiStore';
import { createDataStore } from './dataStore';
import { sampleDataset } from '../core/model/fixtures/sampleDataset';

const L = { key: 'app.title' } as const;
const L2 = { key: 'app.tagline' } as const;

describe('uiStore', () => {
  it('FR-UI-01: 最初の言語を渡せて、setLocale で変えられる', () => {
    const s = createUiStore('en');
    expect(s.getState().locale).toBe('en');
    s.getState().setLocale('ja');
    expect(s.getState().locale).toBe('ja');
  });

  it('FR-UI-03: startTask は異なる ID を返し、一覧に入る', () => {
    const s = createUiStore();
    const a = s.getState().startTask(L);
    const b = s.getState().startTask(L2);
    expect(a).not.toBe(b);
    expect(s.getState().tasks.map((t) => t.label.key)).toEqual(['app.title', 'app.tagline']);
  });

  it('FR-UI-03: updateTask は進み具合を 0〜1 に丸めて更新し、省略で不定に戻す', () => {
    const s = createUiStore();
    const id = s.getState().startTask(L);
    s.getState().updateTask(id, 0.5);
    expect(s.getState().tasks[0]?.fraction).toBe(0.5);
    s.getState().updateTask(id, 3);
    expect(s.getState().tasks[0]?.fraction).toBe(1);
    s.getState().updateTask(id);
    expect(s.getState().tasks[0]?.fraction).toBeUndefined();
    s.getState().updateTask(id, 0.4);
    s.getState().updateTask(id, Number.NaN);
    expect(s.getState().tasks[0]?.fraction).toBeUndefined();
  });

  it('FR-UI-03: 未知の ID の更新と終了は無視する', () => {
    const s = createUiStore();
    const id = s.getState().startTask(L);
    const before = s.getState().tasks;
    s.getState().updateTask(999, 0.1);
    expect(s.getState().tasks).toBe(before);
    s.getState().endTask(999);
    expect(s.getState().tasks).toHaveLength(1);
    s.getState().endTask(id);
    expect(s.getState().tasks).toHaveLength(0);
  });

  it('FR-UI-03: 取り消すと cancel が呼ばれ一覧から消える', () => {
    const s = createUiStore();
    const cancel = vi.fn();
    const id = s.getState().startTask(L, cancel);
    s.getState().cancelTask(id);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(s.getState().tasks).toHaveLength(0);
  });

  it('FR-UI-03: cancel が無い処理は取り消しても残る', () => {
    const s = createUiStore();
    const id = s.getState().startTask(L);
    s.getState().cancelTask(id);
    expect(s.getState().tasks).toHaveLength(1);
  });

  it('FR-UI-05: ダイアログを開閉できる', () => {
    const s = createUiStore();
    s.getState().setOpenDialog('about');
    expect(s.getState().openDialog).toBe('about');
    s.getState().setOpenDialog(null);
    expect(s.getState().openDialog).toBeNull();
  });

  it('FR-UI-02 / D-63: 左パネルは開いた状態で「絞り込み」から始まり、畳んで開ける', () => {
    const s = createUiStore();
    expect(s.getState().panelOpen).toBe(true);
    expect(s.getState().panelTab).toBe('filter');
    s.getState().setPanelOpen(false);
    expect(s.getState().panelOpen).toBe(false);
    // タブを選ぶと、畳んでいても開く。
    s.getState().showPanelTab('metrics');
    expect(s.getState().panelOpen).toBe(true);
    expect(s.getState().panelTab).toBe('metrics');
  });

  it('D-63: 選択や設定から移ったタブは「戻る」で直前のタブへ戻る', () => {
    const s = createUiStore();
    s.getState().showPanelTab('metrics');
    s.getState().showPanelTab('detail', true);
    expect(s.getState().panelBack).toBe('metrics');
    // 同じタブへもう一度移っても、戻る先は変えない。
    s.getState().showPanelTab('detail', true);
    expect(s.getState().panelBack).toBe('metrics');
    s.getState().panelGoBack();
    expect(s.getState().panelTab).toBe('metrics');
    expect(s.getState().panelBack).toBeNull();
    // 数段覚える（指標 → 詳細 → 表示 と移り、表示を閉じると詳細へ、さらに戻ると指標へ）。
    s.getState().showPanelTab('detail', true);
    s.getState().showPanelTab('display', true);
    s.getState().panelGoBack();
    expect(s.getState().panelTab).toBe('detail');
    expect(s.getState().panelBack).toBe('metrics');
    s.getState().panelGoBack();
    expect(s.getState().panelTab).toBe('metrics');
    // 覚えていなければ「絞り込み」へ。
    s.getState().panelGoBack();
    expect(s.getState().panelTab).toBe('filter');
  });

  it('D-63: 利用者がタブを選んだときは戻る先を消す。同じ値なら購読を呼ばない', () => {
    const s = createUiStore();
    let calls = 0;
    s.subscribe(() => {
      calls += 1;
    });
    s.getState().setPanelOpen(true);
    s.getState().showPanelTab('filter');
    expect(calls).toBe(0);
    s.getState().showPanelTab('display', true);
    s.getState().showPanelTab('metrics');
    expect(s.getState().panelBack).toBeNull();
  });

  it('FR-IN-02: 読み込みの要求は通し番号を進める', () => {
    const s = createUiStore();
    s.getState().requestImport();
    s.getState().requestImport();
    expect(s.getState().importRequest).toBe(2);
  });
});

describe('dataStore', () => {
  it('FR-UI-01: 最初は null で、置き換えられる', () => {
    const s = createDataStore();
    expect(s.getState().dataset).toBeNull();
    const ds = sampleDataset();
    s.getState().setDataset(ds);
    expect(s.getState().dataset).toBe(ds);
    s.getState().setDataset(null);
    expect(s.getState().dataset).toBeNull();
  });
});
