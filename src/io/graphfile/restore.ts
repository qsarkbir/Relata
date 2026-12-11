/**
 * Relata で書き出した GraphML・GEXF の、元の表記（`time_label`）から日付を戻す（FR-IN-10、R-52）。
 *
 * 書き出し（`src/io/export/network.ts`）は、幅のある日付を ISO 8601 の `start`・`end`（西暦の日）にし、
 * 元の表記を `time_label` の列に残す。ISO の日付だけで読み直すと、「1050 AH 頃」のような幅・確からしさ・
 * 元の暦の表記が失われる。そこで `time_label` を日付として解析し直し、ISO の日付と一致すれば、
 * 元の表記の方を日付の列として使う。
 *
 * 【歴史の事情】印の無い年（「1050」）は、元の列の暦（ヒジュラ暦など）で読まないと別の年になる。
 * 書き出しには列の暦が残らないので、暦を順に試し、すべての行で ISO の日付と一致した暦を採る。
 */
import { CALENDAR_IDS } from '../../core/model';
import type { CalendarId } from '../../core/model';
import { parseDate } from '../../core/time';
import { isoToJdn } from './time';

/** 書き出しが始点と終点の表記をつなぐ記号（`network.ts` の `unionSpan`）。前後の空白を含む。 */
const SPAN_JOINER = ' – ';

/** 日付を戻した結果。 */
export interface RestoredTime {
  /** すべての行が一致した暦 */
  readonly calendar: CalendarId;
  /** 行ごとの始点の表記（表記の無い行は空） */
  readonly starts: readonly string[];
  /** 行ごとの終点の表記（終点の無い行は空） */
  readonly ends: readonly string[];
}

/**
 * 元の表記から日付を戻せるかを確かめ、戻せれば始点と終点の表記を返す。
 *
 * 手順（行の数を n、暦の数を C として O(C·n)。1 回の解析は表記の長さにほぼ比例）:
 * 1. 各行の表記を ` – ` で始点と終点に分ける（3 つ以上に分かれたら戻せない。まとめたエッジの `;` つなぎなど）。
 * 2. 暦を 1 つずつ試し、始点の最も早い日が ISO の `start`、終点（無ければ始点）の最も遅い日が ISO の `end` と
 *    すべての行で一致するかを見る。
 * 3. 最初に一致した暦を返す。グレゴリオ暦から試すので、印のある表記（`AH` など）は西暦の列として戻る
 *    （印があれば列の暦に左右されないので、どの暦でも同じ結果になる）。
 *
 * 【限界】1 つの日付の列に「725 – 726」（前後に空白のある en ダッシュ）と書いた範囲は、書き出しのつなぎの記号と
 * 区別できないので、始点 725・終点 726 の期間として戻る（幅は同じ。持ち方だけが変わる）。
 *
 * 表記のある行が 1 つも無い、表記と ISO の日付の有無が食い違う行がある、どの暦でも一致しない、のいずれかなら
 * 戻さない（呼び出し側は ISO の日付で読む）。
 * @param labels - 行ごとの元の表記（`time_label`）
 * @param isoStarts - 行ごとの ISO 8601 の始まり
 * @param isoEnds - 行ごとの ISO 8601 の終わり
 * @returns 戻した表記と暦。戻せなければ undefined
 * @example
 * restoreTimeLabels(['1050 – 1060'], ['1640-05-11'], ['1651-01-20']);
 * // ヒジュラ暦で一致すれば { calendar: 'hijri', starts: ['1050'], ends: ['1060'] }
 */
export function restoreTimeLabels(
  labels: readonly string[],
  isoStarts: readonly string[],
  isoEnds: readonly string[],
): RestoredTime | undefined {
  const parts: (readonly [string, string | undefined] | undefined)[] = [];
  for (const [i, raw] of labels.entries()) {
    const label = raw.trim();
    const hasIso = (isoStarts[i] ?? '').trim() !== '' || (isoEnds[i] ?? '').trim() !== '';
    if (label === '') {
      if (hasIso) return undefined;
      parts.push(undefined);
      continue;
    }
    if (!hasIso) return undefined;
    const split = label.split(SPAN_JOINER);
    if (split.length > 2) return undefined;
    parts.push([split[0] ?? '', split[1]]);
  }
  if (parts.every((p) => p === undefined)) return undefined;
  const expected = parts.map((_, i) => ({
    start: isoToJdn(isoStarts[i] ?? ''),
    end: isoToJdn(isoEnds[i] ?? ''),
  }));
  // 【なぜ】グレゴリオ暦を先に試す（印のある表記はどの暦でも一致するので、既定の暦の列にする）。
  const order: CalendarId[] = ['gregorian', ...CALENDAR_IDS.filter((c) => c !== 'gregorian')];
  for (const calendar of order) {
    const ok = parts.every((p, i) => {
      if (p === undefined) return true;
      const want = expected[i];
      if (want?.start === undefined || want.end === undefined) return false;
      const start = parseDate(p[0], { calendar });
      if (!start.ok || start.value.earliest !== want.start) return false;
      if (p[1] === undefined) return start.value.latest === want.end;
      const end = parseDate(p[1], { calendar });
      return end.ok && end.value.latest === want.end;
    });
    if (ok)
      return {
        calendar,
        starts: parts.map((p) => p?.[0] ?? ''),
        ends: parts.map((p) => p?.[1] ?? ''),
      };
  }
  return undefined;
}
