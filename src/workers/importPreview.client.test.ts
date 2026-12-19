/**
 * importPreview.client の振る舞いのテスト（FR-IN-06、NFR-03、設計書 D-86）。
 *
 * Worker は起動せず、偽の Worker に差し替える（本物の Worker は E2E で確かめる）。
 */
import { describe, expect, it } from 'vitest';
import {
  createImportPreviewClient,
  isImportWorkerFailure,
  type ImportPreviewWorkerHandle,
} from './importPreview.client';
import type { ImportPreview, ImportPreviewRequest } from '../io/table/preview';
import type { ImportPreviewOutcome } from './importPreview.worker';
import { errorText, localized } from '../core/util/localized';

const request: ImportPreviewRequest = {
  mode: 'single',
  first: { table: { headers: [], rows: [], warnings: [] }, columns: [], name: 't' },
  second: null,
  sourceType: 'person',
  targetType: 'person',
  graphMode: 'directed',
  missingTokens: [],
  title: 't',
};
const preview: ImportPreview = {
  dataset: null,
  warnings: [],
  settings: { missingTokens: [], columnCalendars: [] },
};

/**
 * 偽の Worker。settle で保留中の変換に結果を返す。起動と terminate の回数を数える。
 *
 * @returns 偽の Worker の起動関数と、状態を読む・動かす関数
 */
function fakeWorkers(): {
  spawn: () => ImportPreviewWorkerHandle;
  spawned: () => number;
  terminated: () => number;
  settle: (outcome: ImportPreviewOutcome) => void;
  fail: (error: Error) => void;
} {
  let spawned = 0;
  let terminated = 0;
  const resolvers: ((outcome: ImportPreviewOutcome) => void)[] = [];
  const failureListeners: ((error: Error) => void)[] = [];
  return {
    spawn: () => {
      spawned++;
      return {
        api: {
          preview: () =>
            new Promise<ImportPreviewOutcome>((resolve) => {
              resolvers.push(resolve);
            }),
        },
        terminate: () => {
          terminated++;
        },
        onFailure: (listener) => {
          failureListeners.push(listener);
        },
      };
    },
    spawned: () => spawned,
    terminated: () => terminated,
    settle: (outcome) => {
      resolvers.splice(0).forEach((r) => {
        r(outcome);
      });
    },
    fail: (error) => {
      failureListeners.forEach((l) => {
        l(error);
      });
    },
  };
}

describe('NFR-03: 読み込みの変換の client（T4-17）', () => {
  it('NFR-03: run は Worker の変換の結果を返し、Worker を使い回す', async () => {
    const w = fakeWorkers();
    const client = createImportPreviewClient(w.spawn);
    const p1 = client.run(request);
    w.settle({ ok: true, preview });
    await expect(p1).resolves.toEqual(preview);
    const p2 = client.run(request);
    w.settle({ ok: true, preview });
    await expect(p2).resolves.toEqual(preview);
    expect(w.spawned()).toBe(1);
  });

  it('FR-IN-06: 変換の失敗は、種類と訳す前の文を戻した例外で reject する', async () => {
    const w = fakeWorkers();
    const client = createImportPreviewClient(w.spawn);
    const p = client.run(request);
    const text = localized('io.error.xlsxOnly');
    w.settle({ ok: false, error: { name: 'RangeError', message: 'xlsx だけ', text } });
    const failure: unknown = await p.catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(RangeError);
    expect(errorText(failure)).toEqual(text);
    // 変換の失敗は Worker の失敗ではない（列の設定の確認を案内する）
    expect(isImportWorkerFailure(failure)).toBe(false);
  });

  it('NFR-03: cancel は保留中の変換を AbortError で reject し、Worker を止め、次は作り直す', async () => {
    const w = fakeWorkers();
    const client = createImportPreviewClient(w.spawn);
    const stale = client.run(request);
    client.cancel();
    await expect(stale).rejects.toMatchObject({ name: 'AbortError' });
    expect(w.terminated()).toBe(1);
    // 止めた Worker の結果が後から届いても、決着し直さない。
    w.settle({ ok: true, preview });
    const fresh = client.run(request);
    expect(w.spawned()).toBe(2);
    w.settle({ ok: true, preview });
    await expect(fresh).resolves.toEqual(preview);
  });

  it('NFR-03: 変換していないときの cancel は、待っている Worker を止めない', async () => {
    const w = fakeWorkers();
    const client = createImportPreviewClient(w.spawn);
    const p = client.run(request);
    w.settle({ ok: true, preview });
    await p;
    client.cancel();
    expect(w.terminated()).toBe(0);
  });

  it('NFR-03: Worker の失敗（error イベント）で、保留中の変換を reject する', async () => {
    const w = fakeWorkers();
    const client = createImportPreviewClient(w.spawn);
    const p = client.run(request);
    w.fail(new Error('読めない'));
    const failure: unknown = await p.catch((e: unknown) => e);
    // 列の設定の不備と区別できる（画面は再試行を案内する。PR #90 のレビュー）
    expect(isImportWorkerFailure(failure)).toBe(true);
    expect(failure).toMatchObject({ message: '読めない' });
    expect(w.terminated()).toBe(1);
  });

  it('NFR-03: Worker を作れないときは reject する（例外を投げない）', async () => {
    const client = createImportPreviewClient(() => {
      throw new Error('Worker がありません');
    });
    const failure: unknown = await client.run(request).catch((e: unknown) => e);
    expect(isImportWorkerFailure(failure)).toBe(true);
    expect(failure).toMatchObject({ message: 'Worker がありません' });
  });
});
