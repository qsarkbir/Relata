/**
 * GEXF と GraphML の読み込みの入口（FR-IN-10、D-74）。
 *
 * XML を解析し（`DOMParser`。ブラウザの API なので、この層は画面のスレッドで呼ぶ）、
 * ノードの表とエッジの表と列の提案にする。ウィザードはこれを既存の 2 表の読み込みに渡す。
 */
import { readGexf } from './gexf';
import { readGraphml } from './graphml';
import { toGraphFileImport } from './tables';
import type { GraphFileImport } from './types';
import { parseXml } from './xml';

export { GRAPH_FILE_MAX_BYTES, GRAPH_FILE_MAX_CELLS, decodeGraphFileBytes } from './xml';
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
import { ioError } from '../text';

/**
 * 選ばれたファイルを XML（GEXF・GraphML の候補）として読むかを、拡張子と先頭の文字で決める。
 *
 * 【なぜ】読み込みのファイルの選択は、旧 Palladio の JSON と GEXF・GraphML を 1 つの欄で受ける
 * （拡張子と中身で判定する。フェーズ 4 実装方針 §3）。拡張子が `.gexf`・`.graphml`・`.xml` か、
 * 中身が `<` で始まれば XML とみなす（JSON は `{` か `[` で始まる）。GEXF か GraphML かは、
 * 実際に解析した根の要素で決める（`convertGraphFile`。正規表現で要素の名前を探すと、コメントの中の
 * `<network>` などに惑わされるため。解析も 1 回で済む）。
 * @param fileName - ファイル名
 * @param text - ファイルの中身
 * @returns XML として読むなら true
 */
export function isXmlGraphFile(fileName: string, text: string): boolean {
  if (/\.(gexf|graphml|xml)$/iu.test(fileName)) return true;
  // 【なぜ】先頭の BOM（U+FEFF）と空白を飛ばして、最初の文字を見る。
  return /^\uFEFF?\s*</u.test(text.slice(0, 1024));
}

/**
 * GEXF か GraphML の中身を、ウィザードに渡す 2 つの表にする。
 *
 * @param text - ファイルの中身
 * @param fileName - ファイル名（表の名前に使う）
 * @returns 変換の結果
 * @throws Error - XML として読めない、GEXF でも GraphML でもない、`graph` が無いとき（訳す前の説明 `text` つき。D-85）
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
      throw ioError(Error, 'io.error.notGraphXml', { root: root.localName });
  }
}
