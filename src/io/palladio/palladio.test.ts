import { describe, expect, it } from 'vitest';
import { convertPalladioProject, isPalladioProject, isPalladioProjectText } from './palladio';

/**
 * 旧 Palladio の項目を作る（テストで使う項目だけ）。
 * @param key - 項目名
 * @param extra - 足す項目
 * @returns 項目
 */
function field(key: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { key, description: key, type: 'text', uniqueKey: false, ...extra };
}
/**
 * 旧 Palladio の結び付けを作る。
 * @param source - 元の表の番号
 * @param sourceKey - 元の項目
 * @param lookup - 参照先の表の番号
 * @param lookupKey - 参照先の項目
 * @returns 結び付け
 */
function link(source: number, sourceKey: string, lookup: number, lookupKey: string): unknown {
  return {
    source: { file: { uniqueId: source }, field: { key: sourceKey } },
    lookup: { file: { uniqueId: lookup }, field: { key: lookupKey } },
  };
}
const letters = {
  label: 'Letters',
  uniqueId: 0,
  fields: [field('From'), field('To'), field('Date', { type: 'date' })],
  data: [
    { From: 'A', To: 'B', Date: '1600' },
    { From: 'B', To: 'C', Date: '1601' },
  ],
};
const people = {
  label: 'People',
  uniqueId: 1,
  fields: [field('Name', { uniqueKey: true }), field('Place', { type: 'latlong' })],
  data: [
    { Name: 'A', Place: '35.1, -5.2' },
    { Name: 'B', Place: '' },
    { Name: 'C', Place: 'unknown' },
  ],
};

describe('isPalladioProject', () => {
  it('FR-IN-11: files と links を持ち formatVersion の無い JSON を旧 Palladio とみなす', () => {
    expect(isPalladioProject({ version: '1.2.9', files: [], links: [] })).toBe(true);
    expect(isPalladioProject({ formatVersion: 4, files: [], links: [] })).toBe(false);
    expect(isPalladioProject({ files: [] })).toBe(false);
    expect(isPalladioProjectText('{"files":[],"links":[]}')).toBe(true);
    expect(isPalladioProjectText('{not json')).toBe(false);
  });
});

describe('convertPalladioProject', () => {
  it('FR-IN-11: 参照先に別の一意な項目が無ければ、引く項目を ID とラベルの両方に使う', () => {
    const result = convertPalladioProject({
      files: [letters, people],
      links: [link(0, 'From', 1, 'Name'), link(0, 'To', 1, 'Name')],
    });
    if (result.mode !== 'pair') throw new Error('pair');
    expect(result.nodes.table.headers).toEqual([
      'Name',
      'Place (lat)',
      'Place (lon)',
      'Name (label)',
    ]);
    expect(result.nodes.hints.map((hint) => hint.role)).toEqual(['id', 'lat', 'lon', 'label']);
    // D-75: 緯度経度は 2 列に分ける。形の違う値は検査で示すため、そのまま残す。
    expect(result.nodes.table.rows).toEqual([
      ['A', '35.1', '-5.2', 'A'],
      ['B', '', '', 'B'],
      ['C', 'unknown', 'unknown', 'C'],
    ]);
    expect(result.edges.table.headers).toEqual(['From', 'To', 'Date']);
    expect(result.edges.hints).toEqual([{ role: 'source' }, { role: 'target' }, { type: 'date' }]);
  });

  it('FR-IN-11: 参照先の値が一意でないときは 2 表にせず、1 表にして重複を知らせる（同名異人）', () => {
    const result = convertPalladioProject({
      files: [letters, { ...people, data: [...people.data, { Name: 'A', Place: '' }] }],
      links: [link(0, 'From', 1, 'Name'), link(0, 'To', 1, 'Name')],
    });
    expect(result.mode).toBe('single');
    expect(result.skipped).toContainEqual({
      kind: 'non-unique-lookup',
      file: 'People',
      field: 'Name',
    });
  });

  it('FR-IN-11: 1 表では、結び付けた項目を「元の項目: 参照先の項目」の列として書き写す', () => {
    const result = convertPalladioProject({
      files: [letters, people],
      links: [link(0, 'From', 1, 'Name')],
      vis: [
        {
          type: 'graphView',
          importJson: { sourceDimension: 'From', targetDimension: 'To' },
        },
      ],
    });
    if (result.mode !== 'single') throw new Error('single');
    expect(result.table.table.headers).toEqual([
      'From',
      'To',
      'Date',
      'From: Place (lat)',
      'From: Place (lon)',
    ]);
    expect(result.table.hints.map((hint) => hint.role)).toEqual([
      'source',
      'target',
      undefined,
      'sourceAttr',
      'sourceAttr',
    ]);
    // 旧 Palladio と同じく、参照先が見つからない行（C は From に無い）は空。
    expect(result.table.table.rows).toEqual([
      ['A', 'B', '1600', '35.1', '-5.2'],
      ['B', 'C', '1601', '', ''],
    ]);
    expect(result.skipped).toEqual([{ kind: 'view', name: 'graphView' }]);
  });

  it('FR-IN-11: 結び付けが無ければ最初の表を読み、他の表・URL の表・階層・説明を一覧に出す', () => {
    const result = convertPalladioProject({
      files: [
        {
          ...letters,
          fields: [field('From', { mvDelimiter: ';', hierDelimiter: '/' }), field('To')],
        },
        people,
        { label: 'Remote', uniqueId: 5, fields: [], data: [], loadFromURL: true, url: 'x' },
      ],
      links: [],
      metadata: { title: 'Letters', author: 'X', date: null, description: '' },
    });
    if (result.mode !== 'single') throw new Error('single');
    expect(result.title).toBe('Letters');
    expect(result.table.hints[0]).toEqual({ separator: ';' });
    expect(result.skipped).toEqual([
      { kind: 'url-file', file: 'Remote' },
      { kind: 'hierarchy', file: 'Letters', field: 'From' },
      { kind: 'metadata', name: 'author' },
      { kind: 'unlinked-file', file: 'People' },
    ]);
  });

  it('FR-IN-11: 数値のセルは文字列にし、壊れた形は理由付きの例外にする', () => {
    const result = convertPalladioProject({
      files: [{ label: 'T', uniqueId: 0, fields: [field('n')], data: [{ n: 3 }, {}] }],
      links: [],
    });
    if (result.mode !== 'single') throw new Error('single');
    expect(result.table.table.rows).toEqual([['3'], ['']]);
    expect(() => convertPalladioProject({ files: [], links: [] })).toThrow(RangeError);
    expect(() => convertPalladioProject({ formatVersion: 4 })).toThrow(TypeError);
    expect(() =>
      convertPalladioProject({ files: [{ label: 'T', fields: [{}] }], links: [] }),
    ).toThrow(TypeError);
    expect(() =>
      convertPalladioProject({ files: [letters], links: [link(0, 'From', 9, 'Name')] }),
    ).toThrow(RangeError);
    expect(() =>
      convertPalladioProject({
        files: [{ label: 'T', fields: [field('n')], data: [{ n: { x: 1 } }] }],
        links: [],
      }),
    ).toThrow(TypeError);
  });
});
