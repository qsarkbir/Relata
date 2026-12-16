import { EXCEL_MAX_BYTES } from '../../io/table';

/** 読み込む前に断った、大きすぎるファイルの理由（表の入力の誤りの印として使う）。 */
export const FILE_TOO_LARGE = 'file-too-large';

/**
 * ファイルから読み取れるもの。
 *
 * 【なぜ】`File` 全体ではなく、使う 2 つだけを求める。テストで、中身を確保しない模擬の
 *   ファイル（大きさだけが大きいもの）を渡せるようにするため。
 */
// 【TS】`Pick<T, K>` は、型 T から K の名前の項目だけを取り出した型を作るユーティリティ型。
export type ByteSource = Pick<Blob, 'size' | 'arrayBuffer'>;

/**
 * 表のファイルの全バイトを読む。Excel は、上限を超えるなら読む前に断る（FR-IN-02）。
 *
 * 【なぜ】Excel の上限（{@link EXCEL_MAX_BYTES}）は openExcel でも確かめるが、そこへ着く前に
 *   `arrayBuffer()` で全体をメモリに確保してしまう。巨大なファイルを誤って落とすとタブの
 *   メモリを圧迫するので、大きさ（`size`。読まずに分かる）で先に断る（PR #87 のレビュー）。
 *
 * @param file - 読むファイル
 * @param excel - Excel（.xlsx）として読むか
 * @returns ファイルの全バイト
 * @throws Error - Excel が上限を超えるとき（message は {@link FILE_TOO_LARGE}）
 * @example
 * ```ts
 * const bytes = await readTableBytes(file, file.name.endsWith('.xlsx'));
 * ```
 */
export async function readTableBytes(file: ByteSource, excel: boolean): Promise<Uint8Array> {
  if (excel && file.size > EXCEL_MAX_BYTES) throw new Error(FILE_TOO_LARGE);
  return new Uint8Array(await file.arrayBuffer());
}
