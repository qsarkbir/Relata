/**
 * 辞書のソース（`src/i18n/messages/ja.ts`、`en.ts`）の文言を、キーを指定して書き換える（T4-14）。
 *
 * 辞書は `'キー': '文言',` が 1 行（長い文言は次の行に文言）ずつ並ぶ形なので、キーの行を探し、
 * その直後の文字列リテラルだけを置き換える。ファイルの他の部分（コメント、区切りの見出し、型）は
 * そのまま残す。
 */

/** 書き換えの結果。 */
export interface RewriteResult {
  /** 書き換えた後のソース */
  readonly source: string;
  /** 書き換えたキー */
  readonly changed: readonly string[];
}

/**
 * 文字列リテラル（引用符を含む）を解釈して、表す文字列を返す。
 *
 * 辞書で使う範囲（`\\`、`\'`、`\"`、`\n`、`\r`、`\t`、`\uXXXX`、`\u{…}`）だけを扱う。
 * 時間 O(リテラルの長さ)。
 *
 * @param literal - `'…'` か `"…"` のリテラル
 * @returns 表す文字列
 * @throws 扱えないエスケープがあるとき
 */
export function decodeStringLiteral(literal: string): string {
  const quote = literal[0];
  if ((quote !== "'" && quote !== '"') || literal.at(-1) !== quote || literal.length < 2) {
    throw new Error(`文字列リテラルではありません: ${literal}`);
  }
  const body = literal.slice(1, -1);
  let out = '';
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c !== '\\') {
      out += c ?? '';
      continue;
    }
    const next = body[i + 1];
    i++;
    switch (next) {
      case '\\':
      case "'":
      case '"':
        out += next;
        break;
      case 'n':
        out += '\n';
        break;
      case 'r':
        out += '\r';
        break;
      case 't':
        out += '\t';
        break;
      case 'u': {
        // 【なぜ】`\u{1F600}` の形と `\u2068` の形の両方がありうる。
        const braced = /^\{([0-9a-fA-F]{1,6})\}/u.exec(body.slice(i + 1));
        const plain = /^[0-9a-fA-F]{4}/u.exec(body.slice(i + 1));
        if (braced?.[1] !== undefined) {
          out += String.fromCodePoint(parseInt(braced[1], 16));
          i += braced[0].length;
        } else if (plain !== null) {
          out += String.fromCharCode(parseInt(plain[0], 16));
          i += 4;
        } else throw new Error(`扱えない \\u のエスケープです: ${literal}`);
        break;
      }
      case undefined:
        throw new Error(`リテラルが \\ で終わっています: ${literal}`);
      default:
        throw new Error(`扱えないエスケープ \\${next} です: ${literal}`);
    }
  }
  return out;
}

/**
 * 文字列を、辞書のソースに書く文字列リテラルにする。
 *
 * 単引用符を使い、文言に単引用符があって二重引用符が無ければ二重引用符を使う（Prettier の選び方と同じ）。
 * 双方向の制御文字と改行などは `\uXXXX` などのエスケープにする（ソースで見えるように。既存の辞書と同じ書き方）。
 *
 * @param value - 文言
 * @returns 引用符つきのリテラル
 * @example
 * encodeStringLiteral("site's"); // "\"site's\""
 */
export function encodeStringLiteral(value: string): string {
  const quote = value.includes("'") && !value.includes('"') ? '"' : "'";
  let out = '';
  for (const c of value) {
    const code = c.codePointAt(0) ?? 0;
    if (c === '\\') out += '\\\\';
    else if (c === quote) out += '\\' + quote;
    else if (c === '\n') out += '\\n';
    else if (c === '\r') out += '\\r';
    else if (c === '\t') out += '\\t';
    // 【なぜ】制御文字（C0、DEL）、双方向の制御文字、行・段落の区切り（U+2028、U+2029）は、
    //       ソースで見えない。既存の辞書（`\u2068…\u2069`）に合わせてエスケープで書く。
    else if (
      code < 0x20 ||
      code === 0x7f ||
      code === 0x200e ||
      code === 0x200f ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069) ||
      code === 0x2028 ||
      code === 0x2029
    )
      out += '\\u' + code.toString(16).padStart(4, '0');
    else out += c;
  }
  return quote + out + quote;
}

/**
 * 正規表現で特別な意味を持つ文字をエスケープする。
 *
 * @param text - そのまま照合したい文字列
 * @returns 正規表現に埋め込める文字列
 */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/**
 * 辞書のソースの文言を、キーごとに書き換える。
 *
 * キーの行（行頭の空白のあとに `'キー':`）を探し、直後の文字列リテラルを新しい文言に置き換える。
 * 置き換える前に、今のリテラルが `expected`（取り込みのときに見た今の文言）と同じかを確かめる。
 * 時間 O(キーの数 × ソースの長さ)。辞書は 1,500 行ほどなので十分に速い。
 *
 * @param source - 辞書のソース全体
 * @param changes - キー → { 今の文言, 新しい文言 }
 * @returns 書き換えた後のソースと、書き換えたキー
 * @throws キーの行が無いか 2 つ以上あるとき、今のリテラルが `expected` と違うとき
 */
// 【TS】`ReadonlyMap` は読み取り専用の Map の型。関数の中で引数を書き換えないことを型で示す。
export function rewriteDictionary(
  source: string,
  changes: ReadonlyMap<string, { readonly expected: string; readonly next: string }>,
): RewriteResult {
  let out = source;
  const changed: string[] = [];
  for (const [key, { expected, next }] of changes) {
    // 【なぜ】行頭（m フラグ）の空白のあとにキーがある行だけを見る。コメントの行（`//` で始まる）や、
    //       文言の中にたまたまキーと同じ文字列がある場合を拾わないため。
    // 文字列リテラルは、エスケープ（`\.`）と、引用符・改行以外の文字の並び。
    const pattern = new RegExp(
      `^([ \\t]*)'${escapeRegExp(key)}':(\\s*)('(?:[^'\\\\\\r\\n]|\\\\.)*'|"(?:[^"\\\\\\r\\n]|\\\\.)*")`,
      'gmu',
    );
    const matches = [...out.matchAll(pattern)];
    if (matches.length !== 1) {
      throw new Error(
        `辞書にキー ${key} の行が ${String(matches.length)} 個あります（1 個のはず）。`,
      );
    }
    // 【TS】`matches.length === 1` を確かめたが、TypeScript は配列の長さから要素の有無を推論しないので、
    //       `noUncheckedIndexedAccess` のもとでは `undefined` の可能性が残る。分岐で絞り込む。
    const m = matches[0];
    const literal = m?.[3];
    if (m === undefined || literal === undefined)
      throw new Error(`キー ${key} の文言が読めません。`);
    const current = decodeStringLiteral(literal);
    if (current !== expected) {
      throw new Error(
        `キー ${key} の今の文言が、取り込みのときに見たものと違います（辞書が途中で変わった可能性）。`,
      );
    }
    const start = m.index + m[0].length - literal.length;
    out = out.slice(0, start) + encodeStringLiteral(next) + out.slice(start + literal.length);
    changed.push(key);
  }
  return { source: out, changed };
}
