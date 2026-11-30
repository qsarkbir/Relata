import { describe, expect, it } from 'vitest';
import type { LegendSpec } from '../scene';
import { legendToText, renderLegendSvg } from './index';

// 図の凡例と同じ並び: 見出し、見本つきの項目、文字だけの行（地図に載らないノード）、出典表記。
const spec: LegendSpec = {
  title: '凡例',
  items: [
    { label: 'ノードの型', fill: '#999999', mark: 'none', bold: true },
    { label: '人物', fill: '#0072b2' },
    { label: 'مكان', fill: '#d55e00', shape: 'square' },
    { label: 'エッジ', fill: '#999999', mark: 'none', bold: true },
    { label: '有向（矢印の先が終点）', fill: '#888888', mark: 'arrow', lineWidth: 1.5 },
    { label: '地図に載らないノード: 1 件', fill: '#999999', mark: 'none' },
    { label: '出典', fill: '#999999', mark: 'none', bold: true },
    { label: 'データ: A & <B>', fill: '#999999', mark: 'none' },
    { label: 'Relata で作成', fill: '#999999', mark: 'none' },
  ],
};

describe('FR-OUT-09: 凡例だけの SVG', () => {
  it('FR-OUT-09: 文字は 1 項目ずつ <text> のまま入り、見本は別の図形になる', () => {
    const { svg } = renderLegendSvg(spec, { title: 'Demo' });
    const texts = [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/gu)].map((m) => m[1]);
    // 題 + 項目 9 つ。文字はエスケープされる。
    expect(texts).toEqual([
      '凡例',
      'ノードの型',
      '人物',
      'مكان',
      'エッジ',
      '有向（矢印の先が終点）',
      '地図に載らないノード: 1 件',
      '出典',
      'データ: A &amp; &lt;B&gt;',
      'Relata で作成',
    ]);
    // 見本: 円 1、四角 1（と枠の四角）、矢印（線と矢じり）。
    expect(svg.match(/<circle /gu)).toHaveLength(1);
    expect(svg).toContain('fill="#d55e00"');
    expect(svg).toMatch(/<path d="M[^"]*" fill="none" stroke="#888888"/u);
    expect(svg).toContain('<title>Demo</title>');
    // 図の点・線・ラベルは無い。
    expect(svg).not.toMatch(/data-id=/u);
    // 枠は 1 つの <svg> で閉じる（XML として読めることは E2E でブラウザに読ませて確かめる）。
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg.endsWith('</svg>')).toBe(true);
  });

  it('FR-OUT-09・NFR-09: 右から左へ書く項目には direction="rtl" が付く', () => {
    const { svg } = renderLegendSvg(spec);
    const rtl = /<text[^>]*direction="rtl"[^>]*>([^<]*)<\/text>/u.exec(svg);
    expect(rtl?.[1]).toBe('مكان');
  });

  it('FR-OUT-09: 大きさは凡例の枠に余白を足したもの。文字の幅は渡した関数で測る', () => {
    const narrow = renderLegendSvg(spec, { measureText: () => 10 });
    const wide = renderLegendSvg(spec, { measureText: (text) => text.length * 20 });
    expect(wide.width).toBeGreaterThan(narrow.width);
    expect(narrow.height).toBe(wide.height);
    expect(narrow.svg).toContain(`width="${String(narrow.width)}"`);
    // 測れない値（NaN）は見積もりに戻す（幅が NaN にならない）。
    const fallback = renderLegendSvg(spec, { measureText: () => Number.NaN });
    expect(Number.isFinite(fallback.width)).toBe(true);
  });
});

describe('FR-OUT-09: 凡例のテキスト', () => {
  it('FR-OUT-09: 見出しの前に空行、見本の項目は字下げ、文字だけの行は字下げしない', () => {
    expect(legendToText(spec)).toBe(
      [
        '凡例',
        '',
        'ノードの型',
        '  人物',
        // 右書きの行は向きの分離（U+2067 … U+2069）で囲む。字下げは外側。
        '  \u2067مكان\u2069',
        '',
        'エッジ',
        '  有向（矢印の先が終点）',
        // 見本の項目の直後の文字だけの行は、空行で区切る（「エッジ」の項目と取り違えない）。
        '',
        '地図に載らないノード: 1 件',
        '',
        '出典',
        'データ: A & <B>',
        'Relata で作成',
        '',
      ].join('\n'),
    );
  });

  it('FR-OUT-09・NFR-09: 数字や括弧で始まる右書きの項目も、向きの分離で囲み、左から右の行は囲まない', () => {
    const rtl: LegendSpec = {
      items: [
        { label: '(2026) ابن عسكر', fill: '#0072b2' },
        { label: 'Fez', fill: '#d55e00' },
        { label: 'المصدر: كتاب', fill: '#999999', mark: 'none' },
      ],
    };
    expect(legendToText(rtl)).toBe(
      '  \u2067(2026) ابن عسكر\u2069\n  Fez\n\n\u2067المصدر: كتاب\u2069\n',
    );
  });

  it('FR-OUT-09: 題も項目も無ければ空文字列。項目の中の改行は空白にして 1 行に保つ', () => {
    expect(legendToText({ items: [] })).toBe('');
    const multi: LegendSpec = {
      items: [
        { label: 'データ: A\r\nB', fill: '#999999', mark: 'none' },
        { label: 'كتاب\nالمصدر', fill: '#0072b2' },
      ],
    };
    expect(legendToText(multi)).toBe('データ: A B\n  \u2067كتاب المصدر\u2069\n');
  });

  it('FR-OUT-09: 出典表記だけ（題なし）のときは、先頭に空行を入れない', () => {
    const credit: LegendSpec = {
      items: [
        { label: 'データ: X', fill: '#999999', mark: 'none' },
        { label: 'Relata で作成', fill: '#999999', mark: 'none' },
      ],
    };
    expect(legendToText(credit)).toBe('データ: X\nRelata で作成\n');
  });
});
