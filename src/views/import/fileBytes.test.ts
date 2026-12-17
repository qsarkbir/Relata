import { describe, expect, it, vi } from 'vitest';
import { EXCEL_MAX_BYTES } from '../../io/table';
import { FILE_TOO_LARGE, readTableBytes } from './fileBytes';

/**
 * 中身を持たない模擬のファイルを作る（大きさだけを偽る）。
 *
 * @param size - 名目の大きさ（バイト）
 * @returns 模擬のファイルと、arrayBuffer の呼び出しを数える関数
 */
function fakeFile(size: number) {
  const arrayBuffer = vi.fn(() => Promise.resolve(new ArrayBuffer(4)));
  return { file: { size, arrayBuffer }, arrayBuffer };
}

describe('表のファイルの読み取り（大きさの上限）', () => {
  it('FR-IN-02: 上限を超える Excel は、バッファを作らずに断る（再試行しても作らない）', async () => {
    const { file, arrayBuffer } = fakeFile(EXCEL_MAX_BYTES + 1);
    await expect(readTableBytes(file, true)).rejects.toThrow(FILE_TOO_LARGE);
    // 「再試行」は同じ読み取りをもう一度呼ぶ。
    await expect(readTableBytes(file, true)).rejects.toThrow(FILE_TOO_LARGE);
    expect(arrayBuffer).not.toHaveBeenCalled();
  });
  it('FR-IN-02: 上限ちょうどの Excel は読む', async () => {
    const { file, arrayBuffer } = fakeFile(EXCEL_MAX_BYTES);
    await expect(readTableBytes(file, true)).resolves.toHaveLength(4);
    expect(arrayBuffer).toHaveBeenCalledTimes(1);
  });
  it('FR-IN-01: CSV・TSV は Excel の上限で断らない', async () => {
    const { file, arrayBuffer } = fakeFile(EXCEL_MAX_BYTES + 1);
    await expect(readTableBytes(file, false)).resolves.toHaveLength(4);
    expect(arrayBuffer).toHaveBeenCalledTimes(1);
  });
});
