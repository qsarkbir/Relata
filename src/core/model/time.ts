/**
 * 日付と期間の型（FR-DM-05）。暦の換算は `src/core/time/`（T1-02）が担当する。
 */
import type { FuzzyDate, Missing } from './values';

/** ユリウス通日（JDN）の整数。暦に依存しない日の通し番号（設計書 §5.1）。紀元前は小さな（または負の）値になる。 */
export type DayNumber = number;

/**
 * 暦。
 *
 * - `gregorian`: グレゴリオ暦（1582 年より前にもさかのぼって当てる。西暦の列の既定）
 * - `hijri`: ヒジュラ暦（太陰暦。表のヒジュラ暦）
 * - `julian`: ユリウス暦（年は 1 月 1 日に始まる。D-68）
 * - `solar-hijri`: 太陽ヒジュラ暦（イラン・アフガニスタンの暦。D-69）
 * - `rumi`: ルーミー暦（オスマン帝国の財務暦。D-70）
 *
 * 【なぜ】フェーズ 4 の暦 3 つは、換算を書く前（T4-00）に型だけ足す。型の変更をフェーズの最初に
 * まとめ、プロジェクトファイルの版を途中で上げないため（設計書 §16.3、D-67）。換算のまだ無い暦は
 * `src/core/time/calendars/` の `isImplementedCalendar` が false を返し、日付の解析は失敗（警告）になる。
 */
// 【歴史の事情】西アジアの史料では、ヒジュラ暦のほかに、オスマン帝国のルーミー暦（1840 年から）や
//   イランの太陽ヒジュラ暦（1925 年に公式に採用）が使われる。同じ「年」でも暦によって年初も長さも違う。
export type CalendarId = 'gregorian' | 'hijri' | 'julian' | 'solar-hijri' | 'rumi';

/** 取りうる暦の一覧。外から来た値の検査に使う。 */
// 【なぜ】既存の 2 つを先に、足した 3 つを後に並べる。画面の選択肢の並びの基準にもなるため。
export const CALENDAR_IDS = [
  'gregorian',
  'hijri',
  'julian',
  'solar-hijri',
  'rumi',
] as const satisfies readonly CalendarId[];

/**
 * 期間。始点と終点がそれぞれ幅を持てる。
 *
 * - `end` が無い（undefined）: 1 点の日付。
 * - `end` が `Missing`: 終わりが分からない期間（「1650 年から」など。D-19）。
 */
// 【TS】項目の `readonly` は「作ったあとで代入できない」ことを型で示す（Dataset を不変に扱うため）。
export interface TimeSpan {
  readonly kind: 'span';
  readonly start: FuzzyDate;
  readonly end?: FuzzyDate | Missing;
}

/**
 * ノードやエッジの `time` の型。
 *
 * 【なぜ】`undefined`（項目が無い）は「このデータには時期の列が無い」、`Missing` は
 * 「列はあるが値が空」を表す（D-18）。欠損を undefined で表さない規約と両立させる。
 */
export type TimeValue = TimeSpan | Missing;
