/**
 * XML の解析と、要素をたどる小さな関数（FR-IN-10、R-53）。
 *
 * 解析はブラウザに組み込みの `DOMParser` で行う（依存を足さない）。`DOMParser` は外部の実体参照
 * （`<!ENTITY x SYSTEM "file:///...">`）を読まないので、XML の外部実体の攻撃（XXE）を受けない。
 * さらに、実体の宣言そのもの（`<!ENTITY`）を含むファイルは解析の前に断る。GEXF と GraphML は
 * 実体の宣言を使わないので困らず、内部の実体を何重にも展開させる攻撃（billion laughs）も避けられる。
 *
 * 要素の名前は、名前空間の接頭辞を除いた `localName` で比べる。GEXF は版（1.1、1.2、1.3）ごとに
 * 名前空間の URI が違い、`viz:` の接頭辞も書き手によって違うため。
 */

/** 読み込めるファイルの大きさの上限（バイト）。Excel と同じ 50 MB（R-53）。 */
export const GRAPH_FILE_MAX_BYTES = 50 * 1024 * 1024;

/**
 * XML の文字列を解析し、根の要素を返す。
 *
 * @param text - XML の文字列
 * @returns 根の要素
 * @throws Error - 大きすぎる、実体の宣言がある、XML として壊れているとき（利用者に見せる日本語の説明つき）
 */
export function parseXml(text: string): Element {
  // 【なぜ】文字数で見る。UTF-8 のバイト数は文字数以上なので、文字数が上限を超えれば必ず超えている。
  //   画面ではファイルの大きさ（バイト）でも先に断る（読み込む前に止めるため）。
  if (text.length > GRAPH_FILE_MAX_BYTES)
    throw new Error(
      `ファイルが大きすぎます（上限 ${String(GRAPH_FILE_MAX_BYTES / 1024 / 1024)} MB）。`,
    );
  if (/<!ENTITY/iu.test(text))
    throw new Error('実体の宣言（<!ENTITY）を含む XML は、安全のため読み込みません。');
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  // 【なぜ】DOMParser は失敗しても例外を投げず、`parsererror` の要素を入れた文書を返す（ブラウザの仕様）。
  const error = doc.getElementsByTagName('parsererror')[0];
  if (error !== undefined)
    throw new Error('XML として読めませんでした: ' + error.textContent.trim().slice(0, 300));
  return doc.documentElement;
}

/**
 * 子の要素のうち、名前（接頭辞を除く）が一致するものを返す。孫はたどらない。
 *
 * @param parent - 親の要素
 * @param name - 要素の名前（`localName`）
 * @returns 一致した子の要素（文書の順）
 */
export function childrenNamed(parent: Element, name: string): Element[] {
  // 【TS】`Array.from` で `HTMLCollection` を配列にすると、`filter` などの配列の関数が使える。
  return Array.from(parent.children).filter((child) => child.localName === name);
}

/**
 * 最初に一致した子の要素を返す。
 *
 * @param parent - 親の要素
 * @param name - 要素の名前（`localName`）
 * @returns 子の要素。無ければ undefined
 */
export function firstChild(parent: Element, name: string): Element | undefined {
  return childrenNamed(parent, name)[0];
}

/**
 * 子孫の要素のうち、名前が一致するものの数を数える。
 *
 * @param root - 数える範囲の根
 * @param name - 要素の名前（`localName`）
 * @returns 一致した要素の数（根そのものは数えない）
 */
export function countDescendants(root: Element, name: string): number {
  // 【なぜ】`getElementsByTagNameNS('*', name)` は名前空間を問わず localName で探す（DOM の仕様）。
  return root.getElementsByTagNameNS('*', name).length;
}

/**
 * 属性の値を返す。属性が無ければ undefined（空文字列の属性とは区別する）。
 *
 * @param element - 要素
 * @param name - 属性の名前
 * @returns 属性の値
 */
export function attr(element: Element, name: string): string | undefined {
  // 【なぜ】getAttribute は属性が無いとき null を返す。この層では null を使わない約束（CLAUDE.md）なので直す。
  return element.getAttribute(name) ?? undefined;
}
