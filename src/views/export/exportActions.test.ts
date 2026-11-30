import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LegendTarget } from './exportActions';

// 【なぜ】保存（`downloadBlob`）は DOM の `<a>` を使うので、テストでは呼ばれた中身だけを記録する。
const downloads: { blob: Blob; name: string }[] = [];
vi.mock('../../io/export', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../io/export')>();
  return {
    ...original,
    downloadBlob: (blob: Blob, name: string) => {
      downloads.push({ blob, name });
    },
  };
});

const { copyLegendText, exportLegendSvg, NothingToExportError } = await import('./exportActions');

const target: LegendTarget = {
  title: 'Maghrib',
  suffix: 'legend',
  legend: () => ({
    spec: {
      title: '凡例',
      items: [
        { label: 'ノードの型', fill: '#999999', mark: 'none', bold: true },
        { label: 'ابن عسكر', fill: '#0072b2' },
      ],
    },
    measureText: (text) => text.length * 7,
    fontFamily: 'sans-serif',
  }),
};

beforeEach(() => {
  downloads.length = 0;
});

describe('FR-OUT-09: 凡例だけの書き出し', () => {
  it('FR-OUT-09: テキストはクリップボードへ書き、保存はしない', async () => {
    const written: string[] = [];
    const outcome = await copyLegendText(target, '2026-11-30', (text) => {
      written.push(text);
      return Promise.resolve();
    });
    expect(outcome).toEqual({ legendText: 'clipboard' });
    expect(written).toEqual(['凡例\n\nノードの型\n  \u2067ابن عسكر\u2069\n']);
    expect(downloads).toHaveLength(0);
  });

  it('FR-OUT-09: クリップボードに書き込めなければ、テキストファイル（BOM 付き UTF-8）として保存する', async () => {
    const outcome = await copyLegendText(target, '2026-11-30', () =>
      Promise.reject(new Error('denied')),
    );
    expect(outcome).toEqual({ legendText: 'file' });
    expect(downloads.map((d) => d.name)).toEqual(['Maghrib-2026-11-30-legend.txt']);
    const bytes = new Uint8Array((await downloads[0]?.blob.arrayBuffer()) ?? new ArrayBuffer(0));
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes)).toContain('ابن عسكر');
  });

  it('FR-OUT-09: クリップボードが無い環境でも、テキストファイルとして保存する', async () => {
    const outcome = await copyLegendText(target, '2026-11-30', null);
    expect(outcome).toEqual({ legendText: 'file' });
    expect(downloads).toHaveLength(1);
  });

  it('FR-OUT-09: SVG は XML 宣言つきで、名前の末尾に -legend が付く', async () => {
    exportLegendSvg(target, '2026-11-30');
    expect(downloads.map((d) => d.name)).toEqual(['Maghrib-2026-11-30-legend.svg']);
    const text = (await downloads[0]?.blob.text()) ?? '';
    expect(text.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<svg ')).toBe(true);
    expect(text).toContain('<title>Maghrib</title>');
  });

  it('FR-OUT-09: 出すものが無ければ、ほかの失敗と見分けられる誤りにする（何も保存しない）', async () => {
    const empty: LegendTarget = { ...target, legend: () => undefined };
    expect(() => exportLegendSvg(empty, '2026-11-30')).toThrow(NothingToExportError);
    await expect(copyLegendText(empty, '2026-11-30', null)).rejects.toBeInstanceOf(
      NothingToExportError,
    );
    expect(downloads).toHaveLength(0);
  });
});
