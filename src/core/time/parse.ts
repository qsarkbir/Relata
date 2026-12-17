/**
 * 日付の解析（FR-DM-05、FR-TM-06、FR-IN-05、要件 §6.4、設計書 §5.1、D-29）。
 *
 * 文字列を、幅のある日付 `FuzzyDate` に変える。例外は投げず、結果の `ok` で成功と失敗を区別する。
 * 暦の換算は `calendars/` の関数だけで行い、JavaScript の `Date` は使わない。
 *
 * 手順（入力の長さを n、月名の綴りの数を P として、1 回の解析は O(P·n)。P は定数なので実質 O(n)）:
 * 1. 照合キー（D-20）で、数字（アラビア・インド数字、ペルシア数字）、大文字小文字、
 *    アラビア文字の揺れ、転写の補助記号をそろえる。
 * 2. ヒジュラ暦と太陽ヒジュラ暦の月名を、私用領域の文字で挟んだ印に置き換える（月名の中のハイフンを範囲と
 *    取り違えないため。O(P·n)）。
 * 3. 併記・範囲の記号（括弧、`/`、`-`、`–`、`—`、`〜`、`～`）で分ける。
 * 4. 1 つずつ、「頃」「?」「紀元前」「AH」などの印を外し、年・年月・年月日に読む。
 * 5. 暦を決めて JDN の幅にする。併記と範囲は、印の有無から決める（D-29 の補足）。
 *
 * 【歴史の事情】史料の年代は、ヒジュラ暦と西暦の併記、「頃」、紀元前、年だけ・月だけなど、
 * 幅と確からしさを持つ。1 つの数値に潰さず、幅のまま JDN で持つ（D-18）。
 */
import type { CalendarId, Certainty, DayNumber, FuzzyDate, TimeSpan } from '../model';
import { CERTAINTIES } from '../model';
import { matchKey } from '../text';
import { assertNever, localized, type LocalizedText } from '../util';
import type { CalendarSystem } from './calendars';
import {
  getCalendar,
  hasMonth,
  isSupportedYear,
  isValidDate,
  monthRange,
  shiftYears,
  yearRange,
  yearWithMonth,
} from './calendars';
import {
  MONTH_CLOSE,
  MONTH_CODE_CLASS,
  MONTH_OPEN,
  hasRumiMark,
  monthCalendarFromCode,
  replaceMonthNames,
} from './months';

/** 「頃」の既定の幅（前後の年数）。要件 §6.4。 */
export const DEFAULT_CIRCA_YEARS = 5;
/** ヒジュラ暦の日付の既定の幅（前後の日数）。要件 §6.4。 */
export const DEFAULT_HIJRI_DAY_MARGIN = 2;

/** 解析の選択肢。 */
export interface ParseDateOptions {
  /** 列の暦。印の無い日付をどの暦で読むか。既定は 'gregorian'（FR-IN-05）。 */
  readonly calendar?: CalendarId;
  /** 「頃」の幅（前後の年数）。既定 5。0〜1000 の整数。範囲外なら既定値。 */
  readonly circaYears?: number;
  /** ヒジュラ暦の「年月日」に持たせる幅（前後の日数）。既定 2。観測による暦のずれを見込む。0〜366 の整数。範囲外なら既定値。 */
  readonly hijriDayMargin?: number;
}

/** 解析が失敗した理由の種類。 */
export type DateFailureCode =
  | 'empty' // 空の入力
  | 'unrecognized' // どの書式にも当てはまらない
  | 'invalid-year' // 年が 0 以下、または大きすぎる
  | 'invalid-month' // 月が 1〜12 の外か、その年に無い月（ルーミー暦の 1333 年の 1・2 月）
  | 'invalid-day' // その月に存在しない日
  | 'bc-with-hijri' // 紀元前の印とヒジュラ暦（または太陽ヒジュラ暦）が同時にある
  | 'calendar-conflict' // 月名や印が示す暦が食い違う（ヒジュラ暦の月名に CE など）
  | 'too-many-ranges' // 範囲の記号が 2 つ以上ある
  | 'ambiguous-slash' // `/` の片側が 1〜2 桁、もう片側が 3 桁以上（月/年か範囲か決められない）
  | 'open-range-unsupported' // 「〜1650」のような開いた範囲（今は未対応）
  | 'range-reversed'; // 範囲の左が右より後

/**
 * 日付を読めない理由・警告の説明に使う辞書のキー（`src/i18n/messages/ja.ts` にある）。
 *
 * 【なぜ】core は画面の言語を知らないので、説明の文ではなくキーと差し込む値を返す（設計書 D-85）。
 * キーをここで列挙し、辞書に全部あることを `src/i18n/coreKeys.ts` の型で確かめる（core は i18n を import できない）。
 */
export type DateTextKey =
  | 'date.reason.extraDash'
  | 'date.reason.tooManyRanges'
  | 'date.reason.emptySide'
  | 'date.reason.duplicateMarks'
  | 'date.reason.unreadableLabel'
  | 'date.reason.yearTooLarge'
  | 'date.reason.monthNameMark'
  | 'date.reason.bcWithCalendar'
  | 'date.reason.markWithEra'
  | 'date.reason.yearBelowOne'
  | 'date.reason.monthRange'
  | 'date.reason.yearRange'
  | 'date.reason.yearFrom'
  | 'date.reason.noMonth'
  | 'date.reason.noDay'
  | 'date.reason.rangeMarkConflict'
  | 'date.reason.empty'
  | 'date.reason.rangeReversed'
  | 'date.reason.openRange'
  | 'date.reason.tooManyParens'
  | 'date.reason.tooManySlashes'
  | 'date.reason.unreadable'
  | 'date.reason.ambiguousSlash'
  | 'date.reason.parallelSameCalendar'
  | 'date.reason.rumiMonthNoMark'
  | 'date.reason.bothEmpty'
  | 'date.reason.filterReversed'
  | 'date.warning.parallelInferred'
  | 'date.warning.parallelMismatch'
  | 'date.warning.spanReversed'
  | 'date.calendarName.gregorian'
  | 'date.calendarName.hijri'
  | 'date.calendarName.julian'
  | 'date.calendarName.solarHijri'
  | 'date.calendarName.rumi';

/** 解析が失敗した理由。 */
export interface DateFailure {
  readonly code: DateFailureCode;
  /** 利用者に見せる説明（訳す前の文。画面が今の言語で文にする） */
  readonly text: LocalizedText<DateTextKey>;
  /** parseTimeSpan だけが付ける。どちらの入力が失敗したか。 */
  readonly field?: 'start' | 'end';
}

/** 警告の種類。 */
export type DateWarningCode =
  | 'parallel-mismatch' // 併記の両側の暦の日付が重ならない
  | 'parallel-inferred' // 片側だけの印から併記と推測した（確認してほしい）
  | 'span-reversed'; // 期間の終点が始点より前（parseTimeSpan）

/** 警告。値は返すが、利用者に確認してほしい点。 */
export interface DateWarning {
  readonly code: DateWarningCode;
  /** 利用者に見せる説明（訳す前の文） */
  readonly text: LocalizedText<DateTextKey>;
}

/** 解析の成功。 */
export interface DateParseSuccess {
  readonly ok: true;
  readonly value: FuzzyDate;
  readonly warnings: readonly DateWarning[];
}

/** 解析の失敗。 */
export interface DateParseFailure {
  readonly ok: false;
  readonly reason: DateFailure;
  readonly warnings: readonly DateWarning[];
}

/** 解析の結果。 */
// 【TS】`ok` で型が決まる判別共用体。`if (r.ok)` の中では r.value が使え、else では r.reason が使える。
export type DateParseResult = DateParseSuccess | DateParseFailure;

/** parseTimeSpan の成功。 */
export interface TimeSpanParseSuccess {
  readonly ok: true;
  readonly value: TimeSpan;
  readonly warnings: readonly DateWarning[];
}

/** parseTimeSpan の結果。 */
export type TimeSpanParseResult = TimeSpanParseSuccess | DateParseFailure;

// ---------------------------------------------------------------------------
// 内部の型と定数
// ---------------------------------------------------------------------------

type Precision = 'year' | 'month' | 'day';

/** 1 つの日付の「読み」。暦はまだ決めていない。 */
interface Scan {
  readonly precision: Precision;
  readonly year: number;
  /** 年の桁数（`/` の曖昧さの判定に使う） */
  readonly yearDigits: number;
  readonly month: number;
  readonly day: number;
  readonly circa: boolean;
  readonly possible: boolean;
  /** 印（AH、CE、BC など）または月名が示す暦。無ければ undefined。 */
  readonly calendarMark: CalendarId | undefined;
  /** 'bh' は「ヒジュラ以前」（Before Hijra）。ヒジュラ暦の 0 年以前（先発ヒジュラ暦）。 */
  readonly era: 'bc' | 'ce' | 'bh' | undefined;
  /** この日付にルーミー暦の印（R、Rumi など）があるか。 */
  readonly rumiMark: boolean;
  /** この日付の月名がルーミー暦の月名か。 */
  readonly rumiMonth: boolean;
}

type ScanResult = { readonly ok: true; readonly scan: Scan } | DateParseFailure;

/** 暦を決めて JDN の幅にした日付。 */
interface Resolved {
  readonly earliest: DayNumber;
  readonly latest: DayNumber;
  readonly certainty: Certainty;
  readonly calendar: CalendarId;
}

type ResolveResult = { readonly ok: true; readonly resolved: Resolved } | DateParseFailure;

/** 併記の括弧の印（私用領域の文字。利用者の入力と衝突しない）。 */
const PAREN = '';
/** 日本語の年月日（1650年3月15日）を内部の `1650<JOIN>3<JOIN>15` にするときの区切り。 */
const JOIN = '';
/** 常に範囲の記号（em ダッシュ、`〜`、`～`）。 */
const EM = '—';
/** 略記つきの範囲の記号（en ダッシュ。`1640–41`）。 */
const EN = '–';

/** 年の桁数の上限。JDN が安全な整数に収まり、暦の算法が正確に動く範囲。 */
const MAX_YEAR_DIGITS = 6;
/** 「頃」の幅の上限（年）と、ヒジュラ暦の日の幅の上限（日）。誤った設定で巨大な幅ができるのを防ぐ。 */
const MAX_CIRCA_YEARS = 1000;
const MAX_HIJRI_DAY_MARGIN = 366;

/**
 * 失敗の結果を作る。
 *
 * @param code - 失敗の種類
 * @param text - 利用者向けの説明（訳す前の文）
 * @returns 失敗の結果
 */
function fail(code: DateFailureCode, text: LocalizedText<DateTextKey>): DateParseFailure {
  return { ok: false, reason: { code, text }, warnings: [] };
}

/**
 * 併記の相手の暦を決める。併記の推測と、括弧の中の暦に使う。
 *
 * 印のある側の暦が列の暦と違えば、相手は列の暦。同じなら、列が西暦（グレゴリオ暦）ならヒジュラ暦、
 * それ以外（ヒジュラ暦、ユリウス暦、太陽ヒジュラ暦など）なら西暦（グレゴリオ暦）。
 * 列がグレゴリオ暦かヒジュラ暦なら、従来どおり「ヒジュラ暦 ⇔ グレゴリオ暦」の入れ替えになる。
 *
 * 【なぜ】印の無い側は、まず列の暦で読むのが自然（`1304 SH / 1925` の `1925` は西暦の列なら西暦、
 * `1050 AH / 1640` の `1640` はユリウス暦の列ならユリウス暦）。
 *
 * @param c - 印のある側の暦
 * @param column - 列の暦（印の無い日付を読む暦）
 * @returns 相手の暦
 */
function otherCalendar(c: CalendarId, column: CalendarId): CalendarId {
  if (c !== column) return column;
  // 【歴史の事情】ユリウス暦の列の印の無い併記（`1700-02-11 (1700-02-21)`）は、旧暦と新暦の併記が多い。
  //   ユリウス暦の列では CE・AD もユリウス暦を示すので、新暦（グレゴリオ暦）には印を付けられない。
  //   そのため、ユリウス暦の相手はヒジュラ暦ではなくグレゴリオ暦にする。
  return column === 'gregorian' ? 'hijri' : 'gregorian';
}

/**
 * 暦の短い名前（利用者に見せる説明の文に入れる）。
 *
 * @param c - 暦
 * @returns 名前（訳す前の文。日本語では「西暦」「ヒジュラ暦」など）
 */
function calendarName(c: CalendarId): LocalizedText<DateTextKey> {
  switch (c) {
    case 'gregorian':
      return localized('date.calendarName.gregorian');
    case 'hijri':
      return localized('date.calendarName.hijri');
    case 'julian':
      return localized('date.calendarName.julian');
    case 'solar-hijri':
      return localized('date.calendarName.solarHijri');
    case 'rumi':
      return localized('date.calendarName.rumi');
    default:
      return assertNever(c, 'CalendarId');
  }
}

/**
 * 西暦の紀元（BC・CE）で年を数える暦か。
 *
 * 【歴史の事情】ヒジュラ暦、太陽ヒジュラ暦はヒジュラ（622 年）を紀元にし、ルーミー暦もヒジュラ暦の
 * 1255 年から数えた年を使う。どれも紀元前（BC）の印は付けられず、CE・AD の印とも食い違う。
 *
 * @param c - 暦
 * @returns グレゴリオ暦かユリウス暦なら true
 */
function isWesternEra(c: CalendarId): boolean {
  return c === 'gregorian' || c === 'julian';
}

/**
 * 併記で値を採る暦の順位（小さいほど優先）。
 *
 * 【歴史の事情】併記では、史料の元の暦の値を採り、西暦は校訂者などが添えた換算とみなす（D-29）。
 * ヒジュラ暦は観測による幅（前後 2 日）を持つので、ヒジュラ暦と太陽ヒジュラ暦の併記ではヒジュラ暦を採る。
 * ユリウス暦と西暦（グレゴリオ暦）の併記（旧暦と新暦の併記）では、ユリウス暦を採る。
 */
// 【TS】`Record<CalendarId, number>` なので、暦を足して順位を書き忘れると型エラーになる。
const PARALLEL_RANK: Readonly<Record<CalendarId, number>> = {
  hijri: 0,
  'solar-hijri': 1,
  rumi: 2,
  julian: 3,
  gregorian: 4,
};

// ---------------------------------------------------------------------------
// 1〜2. 入力の正規化
// ---------------------------------------------------------------------------

/**
 * 解析の前に、文字をそろえる。
 *
 * 【なぜ】`〜`（U+301C）と `～`（U+FF5E）を、照合キーの前に em ダッシュに置き換える。NFKC が
 * U+FF5E を ASCII の `~`（「頃」の印）に変えてしまい、範囲の記号と区別できなくなるため。
 * 先頭の `〜` と `～` は呼び出し側で先に失敗にしてある（開いた範囲は未対応）。
 *
 * @param label - 利用者が書いた文字列（前後の空白は除いてある）
 * @returns 照合キーにして、記号をそろえた文字列
 */
function normalizeInput(label: string): string {
  // 【なぜ】解析は、私用領域の文字（U+E000〜U+F8FF）を内部の印（月名、括弧の併記など）に使う。
  //       利用者の入力にもともとあると印と取り違えるので、最初に空白に替える。日付の書き方に
  //       私用領域の文字が要ることはない。
  const text = label.replace(/[\uE000-\uF8FF]/gu, ' ');
  // 【なぜ】末尾が括弧のときだけ併記の括弧とみなす（計算量を抑え、途中の括弧は他の書式に任せる）。
  const paren = /[)）]$/u.test(text)
    ? text.replace(/\s*[(（]([^()（）]*)[)）]$/u, ` ${PAREN} $1`)
    : text;
  const key = matchKey(paren.replace(/[〜～]/gu, EM));
  return (
    key
      .replace(/[‐-‒−﹣]/gu, '-')
      .replace(/―/gu, EM)
      .replace(/؟/gu, '?')
      .replace(/،/gu, ',')
      // 年の前の「سنة」（「年」。照合キーで سنه になる）は読み飛ばす。
      .replace(/(?<![؀-ۿ])سنه(?![؀-ۿ])/gu, ' ')
      // 日本語の「1650年3月15日」「1650年3月」。ハイフンにすると、年が 3 桁未満のとき範囲と
      // 取り違えるので、専用の区切りにする。
      .replace(/(\d+)\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/gu, `$1${JOIN}$2${JOIN}$3`)
      .replace(/(\d+)\s*年\s*(\d{1,2})\s*月/gu, `$1${JOIN}$2`)
      .replace(/\s+/gu, ' ')
      .trim()
  );
}

// ---------------------------------------------------------------------------
// 3. 併記・範囲での分割
// ---------------------------------------------------------------------------

/** 分け方の結果。 */
type SplitResult = { readonly ok: true; readonly parts: readonly string[] } | DateParseFailure;

/**
 * 文字列に、紀元前（BC）かヒジュラ以前（BH）の印があるか。
 *
 * @param s - 正規化済みの文字列
 * @returns あれば true
 */
function hasBeforeMark(s: string): boolean {
  const t = s.trim();
  return (
    /^(?:紀元前|前|bce|bc|b\.c\.|bh|b\.h\.)/u.test(t) ||
    /\d\s*(?:bce|bc|b\.c\.e|b\.c|bh|b\.h)\.?$/u.test(t)
  );
}

/**
 * 範囲の記号（`-`、`–`、`—`）で分ける。分けないときは 1 要素の配列。
 *
 * 区切りの規則（D-29）:
 * - em ダッシュ（`—`、`〜`、`～`）と en ダッシュ（`–`）は常に範囲。en ダッシュの右が 1〜2 桁なら、
 *   左の上位の桁を補う略記（`1640–41` ＝ 1640〜1641）。
 * - `-` は、左の年が 3 桁以上で、直後が 1〜2 桁の数字（`1640-12`、`1640-12-31`）なら日付の区切り。
 *   それ以外（右が 3 桁以上、空白を挟む、印が付く、左が 1〜2 桁の `8-10 AH` など）なら範囲。
 *
 * @param s - 月名を印にした、正規化済みの文字列
 * @returns 分けた文字列（1 つか 2 つ）。範囲の記号が多すぎれば失敗
 */
function splitDash(s: string): SplitResult {
  const cuts: { index: number; char: string }[] = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i] ?? '';
    if (ch === EN || ch === EM) {
      cuts.push({ index: i, char: ch });
    } else if (ch === '-') {
      // 日付の区切りは、左が「年（3 桁以上）」か「年-月」で終わり、右が 1〜2 桁の数字のとき。
      // 右の数字のあとに月名が続くとき（`1050-15 Ramadan`）は日ではない。
      const leftIsYear = /\d{3,}(?:-\d{1,2})?$/u.test(s.slice(0, i));
      const rightIsPart = new RegExp(`^\\d{1,2}(?!\\d)(?!\\s*${MONTH_OPEN})`, 'u').test(
        s.slice(i + 1),
      );
      // 【なぜ】年-月-日 の直後に、さらに「-」と 1〜2 桁の数字が続く（`1640-12-3-5`）のは、日付の
      //       区切りが多すぎる書き間違い。範囲と読むと「1640-12-03 から 5 年まで」の逆転した範囲になり、
      //       紀元前の書き方を勧める見当違いの説明が出るので、読めない書式として失敗にする（D-29 補足 (13)）。
      if (rightIsPart && /\d{3,}-\d{1,2}-\d{1,2}$/u.test(s.slice(0, i))) {
        return fail('unrecognized', localized('date.reason.extraDash'));
      }
      // 【なぜ】紀元前（BC）やヒジュラ以前（BH）の印がある側では、年が 1〜2 桁でも `44-03-15 BC` を
      //   年月日に読む（3 つの数字は範囲にならない）。`44-03 BC` は、右が 0 付きの 2 桁（`03`）のときだけ
      //   年月にする。`10-5 BC`、`5-10 BC` は従来どおり範囲（右が 0 無しの数字は範囲と見分けがつかない）。
      const rest = s.slice(i + 1);
      const shortBcDate =
        hasBeforeMark(s) &&
        rightIsPart &&
        /\d+(?:-\d{1,2})?$/u.test(s.slice(0, i)) &&
        (/^0\d(?!\d)/u.test(rest) ||
          /-\d{1,2}$/u.test(s.slice(0, i)) ||
          /^\d{1,2}-\d{1,2}(?!\d)/u.test(rest));
      if (!((leftIsYear && rightIsPart) || shortBcDate)) cuts.push({ index: i, char: ch });
    }
  }
  const cut = cuts[0];
  if (cut === undefined) return { ok: true, parts: [s] };
  if (cuts.length > 1) return fail('too-many-ranges', localized('date.reason.tooManyRanges'));
  const left = s.slice(0, cut.index).trim();
  let right = s.slice(cut.index + 1).trim();
  if (cut.char === EN) {
    // 略記: 右が 1〜2 桁の数字なら、左の年の上位の桁を補う。
    const r = /^(\d{1,2})(?!\d)(?!\s*)/u.exec(right);
    const l = /(\d+)(?!.*\d)/u.exec(left);
    if (r?.[1] !== undefined && l?.[1] !== undefined && l[1].length >= 3) {
      right = l[1].slice(0, l[1].length - r[1].length) + r[1] + right.slice(r[1].length);
    }
  }
  return { ok: true, parts: [left, right] };
}

// ---------------------------------------------------------------------------
// 4. 1 つの日付の読み
// ---------------------------------------------------------------------------

/**
 * 前後の印（頃、?、紀元前、AH など）を外して、年・年月・年月日に読む。
 *
 * 暦の印: ヒジュラ暦（AH、H、هـ、ه.ق、BH）、太陽ヒジュラ暦（SH、HS、AHS、ه‍.ش、هـ ش、ش、
 * هجری شمسی、太陽ヒジュラ暦）、
 * ユリウス暦（O.S.、OS、Julian、ユリウス暦）、ルーミー暦（R、R.、Rumi、رومی、ルーミー暦）。
 * 紀元の印（BC、CE、AD など）は、列がユリウス暦なら
 * ユリウス暦、それ以外なら西暦（グレゴリオ暦）を示す（T4-01 の決定。設計書 §5.1）。
 *
 * @param part - 範囲で分けた 1 つの日付（正規化済み）
 * @param column - 列の暦（紀元の印をどの暦として読むかに使う）
 * @param label - 利用者の入力（説明の文に出す。part には月名の内部の印が入っているため）
 * @returns 読み、または失敗
 */
function scanSingle(part: string, column: CalendarId, label: string): ScanResult {
  let s = part.trim();
  if (s === '') {
    return fail('unrecognized', localized('date.reason.emptySide'));
  }
  let circa = false;
  let possible = false;
  let era: 'bc' | 'ce' | 'bh' | undefined;
  // 暦の印（AH、SH、O.S. など）が示す暦。紀元の印（BC、CE）とは別に持つ。
  let mark: CalendarId | undefined;

  // 末尾の「頃」と「?」（「1050 AH 頃」「1650?」）
  for (;;) {
    if (s.endsWith('頃')) circa = true;
    else if (s.endsWith('?')) possible = true;
    else break;
    s = s.slice(0, -1).trim();
  }

  // 先頭の「頃」（c.、ca.、circa、~）。「ce」の c と取り違えないよう、後ろが空白・数字・印のときだけ。
  const circaPrefix = new RegExp(`^(?:circa|ca|c)\\.?(?=[\\s\\d${MONTH_OPEN}]|$)|^~`, 'u').exec(s);
  if (circaPrefix) {
    circa = true;
    s = s.slice(circaPrefix[0].length).trim();
  }

  // 先頭の紀元前・紀元後・暦の印
  // 【歴史の事情】ペルシア語では、太陽ヒジュラ暦の年に「ش」か「هجری شمسی」を添える（「۱۳۰۴ ش」）。
  //   照合キーで ی は ي になる。ヒジュラ暦の「ق」だけの印は、D-29 の補足 (15) のとおり読まない。
  // 【なぜ】太陽ヒジュラ暦（ahs、sh、ه.ش）とユリウス暦の印を、ヒジュラ暦の印（ah、h、ه）より先に試す。
  //   「ahs」の「ah」や「ه.ش」の「ه」を、ヒジュラ暦の印と取り違えないため。
  const lead =
    /^(?:(紀元前|前|bce|bc|b\.c\.)|(紀元後|西暦|ce|ad|a\.d\.|c\.e\.)|(太陽ヒジュラ暦|a\.?h\.?s\.?|s\.?h\.?|h\.?s\.?|ه\.?\s?ش\.?|هجري\s?شمسي|ش)(?=\s*\d)|(ユリウス暦|julian|o\.?s\.?)(?=\s*\d)|(ah|a\.h\.|h|ه)(?=\s*\d)|(bh|b\.h\.)(?=\s*\d)|(ルーミー暦|rumi|رومي|r\.?)(?=\s*\d))\s*/u.exec(
      s,
    );
  if (lead) {
    if (lead[1] !== undefined) era = 'bc';
    else if (lead[2] !== undefined) era = 'ce';
    else if (lead[3] !== undefined) mark = 'solar-hijri';
    else if (lead[4] !== undefined) mark = 'julian';
    else if (lead[7] !== undefined) mark = 'rumi';
    else if (lead[6] !== undefined) {
      era = 'bh';
      mark = 'hijri';
    } else mark = 'hijri';
    s = s.slice(lead[0].length).trim();
  }

  // 末尾の「年」と、紀元前・紀元後・暦の印（H.、ه.ق、SH、O.S. なども）
  // 【なぜ】日本語の印は「1700年ユリウス暦」のように「年」の後ろに来るので、先に印の後ろの「年」を外さず、
  //   印の正規表現の側で「年」を読み飛ばす。
  s = s.replace(/(\d)\s*年$/u, '$1');
  // 【なぜ】印の後ろの終止符は、0 個か 1 個だけ受け付ける（`A.H.`、`a.h`、`AH.`、`CE.`、`B.C.` は同じ）。
  //       印ごとに終止符の扱いが違うと、`A.H.` は読めて `CE.` は読めない、のような食い違いが出るため。
  //       2 個以上（`H..`）は書き間違いとして失敗。印の前の数字（`(\d)`）は残すので、年の桁は欠けない。
  const tail =
    /(\d)\s*年?\s*(?:(bce|bc|b\.c\.e|b\.c)|(ce|ad|a\.d|c\.e)|(bh|b\.h)|(太陽ヒジュラ暦|a\.?h\.?s|s\.?h|h\.?s|ه\.?\s?ش|هجري\s?شمسي|ش)|(ユリウス暦|julian|o\.?s)|(ah|a\.h|h|ه(?:\.?ق)?)|(ルーミー暦|rumi|رومي|r))\.?$/u.exec(
      s,
    );
  if (tail) {
    if (era !== undefined || mark !== undefined) {
      return fail('unrecognized', localized('date.reason.duplicateMarks'));
    }
    if (tail[2] !== undefined) era = 'bc';
    else if (tail[3] !== undefined) era = 'ce';
    else if (tail[4] !== undefined) {
      era = 'bh';
      mark = 'hijri';
    } else if (tail[5] !== undefined) mark = 'solar-hijri';
    else if (tail[6] !== undefined) mark = 'julian';
    else if (tail[8] !== undefined) mark = 'rumi';
    else mark = 'hijri';
    s = s.slice(0, s.length - tail[0].length + 1).trim();
  }

  // 本体: 年、年-月、年-月-日、月名 年、日 月名 年、月名 日 年
  // 月名の印は、暦の記号（h か s）と月の番号を挟む（months.ts）。暦の記号は monthCode に取る。
  const M = `${MONTH_OPEN}(${MONTH_CODE_CLASS})(\\d+)${MONTH_CLOSE}`;
  const sep = `[-${JOIN}]`;
  let yearStr = '';
  let month = 1;
  let day = 1;
  let precision: Precision = 'year';
  let monthCode: string | undefined;
  let m: RegExpExecArray | null;
  if ((m = /^(\d+)$/u.exec(s))) {
    yearStr = m[1] ?? '';
  } else if ((m = new RegExp(`^(\\d+)${sep}(\\d{1,2})$`, 'u').exec(s))) {
    yearStr = m[1] ?? '';
    month = Number(m[2]);
    precision = 'month';
  } else if ((m = new RegExp(`^(\\d+)${sep}(\\d{1,2})${sep}(\\d{1,2})$`, 'u').exec(s))) {
    yearStr = m[1] ?? '';
    month = Number(m[2]);
    day = Number(m[3]);
    precision = 'day';
  } else if ((m = new RegExp(`^${M}\\s*,?\\s*(\\d+)$`, 'u').exec(s))) {
    monthCode = m[1];
    month = Number(m[2]);
    yearStr = m[3] ?? '';
    precision = 'month';
  } else if (
    (m = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?\\s+${M}\\s*,?\\s*(\\d+)$`, 'u').exec(s))
  ) {
    day = Number(m[1]);
    monthCode = m[2];
    month = Number(m[3]);
    yearStr = m[4] ?? '';
    precision = 'day';
  } else if ((m = new RegExp(`^${M}\\s+(\\d{1,2})\\s*,?\\s*(\\d+)$`, 'u').exec(s))) {
    monthCode = m[1];
    month = Number(m[2]);
    day = Number(m[3]);
    yearStr = m[4] ?? '';
    precision = 'day';
  }
  if (yearStr === '') {
    return fail('unrecognized', localized('date.reason.unreadableLabel', { label }));
  }
  if (yearStr.length > MAX_YEAR_DIGITS) {
    return fail('invalid-year', localized('date.reason.yearTooLarge', { year: yearStr }));
  }

  // 暦の印の食い違い
  const monthCalendar: CalendarId | undefined =
    monthCode === undefined ? undefined : monthCalendarFromCode(monthCode);
  if (mark !== undefined && monthCalendar !== undefined && mark !== monthCalendar) {
    return fail(
      'calendar-conflict',
      localized('date.reason.monthNameMark', {
        monthCalendar: calendarName(monthCalendar),
        mark: calendarName(mark),
      }),
    );
  }
  let calendarMark: CalendarId | undefined = mark ?? monthCalendar;
  if (era === 'bc' || era === 'ce') {
    // 【なぜ】紀元の印（BC、CE、AD）は西暦の紀元を表す。ユリウス暦の列では、古代やビザンツの史料のように
    //   ユリウス暦の紀年として書かれるので、列の暦（ユリウス暦）で読む（T4-01 の決定）。
    const western: CalendarId = column === 'julian' ? 'julian' : 'gregorian';
    if (calendarMark !== undefined && !isWesternEra(calendarMark)) {
      return era === 'bc'
        ? fail(
            'bc-with-hijri',
            localized('date.reason.bcWithCalendar', { calendar: calendarName(calendarMark) }),
          )
        : fail(
            'calendar-conflict',
            localized('date.reason.markWithEra', { calendar: calendarName(calendarMark) }),
          );
    }
    // 【なぜ】ここに来る calendarMark は undefined だけ（暦の印と紀元の印は、上の lead と tail で
    //   重ねられないので、`44 BC O.S.` は「印が重なっています」で失敗する）。紀元の印の暦にする。
    calendarMark = western;
  }
  return {
    ok: true,
    scan: {
      precision,
      year: Number(yearStr),
      yearDigits: yearStr.length,
      month,
      day,
      circa,
      possible,
      calendarMark,
      era,
      rumiMark: mark === 'rumi',
      rumiMonth: monthCalendar === 'rumi',
    },
  };
}

// ---------------------------------------------------------------------------
// 5. 暦を決めて JDN の幅にする
// ---------------------------------------------------------------------------

/**
 * 1 つの読みを、暦を決めて JDN の幅にする。
 *
 * 「頃」は前後 n 年。年と月の精度では、ずらした年で範囲を作り直す
 * （n 年前の年初〜n 年後の年末。閏年や月の長さの違いで末日が欠けないように）。
 * 日の精度だけは、同じ月日をずらす。結果は紀元前や、ヒジュラ暦の紀元（1 年）より前に及んでもよい
 * （表示側で扱う）。
 *
 * @param scan - 読み
 * @param calendarId - 使う暦
 * @param bc - 紀元前か
 * @param bh - ヒジュラ以前（BH）か。
 * @param circaYears - 「頃」の幅（年）
 * @param hijriDayMargin - ヒジュラ暦の日の幅（日）
 * @returns JDN の幅、または失敗
 */
function resolveSingle(
  scan: Scan,
  calendarId: CalendarId,
  bc: boolean,
  bh: boolean,
  circaYears: number,
  hijriDayMargin: number,
): ResolveResult {
  const cal: CalendarSystem = getCalendar(calendarId);
  if (bc && !isWesternEra(calendarId)) {
    return fail(
      'bc-with-hijri',
      localized('date.reason.bcWithCalendar', { calendar: calendarName(calendarId) }),
    );
  }
  if (scan.year < 1) {
    // 【歴史の事情】歴史学の年号に 0 年は無い（紀元前 1 年の次が紀元 1 年）。内部の 0 年
    // （天文学的な数え方）と取り違えないよう、入力の 0 年は受け付けない。
    return fail('invalid-year', localized('date.reason.yearBelowOne'));
  }
  // 【歴史の事情】内部では天文学的な年（紀元前 1 年 ＝ 0 年）。紀元前 n 年 ＝ 1 - n 年。
  //   ヒジュラ以前（BH）も同じ式で、ヒジュラ暦の 0 年以前（先発ヒジュラ暦。暦が定められた 17 年（638 年）
  //   より前を、規則を過去へ延ばして数える外挿）を表す。史料の日付ではなく、表示の往復（`23 BH`）のため。
  const year = bc || bh ? 1 - scan.year : scan.year;
  if (scan.precision !== 'year' && (scan.month < 1 || scan.month > cal.monthsPerYear)) {
    return fail(
      'invalid-month',
      localized('date.reason.monthRange', {
        max: String(cal.monthsPerYear),
        month: String(scan.month),
      }),
    );
  }
  // 【なぜ】「頃」を JDN の日数（n × 365 日）ではなく、暦の年数でずらす。ヒジュラ暦の 1 年は
  // 約 354 日で、西暦の日数でずらすと「5 年」の意味がずれるため。
  const n = scan.circa ? circaYears : 0;
  // 【なぜ】換算できる年に限りのある暦（太陽ヒジュラ暦は 3177 年まで）では、換算が例外を投げる前に、
  //   「頃」でずらした両端も含めて範囲を確かめ、解析できない日付として返す。
  const supported = cal.supportedYears;
  if (
    supported !== undefined &&
    !(isSupportedYear(cal, year - n) && isSupportedYear(cal, year + n))
  ) {
    // 【なぜ】上限の無い暦（ルーミー暦。max が Infinity）は「1255 年から」と書く。
    const min = String(Math.max(supported.min, 1));
    return fail(
      'invalid-year',
      Number.isFinite(supported.max)
        ? localized('date.reason.yearRange', {
            calendar: calendarName(calendarId),
            min,
            max: String(supported.max),
          })
        : localized('date.reason.yearFrom', { calendar: calendarName(calendarId), min }),
    );
  }
  if (scan.precision !== 'year' && !hasMonth(cal, year, scan.month)) {
    // 【歴史の事情】ルーミー暦の 1333 年は、1917 年の改暦でマルト月（3 月）に始まり、
    //   カーヌーン・エヴェル月（12 月）で終わる。1333 年の 1・2 月は無い（D-70）。
    return fail(
      'invalid-month',
      localized('date.reason.noMonth', {
        calendar: calendarName(calendarId),
        year: String(scan.year),
        month: String(scan.month),
      }),
    );
  }
  if (scan.precision === 'day' && !isValidDate(cal, year, scan.month, scan.day)) {
    // 【なぜ】暦の名前と年月を添える。「西暦の 1700 年 2 月に 29 日はありません」と出れば、列の暦の
    //   選び間違い（ユリウス暦の史料を西暦の列で読んだなど）に気づける（T4-01 の利用者の指摘）。
    return fail(
      'invalid-day',
      localized('date.reason.noDay', {
        calendar: calendarName(calendarId),
        year: String(scan.year),
        month: String(scan.month),
        day: String(scan.day),
      }),
    );
  }

  let earliest: DayNumber;
  let latest: DayNumber;
  switch (scan.precision) {
    case 'year':
      earliest = yearRange(cal, year - n).earliest;
      latest = yearRange(cal, year + n).latest;
      break;
    case 'month':
      // 【なぜ】ずらした先にその月が無ければ（ルーミー暦の 1333 年の 1・2 月）、さらに外側の年の同じ月にする。
      earliest = monthRange(cal, yearWithMonth(cal, year - n, scan.month, -1), scan.month).earliest;
      latest = monthRange(cal, yearWithMonth(cal, year + n, scan.month, 1), scan.month).latest;
      break;
    case 'day': {
      const jdn = cal.toJdn(year, scan.month, scan.day);
      earliest = shiftYears(cal, jdn, -n);
      latest = shiftYears(cal, jdn, n);
      // ヒジュラ暦の年月日は、観測による暦のずれを見込んで前後に幅を持たせる（設計書 §5.1）。
      if (calendarId === 'hijri') {
        earliest -= hijriDayMargin;
        latest += hijriDayMargin;
      }
      break;
    }
    default:
      return assertNever(scan.precision, 'Precision');
  }
  const certainty: Certainty = scan.possible ? 'possible' : scan.circa ? 'probable' : 'certain';
  return { ok: true, resolved: { earliest, latest, certainty, calendar: calendarId } };
}

/**
 * 確からしさの弱い方を返す（CERTAINTIES の後ろにあるほど弱い）。
 *
 * @param a - 確からしさ
 * @param b - 確からしさ
 * @returns 弱い方
 */
function weaker(a: Certainty, b: Certainty): Certainty {
  return CERTAINTIES.indexOf(a) >= CERTAINTIES.indexOf(b) ? a : b;
}

/**
 * 選択肢の数値を、使える値にそろえる（負、整数でない値、上限超えは既定に戻す）。例外は投げない。
 *
 * 【なぜ】小数（2.5 年）を切り捨てて通すと、指定と違う幅で黙って計算される。年や日の幅は整数で
 * 指定するものなので、整数でなければ指定が無いのと同じに扱う（D-29 補足 (8)）。
 *
 * @param v - 利用者の指定（省略可）
 * @param max - 上限
 * @param fallback - 既定値
 * @returns 0 以上 max 以下の整数
 */
function boundedInt(v: number | undefined, max: number, fallback: number): number {
  return v !== undefined && Number.isInteger(v) && v >= 0 && v <= max ? v : fallback;
}

/**
 * 片側（1 つか範囲の 2 つの読み）に印が示す暦を調べる。
 *
 * @param scans - 片側の読み
 * @returns 暦（印が無ければ undefined）、または印が食い違う失敗
 */
function sideMark(
  scans: readonly Scan[],
): { readonly ok: true; readonly mark: CalendarId | undefined } | DateParseFailure {
  const marks = scans.map((s) => s.calendarMark);
  // 【TS】配列の分割代入。`noUncheckedIndexedAccess` のため、a と b は undefined の可能性がある型になる。
  const [a, b] = marks;
  if (a !== undefined && b !== undefined && a !== b) {
    return fail('calendar-conflict', localized('date.reason.rangeMarkConflict'));
  }
  return { ok: true, mark: a ?? b };
}

/**
 * 片側（1 つか、範囲の 2 つ）を、同じ暦で JDN の幅にする。範囲では紀元前の印を共有する。
 *
 * @param scans - 片側の読み
 * @param calendarId - 使う暦
 * @param circaYears - 「頃」の幅（年）
 * @param margin - ヒジュラ暦の日の幅（日）
 * @returns JDN の幅、または失敗
 */
function resolveSide(
  scans: readonly Scan[],
  calendarId: CalendarId,
  circaYears: number,
  margin: number,
): ResolveResult {
  const anyBc = scans.some((s) => s.era === 'bc');
  const anyBh = scans.some((s) => s.era === 'bh');
  const list: Resolved[] = [];
  for (const s of scans) {
    // 範囲の片方にだけ「BC」があれば、もう片方も紀元前（`44/40 BC`）。
    const bc =
      s.era === 'bc' ||
      (s.era === undefined && anyBc && (calendarId === 'gregorian' || calendarId === 'julian'));
    const bh = s.era === 'bh' || (s.era === undefined && anyBh && calendarId === 'hijri');
    const r = resolveSingle(s, calendarId, bc, bh, circaYears, margin);
    if (!r.ok) return r;
    list.push(r.resolved);
  }
  const first = list[0];
  const last = list[list.length - 1];
  if (first === undefined || last === undefined)
    return fail('unrecognized', localized('date.reason.empty'));
  if (first.earliest > last.latest) {
    return fail('range-reversed', localized('date.reason.rangeReversed'));
  }
  let certainty = first.certainty;
  for (const r of list) certainty = weaker(certainty, r.certainty);
  return {
    ok: true,
    resolved: { earliest: first.earliest, latest: last.latest, certainty, calendar: calendarId },
  };
}

/**
 * 2 つの幅が重なるか（tolerance 日までの隙間は重なりとみなす）。
 *
 * @param a - 幅
 * @param b - 幅
 * @param tolerance - 許す隙間（日）
 * @returns 重なれば true
 */
function overlaps(a: Resolved, b: Resolved, tolerance: number): boolean {
  return a.earliest - tolerance <= b.latest && b.earliest - tolerance <= a.latest;
}

// ---------------------------------------------------------------------------
// 公開の関数
// ---------------------------------------------------------------------------

/**
 * 日付の文字列を、幅のある日付に解析する（要件 §6.4 の書式すべて）。
 *
 * 例外は投げない。失敗は `ok: false` と理由で返す。`label` には入力（前後の空白を除く）を、
 * `calendar` には元の暦を入れる。範囲では左の暦、併記では値を採った側の暦になる。
 *
 * 暦の決め方: 暦の印か月名があればその暦（ヒジュラ暦は AH、H、هـ、ه.ق とヒジュラ暦の月名、
 * 太陽ヒジュラ暦は SH、HS、AHS、ه‍.ش、هـ ش、太陽ヒジュラ暦とペルシア・アフガニスタンの月名、
 * ユリウス暦は O.S.、OS、Julian、ユリウス暦、ルーミー暦は R、R.、Rumi、رومی、ルーミー暦と、
 * ルーミー暦の列か印があるときのルーミー暦の月名）。紀元の印（CE・AD・BC・西暦・紀元前など）があれば、
 * 列がユリウス暦ならユリウス暦、それ以外ならグレゴリオ暦。どれも無ければ列の暦
 * （`options.calendar`、既定はグレゴリオ暦）。
 *
 * 併記と範囲（D-29 の補足）:
 * - 括弧（`1050 AH (1640 CE)`）は常に併記。
 * - `/` や `-` で、両側に違う暦の印があれば併記（`1050 AH / 1640 CE`）。
 * - 片側だけに印があるとき、印の無い側を「相手と違う暦」（まず列の暦。otherCalendar）で読んで相手と重なれば（前後 1 年まで）
 *   併記とみなし、警告 `parallel-inferred` を付ける（`1050 AH / 1640`）。重ならなければ、
 *   印を共有する同じ暦の範囲（`1050/1060 AH`、`44/40 BC`）。
 * - 併記は元の暦の値（ヒジュラ暦、太陽ヒジュラ暦、ルーミー暦、ユリウス暦、西暦の順に優先）を採り、
 *   確からしさは両側の弱い方。両側が重ならなければ警告する。
 *
 * 「頃」の幅は、紀元前やヒジュラ暦の紀元（1 年）より前に及んでもよい（表示側で扱う）。
 * 「〜1650」のような開いた範囲、「17th century」「1650s」「1650年代」は失敗にする。
 *
 * @param text - 日付の文字列（アラビア・インド数字やペルシア数字も可）
 * @param options - 列の暦、「頃」の幅、ヒジュラ暦の日の幅
 * @returns 成功なら FuzzyDate と警告。失敗なら理由
 *
 * @example
 * ```ts
 * parseDate('1050 AH'); // 1640-04-23〜1641-04-11 に当たる JDN の幅
 * parseDate('15 Ramaḍān 1050'); // 1640-12-29 の前後 2 日
 * parseDate('c.1650'); // 1645-01-01〜1655-12-31、certainty は 'probable'
 * parseDate('1640-12'); // 1640 年 12 月（範囲ではない）
 * parseDate('1640-1660'); // 1640 年から 1660 年の範囲
 * parseDate('前44'); // 紀元前 44 年（内部では -43 年）
 * ```
 */
export function parseDate(text: string, options: ParseDateOptions = {}): DateParseResult {
  const label = text.trim();
  if (label === '') return fail('empty', localized('date.reason.empty'));
  if (/^[〜～]/u.test(label)) {
    return fail('open-range-unsupported', localized('date.reason.openRange'));
  }
  const circaYears = boundedInt(options.circaYears, MAX_CIRCA_YEARS, DEFAULT_CIRCA_YEARS);
  const margin = boundedInt(options.hijriDayMargin, MAX_HIJRI_DAY_MARGIN, DEFAULT_HIJRI_DAY_MARGIN);
  const column: CalendarId = options.calendar ?? 'gregorian';

  const key = normalizeInput(label);
  // 【なぜ】ルーミー暦の月名（Mart、Nisan など）は、グレゴリオ暦の月名と同じ綴りなので、
  //   ルーミー暦の列か、ルーミー暦の印があるときだけ読む（D-70、T4-02 の利用者の決定、2026-12-04）。
  const normalized = replaceMonthNames(key, { rumi: column === 'rumi' || hasRumiMark(key) });

  // 併記・範囲の分け方: 括弧、スラッシュ、（なければ）ダッシュ。
  let kind: 'single' | 'dash' | 'slash' | 'paren';
  let groupTexts: string[][];
  const parenParts = normalized.split(PAREN);
  const slashParts = normalized.split('/');
  if (parenParts.length > 2) return fail('too-many-ranges', localized('date.reason.tooManyParens'));
  if (parenParts.length === 2 || slashParts.length >= 2) {
    const sides = parenParts.length === 2 ? parenParts : slashParts;
    if (sides.length > 2) return fail('too-many-ranges', localized('date.reason.tooManySlashes'));
    kind = parenParts.length === 2 ? 'paren' : 'slash';
    groupTexts = [];
    for (const side of sides) {
      const sp = splitDash(side.trim());
      if (!sp.ok) return sp;
      groupTexts.push([...sp.parts]);
    }
  } else {
    const sp = splitDash(normalized);
    if (!sp.ok) return sp;
    kind = sp.parts.length === 1 ? 'single' : 'dash';
    groupTexts = sp.parts.map((p) => [p]);
  }

  const groups: Scan[][] = [];
  for (const g of groupTexts) {
    const scans: Scan[] = [];
    for (const p of g) {
      const r = scanSingle(p, column, label);
      if (!r.ok) return r;
      scans.push(r.scan);
    }
    groups.push(scans);
  }
  const rumiCheck = checkRumiMonthScope(groups, kind, column, label);
  if (rumiCheck !== undefined) return rumiCheck;
  const [sideA, sideB] = groups;
  if (sideA === undefined) return fail('unrecognized', localized('date.reason.unreadable'));

  // 1 つ（または範囲 1 つ）だけ
  if (sideB === undefined) {
    const mk = sideMark(sideA);
    if (!mk.ok) return mk;
    const r = resolveSide(sideA, mk.mark ?? column, circaYears, margin);
    return r.ok ? success(r.resolved, label, []) : r;
  }

  // 2 つの側（併記か範囲）
  const mkA = sideMark(sideA);
  if (!mkA.ok) return mkA;
  const mkB = sideMark(sideB);
  if (!mkB.ok) return mkB;
  const a = mkA.mark;
  const b = mkB.mark;
  const singleA = sideA.length === 1 ? sideA[0] : undefined;
  const singleB = sideB.length === 1 ? sideB[0] : undefined;
  if (
    kind === 'slash' &&
    !(a !== undefined && b !== undefined && a !== b) &&
    singleA?.precision === 'year' &&
    singleB?.precision === 'year' &&
    singleA.yearDigits <= 2 !== singleB.yearDigits <= 2
  ) {
    return fail('ambiguous-slash', localized('date.reason.ambiguousSlash', { label }));
  }

  // 併記の暦の決め方
  let parallelCalendars: { a: CalendarId; b: CalendarId; inferred: boolean } | undefined;
  if (kind === 'paren') {
    const calA = a ?? (b !== undefined ? otherCalendar(b, column) : column);
    const calB = b ?? otherCalendar(calA, column);
    if (calA === calB) {
      return fail('calendar-conflict', localized('date.reason.parallelSameCalendar'));
    }
    parallelCalendars = { a: calA, b: calB, inferred: false };
  } else if (a !== undefined && b !== undefined) {
    if (a !== b) parallelCalendars = { a, b, inferred: false };
  } else if (a !== undefined || b !== undefined) {
    // 片側だけに印がある。印の無い側を相手と違う暦で読んで、重なれば併記とみなす。
    const calA = a ?? otherCalendar(b ?? column, column);
    const calB = b ?? otherCalendar(a ?? column, column);
    const ra = resolveSide(sideA, calA, circaYears, margin);
    const rb = resolveSide(sideB, calB, circaYears, margin);
    if (ra.ok && rb.ok && overlaps(ra.resolved, rb.resolved, 366)) {
      parallelCalendars = { a: calA, b: calB, inferred: true };
    }
  }

  if (parallelCalendars !== undefined) {
    return parallel(sideA, sideB, parallelCalendars, label, circaYears, margin);
  }

  // 範囲。どちらかが範囲のときは、併記でなければ 3 つ以上の端点になるので失敗。
  if (sideA.length > 1 || sideB.length > 1) {
    return fail('too-many-ranges', localized('date.reason.tooManyRanges'));
  }
  const r = resolveSide([...sideA, ...sideB], a ?? b ?? column, circaYears, margin);
  return r.ok ? success(r.resolved, label, []) : r;
}

/**
 * ルーミー暦の月名が、その月名の日付の側にあるルーミー暦の印に支えられているかを確かめる。
 *
 * 月名の置き換え（`replaceMonthNames`）は、併記や範囲に分ける前に文字列の全体で行うので、印の判定
 * （`hasRumiMark`）も全体で行う。そのため、片側だけに印がある併記（`1333 R / Nisan 1917`）では、
 * 印の無い側の月名もルーミー暦の月名に置き換わる。ここで、印が月名と同じ側にあるかを分けた後に確かめる。
 *
 * 【歴史の事情】Nisan、Mart、تشرين الأول などは、現代トルコ語やレバントのアラビア語ではグレゴリオ暦の
 *   月名でもある（D-70）。`1333 R / Nisan 1917` の右側は西暦の換算である見込みが高く、ルーミー暦の
 *   1917 年（西暦 2501 年）と読むと、584 年ずれた日付や数百年の範囲が黙って入る（PR #68 のレビュー H-01）。
 *
 * 【なぜ】月名の置き換えを分けた後に行う案は採らない。月名の中のハイフン（Teşrin-i Evvel）を範囲の
 *   記号と取り違えないために、置き換えは分ける前に行う必要があるため。どちらの暦かを推測せず、
 *   失敗にして書き方の見直しを促す。
 *
 * @param groups - 併記の側ごとの読み（範囲だけのときは、範囲の端ごと）
 * @param kind - 分け方（併記の括弧・スラッシュか、範囲か、1 つか）
 * @param column - 列の暦
 * @param label - 利用者の入力（説明の文に出す）
 * @returns 支えの無いルーミー暦の月名があれば失敗。無ければ undefined
 */
function checkRumiMonthScope(
  groups: readonly (readonly Scan[])[],
  kind: 'single' | 'dash' | 'slash' | 'paren',
  column: CalendarId,
  label: string,
): DateParseFailure | undefined {
  // ルーミー暦の列では、印が無くても月名をルーミー暦として読む。
  if (column === 'rumi') return undefined;
  // 範囲だけ（`-`、`–`）なら印は範囲の両端で共有する（`1050-1060 AH` と同じ）。併記の括弧と `/` では側ごと。
  const sides = kind === 'slash' || kind === 'paren' ? groups : [groups.flat()];
  for (const side of sides) {
    if (side.some((s) => s.rumiMonth) && !side.some((s) => s.rumiMark)) {
      return fail('unrecognized', localized('date.reason.rumiMonthNoMark', { label }));
    }
  }
  return undefined;
}

/**
 * 併記の処理。元の暦の値（PARALLEL_RANK の順位が小さい方の暦。ヒジュラ暦と西暦ならヒジュラ暦）を採り、
 * 確からしさは両側の弱い方。
 *
 * @param sideA - 左側の読み
 * @param sideB - 右側の読み
 * @param cals - 両側の暦と、片側の印から推測したか
 * @param cals.a - 左側の暦
 * @param cals.b - 右側の暦
 * @param cals.inferred - 推測なら true（警告 parallel-inferred）
 * @param label - 元の表記
 * @param circaYears - 「頃」の幅（年）
 * @param margin - ヒジュラ暦の日の幅（日）
 * @returns 解析の結果
 */
function parallel(
  sideA: readonly Scan[],
  sideB: readonly Scan[],
  cals: { readonly a: CalendarId; readonly b: CalendarId; readonly inferred: boolean },
  label: string,
  circaYears: number,
  margin: number,
): DateParseResult {
  const ra = resolveSide(sideA, cals.a, circaYears, margin);
  if (!ra.ok) return ra;
  const rb = resolveSide(sideB, cals.b, circaYears, margin);
  if (!rb.ok) return rb;
  const aFirst = PARALLEL_RANK[ra.resolved.calendar] <= PARALLEL_RANK[rb.resolved.calendar];
  const primary = aFirst ? ra.resolved : rb.resolved;
  const other = aFirst ? rb.resolved : ra.resolved;
  const primaryName = calendarName(primary.calendar);
  const warnings: DateWarning[] = [];
  if (cals.inferred) {
    warnings.push({
      code: 'parallel-inferred',
      text: localized('date.warning.parallelInferred', { label, calendar: primaryName }),
    });
  } else if (!overlaps(primary, other, 0)) {
    warnings.push({
      code: 'parallel-mismatch',
      text: localized('date.warning.parallelMismatch', {
        calendar: primaryName,
        other: calendarName(other.calendar),
        label,
      }),
    });
  }
  return success(
    { ...primary, certainty: weaker(primary.certainty, other.certainty) },
    label,
    warnings,
  );
}

/**
 * 成功の結果を作る。
 *
 * @param r - JDN の幅
 * @param label - 元の表記
 * @param warnings - 警告
 * @returns 成功の結果
 */
function success(r: Resolved, label: string, warnings: readonly DateWarning[]): DateParseSuccess {
  const value: FuzzyDate = {
    earliest: r.earliest,
    latest: r.latest,
    certainty: r.certainty,
    calendar: r.calendar,
    label,
  };
  return { ok: true, value, warnings };
}

/**
 * 失敗の理由に、どちらの入力（始点か終点か）で失敗したかを付ける。
 *
 * @param failure - parseDate の失敗
 * @param field - 始点（`start`）か終点（`end`）か
 * @returns `reason.field` を付けた失敗
 */
// 【TS】`DateFailure['field']` は「インデックスアクセス型」。型の中の 1 つのプロパティの型を取り出す。
//       ここでは `'start' | 'end' | undefined` になり、undefined を除くため `NonNullable` で包む。
function withField(
  failure: DateParseFailure,
  field: NonNullable<DateFailure['field']>,
): DateParseFailure {
  return { ...failure, reason: { ...failure.reason, field } };
}

/**
 * 始点と終点の 2 つの文字列から、期間（`TimeSpan`）を作る（要件 §6.4「共通」、D-19）。
 *
 * - `endText` が `undefined`（終点の列が無い）: 終点なしの 1 点（または 1 つの幅）。
 * - `endText` が空の文字列か空白だけ（列はあるが値が空）: 終点が `Missing`（終わりが分からない）。
 *   表計算ソフトのセルには空白だけが残りがちなので、空と同じに扱う。
 * - 始点と終点は、それぞれが §6.4 の書式を取れる（「c.1650」から「c.1660」まで）。
 * - 終点の最後の日が始点の最初の日より前なら、`span-reversed` の警告を付ける（値は作る）。
 *   比べるのは JDN なので、始点と終点の暦が違っても（始点がヒジュラ暦、終点が西暦など）正しく前後を判定する。
 *
 * 始点が空（空白だけを含む）ならエラー（`empty`）。始点が無い期間は作れないため、終点の空とは扱いを分ける。始点が空の行を「時期の欠損」にするかは、呼び出し側（読み込み）が決める。
 *
 * @param startText - 始点の文字列
 * @param endText - 終点の文字列。列が無ければ省略
 * @param options - parseDate と同じ選択肢
 * @returns 成功なら TimeSpan と警告。失敗なら理由（`field` で始点か終点かを示す）
 */
export function parseTimeSpan(
  startText: string,
  endText?: string,
  options: ParseDateOptions = {},
): TimeSpanParseResult {
  const start = parseDate(startText, options);
  if (!start.ok) return withField(start, 'start');
  if (endText === undefined) {
    return { ok: true, value: { kind: 'span', start: start.value }, warnings: start.warnings };
  }
  if (endText.trim() === '') {
    return {
      ok: true,
      value: { kind: 'span', start: start.value, end: { kind: 'missing', reason: 'unrecorded' } },
      warnings: start.warnings,
    };
  }
  const end = parseDate(endText, options);
  if (!end.ok) return withField(end, 'end');
  const warnings: DateWarning[] = [...start.warnings, ...end.warnings];
  if (end.value.latest < start.value.earliest) {
    warnings.push({
      code: 'span-reversed',
      text: localized('date.warning.spanReversed', {
        start: start.value.label,
        end: end.value.label,
      }),
    });
  }
  return { ok: true, value: { kind: 'span', start: start.value, end: end.value }, warnings };
}
