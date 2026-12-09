import { describe, expect, it } from 'vitest';
import sourceText from '../../../tests/fixtures/io/palladio/maghrib-20231106.json?raw';
import { checkDataset } from '../../core/model';
import { convertPalladioProject } from '../../io/palladio';
import { buildMaghribSample } from '../../io/samples/buildSample';
import { draftFromPalladio, previewImport } from './model';
import type { ImportDraft } from './model';

/**
 * 列の key で暦を選ぶ（利用者がウィザードで「ヒジュラ暦」を選ぶ操作の代わり）。
 * @param draft - 編集中の表
 * @param key - 列の key
 * @returns ヒジュラ暦にした表
 */
function withCalendar(draft: ImportDraft, key: string): ImportDraft {
  return {
    ...draft,
    columns: draft.columns.map((column) =>
      column.key === key ? { ...column, calendar: 'hijri' } : column,
    ),
  };
}

describe('旧 Palladio の利用者のファイル（D-28）', () => {
  const converted = convertPalladioProject(JSON.parse(sourceText));

  it('FR-IN-11: 関係の表と人物の表の結び付けを 2 表にし、列の用途を前もって埋める', () => {
    if (converted.mode !== 'pair') throw new Error('2 表になっていない');
    const nodes = draftFromPalladio(converted.nodes, 'node');
    const edges = draftFromPalladio(converted.edges, 'edge');
    expect(nodes.columns.map((column) => [column.key, column.role, column.type])).toEqual([
      ['Id', 'id', 'string'],
      ['Label', 'label', 'string'],
      ['Type', 'type', 'string'],
      ['Year', 'attr', 'date'],
      ['地名', 'attr', 'string'],
      ['Coordinate (lat)', 'lat', 'number'],
      ['Coordinate (lon)', 'lon', 'number'],
    ]);
    expect(edges.columns.map((column) => [column.key, column.role])).toEqual([
      ['No', 'id'],
      ['From', 'ignore'],
      ['To', 'ignore'],
      ['From (Id)', 'source'],
      ['To (Id)', 'target'],
    ]);
  });

  it('FR-IN-11 / D-75: 見本の変換（buildSample）と同じノード・エッジ・座標・年になる', () => {
    if (converted.mode !== 'pair') throw new Error('2 表になっていない');
    const preview = previewImport(
      'pair',
      withCalendar(draftFromPalladio(converted.nodes, 'node'), 'Year'),
      draftFromPalladio(converted.edges, 'edge'),
      'person',
      'person',
      'directed',
      [],
      'Maghrib',
    );
    expect(preview.warnings).toEqual([]);
    const dataset = preview.dataset;
    if (dataset === null) throw new Error('変換に失敗');
    expect(checkDataset(dataset)).toEqual([]);
    const sample = buildMaghribSample(JSON.parse(sourceText)).dataset;
    // 【なぜ】見本は属性の名前（地名 → Place）と型の表示名（Type 1）を編集して公開している。
    //   それ以外（ID、ラベル、型、位置、エッジの両端と ID、年の値）が同じことを確かめる。
    expect(dataset.nodes.map((node) => [node.id, node.label, node.type, node.geo])).toEqual(
      sample.nodes.map((node) => [node.id, node.label, node.type, node.geo]),
    );
    expect(dataset.edges.map((edge) => [edge.id, edge.source, edge.target])).toEqual(
      sample.edges.map((edge) => [edge.id, edge.source, edge.target]),
    );
    expect(dataset.nodes.map((node) => node.attrs.Year)).toEqual(
      sample.nodes.map((node) => node.attrs.Year),
    );
    expect(dataset.nodes.map((node) => node.attrs['地名'])).toEqual(
      sample.nodes.map((node) => node.attrs.Place),
    );
  });

  it('FR-IN-11: 画面の設定は変換せず、一覧に出す', () => {
    expect(converted.skipped).toEqual([
      { kind: 'view', name: 'graphView' },
      { kind: 'view', name: 'mapView' },
      { kind: 'view', name: 'tableView' },
      { kind: 'view', name: 'listView' },
      { kind: 'view', name: 'palladioFilters' },
    ]);
  });
});
