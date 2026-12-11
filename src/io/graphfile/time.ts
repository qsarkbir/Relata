/**
 * GEXF・GraphML の時刻の値の小さな処理（FR-IN-10）。
 *
 * 時刻は文字列のまま表に入れ、ウィザードの日付の解析（`parseDate`）に任せる。ここでは、
 * ISO 8601 の日付と JDN の行き来、GEXF の `dateTime` の時刻の部分を落とす、開区間（`startopen`・`endopen`）を
 * 日単位の閉区間に直す、複数の期間を 1 つにまとめる、といった前処理だけを行う。
 * 暦の換算は `core/time` の関数だけを使う（CLAUDE.md）。
 */
import { gregorianToJdn, isValidDate, getCalendar } from '../../core/time';
import { jdnToIso } from '../export/network';

/**
 * 1 つの期間。片方の端が無いもの（GEXF で `start` か `end` を省いたもの）は、その向きに境界が無い
 * （「いつからか分からない」ではなく「果てが無い」）ことを表す（GEXF の仕様）。
 */
export interface RawSpan {
  readonly start?: string;
  readonly end?: string;
}

/** 期間を読むときに数える、利用者に知らせること。 */
export interface TimeNotes {
  /** 2 つ以上の期間を 1 つにまとめた要素の数 */
  spells: number;
  /** 始まりの無い期間（読まなかった）の要素の数 */
  openStart: number;
  /** 終わりの無い期間（終わりを欠損として読む）の要素の数 */
  openEnd: number;
  /** 開区間を日単位に直せず、閉区間として読んだ境界の数（時刻・数値の時刻） */
  openApprox: number;
  /** 読めなかった時刻の記述（`timestamps`・`intervals` の書式の誤りなど）の数 */
  unreadable: number;
}

/**
 * 数える欄の初期値を作る。
 * @returns すべて 0 の欄
 */
export function newTimeNotes(): TimeNotes {
  return { spells: 0, openStart: 0, openEnd: 0, openApprox: 0, unreadable: 0 };
}

/** 日付だけの ISO 8601（時刻の無いもの）。 */
const ISO_DATE = /^([+-]?\d{4,})-(\d{2})-(\d{2})$/u;

/**
 * ISO 8601 の日付（`YYYY-MM-DD`）を JDN にする。
 *
 * 年は天文学的な数え方（0 年 ＝ 紀元前 1 年、`-0044` ＝ 紀元前 45 年）。書き出し（`jdnToIso`）の逆。
 * @param text - 日付の文字列
 * @returns JDN。この形でなければ undefined
 * @example
 * isoToJdn('2000-01-01'); // 2451545
 */
export function isoToJdn(text: string): number | undefined {
  const m = ISO_DATE.exec(text.trim());
  if (m === null) return undefined;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // 【なぜ】2 月 30 日などの存在しない日は、換算の関数に渡さない（例外を投げるため）。
  if (!isValidDate(getCalendar('gregorian'), year, month, day)) return undefined;
  return gregorianToJdn(year, month, day);
}

/**
 * ISO 8601 の日付を、ウィザードの日付の解析（`parseDate`）が同じ日として読める表記にする。
 *
 * 【歴史の事情】ISO 8601 の年は天文学的な数え方で、`0000` ＝ 紀元前 1 年、`-0044` ＝ 紀元前 45 年。
 * `parseDate` は 0 年や負の年を読まず、紀元前は「BC」の印で書く（`0045-03-15 BC`）。そのまま渡すと
 * 読めないか、1 年ずれる。紀元 1 年以降の日付と、ISO の日付でない値はそのまま返す。
 * @param text - 値
 * @returns 表に入れる値
 * @example
 * isoForParse('-0044-03-15'); // '0045-03-15 BC'
 */
export function isoForParse(text: string): string {
  const m = ISO_DATE.exec(text.trim());
  if (m === null) return text;
  const year = Number(m[1]);
  if (year >= 1) return text;
  return `${String(1 - year).padStart(4, '0')}-${m[2] ?? ''}-${m[3] ?? ''} BC`;
}

/**
 * ファイルの時刻の値を、ウィザードに渡す文字列にする。
 *
 * - 日付（GEXF の `timeformat` が `date`・`dateTime`、GraphML の文字列）: `2000-01-01T12:00:00` の
 *   時刻の部分を落とす（Relata は日単位で持つ。設計書 §5.1）。
 * - 数値（`double`・`integer`）: `1650.0` のような整数の値は `1650` にし、年として読めるようにする。
 *   小数の値はそのまま返す（年としては読めない。呼び出し側が属性の列にする）。
 * @param value - 元の値
 * @param numeric - 数値の時刻か
 * @returns 表に入れる文字列
 */
export function normalizeTime(value: string, numeric: boolean): string {
  const text = value.trim();
  if (numeric) {
    const m = /^([+-]?\d+)(?:\.0*)?$/u.exec(text);
    return m?.[1] ?? text;
  }
  // 【なぜ】日付の後ろの `T` からが時刻（ISO 8601）。日付の書式でなければ触らない。
  return /^[+-]?\d{4,}-\d{2}-\d{2}T/u.test(text) ? (text.split('T')[0] ?? text) : text;
}

/**
 * 開区間の境界（その時点を含まない）を、日単位の閉区間の境界にして正規化する。
 *
 * 日付だけの値なら、始まりは 1 日後、終わりは 1 日前にする（`(1500-01-01, 1500-01-10)` は
 * 1500-01-02〜1500-01-09）。時刻つきの日付（その日の一部は含む）と数値の時刻は日単位に直せないので、
 * 閉区間として読み、`notes.openApprox` に数える。
 * @param value - 元の値
 * @param side - 始まりか終わりか
 * @param numeric - 数値の時刻か
 * @param notes - 数える欄（書き込む）
 * @returns 正規化した値
 */
export function openBound(
  value: string,
  side: 'start' | 'end',
  numeric: boolean,
  notes: TimeNotes,
): string {
  const jdn = numeric ? undefined : isoToJdn(value);
  if (jdn === undefined) {
    notes.openApprox++;
    return normalizeTime(value, numeric);
  }
  return jdnToIso(side === 'start' ? jdn + 1 : jdn - 1);
}

/**
 * 時刻の前後を比べるための数を返す。数値の時刻は数、日付は JDN。読めなければ undefined。
 *
 * @param value - `normalizeTime` の後の値
 * @param numeric - 数値の時刻か
 * @returns 比べるための数
 */
function orderOf(value: string, numeric: boolean): number | undefined {
  if (numeric) {
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
  }
  return isoToJdn(value);
}

/**
 * 複数の期間（GEXF の `spells`、`slices`、`intervals`）を、すべてを含む最も広い 1 つの期間にまとめる。
 *
 * 【なぜ】Relata のノードとエッジの時期は 1 つの期間（D-18）。「1650〜1660 と 1670〜1680」は
 * 「1650〜1680」になり、間の空白は失われる（画面の一覧で知らせる）。
 * 片方の端が無い期間（その向きに果てが無い）が 1 つでもあれば、まとめた期間もその端を持たない
 * （元の期間を必ず含むようにする。狭めない）。
 * 読めない値（比べられない値）があれば、最初の期間をそのまま使う。
 * 計算量: 期間の数に比例。
 * @param spans - 期間の一覧（`normalizeTime` の後の値）
 * @param numeric - 数値の時刻か
 * @returns まとめた期間
 */
export function unionTimes(spans: readonly RawSpan[], numeric: boolean): RawSpan {
  let start: { value: string; order: number } | undefined;
  let end: { value: string; order: number } | undefined;
  let openStart = false;
  let openEnd = false;
  for (const span of spans) {
    if (span.start === undefined && span.end === undefined) continue;
    if (span.start === undefined) openStart = true;
    if (span.end === undefined) openEnd = true;
    for (const [value, isStart] of [
      [span.start, true],
      [span.end, false],
    ] as const) {
      if (value === undefined) continue;
      const order = orderOf(value, numeric);
      if (order === undefined) return spans[0] ?? {};
      if (isStart && (start === undefined || order < start.order)) start = { value, order };
      if (!isStart && (end === undefined || order > end.order)) end = { value, order };
    }
  }
  return {
    ...(start === undefined || openStart ? {} : { start: start.value }),
    ...(end === undefined || openEnd ? {} : { end: end.value }),
  };
}

/**
 * GEXF 1.3 の `intervals` の属性（`[1, 5]; (10, 20]` の形。全体を `<` `>` で囲むこともある）を期間の一覧にする。
 *
 * `(`・`)` は開区間の端。`inf`・`-inf`・空の端は、その向きに果てが無いことを表す。
 * @param value - 属性の値
 * @param numeric - 数値の時刻か
 * @param notes - 数える欄（書き込む）
 * @returns 期間の一覧。書式が読めなければ undefined
 */
export function parseIntervals(
  value: string,
  numeric: boolean,
  notes: TimeNotes,
): RawSpan[] | undefined {
  const body = value.trim().replace(/^<|>$/gu, '');
  const spans: RawSpan[] = [];
  for (const part of body.split(';')) {
    if (part.trim() === '') continue;
    const m = /^\s*([[(])\s*([^,]*?)\s*,\s*([^,]*?)\s*([\])])\s*$/u.exec(part);
    if (m === null) return undefined;
    const bound = (text: string | undefined, side: 'start' | 'end', open: boolean) => {
      if (text === undefined || text === '' || /^[+-]?inf(inity)?$/iu.test(text)) return {};
      return {
        [side]: open ? openBound(text, side, numeric, notes) : normalizeTime(text, numeric),
      };
    };
    spans.push({ ...bound(m[2], 'start', m[1] === '('), ...bound(m[3], 'end', m[4] === ')') });
  }
  return spans;
}

/**
 * GEXF 1.3 の `timestamps` の属性（`[2001, 2005]` や `<[2001-01-01; 2005-01-01]>` の形）を、
 * 時点ごとの期間（始まり ＝ 終わり）の一覧にする。
 * @param value - 属性の値
 * @param numeric - 数値の時刻か
 * @returns 期間の一覧。時点が 1 つも無ければ undefined
 */
export function parseTimestamps(value: string, numeric: boolean): RawSpan[] | undefined {
  const items = value
    .trim()
    .replace(/^<|>$/gu, '')
    .replace(/^\[|\]$/gu, '')
    .split(/[;,]/u)
    .map((s) => s.trim())
    .filter((s) => s !== '');
  if (items.length === 0) return undefined;
  return items.map((s) => {
    const v = normalizeTime(s, numeric);
    return { start: v, end: v };
  });
}
