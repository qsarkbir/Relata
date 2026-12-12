/**
 * 文言の見直しの CSV（T4-14）で、見えない双方向の制御文字を、目に見える印に置き換える。
 *
 * 辞書の文言には、アラビア文字の印や月名を FSI…PDI（U+2068…U+2069）で囲んだものがある（NFR-09）。
 * これらは画面に見えないので、表計算ソフトで文言を打ち直すと、気づかないうちに消えてしまう。
 * そこで書き出しでは `⟦FSI⟧` のような印に置き換え、取り込みで元の文字に戻す。
 */

/**
 * 印の名前と、それが表す制御文字の組。
 */
// 【TS】`as const` で、配列の各要素が読み取り専用の文字列リテラルの組になる。
//       下の `MarkerName` は、この配列から名前の和集合の型を導き出す。
// 【なぜ】Unicode の双方向アルゴリズム（UAX #9）の制御文字のうち、辞書に入りうるものを全部並べる。
//       ゼロ幅接合子（ZWJ、U+200D）はペルシア語の綴り（ه‍.ش など）の一部で、文字の形を決めるものなので
//       印にしない（表計算ソフトでも消えにくく、印にすると綴りが読みにくくなる）。
export const BIDI_MARKERS = [
  ['LRM', '\u200e'],
  ['RLM', '\u200f'],
  ['LRE', '\u202a'],
  ['RLE', '\u202b'],
  ['PDF', '\u202c'],
  ['LRO', '\u202d'],
  ['RLO', '\u202e'],
  ['LRI', '\u2066'],
  ['RLI', '\u2067'],
  ['FSI', '\u2068'],
  ['PDI', '\u2069'],
] as const;

/** 印の名前（`FSI` など）。 */
// 【TS】`(typeof X)[number]` で配列の要素の型、`[0]` でその 1 番目の型を取り出す。
export type MarkerName = (typeof BIDI_MARKERS)[number][0];

const OPEN = '⟦';
const CLOSE = '⟧';
const CHAR_TO_NAME: ReadonlyMap<string, MarkerName> = new Map(
  BIDI_MARKERS.map(([name, char]) => [char, name]),
);
const NAME_TO_CHAR: ReadonlyMap<string, string> = new Map(
  BIDI_MARKERS.map(([name, char]) => [name, char]),
);

/**
 * 文言の中の双方向の制御文字を、`⟦FSI⟧` のような印に置き換える。
 *
 * @param text - 辞書の文言
 * @returns 印に置き換えた文字列
 * @throws 文言にもともと `⟦` か `⟧` があるとき（印と区別できず、取り込みで元に戻せないため）
 * @example
 * showMarkers('印は \u2068هـ\u2069'); // '印は ⟦FSI⟧هـ⟦PDI⟧'
 */
export function showMarkers(text: string): string {
  if (text.includes(OPEN) || text.includes(CLOSE)) {
    throw new Error(`文言に ${OPEN} か ${CLOSE} があり、印と区別できません: ${text}`);
  }
  // 【なぜ】1 文字ずつ見る。制御文字は BMP の中にあるので、サロゲートペアを気にしなくてよい。
  let out = '';
  for (const c of text) {
    const name = CHAR_TO_NAME.get(c);
    out += name === undefined ? c : OPEN + name + CLOSE;
  }
  return out;
}

/** {@link hideMarkers} の結果。 */
// 【TS】判別共用体。`ok` の値で、どちらの形かを TypeScript が見分ける。
export type HideResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly unknown: readonly string[] };

/**
 * `⟦FSI⟧` のような印を、元の制御文字に戻す。
 *
 * @param text - CSV のセル
 * @returns 戻した文字列。知らない印（`⟦ABC⟧`）や、閉じていない `⟦` があれば、それを並べて返す
 */
export function hideMarkers(text: string): HideResult {
  const unknown: string[] = [];
  // 【なぜ】正規表現で印を探し、知らない名前は集めておく。閉じ忘れなどの壊れた印を、黙って
  //       文言に残さないため（画面に `⟦FSI` と出てしまう）。
  const replaced = text.replace(/⟦([^⟦⟧]*)⟧/gu, (whole, name: string) => {
    const char = NAME_TO_CHAR.get(name);
    if (char === undefined) {
      unknown.push(whole);
      return whole;
    }
    return char;
  });
  if (replaced.includes(OPEN) || replaced.includes(CLOSE)) {
    // 置き換えの後にまだ括弧が残っていれば、閉じていないか、知らない印が残っている。
    for (const m of replaced.match(/⟦[^⟧]*⟧?|⟧/gu) ?? []) {
      if (!unknown.includes(m)) unknown.push(m);
    }
  }
  return unknown.length > 0 ? { ok: false, unknown } : { ok: true, text: replaced };
}

/**
 * 文言の中の双方向の制御文字を、種類ごとに数える。
 *
 * @param text - 文言（制御文字のまま）
 * @returns 「名前×個数」を名前の順に並べた文字列。無ければ空文字列
 * @example
 * countMarkers('\u2068a\u2069\u2068b\u2069'); // 'FSI×2 PDI×2'
 */
// 【なぜ】直した文言で FSI と PDI の数が変わると、アラビア文字の並びが崩れることがある（NFR-09）。
//       取り込みの検査で、元の文言と数を比べるために使う。
export function countMarkers(text: string): string {
  const counts = new Map<MarkerName, number>();
  for (const c of text) {
    const name = CHAR_TO_NAME.get(c);
    if (name !== undefined) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return BIDI_MARKERS.flatMap(([name]) => {
    const n = counts.get(name);
    return n === undefined ? [] : [`${name}×${String(n)}`];
  }).join(' ');
}
