import Graph from 'graphology';
import { describe, expect, it } from 'vitest';
import type { RelataGraph } from '../core/graph';
import { DEFAULT_ENCODING, makeScale } from '../core/encode';
import { toNodeId, toNodeTypeId } from '../core/model';
import { cumulativeDegreeLegends, cumulativeMaxDegree } from './mapCumulativeDegree';

const person = toNodeTypeId('person');

function graph(): RelataGraph {
  const g: RelataGraph = new Graph({ type: 'mixed', multi: false });
  for (const id of ['a', 'b', 'c', 'x']) g.addNode(id, { label: id, type: person });
  const base = { edgeIds: [], weight: 1, count: 1, missingWeightCount: 0, directed: false };
  g.addUndirectedEdgeWithKey('ab', 'a', 'b', base);
  g.addUndirectedEdgeWithKey('ac', 'a', 'c', base);
  g.addUndirectedEdgeWithKey('ax', 'a', 'x', base); // x は座標が無いので数えない
  g.addUndirectedEdgeWithKey('cc', 'c', 'c', base); // 自己ループは 2
  return g;
}

describe('D-56 / D-81: 地図の再生中の累積次数の凡例（PR #83 のレビュー M-01）', () => {
  it('FR-MP-03: 最大の累積次数は、両端に座標があるエッジだけを数え、自己ループを 2 と数える', () => {
    const located = new Set(['a', 'b', 'c'].map(toNodeId));
    // a: ab, ac = 2。c: ac + 自己ループ 2 = 3。
    expect(cumulativeMaxDegree(graph(), located)).toBe(3);
    expect(cumulativeMaxDegree(graph(), new Set())).toBe(0);
  });
  it('FR-MP-03: 凡例の大きさを、地図と同じ目盛り（0〜最大）に差し替え、累積次数の印を付ける', () => {
    const legends = cumulativeDegreeLegends(
      { size: null, sizeUnavailable: 'pending', width: null, color: { kind: 'nodeType' } },
      DEFAULT_ENCODING.nodeSize,
      4,
    );
    expect(legends.sizeOverride).toBe('cumulativeDegree');
    expect(legends.sizeUnavailable).toBeNull();
    const scale = makeScale([4], DEFAULT_ENCODING.nodeSize.scale, DEFAULT_ENCODING.nodeSize);
    expect(legends.size?.ticks.map((tick) => tick.size)).toEqual(
      [0, 2, 4].map((v) => scale.apply(v)),
    );
  });
});
