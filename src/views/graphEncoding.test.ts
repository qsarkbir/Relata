import Graph from 'graphology';
import { describe, expect, it } from 'vitest';
import type { RelataGraph } from '../core/graph';
import { DEFAULT_ENCODING } from '../core/encode';
import { toEdgeId, toNodeId, toNodeTypeId, type Dataset } from '../core/model';
import { graphEncoding, graphEncodingWithLegends } from './graphEncoding';
import { CATEGORY_COLORS, MISSING_COLOR } from '../core/encode';

const person = toNodeTypeId('person');
const dataset: Dataset = {
  graphMode: 'mixed',
  nodeTypes: [{ id: person, label: '人物' }],
  nodes: [],
  edges: [],
  schema: [],
  meta: { title: 't' },
};

// 集約エッジ 3 本: e-all-missing は元のエッジ 2 本すべての重みが欠損（和は 0）、
// e-zero は重み 0 を記録した 1 本、e-some は 2 本のうち 1 本だけ欠損（和は 4）。
function graph(): RelataGraph {
  const g: RelataGraph = new Graph({ type: 'mixed', multi: false });
  for (const id of ['a', 'b', 'c', 'd']) g.addNode(id, { label: id, type: person });
  const base = { edgeIds: [], directed: true };
  g.addDirectedEdgeWithKey('e-all-missing', 'a', 'b', {
    ...base,
    weight: 0,
    count: 2,
    missingWeightCount: 2,
  });
  g.addDirectedEdgeWithKey('e-zero', 'b', 'c', {
    ...base,
    weight: 0,
    count: 1,
    missingWeightCount: 0,
  });
  g.addDirectedEdgeWithKey('e-some', 'c', 'd', {
    ...base,
    weight: 4,
    count: 2,
    missingWeightCount: 1,
  });
  return g;
}

describe('グラフの太さの割り当て', () => {
  it('FR-VG-12: すべての元の重みが欠損した集約エッジは欠損（破線・最小幅）、和 0 とは区別する', () => {
    const { widths } = graphEncoding(dataset, graph(), DEFAULT_ENCODING);
    const w = (id: string) => widths?.get(toEdgeId(id));
    expect(w('e-all-missing')?.missing).toBe(true);
    expect(w('e-all-missing')?.width).toBe(DEFAULT_ENCODING.edgeWidth.min);
    // 重み 0 を記録したエッジは欠損ではない。
    expect(w('e-zero')?.missing).toBe(false);
    // 一部だけ欠損のエッジは、記録のある分の和で描き、欠損にしない。
    expect(w('e-some')?.missing).toBe(false);
  });
});

describe('FR-MT-06: コミュニティの色', () => {
  const settings = { ...DEFAULT_ENCODING, nodeColor: { kind: 'community' as const } };
  it('FR-MT-06: 番号の色で塗り、凡例はコミュニティの種類になる', () => {
    const communities = new Map([
      ['a', 1],
      ['b', 1],
      ['c', 2],
      ['d', 3],
    ]);
    const { encoding, legends } = graphEncodingWithLegends(dataset, graph(), settings, communities);
    expect(encoding.colors?.get(toNodeId('a'))?.color).toBe(CATEGORY_COLORS[0]);
    expect(encoding.colors?.get(toNodeId('c'))?.color).toBe(CATEGORY_COLORS[1]);
    expect(legends.color.kind).toBe('community');
    if (legends.color.kind === 'community') {
      expect(legends.color.pending).toBe(false);
      expect(legends.color.legend.entries.map((e) => e.key)).toEqual(['1', '2', '3']);
    }
  });
  it('FR-MT-06: 計算中（番号が無い）は欠損の色で塗り、凡例は計算中を示す', () => {
    const { encoding, legends } = graphEncodingWithLegends(dataset, graph(), settings, null);
    expect(encoding.colors?.get(toNodeId('a'))?.color).toBe(MISSING_COLOR);
    expect(legends.color.kind === 'community' && legends.color.pending).toBe(true);
  });
});

describe('FR-VG-03: 中心性でノードの大きさを決める（D-81）', () => {
  const settings = {
    ...DEFAULT_ENCODING,
    nodeSize: {
      source: { kind: 'metric' as const, metric: 'betweenness.value' },
      scale: 'linear' as const,
      min: 2,
      max: 10,
    },
  };
  it('FR-VG-03: 中心性の値で大きさを決め、値の無いノードは欠損にする', () => {
    const values = new Map([
      ['a', 0],
      ['b', 0.5],
      ['c', 1],
    ]);
    const { encoding, legends } = graphEncodingWithLegends(
      dataset,
      graph(),
      settings,
      null,
      values,
    );
    const s = (id: string) => encoding.sizes?.get(toNodeId(id));
    expect(s('a')).toEqual({ size: 2, missing: false });
    expect(s('b')).toEqual({ size: 6, missing: false });
    expect(s('c')).toEqual({ size: 10, missing: false });
    // 計算できなかったノード（値が無い）は 0 と偽らず、欠損として最小の大きさにする。
    expect(s('d')).toEqual({ size: 2, missing: true });
    expect(legends.sizeUnavailable).toBeNull();
    expect(legends.size?.missingCount).toBe(1);
  });
  it('FR-VG-03: 計算中（値が null）は一定の大きさで描き、凡例は計算中を示す', () => {
    const { encoding, legends } = graphEncodingWithLegends(dataset, graph(), settings, null, null);
    for (const id of ['a', 'b', 'c', 'd'])
      expect(encoding.sizes?.get(toNodeId(id))).toEqual({ size: 6, missing: false });
    expect(legends.sizeUnavailable).toBe('pending');
    expect(legends.size).toBeNull();
  });
  it('FR-VG-03: 計算できなかった（空の写像）ときは欠損（破線）にせず一定の大きさで描き、凡例は理由を示す', () => {
    const { encoding, legends } = graphEncodingWithLegends(
      dataset,
      graph(),
      settings,
      null,
      new Map(),
    );
    for (const id of ['a', 'b', 'c', 'd'])
      expect(encoding.sizes?.get(toNodeId(id))).toEqual({ size: 6, missing: false });
    expect(legends.sizeUnavailable).toBe('failed');
  });
  it('FR-VG-03: 次数はこれまでどおりグラフから数え、計算中にならない', () => {
    const degree = {
      ...settings,
      nodeSize: { ...settings.nodeSize, source: { kind: 'metric' as const, metric: 'degree' } },
    };
    const { encoding, legends } = graphEncodingWithLegends(dataset, graph(), degree);
    expect(legends.sizeUnavailable).toBeNull();
    // a と d は次数 1、b と c は次数 2（線形の目盛りは 0 から。1 は中ほど）。
    expect(encoding.sizes?.get(toNodeId('a'))?.size).toBe(6);
    expect(encoding.sizes?.get(toNodeId('b'))?.size).toBe(10);
  });
});
