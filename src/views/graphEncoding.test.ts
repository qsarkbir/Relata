import Graph from 'graphology';
import { describe, expect, it } from 'vitest';
import type { RelataGraph } from '../core/graph';
import { DEFAULT_ENCODING } from '../core/encode';
import { toEdgeId, toNodeTypeId, type Dataset } from '../core/model';
import { graphEncoding } from './graphEncoding';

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
