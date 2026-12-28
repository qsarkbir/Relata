import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toFilterId } from '../core/filter';
import { binDayRange, makeTimeAxis } from '../core/time';
import { sampleDataset } from '../core/model/fixtures/sampleDataset';
import {
  bindFilterToData,
  createDataStore,
  createDisplayStore,
  createFilterStore,
  createMapViewStore,
  createTimeStore,
  createUiStore,
  selectFilterState,
} from '../state';
import { createProjectNoticeStore } from '../views/projectNotice';
import { AUTOSAVE_DELAY_MS, createAutosave } from './autosave';
import type { AutosaveStorage } from './autosave';
import { createIdbStorage } from './idbStorage';

function setup(storage: AutosaveStorage, otherTabsOpen?: () => Promise<boolean>) {
  const data = createDataStore();
  const filter = createFilterStore();
  bindFilterToData(filter, data);
  const notice = createProjectNoticeStore();
  const ui = createUiStore();
  const onProblem = vi.fn();
  const display = createDisplayStore();
  const auto = createAutosave({
    targets: { data, filter, notice, display },
    storage,
    now: () => '2026-11-19T00:00:00.000Z',
    onProblem,
    ui,
    ...(otherTabsOpen === undefined ? {} : { otherTabsOpen }),
  });
  return { data, filter, notice, onProblem, ui, auto, display };
}

function memory(): AutosaveStorage & { value: string | null; saves: number } {
  const m = {
    value: null as string | null,
    saves: 0,
    load: () => Promise.resolve(m.value),
    save: (t: string, expected: string | null) => {
      if (m.value !== null && m.value !== expected) return Promise.resolve(false);
      m.value = t;
      m.saves++;
      return Promise.resolve(true);
    },
    clear: (expected?: string) => {
      if (m.value !== null && expected !== undefined && m.value !== expected)
        return Promise.resolve(false);
      m.value = null;
      return Promise.resolve(true);
    },
  };
  return m;
}

describe('autosave', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('FR-PJ-02: 変更の 1 秒後に 1 回だけ保存する（続けて変えると待ち直す）', async () => {
    const mem = memory();
    const { data, filter, auto } = setup(mem);
    auto.start();
    data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS - 1);
    expect(mem.saves).toBe(0);
    filter.getState().setShowIsolated(true); // ここで待ち直し
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS - 1);
    expect(mem.saves).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(mem.saves).toBe(1);
  });

  it('FR-TM-09 / FR-PJ-02: 暦を替えると保存が予約され、復元で暦が戻る', async () => {
    const mem = memory();
    const a = setup(mem);
    a.auto.start();
    a.data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    const before = mem.saves;
    a.display.getState().setCalendar('hijri');
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(mem.saves).toBe(before + 1);
    const b = setup(mem);
    await b.auto.restore();
    expect(b.display.getState().calendar).toBe('hijri');
  });

  it('FR-PJ-02: データが無いうちは何も保存しない（前回の保存を空で上書きしない）', async () => {
    const mem = memory();
    mem.value = 'old';
    const { filter, auto } = setup(mem);
    auto.start();
    filter.getState().setShowIsolated(true);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS * 2);
    expect(mem.value).toBe('old');
  });

  it('FR-PJ-02: 保存した内容を restore で復元でき、フィルタも戻る', async () => {
    const mem = memory();
    const a = setup(mem);
    a.auto.start();
    a.data.getState().setDataset(sampleDataset());
    a.filter.getState().add({
      id: toFilterId('x'),
      kind: 'category',
      target: 'node',
      attr: 'role',
      include: [{ kind: 'value', value: 'qadi' }],
    });
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);

    const b = setup(mem);
    await b.auto.restore();
    expect(b.data.getState().dataset?.meta.title).toBe(sampleDataset().meta.title);
    expect(selectFilterState(b.filter.getState()).filters).toHaveLength(1);
    expect(b.notice.getState().report).toMatchObject({ source: 'autosave' });
  });

  it('FR-PJ-02: 壊れた保存でも restore は例外を投げず、失敗を知らせる', async () => {
    const mem = memory();
    mem.value = '{broken';
    const { data, notice, auto } = setup(mem);
    await expect(auto.restore()).resolves.toBeUndefined();
    expect(data.getState().dataset).toBeNull();
    expect(notice.getState().notice).toMatchObject({ kind: 'failed', source: 'autosave' });
  });

  it('FR-PJ-02: 保存先が使えなくても、知らせは一度だけで、動作は続く', async () => {
    const bad: AutosaveStorage = {
      load: () => Promise.reject(new Error('no')),
      save: () => Promise.reject(new Error('no')),
      clear: () => Promise.reject(new Error('no')),
    };
    const { data, onProblem, auto } = setup(bad);
    await auto.restore();
    auto.start();
    data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(onProblem).toHaveBeenCalledTimes(1);
    expect(onProblem).toHaveBeenCalledWith('unavailable');
    expect(data.getState().dataset).not.toBeNull();
  });

  it('FR-PJ-02: flush は待っている保存をすぐ行い、clear は保存を消して待ちも捨てる', async () => {
    const mem = memory();
    const { data, auto } = setup(mem);
    auto.start();
    data.getState().setDataset(sampleDataset());
    await auto.flush();
    expect(mem.saves).toBe(1);
    data.getState().setDataset(sampleDataset());
    await auto.clear();
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(mem.value).toBeNull();
  });

  it('FR-PJ-02: IndexedDB が無い環境の保存先は reject する（呼ぶ側が知らせる）', async () => {
    const s = createIdbStorage(undefined);
    await expect(s.load()).rejects.toThrow();
    await expect(s.save('x', null)).rejects.toThrow();
  });

  it('FR-PJ-02: 容量の不足は quota として、種類ごとに一度だけ知らせる', async () => {
    const full: AutosaveStorage = {
      ...memory(),
      save: () => Promise.reject(new DOMException('full', 'QuotaExceededError')),
    };
    const { data, onProblem, auto } = setup(full);
    auto.start();
    for (let i = 0; i < 2; i++) {
      data.getState().setDataset(sampleDataset());
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    }
    expect(onProblem.mock.calls).toEqual([['quota']]);
  });

  it('FR-PJ-02: 別のタブが後から自動保存していたら上書きせず、このタブの自動保存を止めて知らせる', async () => {
    // 【なぜ】2 つのタブが同じ保存先を共有する（レビュー C-01）。
    const mem = memory();
    const a = setup(mem);
    const b = setup(mem);
    await a.auto.restore();
    await b.auto.restore();
    a.auto.start();
    b.auto.start();
    a.data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    const fromA = mem.value;
    expect(fromA).not.toBeNull();
    // タブ B は A の保存を知らないまま変更する → A の保存を上書きしない。
    b.data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(mem.value).toBe(fromA);
    expect(b.onProblem.mock.calls).toEqual([['conflict']]);
    // A は自分の保存の上に、続けて保存できる。
    a.data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(mem.saves).toBe(2);
    expect(a.onProblem).not.toHaveBeenCalled();
    // B は止まったまま（以後も書かない）。
    b.data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(mem.saves).toBe(2);
  });

  it('FR-PJ-02: 保存先が空（消した後）なら、別のタブがあっても保存する', async () => {
    const mem = memory();
    mem.value = 'old';
    const a = setup(mem);
    await a.auto.restore();
    a.auto.start();
    mem.value = null;
    a.data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(mem.saves).toBe(1);
    expect(a.onProblem).not.toHaveBeenCalledWith('conflict');
  });

  it('FR-PJ-02: いったん保存に成功した後にまた失敗したら、もう一度知らせる', async () => {
    let fail = true;
    const flaky: AutosaveStorage = {
      ...memory(),
      save: () =>
        fail
          ? Promise.reject(new DOMException('full', 'QuotaExceededError'))
          : Promise.resolve(true),
    };
    const { data, onProblem, auto } = setup(flaky);
    auto.start();
    const step = async (): Promise<void> => {
      data.getState().setDataset(sampleDataset());
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    };
    await step();
    fail = false;
    await step();
    fail = true;
    await step();
    expect(onProblem.mock.calls).toEqual([['quota'], ['quota']]);
  });

  it('FR-PJ-02: clear は進行中の保存の完了を待ってから消す', async () => {
    const order: string[] = [];
    let release: () => void = () => undefined;
    const slow: AutosaveStorage = {
      load: () => Promise.resolve(null),
      save: () =>
        new Promise<boolean>((resolve) => {
          release = () => {
            order.push('save-done');
            resolve(true);
          };
        }),
      clear: () => {
        order.push('clear');
        return Promise.resolve(true);
      },
    };
    const { data, auto } = setup(slow);
    auto.start();
    data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS); // 保存が始まって止まっている
    const cleared = auto.clear();
    await vi.advanceTimersByTimeAsync(10);
    expect(order).toEqual([]);
    release();
    await expect(cleared).resolves.toBe(true);
    expect(order).toEqual(['save-done', 'clear']);
  });

  it('FR-PJ-02: clear を待っている間に次の保存が始まっても、それが終わってから消す', async () => {
    const order: string[] = [];
    const releases: (() => void)[] = [];
    const slow: AutosaveStorage = {
      load: () => Promise.resolve(null),
      save: () =>
        new Promise<boolean>((resolve) => {
          const n = releases.length + 1;
          releases.push(() => {
            order.push(`save-${String(n)}-done`);
            resolve(true);
          });
        }),
      clear: () => {
        order.push('clear');
        return Promise.resolve(true);
      },
    };
    const { data, filter, auto } = setup(slow);
    auto.start();
    data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS); // 1 つ目の保存が止まっている
    const cleared = auto.clear();
    // 操作: 待っている間にフィルタを変え、1 秒後に 2 つ目の保存を予約する（1 つ目の後に始まる）。
    filter.getState().setShowIsolated(!selectFilterState(filter.getState()).showIsolated);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(releases).toHaveLength(1);
    // 期待: 1 つ目が終わっても、2 つ目が残っているので、まだ消さない。
    releases[0]?.();
    await vi.advanceTimersByTimeAsync(10);
    expect(releases).toHaveLength(2);
    expect(order).toEqual(['save-1-done']);
    releases[1]?.();
    await expect(cleared).resolves.toBe(true);
    expect(order).toEqual(['save-1-done', 'save-2-done', 'clear']);
  });

  it('FR-PJ-02: flush の後でも clear は待ち続けない', async () => {
    const m = memory();
    const { data, auto } = setup(m);
    auto.start();
    data.getState().setDataset(sampleDataset());
    await auto.flush();
    await expect(auto.clear()).resolves.toBe(true);
    expect(m.value).toBeNull();
  });

  it('FR-PJ-02: 消すのに失敗したら false を返す', async () => {
    const bad: AutosaveStorage = { ...memory(), clear: () => Promise.reject(new Error('x')) };
    const { auto } = setup(bad);
    await expect(auto.clear()).resolves.toBe(false);
  });

  it('FR-PJ-05: 閉じると、このタブが書いた自動保存を消す（待っている保存も書かない）', async () => {
    const m = memory();
    const { data, filter, auto } = setup(m);
    auto.start();
    data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(m.value).not.toBeNull();
    // 操作: 保存待ちの変更がある状態で閉じる。
    filter.getState().setShowIsolated(!selectFilterState(filter.getState()).showIsolated);
    data.getState().setDataset(null);
    await expect(auto.discard()).resolves.toBe('done');
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS * 2);
    expect(m.value).toBeNull();
    // 期待: 次のデータは、また自動保存される。
    data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(m.value).not.toBeNull();
  });

  it('FR-PJ-05: 閉じても、別のタブが後から保存した作業は消さない（C-01）', async () => {
    const m = memory();
    const { data, auto } = setup(m);
    auto.start();
    data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    m.value = '別のタブの作業';
    data.getState().setDataset(null);
    await expect(auto.discard()).resolves.toBe('kept');
    expect(m.value).toBe('別のタブの作業');
  });

  it('FR-PJ-05: より新しい版の自動保存で止まっているときは、閉じても消さない（D-33 (6)）', async () => {
    const m = memory();
    m.value = '{"app":"Relata","formatVersion":999}';
    const { data, auto, onProblem } = setup(m);
    await auto.restore();
    expect(onProblem).toHaveBeenCalledWith('stopped');
    data.getState().setDataset(sampleDataset());
    data.getState().setDataset(null);
    await expect(auto.discard()).resolves.toBe('done');
    expect(m.value).not.toBeNull();
  });

  it('FR-PJ-05: 消すのに失敗したら failed を返す', async () => {
    const m = memory();
    const { data, auto } = setup({ ...m, clear: () => Promise.reject(new Error('x')) });
    await auto.restore();
    auto.start();
    data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    data.getState().setDataset(null);
    await expect(auto.discard()).resolves.toBe('failed');
  });

  it('FR-PJ-05: 別のタブが開いている間は、復元しただけの保存も、自分が書いた保存も消さない（D-89）', async () => {
    const m = memory();
    const others = { open: true };
    const isOpen = () => Promise.resolve(others.open);
    const a = setup(m, isOpen);
    const b = setup(m, isOpen);
    // タブ A が保存し、後から開いたタブ B がそれを復元する。
    a.auto.start();
    a.data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    const saved = m.value;
    expect(saved).not.toBeNull();
    b.auto.start();
    await b.auto.restore();
    expect(b.data.getState().dataset).not.toBeNull();

    // 操作: B で閉じる。期待: A の作業の保存が残る。
    b.data.getState().setDataset(null);
    await expect(b.auto.discard()).resolves.toBe('kept');
    expect(m.value).toBe(saved);
    // 操作: 逆に、書いた側の A で閉じる。期待: B のために残る。
    a.data.getState().setDataset(null);
    await expect(a.auto.discard()).resolves.toBe('kept');
    expect(m.value).toBe(saved);
    // 操作: 別のタブが閉じた後に、もう一度消す。期待: 消える。
    others.open = false;
    await expect(b.auto.discard()).resolves.toBe('done');
    expect(m.value).toBeNull();
  });

  it('FR-PJ-05 / FR-PJ-02: 残した保存は、次のデータを開いても、別のタブが開いている間は上書きしない（D-89）', async () => {
    const m = memory();
    const others = { open: true };
    const isOpen = () => Promise.resolve(others.open);
    const a = setup(m, isOpen);
    const b = setup(m, isOpen);
    a.auto.start();
    a.data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    b.auto.start();
    await b.auto.restore();
    b.data.getState().setDataset(null);
    await expect(b.auto.discard()).resolves.toBe('kept');
    const saved = m.value;

    // 操作: B で次のデータを開く。期待: A の保存は残り、見合わせていることを知らせる。
    b.data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(m.value).toBe(saved);
    expect(m.saves).toBe(1);
    expect(b.onProblem.mock.calls).toEqual([['waiting']]);
    // 期待: 同じデータを変えただけでは、繰り返し知らせない。
    b.filter.getState().setShowIsolated(!selectFilterState(b.filter.getState()).showIsolated);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(b.onProblem).toHaveBeenCalledTimes(1);
    // 操作: もう一度閉じて、別のデータを開く。期待: 見合わせていることを、もう一度知らせる。
    b.data.getState().setDataset(null);
    await expect(b.auto.discard()).resolves.toBe('kept');
    b.data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(b.onProblem.mock.calls).toEqual([['waiting'], ['waiting']]);
    expect(m.value).toBe(saved);
    // 操作: A を閉じてから、B で変更する。期待: B の自動保存が再開する。
    others.open = false;
    b.filter.getState().setShowIsolated(!selectFilterState(b.filter.getState()).showIsolated);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(m.saves).toBe(2);
    expect(a.onProblem).not.toHaveBeenCalled();
  });

  it('FR-PJ-06: inspect は有無だけを答え、復元も変更もしない。復元しなければ、次のデータで上書きする（D-95）', async () => {
    const m = memory();
    const first = setup(m);
    await expect(first.auto.inspect()).resolves.toBe('none');
    first.auto.start();
    first.data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    const saved = m.value;

    const b = setup(m);
    b.auto.start();
    await expect(b.auto.inspect()).resolves.toBe('found');
    expect(b.data.getState().dataset).toBeNull();
    // 操作: 次のデータを開き、自動保存の前に閉じる。期待: 前回の保存は、閉じたデータのものではないので残る。
    b.data.getState().setDataset(sampleDataset());
    b.data.getState().setDataset(null);
    await expect(b.auto.discard()).resolves.toBe('done');
    expect(m.value).toBe(saved);
    // 操作: 次のデータを開いたままにする。期待: 1 秒後に上書きする。
    b.data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(m.saves).toBe(2);
    expect(b.onProblem).not.toHaveBeenCalled();
  });

  it('FR-PJ-06: 復元しなかった保存が、より新しい版なら上書きせずに止める（D-33 (6)、D-95）', async () => {
    const m = memory();
    m.value = '{"app":"Relata","formatVersion":999}';
    const { data, auto, onProblem } = setup(m);
    auto.start();
    await auto.inspect();
    data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(m.saves).toBe(0);
    expect(onProblem.mock.calls).toEqual([['stopped']]);
  });

  it('FR-PJ-06: 復元しなかった保存は、別のタブが開いている間は上書きしない（D-89、D-95）', async () => {
    const m = memory();
    const others = { open: true };
    const isOpen = () => Promise.resolve(others.open);
    const a = setup(m, isOpen);
    const b = setup(m, isOpen);
    a.auto.start();
    a.data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    b.auto.start();
    await b.auto.inspect();
    b.data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(m.saves).toBe(1);
    expect(b.onProblem.mock.calls).toEqual([['waiting']]);
    // 操作: 別のタブが閉じた後に変更する。期待: 自動保存が始まる。
    others.open = false;
    b.filter.getState().setShowIsolated(!selectFilterState(b.filter.getState()).showIsolated);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(m.saves).toBe(2);
  });

  it('FR-PJ-06 / FR-PJ-02: 別のタブが、閉じる直前に保存した作業は上書きも削除もしない（PR #102 のレビュー）', async () => {
    const m = memory();
    m.value = 'A';
    // 別のタブが、開いているかを調べている間に B を保存して閉じる。
    const closing = (): Promise<boolean> => {
      m.value = 'B';
      return Promise.resolve(false);
    };
    const t = setup(m, closing);
    t.auto.start();
    await t.auto.inspect();
    t.data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(m.value).toBe('B');
    expect(t.onProblem.mock.calls).toEqual([['conflict']]);

    // 閉じたプロジェクトの保存を消すときも同じ。
    const m2 = memory();
    const u = setup(m2, () => {
      m2.value = 'B';
      return Promise.resolve(false);
    });
    u.auto.start();
    u.data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    u.data.getState().setDataset(null);
    await expect(u.auto.discard()).resolves.toBe('kept');
    expect(m2.value).toBe('B');
  });

  describe('FR-PJ-06 / FR-PJ-02: 保存先の中身を確かめられない間は書かない（PR #102 のレビュー）', () => {
    const NEWER = '{"app":"Relata","formatVersion":999}';

    it.each([
      ['起動時の読み取りだけが失敗', 1],
      ['保存の直前の読み取りだけが失敗', 2],
    ])('%s: 新しい版の保存を残し、次の変更で確かめて止まる', async (_label, failing) => {
      const m = memory();
      m.value = NEWER;
      let reads = 0;
      const t = setup({
        ...m,
        load: () => {
          reads++;
          return reads === failing ? Promise.reject(new Error('x')) : Promise.resolve(NEWER);
        },
        save: m.save,
      });
      t.auto.start();
      await t.auto.inspect();
      for (let i = 0; i < 2; i++) {
        t.data.getState().setDataset(sampleDataset());
        await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
      }
      expect(m.saves).toBe(0);
      expect(m.value).toBe(NEWER);
      expect(t.onProblem.mock.calls).toEqual([['unavailable'], ['stopped']]);
    });

    it('起動時の読み取りが終わる前にデータを開いて flush しても、読み取りを待ってから確かめる', async () => {
      const m = memory();
      m.value = NEWER;
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const t = setup({ ...m, load: () => gate.then(() => NEWER), save: m.save });
      t.auto.start();
      const inspected = t.auto.inspect();
      t.data.getState().setDataset(sampleDataset());
      const flushed = t.auto.flush();
      await vi.advanceTimersByTimeAsync(10);
      expect(m.saves).toBe(0);
      release();
      await inspected;
      await flushed;
      expect(m.saves).toBe(0);
      expect(m.value).toBe(NEWER);
      expect(t.onProblem.mock.calls).toEqual([['stopped']]);
    });

    /**
     * 前回の保存 A を置き、起動時の読み取りだけを失敗させてから、別のデータ B を開く。
     *
     * @param previous - 保存先に残っている前回の保存。無ければ null
     * @returns 保存先と、組み立てた自動保存
     */
    async function openAfterFailedInspect(previous: string | null) {
      const m = memory();
      m.value = previous;
      let fail = true;
      const t = setup({
        ...m,
        load: () => (fail ? Promise.reject(new Error('x')) : Promise.resolve(m.value)),
        save: m.save,
      });
      t.auto.start();
      await expect(t.auto.inspect()).resolves.toBe('unknown');
      fail = false;
      t.data.getState().setDataset({ ...sampleDataset(), meta: { title: 'B' } });
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
      return { m, t };
    }

    /**
     * 普通の版の保存を作る（題名は見本のもの）。
     *
     * @returns 保存した中身
     */
    async function normalSave(): Promise<string> {
      const m = memory();
      const t = setup(m);
      t.auto.start();
      t.data.getState().setDataset(sampleDataset());
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
      if (m.value === null) throw new Error('保存されていません');
      return m.value;
    }

    it('読めるようになり、保存先が空なら、そのまま自動保存を始める', async () => {
      const { m, t } = await openAfterFailedInspect(null);
      expect(m.value).toContain('"B"');
      expect(t.onProblem.mock.calls).toEqual([['unavailable']]);
    });

    it('読めるようになって前回の保存が見つかったら、選ぶまで上書きしない。上書きを選ぶと保存する', async () => {
      const previous = await normalSave();
      const { m, t } = await openAfterFailedInspect(previous);
      expect(t.onProblem.mock.calls).toEqual([['unavailable'], ['found']]);
      // 操作: 選ばずに変更を続ける。期待: 残ったまま。
      t.filter.getState().setShowIsolated(true);
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
      expect(m.value).toBe(previous);
      // 操作: 上書きを選ぶ。期待: すぐに保存し、以後も続ける。
      await t.auto.overwrite();
      expect(m.value).toContain('"B"');
      t.filter.getState().setShowIsolated(false);
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
      expect(m.value).toContain('"showIsolated":false');
    });

    it('見つかった前回の保存を開くと、今のデータを置き換え、以後はそれを自動保存する', async () => {
      const previous = await normalSave();
      const { m, t } = await openAfterFailedInspect(previous);
      await t.auto.restore();
      expect(t.data.getState().dataset?.meta.title).toBe(sampleDataset().meta.title);
      expect(m.value).toBe(previous);
      t.filter.getState().setShowIsolated(true);
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
      expect(m.value).not.toBe(previous);
      expect(m.value).not.toContain('"B"');
    });
  });

  it('FR-PJ-02: 残した保存の後も、元のタブは自動保存を続けられる（D-89）', async () => {
    const m = memory();
    const isOpen = () => Promise.resolve(true);
    const a = setup(m, isOpen);
    const b = setup(m, isOpen);
    a.auto.start();
    a.data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    await b.auto.restore();
    b.data.getState().setDataset(null);
    await b.auto.discard();
    a.filter.getState().setShowIsolated(!selectFilterState(a.filter.getState()).showIsolated);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(m.saves).toBe(2);
    expect(a.onProblem).not.toHaveBeenCalled();
  });

  it('FR-PJ-02: 読み取りの間に利用者がデータを入れたら、復元は適用しない', async () => {
    const src = memory();
    const a = setup(src);
    a.auto.start();
    a.data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);

    let resolveLoad: (v: string | null) => void = () => undefined;
    const slowLoad: AutosaveStorage = {
      ...memory(),
      load: () =>
        new Promise<string | null>((resolve) => {
          resolveLoad = resolve;
        }),
    };
    const b = setup(slowLoad);
    const restoring = b.auto.restore();
    expect(b.ui.getState().tasks).toHaveLength(1); // 復元の進行表示
    const mine = { ...sampleDataset(), meta: { title: '先に開いたもの' } };
    b.data.getState().setDataset(mine);
    resolveLoad(src.value);
    await restoring;
    expect(b.data.getState().dataset?.meta.title).toBe('先に開いたもの');
    expect(b.ui.getState().tasks).toHaveLength(0);
  });

  it('FR-PJ-02: 問題の訳す前の文が深すぎる入れ子でも、その文だけを捨てて復元する（PR #88 のレビュー）', async () => {
    const mem = memory();
    const a = setup(mem);
    a.auto.start();
    a.data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    // 保存された自動保存のデータに、深さ 4,000 の入れ子の text を持つ問題を足す（壊れた自動保存）。
    const saved = JSON.parse(mem.value ?? '') as {
      dataset: { nodes: { id: string }[]; issues?: unknown };
    };
    // 【なぜ】入れ子の JSON は文字列で組み立てる。オブジェクトを JSON.stringify すると、テストの側で再帰が溢れる。
    let deep = '{"key":"io.what.empty"}';
    for (let i = 0; i < 4000; i += 1)
      deep = `{"key":"io.issue.edgeSkipped","params":{"problem":${deep}}}`;
    const id = saved.dataset.nodes[0]?.id ?? '';
    const issue = {
      entity: 'node',
      id,
      code: 'invalid-value',
      severity: 'error',
      message: '日本語の文',
    };
    saved.dataset.issues = [
      { ...issue, text: '__DEEP__' },
      { ...issue, message: '浅い', text: { key: 'io.issue.columnCount' } },
    ];
    mem.value = JSON.stringify(saved).replace('"__DEEP__"', deep);

    const b = setup(mem);
    await expect(b.auto.restore()).resolves.toBeUndefined();
    const issues = b.data.getState().dataset?.issues ?? [];
    expect(issues).toHaveLength(2);
    // 深すぎる text だけを捨て、日本語の文は残す。浅い text は残す。
    expect(issues[0]).not.toHaveProperty('text');
    expect(issues[0]?.message).toBe('日本語の文');
    expect(issues[1]?.text).toEqual({ key: 'io.issue.columnCount' });
  });

  it('FR-PJ-02: 新しい版の自動保存は復元せず、自動保存を止めて上書きしない', async () => {
    const mem = memory();
    mem.value = '{"app":"Relata","formatVersion":999}';
    const { data, onProblem, auto } = setup(mem);
    auto.start();
    await auto.restore();
    expect(onProblem).toHaveBeenCalledWith('stopped');
    data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS * 2);
    expect(mem.value).toBe('{"app":"Relata","formatVersion":999}');
  });

  it('FR-PJ-02: 復元の適用は、変更として保存し直されない', async () => {
    const src = memory();
    const a = setup(src);
    a.auto.start();
    a.data.getState().setDataset(sampleDataset());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    const saves = src.saves;
    const b = setup(src);
    b.auto.start();
    await b.auto.restore();
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS * 2);
    expect(src.saves).toBe(saves);
  });

  describe('FR-TM-02: 時間の再生の保存（view.time）', () => {
    const axis = makeTimeAxis(
      'gregorian',
      [1500, 1510, 1520].map((y) => binDayRange('gregorian', y, 10)),
    );
    function withTime() {
      const mem = memory();
      const data = createDataStore();
      const filter = createFilterStore();
      bindFilterToData(filter, data);
      const time = createTimeStore(() => axis);
      const auto = createAutosave({
        targets: { data, filter, notice: createProjectNoticeStore(), time },
        storage: mem,
        now: () => '2026-11-19T00:00:00.000Z',
        onProblem: vi.fn(),
      });
      auto.start();
      data.getState().setDataset(sampleDataset());
      return { mem, data, time };
    }

    it('FR-TM-02: 再生中のコマでは保存を予約しない。一時停止したときに 1 回だけ予約する', async () => {
      const { mem, time } = withTime();
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS); // データの読み込みの保存
      const before = mem.saves;
      time.getState().play();
      // 再生中は 1 秒より長く、何コマ動いても保存しない
      for (let i = 0; i < 5; i++) {
        time.getState().tick(400);
        await vi.advanceTimersByTimeAsync(400);
      }
      expect(time.getState().playing).toBe(true);
      expect(mem.saves).toBe(before);
      time.getState().pause();
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
      expect(mem.saves).toBe(before + 1);
      expect(mem.value).toContain('"time":{"at":');
      expect(mem.value).not.toContain('playing');
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS * 3);
      expect(mem.saves).toBe(before + 1);
    });

    it('FR-TM-02: 終わりに達して止まったときも 1 回だけ予約する', async () => {
      const { mem, time } = withTime();
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
      const before = mem.saves;
      time.getState().setSpeed(100);
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
      const afterSpeed = mem.saves; // 速度の変更も保存の対象
      expect(afterSpeed).toBe(before + 1);
      time.getState().play();
      time.getState().tick(60_000); // 終わりを超える
      expect(time.getState().playing).toBe(false);
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
      expect(mem.saves).toBe(afterSpeed + 1);
    });

    it('FR-TM-02: データの置き換えで時刻が解除されると、保存を予約し、時刻は書かれない', async () => {
      const { mem, data, time } = withTime();
      // 【なぜ】時間のストアは bindTimeToData で結ぶ（本番と同じ）。
      const { bindTimeToData } = await import('../state');
      bindTimeToData(time, data);
      time.getState().step(1);
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
      expect(mem.value).toContain('"time":{"at":');
      const before = mem.saves;
      data.getState().setDataset(sampleDataset()); // 置き換え → clear
      expect(time.getState().at).toBeNull();
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
      expect(mem.saves).toBe(before + 1);
      expect(mem.value).not.toContain('"time":{"at"');
    });
  });

  describe('地図の設定（D-52、NFR-02）', () => {
    function withMap(mem: ReturnType<typeof memory> = memory()) {
      const data = createDataStore();
      const filter = createFilterStore();
      bindFilterToData(filter, data);
      const map = createMapViewStore();
      const auto = createAutosave({
        targets: { data, filter, notice: createProjectNoticeStore(), map },
        storage: mem,
        now: () => '2026-11-19T00:00:00.000Z',
        onProblem: vi.fn(),
        ui: createUiStore(),
      });
      auto.start();
      return { mem, data, map, auto };
    }

    it('NFR-02: タイルの URL の鍵は自動保存に残らず、除いた項目名だけが残る', async () => {
      const { mem, data, map } = withMap();
      data.getState().setDataset(sampleDataset());
      map.getState().patchMap({ background: 'custom' });
      map.getState().patchCustomTiles({
        url: 'https://tiles.example.test/{z}/{x}/{y}.png?access_token=SECRET123&style=old',
      });
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
      expect(mem.value).not.toBeNull();
      expect(mem.value).not.toContain('SECRET123');
      expect(mem.value).toContain('style=old');
      expect(mem.value).toContain('"removedParams":["access_token"]');
    });

    it('FR-MP-01: 表示範囲を動かすと自動保存が予約され、復元で戻る', async () => {
      const { mem, data, map } = withMap();
      data.getState().setDataset(sampleDataset());
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
      const before = mem.saves;
      map.getState().setViewport({ lon: 44, lat: 33, zoom: 5 });
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
      expect(mem.saves).toBe(before + 1);
      expect(mem.value).toContain('"viewport":{"lon":44,"lat":33,"zoom":5}');
      // 別のストアの組で復元すると、表示範囲が戻る。
      const restored = withMap(mem);
      await restored.auto.restore();
      expect(restored.map.getState().map.viewport).toEqual({ lon: 44, lat: 33, zoom: 5 });
    });
  });
});
