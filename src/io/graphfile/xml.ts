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

/**
 * 表に直したときのセルの数（行 × 列）の上限。
 *
 * 【なぜ】ファイルの大きさが 50 MB 未満でも、属性の宣言が多いと表は大きく膨らむ（ノード 2 万 × 宣言 2 万で
 * 4 億セル。GraphML の既定値はさらに全ノードに展開される）。読み込みは画面のスレッドで動くので、
 * 膨らんだ表を作るとタブが止まるか落ちる。配列を作る前に、行と列の数だけで断る。
 * 500 万セルは、Excel の読み込みで実際に扱える大きさ（数十万行 × 十数列）を十分に含む。
 */
export const GRAPH_FILE_MAX_CELLS = 5_000_000;

/**
 * 表の大きさ（行 × 列）が上限を超えないかを確かめる。値を読む前に呼ぶ。
 *
 * @param table - 表の名前（説明に使う）
 * @param rows - 行の数
 * @param columns - 列の数
 * @throws Error - 上限を超えるとき（利用者に見せる日本語の説明つき）
 */
export function assertTableSize(table: string, rows: number, columns: number): void {
  const cells = rows * columns;
  if (cells > GRAPH_FILE_MAX_CELLS)
    throw new Error(
      `${table}が大きすぎます（${String(rows)} 行 × ${String(columns)} 列 = ${String(cells)} セル。上限 ${String(GRAPH_FILE_MAX_CELLS)} セル）。属性の数を減らしてから書き出してください。`,
    );
}

/**
 * XML Schema の真偽値（`xs:boolean`）を読む。`true`・`1` は真、`false`・`0` は偽。
 *
 * @param value - 属性の値
 * @returns 真偽値。それ以外の値なら undefined
 * @example
 * parseXmlBoolean('1'); // true
 */
export function parseXmlBoolean(value: string): boolean | undefined {
  switch (value.trim()) {
    case 'true':
    case '1':
      return true;
    case 'false':
    case '0':
      return false;
    default:
      return undefined;
  }
}

/**
 * ID の一覧から、空や重なりを除いた一意な ID の一覧を作る。
 *
 * 元の ID はできるだけそのまま残し、空の ID（と、`renameDuplicates` なら 2 回目以降の重なった ID）だけに、
 * 元のどの ID とも重ならない ID（`接頭辞` ＋ 番号）を付ける。
 * 【なぜ】ノードの重なった ID は付け直さない（どちらをエッジが指すか決められない）。ウィザードが重なりを知らせる。
 * 計算量: ID の数に比例（付け直すときの重なりの確かめを除く）。
 * @param ids - 元の ID（無ければ undefined か空）
 * @param prefix - 付ける ID の接頭辞
 * @param renameDuplicates - 重なった ID も付け直すか
 * @returns ID の一覧と、付けた・付け直した数
 */
export function uniqueIds(
  ids: readonly (string | undefined)[],
  prefix: string,
  renameDuplicates = true,
): { ids: string[]; renamed: number } {
  const taken = new Set(ids.filter((id): id is string => id !== undefined && id !== ''));
  const seen = new Set<string>();
  let next = 1;
  let renamed = 0;
  const out = ids.map((id) => {
    if (id !== undefined && id !== '' && (!renameDuplicates || !seen.has(id))) {
      seen.add(id);
      return id;
    }
    let fresh = `${prefix}${String(next++)}`;
    while (taken.has(fresh) || seen.has(fresh)) fresh = `${prefix}${String(next++)}`;
    seen.add(fresh);
    renamed++;
    return fresh;
  });
  return { ids: out, renamed };
}
