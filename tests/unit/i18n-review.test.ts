/**
 * 文言の一括見直し（T4-14）のスクリプトの単体テスト。FR-UI-01（日本語・英語の表示）、NFR-09（右から左の文字）。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { en } from '../../src/i18n/messages/en';
import { ja } from '../../src/i18n/messages/ja';
import { encodeCsv } from '../../src/io/export/csv';
import { parseTextTable } from '../../src/io/table/text';
import { countMarkers, hideMarkers, showMarkers } from '../../scripts/i18n-review/markers';
import {
  findKeyUsages,
  findQuotations,
  fragmentsOf,
  screenOf,
} from '../../scripts/i18n-review/references';
import {
  REVIEW_COLUMNS,
  buildReviewCsv,
  checkReviewCsv,
  placeholdersOf,
} from '../../scripts/i18n-review/review';
import {
  decodeStringLiteral,
  encodeStringLiteral,
  rewriteDictionary,
} from '../../scripts/i18n-review/source';

const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

/** 書き出した CSV の、指定したキーの行のセルを書き換えて、CSV に戻す。 */
function edit(
  csv: string,
  edits: Readonly<Record<string, Partial<Record<(typeof REVIEW_COLUMNS)[number], string>>>>,
): string {
  const table = parseTextTable(csv, ',', { formulaProtection: true });
  const rows = table.rows.map((row) => {
    const change = edits[row[0] ?? ''];
    if (change === undefined) return row;
    return row.map((cell, i) => {
      const column = table.headers[i] as (typeof REVIEW_COLUMNS)[number]; // 理由: 見出しは REVIEW_COLUMNS で書き出したもの
      return change[column] ?? cell;
    });
  });
  return encodeCsv([table.headers, ...rows], { bom: true, formulaProtection: true });
}

const small = {
  ja: { 'a.one': '一つ', 'a.count': '{count} 件', 'a.rtl': '印は \u2068هـ\u2069' },
  en: { 'a.one': 'One', 'a.count': '{count} items', 'a.rtl': 'Marks: \u2068هـ\u2069' },
};
const smallCsv = buildReviewCsv(small.ja, small.en, new Map([['a.one', ['views/A.tsx']]]));

describe('T4-14: 双方向の制御文字の印', () => {
  it('NFR-09: FSI・PDI を印にして、元に戻せる', () => {
    const text = '印は \u2068هـ\u2069、\u2068ه.ق\u2069';
    const shown = showMarkers(text);
    expect(shown).toBe('印は ⟦FSI⟧هـ⟦PDI⟧、⟦FSI⟧ه.ق⟦PDI⟧');
    expect(hideMarkers(shown)).toEqual({ ok: true, text });
  });
  it('NFR-09: 知らない印と閉じていない印は、取り込まない', () => {
    expect(hideMarkers('a ⟦FSX⟧ b')).toEqual({ ok: false, unknown: ['⟦FSX⟧'] });
    expect(hideMarkers('a ⟦FSI b')).toEqual({ ok: false, unknown: ['⟦FSI b'] });
  });
  it('NFR-09: もとから ⟦ がある文言は書き出さない', () => {
    expect(() => showMarkers('⟦x⟧')).toThrow();
  });
  it('NFR-09: 制御文字を種類ごとに数える', () => {
    expect(countMarkers('\u2068a\u2069\u2068b\u2069')).toBe('FSI×2 PDI×2');
    expect(countMarkers('abc')).toBe('');
  });
});

describe('T4-14: 辞書のソースの書き換え', () => {
  it('FR-UI-01: 文字列リテラルを書いて読むと元に戻る', () => {
    for (const value of ["site's", 'say "hi"', `both ' and "`, 'a\\b', 'x\ny', '\u2068هـ\u2069']) {
      expect(decodeStringLiteral(encodeStringLiteral(value))).toBe(value);
    }
    expect(encodeStringLiteral("site's")).toBe('"site\'s"');
    expect(encodeStringLiteral('\u2068x\u2069')).toBe("'\\u2068x\\u2069'");
  });
  it('FR-UI-01: 今の辞書のすべてのキーの行を 1 つずつ見つけ、同じ文言として読める', () => {
    for (const [file, dict] of [
      ['src/i18n/messages/ja.ts', ja],
      ['src/i18n/messages/en.ts', en],
    ] as const) {
      const source = read(file);
      const same = new Map(Object.entries(dict).map(([k, v]) => [k, { expected: v, next: v }]));
      // 同じ文言で書き換えても、読み直した値が変わらないこと（今の文言の照合も通ること）。
      const result = rewriteDictionary(source, same);
      expect(result.changed).toHaveLength(Object.keys(dict).length);
    }
  });
  it('FR-UI-01: 指定したキーの文言だけを書き換える', () => {
    const source = [
      'export const ja = {',
      "  // 'a.one': 'コメントは変えない'",
      "  'a.one': '一つ',",
      "  'a.long':",
      "    '長い文言',",
      "  'a.one.more': '一つ',",
      '} as const;',
    ].join('\n');
    const out = rewriteDictionary(
      source,
      new Map([
        ['a.one', { expected: '一つ', next: "ひとつ'" }],
        ['a.long', { expected: '長い文言', next: '\u2068長い\u2069' }],
      ]),
    );
    expect(out.source).toBe(
      [
        'export const ja = {',
        "  // 'a.one': 'コメントは変えない'",
        `  'a.one': "ひとつ'",`,
        "  'a.long':",
        "    '\\u2068長い\\u2069',",
        "  'a.one.more': '一つ',",
        '} as const;',
      ].join('\n'),
    );
  });
  it('FR-UI-01: キーが無いときと、今の文言が違うときは書き換えない', () => {
    const source = "export const ja = {\n  'a.one': '一つ',\n} as const;";
    expect(() =>
      rewriteDictionary(source, new Map([['a.two', { expected: '', next: 'x' }]])),
    ).toThrow(/0 個/);
    expect(() =>
      rewriteDictionary(source, new Map([['a.one', { expected: '二つ', next: 'x' }]])),
    ).toThrow(/違います/);
  });
});

describe('T4-14: 書き出しと取り込みの検査', () => {
  it('FR-UI-01、NFR-09: 今の辞書を書き出して、そのまま取り込むと変更も問題も無い', () => {
    const csv = buildReviewCsv(ja, en, new Map());
    expect(csv.startsWith('﻿キー,画面,現在の日本語,現在の英語,使っているファイル,')).toBe(true);
    const result = checkReviewCsv(csv, ja, en);
    expect(result.issues).toEqual([]);
    expect(result.changes).toEqual([]);
    expect(result.missingKeys).toBe(0);
  });
  it('FR-UI-01: 書き出しに画面と使っているファイルを入れる', () => {
    const table = parseTextTable(smallCsv, ',', { formulaProtection: true });
    expect(table.headers).toEqual([...REVIEW_COLUMNS]);
    expect(table.rows[0]).toEqual(['a.one', 'その他', '一つ', 'One', 'views/A.tsx', '', '', '']);
    expect(table.rows[1]?.[4]).toBe('（見つからない）');
    expect(table.rows[2]?.[2]).toBe('印は ⟦FSI⟧هـ⟦PDI⟧');
  });
  it('FR-UI-01: 新しい列に書いた文言を変更として返し、メモも添える', () => {
    const csv = edit(smallCsv, {
      'a.one': { 新しい日本語: 'ひとつ', 新しい英語: 'One item', メモ: '表記の統一' },
      'a.rtl': { 新しい日本語: '記号は ⟦FSI⟧هـ⟦PDI⟧', 新しい英語: 'Signs: ⟦FSI⟧هـ⟦PDI⟧' },
    });
    const result = checkReviewCsv(csv, small.ja, small.en);
    expect(result.issues).toEqual([]);
    expect(result.changes).toEqual([
      { key: 'a.one', locale: 'ja', before: '一つ', after: 'ひとつ', memo: '表記の統一' },
      { key: 'a.one', locale: 'en', before: 'One', after: 'One item', memo: '表記の統一' },
      {
        key: 'a.rtl',
        locale: 'ja',
        before: '印は \u2068هـ\u2069',
        after: '記号は \u2068هـ\u2069',
        memo: '',
      },
      {
        key: 'a.rtl',
        locale: 'en',
        before: 'Marks: \u2068هـ\u2069',
        after: 'Signs: \u2068هـ\u2069',
        memo: '',
      },
    ]);
  });
  it('FR-UI-01: 差し込みの過不足は問題にし、変更に入れない', () => {
    const csv = edit(smallCsv, {
      'a.count': { 新しい日本語: '件数', 新しい英語: '{count} items in {total}' },
    });
    const result = checkReviewCsv(csv, small.ja, small.en);
    expect(result.changes).toEqual([]);
    expect(result.issues.map((i) => [i.level, i.key, i.message])).toEqual([
      ['error', 'a.count', '「新しい日本語」の差し込みが今の文言と違います（足りない: {count}）。'],
      ['error', 'a.count', '「新しい英語」の差し込みが今の文言と違います（余分: {total}）。'],
    ]);
  });
  it('FR-UI-01: 未知のキー、重複した行、現在の列の書き換えは問題にする', () => {
    const table = parseTextTable(smallCsv, ',', { formulaProtection: true });
    const first = table.rows[0] ?? [];
    const csv = encodeCsv(
      [
        table.headers,
        first,
        first,
        ['a.unknown', '', '', '', '', 'x', '', ''],
        ['a.count', '', '{count} 件だよ', '{count} items', '', '', '', ''],
      ],
      { bom: true, formulaProtection: true },
    );
    const result = checkReviewCsv(csv, small.ja, small.en);
    expect(result.issues.map((i) => [i.level, i.row, i.key])).toEqual([
      ['error', 3, 'a.one'],
      ['error', 4, 'a.unknown'],
      ['error', 5, 'a.count'],
    ]);
    expect(result.missingKeys).toBe(1);
  });
  it('FR-UI-01、NFR-09: 片方の言語だけの変更と、制御文字の数の変化は確認にする', () => {
    const csv = edit(smallCsv, {
      'a.one': { 新しい英語: 'Single' },
      'a.rtl': { 新しい日本語: '印は هـ', 新しい英語: 'Marks: هـ' },
    });
    const result = checkReviewCsv(csv, small.ja, small.en);
    expect(result.changes).toHaveLength(3);
    expect(result.issues.every((i) => i.level === 'warning')).toBe(true);
    expect(result.issues.map((i) => i.key)).toEqual(['a.one', 'a.rtl', 'a.rtl']);
    expect(result.issues[1]?.message).toContain('前: FSI×1 PDI×1、後: なし');
  });
  it('FR-UI-01: 新しい列が今と同じか空なら変えず、メモだけの行は別に返す', () => {
    const csv = edit(smallCsv, { 'a.one': { 新しい日本語: '一つ', メモ: 'このままでよい' } });
    const result = checkReviewCsv(csv, small.ja, small.en);
    expect(result.changes).toEqual([]);
    expect(result.memos).toEqual([{ key: 'a.one', memo: 'このままでよい' }]);
  });
  it('FR-UI-01: 列が欠けていれば問題にする', () => {
    const result = checkReviewCsv('キー,現在の日本語\r\na.one,一つ\r\n', small.ja, small.en);
    expect(result.issues.some((i) => i.message === '列「新しい英語」がありません。')).toBe(true);
  });
  it('FR-UI-01: 差し込みの名前を並べる', () => {
    expect(placeholdersOf('{shown} / {total} ノード {shown}')).toEqual(['shown', 'total']);
  });
});

describe('T4-14: 使い場所と引用の候補', () => {
  it('FR-UI-01: 文字列のキーと、組み立てたキーの使い場所を探す', () => {
    const usages = findKeyUsages(
      ['graph.degree', 'graph.circle', 'graph.section.x', 'map.unused'],
      [
        { path: 'views/A.tsx', text: "t('graph.degree')" },
        { path: 'views/B.tsx', text: 't(`graph.${shape}`)' },
      ],
    );
    expect(usages.get('graph.degree')).toEqual(['views/A.tsx']);
    expect(usages.get('graph.circle')).toEqual(['views/B.tsx（組み立て）']);
    // 【なぜ】接頭辞の続きに `.` があるキーは、`graph.${x}` からは作られない。
    expect(usages.get('graph.section.x')).toEqual([]);
    expect(usages.get('map.unused')).toEqual([]);
  });
  it('FR-UI-01: キーの接頭辞から画面の名前を推し量る', () => {
    expect(screenOf('import.graphfile.skipped.x')).toBe('読み込み（GEXF・GraphML）');
    expect(screenOf('import.title')).toBe('読み込みのウィザード');
    expect(screenOf('zzz.x')).toBe('その他');
  });
  it('FR-UI-01: 短い文言は囲まれた形だけ、英語は語として探す', () => {
    const files = [
      { path: 'tests/e2e/a.spec.ts', text: "getByRole('button', { name: '円' })\nconst 円形 = 1;" },
      { path: 'tests/e2e/b.spec.ts', text: 'weightedDegree\n{ name: /^Degree \\(total\\)/ }' },
      { path: 'docs/x.md', text: '「円」を選ぶ\n円の中' },
    ];
    expect(findQuotations('円', files).map((q) => `${q.path}:${String(q.line)}`)).toEqual([
      'tests/e2e/a.spec.ts:1',
      'docs/x.md:1',
    ]);
    expect(findQuotations('Degree', files).map((q) => `${q.path}:${String(q.line)}`)).toEqual([
      'tests/e2e/b.spec.ts:2',
    ]);
  });
  it('FR-UI-01: 差し込みのある文言は、値が入った形と長い断片で探す', () => {
    const files = [
      {
        path: 'tests/e2e/c.spec.ts',
        text: "toHaveText('14 / 15 nodes · 17 / 17 edges')\nconst nodes = 1;\n'Show Ibn Battuta in the figure'",
      },
    ];
    expect(findQuotations('{shown} / {total} nodes', files).map((q) => q.line)).toEqual([1]);
    expect(findQuotations('Show {label} in the figure', files).map((q) => q.line)).toEqual([3]);
    expect(fragmentsOf('{a} / \u2068x\u2069 {b}')).toEqual(['/ x']);
  });
});
