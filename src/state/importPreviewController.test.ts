/**
 * 読み込みの変換の controller のテスト（FR-IN-06、NFR-03、設計書 D-86）。
 */
import { describe, expect, it } from 'vitest';
import { createImportPreviewController } from './importPreviewController';
import type {
  ImportPreview,
  ImportPreviewClient,
  ImportPreviewRequest,
} from '../workers/importPreview.client';

const request = { title: 't' } as unknown as ImportPreviewRequest; // 【なぜ】偽の client は中身を見ない。
/**
 * 確認画面の結果の偽物を作る。
 *
 * @param title - 見分けるための題名
 * @returns 結果
 */
function previewOf(title: string): ImportPreview {
  return {
    dataset: null,
    warnings: [],
    settings: { missingTokens: [], columnCalendars: [], encoding: title },
  };
}

/**
 * 偽の client。依頼ごとに決着の関数を覚え、cancel で保留中をすべて AbortError にする。
 *
 * @returns client と、依頼を決着させる関数、cancel の回数
 */
function fakeClient(): {
  client: ImportPreviewClient;
  resolve: (index: number, value: ImportPreview) => void;
  reject: (index: number, error: Error) => void;
  cancels: () => number;
} {
  const calls: { resolve: (v: ImportPreview) => void; reject: (e: Error) => void }[] = [];
  const open = new Set<number>();
  let cancels = 0;
  return {
    client: {
      run: () =>
        new Promise<ImportPreview>((resolve, reject) => {
          open.add(calls.length);
          calls.push({ resolve, reject });
        }),
      cancel: () => {
        cancels++;
        for (const i of open) calls[i]?.reject(new DOMException('中止', 'AbortError'));
        open.clear();
      },
    },
    resolve: (i, v) => {
      open.delete(i);
      calls[i]?.resolve(v);
    },
    reject: (i, e) => {
      open.delete(i);
      calls[i]?.reject(e);
    },
    cancels: () => cancels,
  };
}

describe('NFR-03: 読み込みの変換の controller（T4-17）', () => {
  it('NFR-03: 結果を返す', async () => {
    const f = fakeClient();
    const controller = createImportPreviewController(f.client);
    const p = controller.request(request);
    f.resolve(0, previewOf('a'));
    await expect(p).resolves.toEqual(previewOf('a'));
  });

  it('NFR-03: 新しい依頼は前の変換を止め、前の依頼は null（結果を捨てる）', async () => {
    const f = fakeClient();
    const controller = createImportPreviewController(f.client);
    const first = controller.request(request);
    const second = controller.request(request);
    expect(f.cancels()).toBe(2); // 依頼のたびに前の変換を止める
    f.resolve(1, previewOf('b'));
    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toEqual(previewOf('b'));
  });

  it('NFR-03: cancel の後は、結果が届いても null', async () => {
    const f = fakeClient();
    const controller = createImportPreviewController(f.client);
    const p = controller.request(request);
    controller.cancel();
    await expect(p).resolves.toBeNull();
  });

  it('FR-IN-06: 今の依頼の変換の失敗は、そのまま reject する', async () => {
    const f = fakeClient();
    const controller = createImportPreviewController(f.client);
    const p = controller.request(request);
    f.reject(0, new RangeError('required-role: source'));
    await expect(p).rejects.toThrow('required-role: source');
  });

  it('FR-IN-06: 古い依頼の失敗は知らせない（null）', async () => {
    const f = fakeClient();
    const controller = createImportPreviewController(f.client);
    const stale = controller.request(request);
    controller.cancel();
    f.reject(0, new RangeError('古い失敗'));
    await expect(stale).resolves.toBeNull();
  });
});
