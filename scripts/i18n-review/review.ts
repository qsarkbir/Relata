/**
 * 文言の一括見直し（T4-14、FR-UI-01、NFR-09）の CSV の書き出しと、直した CSV の検査。
 *
 * 流れ:
 * 1. 書き出し: 辞書（日本語・英語）を、1 キー 1 行の CSV にする（{@link buildReviewCsv}）。
 * 2. 利用者が「新しい日本語」「新しい英語」の列に直した文言を書く（空欄は変えない）。
 * 3. 検査: 直した CSV を読み、差し込みの過不足、未知のキー、片方の言語だけの変更などを調べる
 *    （{@link checkReviewCsv}）。問題（error）が 1 つでもあれば辞書を書き換えない。
 * 4. 書き換え: `source.ts` の `rewriteDictionary` で辞書のソースを書き換える。
 */
import { encodeCsv } from '../../src/io/export/csv';
import { parseTextTable } from '../../src/io/table/text';
import { countMarkers, hideMarkers, showMarkers } from './markers';
import { screenOf } from './references';

/** CSV の列。順番は書き出しの順。取り込みでは列名で探すので、利用者が列を並べ替えてもよい。 */
// 【TS】`as const` で、列名の配列が読み取り専用の文字列リテラルの組になる。
export const REVIEW_COLUMNS = [
  'キー',
  '画面',
  '現在の日本語',
  '現在の英語',
  '使っているファイル',
  '新しい日本語',
  '新しい英語',
  'メモ',
] as const;

/** 辞書。キー → 文言。 */
// 【TS】`Readonly<Record<string, string>>` は「文字列のキーと文字列の値を持つ、書き換えないオブジェクト」。
export type Dictionary = Readonly<Record<string, string>>;

/**
 * 辞書から、見直しの CSV を作る。
 *
 * 日本語の辞書のキーの順（ソースに書いた順。画面ごとにまとまっている）に並べる。
 * 双方向の制御文字は `⟦FSI⟧` のような印にする（`markers.ts`）。
 * 表計算ソフトが `=` などで始まる文字列を式として実行しないよう、式の保護を付ける（取り込みで外す）。
 *
 * @param ja - 日本語の辞書（キーの正）
 * @param en - 英語の辞書
 * @param usages - キー → 使っているファイル（`findKeyUsages` の結果）
 * @returns UTF-8 の BOM つき、CRLF 区切りの CSV
 */
export function buildReviewCsv(
  ja: Dictionary,
  en: Dictionary,
  usages: ReadonlyMap<string, readonly string[]>,
): string {
  const rows: string[][] = [[...REVIEW_COLUMNS]];
  for (const key of Object.keys(ja)) {
    const jaText = ja[key] ?? '';
    const enText = en[key] ?? '';
    rows.push([
      key,
      screenOf(key),
      showMarkers(jaText),
      showMarkers(enText),
      (usages.get(key) ?? []).join(' / ') || '（見つからない）',
      '',
      '',
      '',
    ]);
  }
  // 【なぜ】BOM を付ける。Excel は BOM の無い UTF-8 の CSV を Shift_JIS と見なして文字化けさせるため。
  return encodeCsv(rows, { bom: true, formulaProtection: true });
}

/** 検査で見つけたこと。`error` は書き換えを止め、`warning` は確かめてもらうだけ。 */
export interface ReviewIssue {
  readonly level: 'error' | 'warning';
  /** CSV の行番号（見出しを 1 とする）。ファイル全体のことなら無し */
  readonly row?: number;
  readonly key?: string;
  readonly message: string;
}

/** 1 つの文言の変更。 */
export interface ReviewChange {
  readonly key: string;
  readonly locale: 'ja' | 'en';
  readonly before: string;
  readonly after: string;
  readonly memo: string;
}

/** 検査の結果。 */
export interface ReviewCheck {
  readonly changes: readonly ReviewChange[];
  readonly issues: readonly ReviewIssue[];
  /** メモだけが書かれた行（文言は変えないが、利用者の意見として報告に載せる） */
  readonly memos: readonly { readonly key: string; readonly memo: string }[];
  /** CSV に無かったキーの数（行を消した場合。変えないものとして扱う） */
  readonly missingKeys: number;
}

/**
 * 文言の中の差し込み（`{count}` など）の名前を、重複を除いて昇順に並べる。
 *
 * @param text - 文言
 * @returns 差し込みの名前
 * @example
 * placeholdersOf('{shown} / {total} ノード'); // ['shown', 'total']
 */
// 【なぜ】差し込みの規則は `src/i18n/translate.ts` の `interpolate` と同じ（`\w` の並び）。
export function placeholdersOf(text: string): readonly string[] {
  return [...new Set([...text.matchAll(/\{(\w+)\}/gu)].map((m) => m[1] ?? ''))].sort();
}

/**
 * 直した CSV を読んで、変更の一覧と問題を返す。
 *
 * 検査すること:
 * - 列の見出しがそろっているか、キーが辞書にあるか、同じキーの行が重複していないか（error）
 * - 「現在の日本語・英語」が辞書と同じか（error。書き出しの後に辞書が変わったか、利用者が新しい列ではなく
 *   現在の列を直した。どちらも黙って進めると、変更を取りこぼすため）
 * - 差し込みの過不足（error。`{count}` を消すと件数が出なくなり、増やすと `{x}` がそのまま画面に出る）
 * - 知らない `⟦…⟧` の印（error）
 * - 片方の言語だけの変更（warning。英語の誤字だけを直すなど、意図したものもあるため）
 * - 双方向の制御文字の数の変化、前後の空白、改行（warning）
 *
 * @param csvText - 復号した CSV の全文
 * @param ja - 今の日本語の辞書
 * @param en - 今の英語の辞書
 * @returns 変更と問題
 */
export function checkReviewCsv(csvText: string, ja: Dictionary, en: Dictionary): ReviewCheck {
  const issues: ReviewIssue[] = [];
  const changes: ReviewChange[] = [];
  const memos: { key: string; memo: string }[] = [];
  let table;
  try {
    table = parseTextTable(csvText, ',', { formulaProtection: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return {
      changes,
      memos,
      missingKeys: 0,
      issues: [{ level: 'error', message: `CSV を解析できません: ${message}` }],
    };
  }
  // 1. 列を名前で探す。
  // 【TS】`Record<(typeof REVIEW_COLUMNS)[number], number>` は「列名のすべてをキーに持つオブジェクト」の型。
  const index = {} as Record<(typeof REVIEW_COLUMNS)[number], number>; // 【なぜ】直後の for ですべての列を埋めるか、欠けていれば return する
  for (const column of REVIEW_COLUMNS) {
    const i = table.headers.findIndex((h) => h.trim() === column);
    if (i < 0) {
      issues.push({ level: 'error', message: `列「${column}」がありません。` });
    }
    index[column] = i;
  }
  if (issues.length > 0) return { changes, memos, missingKeys: 0, issues };

  const seen = new Map<string, number>();
  table.rows.forEach((row, i) => {
    const rowNumber = i + 2;
    const cell = (column: (typeof REVIEW_COLUMNS)[number]): string => row[index[column]] ?? '';
    const key = cell('キー').trim();
    if (row.every((c) => c.trim() === '')) return;
    if (key === '') {
      issues.push({ level: 'error', row: rowNumber, message: 'キーが空です。' });
      return;
    }
    const beforeJa = ja[key];
    const beforeEn = en[key];
    if (beforeJa === undefined || beforeEn === undefined) {
      issues.push({
        level: 'error',
        row: rowNumber,
        key,
        message: `辞書に無いキーです（新しいキーは足せません。キーを書き換えていないか確かめてください）。`,
      });
      return;
    }
    const previous = seen.get(key);
    if (previous !== undefined) {
      issues.push({
        level: 'error',
        row: rowNumber,
        key,
        message: `同じキーの行が ${String(previous)} 行目にもあります。`,
      });
      return;
    }
    seen.set(key, rowNumber);
    const before: Readonly<Record<'ja' | 'en', string>> = { ja: beforeJa, en: beforeEn };

    const memo = cell('メモ').trim();
    const decided: Partial<Record<'ja' | 'en', string>> = {};
    let rowHasError = false;
    for (const locale of ['ja', 'en'] as const) {
      const label = locale === 'ja' ? '日本語' : '英語';
      const current = hideMarkers(cell(locale === 'ja' ? '現在の日本語' : '現在の英語'));
      const dictionaryText = before[locale];
      if (!current.ok || current.text !== dictionaryText) {
        issues.push({
          level: 'error',
          row: rowNumber,
          key,
          message: `「現在の${label}」が今の辞書と違います。書き出しの後に辞書が変わったか、現在の列を直しています（直した文言は「新しい${label}」に書いてください）。`,
        });
        rowHasError = true;
        continue;
      }
      const raw = cell(locale === 'ja' ? '新しい日本語' : '新しい英語');
      if (raw.trim() === '') continue;
      const next = hideMarkers(raw);
      if (!next.ok) {
        issues.push({
          level: 'error',
          row: rowNumber,
          key,
          message: `「新しい${label}」に知らない印があります: ${next.unknown.join('、')}（使える印は ⟦FSI⟧ ⟦PDI⟧ など）。`,
        });
        rowHasError = true;
        continue;
      }
      if (next.text === dictionaryText) continue;
      const had = placeholdersOf(dictionaryText);
      const has = placeholdersOf(next.text);
      const lost = had.filter((p) => !has.includes(p));
      const added = has.filter((p) => !had.includes(p));
      if (lost.length > 0 || added.length > 0) {
        const parts = [
          lost.length > 0 ? `足りない: ${lost.map((p) => `{${p}}`).join(' ')}` : '',
          added.length > 0 ? `余分: ${added.map((p) => `{${p}}`).join(' ')}` : '',
        ].filter((s) => s !== '');
        issues.push({
          level: 'error',
          row: rowNumber,
          key,
          message: `「新しい${label}」の差し込みが今の文言と違います（${parts.join('、')}）。`,
        });
        rowHasError = true;
        continue;
      }
      if (countMarkers(next.text) !== countMarkers(dictionaryText)) {
        issues.push({
          level: 'warning',
          row: rowNumber,
          key,
          message: `「新しい${label}」の双方向の制御文字の数が変わりました（前: ${countMarkers(dictionaryText) || 'なし'}、後: ${countMarkers(next.text) || 'なし'}）。アラビア文字の並びが崩れないか確かめてください。`,
        });
      }
      if (next.text !== next.text.trim()) {
        issues.push({
          level: 'warning',
          row: rowNumber,
          key,
          message: `「新しい${label}」の前後に空白があります（そのまま取り込みます）。`,
        });
      }
      if (/[\r\n]/u.test(next.text)) {
        issues.push({
          level: 'warning',
          row: rowNumber,
          key,
          message: `「新しい${label}」に改行があります。画面では改行されないことがあります。`,
        });
      }
      decided[locale] = next.text;
    }
    if (rowHasError) return;
    for (const locale of ['ja', 'en'] as const) {
      const after = decided[locale];
      const prior = before[locale];
      if (after !== undefined) changes.push({ key, locale, before: prior, after, memo });
    }
    const changedJa = decided.ja !== undefined;
    const changedEn = decided.en !== undefined;
    if (changedJa !== changedEn) {
      issues.push({
        level: 'warning',
        row: rowNumber,
        key,
        message: changedJa
          ? '日本語だけを変えます（英語はそのまま）。英語も合わせる必要がないか確かめてください。'
          : '英語だけを変えます（日本語はそのまま）。日本語も合わせる必要がないか確かめてください。',
      });
    }
    if (!changedJa && !changedEn && memo !== '') memos.push({ key, memo });
  });

  const missingKeys = Object.keys(ja).filter((k) => !seen.has(k)).length;
  return { changes, issues, memos, missingKeys };
}
