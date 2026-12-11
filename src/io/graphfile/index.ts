/**
 * GEXF と GraphML の読み込みの入口（FR-IN-10、D-74）。
 *
 * XML を解析し（`DOMParser`。ブラウザの API なので、この層は画面のスレッドで呼ぶ）、
 * ノードの表とエッジの表と列の提案にする。ウィザードはこれを既存の 2 表の読み込みに渡す。
 */
import { readGexf } from './gexf';
import { readGraphml } from './graphml';
import { toGraphFileImport } from './tables';
import type { GraphFileFormat, GraphFileImport } from './types';
import { parseXml } from './xml';

export { GRAPH_FILE_MAX_BYTES } from './xml';
export { restoreTimeLabels } from './restore';
export type {
  GraphFileColumnHint,
  GraphFileColumnRole,
  GraphFileFormat,
  GraphFileImport,
  GraphFilePosition,
  GraphFileSkipped,
  GraphFileTable,
} from './types';

/**
 * 文字列が GEXF か GraphML らしいかを、解析せずに見分ける。
 *
 * 【なぜ】読み込みのファイルの選択は、旧 Palladio の JSON と GEXF・GraphML を 1 つの欄で受ける
 * （拡張子と中身で判定する。フェーズ 4 実装方針 §3）。拡張子が `.xml` のこともあるので、中身の根の要素の名前で見る。
 * 先頭の 4 KB だけを見る（XML 宣言とコメントの後に根の要素が来る）。
 * @param text - ファイルの中身
 * @returns 形式。どちらでもなければ undefined
 */
export function detectGraphFileFormat(text: string): GraphFileFormat | undefined {
  const head = text.slice(0, 4096);
  // 【なぜ】XML 宣言・コメント・処理命令の後に来る、最初の要素の名前（接頭辞を除く）を取る。
  const m = /<(?![?!])(?:[\w.-]+:)?([\w.-]+)[\s>/]/u.exec(head);
  const name = m?.[1]?.toLowerCase();
  return name === 'gexf' || name === 'graphml' ? name : undefined;
}

/**
 * GEXF か GraphML の中身を、ウィザードに渡す 2 つの表にする。
 *
 * @param text - ファイルの中身
 * @param fileName - ファイル名（表の名前に使う）
 * @returns 変換の結果
 * @throws Error - XML として読めない、GEXF でも GraphML でもない、`graph` が無いとき（日本語の説明つき）
 * @example
 * const result = convertGraphFile(await file.text(), file.name);
 * result.nodes.table.headers; // ['id', 'label', ...]
 */
export function convertGraphFile(text: string, fileName: string): GraphFileImport {
  const root = parseXml(text);
  switch (root.localName.toLowerCase()) {
    case 'gexf':
      return toGraphFileImport(readGexf(root), 'gexf', fileName);
    case 'graphml':
      return toGraphFileImport(readGraphml(root), 'graphml', fileName);
    default:
      throw new Error(`GEXF でも GraphML でもない XML です（根の要素: ${root.localName}）。`);
  }
}
