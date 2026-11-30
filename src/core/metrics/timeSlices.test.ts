import Graph from 'graphology';
import { describe, expect, it } from 'vitest';
import type { RelataGraph } from '../graph';
import type { TimeIndex, TimeSpan } from '../filter';
import { toEdgeId, toNodeTypeId } from '../model';
import { buildTimeSlices, UNSTABLE_MIN_NODES } from './timeSlices';
import { computeMetrics } from './compute';

const type = toNodeTypeId('person');

// 元のエッジの ID を 1 つずつ持つ図のエッジで、グラフを作る。
function graphOf(nodes: string[], edges: [key: string, source: string, target: string][]) {
  const g: RelataGraph = new Graph({ type: 'undirected', multi: false, allowSelfLoops: true });
  for (const n of nodes) g.addNode(n, { label: n, type });
  for (const [key, s, t] of edges)
    g.addEdgeWithKey(key, s, t, {
      weight: 1,
      count: 1,
      edgeIds: [toEdgeId(key)],
      directed: false,
      missingWeightCount: 0,
    });
  return g;
}

function indexOf(
  nodes: Record<string, TimeSpan[]>,
  edges: [id: string, source: string, target: string, spans: TimeSpan[]][],
): TimeIndex {
  return {
    nodes: Object.entries(nodes).map(([id, spans]) => ({ id, spans })),
    edges: edges.map(([id, source, target, spans]) => ({ id, source, target, spans })),
    datedEdges: new Set(edges.filter((e) => e[3].length > 0).map((e) => e[0])),
  };
}

// 区切り: [0, 9]、[10, 19]、[20, 29]（JDN の小さな値で代用）。
const bins = [
  { earliest: 0, latest: 9 },
  { earliest: 10, latest: 19 },
  { earliest: 20, latest: 29 },
];
const cumulative = { mode: 'cumulative', windowYears: 1 } as const;

describe('FR-MT-07: 時点ごとの部分グラフ', () => {
  it('FR-MT-07: 累積では、区切りの末日までに始まったノードとエッジが残る（その時点にいないノードは入らない）', () => {
    const graph = graphOf(
      ['a', 'b', 'c'],
      [
        ['ab', 'a', 'b'],
        ['bc', 'b', 'c'],
      ],
    );
    const index = indexOf(
      { a: [{ start: 0, end: 100 }], b: [{ start: 5, end: 100 }], c: [{ start: 15, end: 100 }] },
      [
        ['ab', 'a', 'b', [{ start: 5, end: 5 }]],
        ['bc', 'b', 'c', [{ start: 25, end: 25 }]],
      ],
    );
    const { slices } = buildTimeSlices({
      graph,
      index,
      bins,
      settings: cumulative,
      calendar: 'gregorian',
    });
    const keys = slices.map((s) => ({
      nodes: s.snapshot.nodes.map((n) => n.key).sort(),
      edges: s.snapshot.edges.map((e) => e.key),
    }));
    expect(keys).toEqual([
      { nodes: ['a', 'b'], edges: ['ab'] },
      { nodes: ['a', 'b', 'c'], edges: ['ab'] },
      { nodes: ['a', 'b', 'c'], edges: ['ab', 'bc'] },
    ]);
    // グラフの種類（無向）は保たれ、そのまま指標を計算できる。
    const degree = computeMetrics(slices[0]?.snapshot ?? graph.export(), {
      nodeMetrics: ['degree'],
    });
    expect(degree.kind).toBe('undirected');
    expect(degree.node.degree?.ok).toBe(true);
  });

  it('FR-MT-07: 幅のある開始は早い方の日から数える（D-57 補足 (1)）', () => {
    const graph = graphOf(['a', 'b'], [['ab', 'a', 'b']]);
    // 「8〜15 ごろ」に始まった関係。早い方（8）から、最初の区切りに入る。
    const index = indexOf({}, [['ab', 'a', 'b', [{ start: 8, end: 15, startLatest: 15 }]]]);
    const { slices } = buildTimeSlices({
      graph,
      index,
      bins,
      settings: cumulative,
      calendar: 'gregorian',
    });
    expect(slices.map((s) => s.edgeCount)).toEqual([1, 1, 1]);
  });

  it('FR-MT-07: 日付のないエッジは、両端のノードがいる時点に数える（D-57 補足 (2)）', () => {
    const graph = graphOf(
      ['a', 'b', 'c'],
      [
        ['ab', 'a', 'b'],
        ['ac', 'a', 'c'],
      ],
    );
    const index = indexOf({ b: [{ start: 12, end: 100 }] }, [
      ['ab', 'a', 'b', []],
      ['ac', 'a', 'c', []],
    ]);
    const { slices, undatedEdges } = buildTimeSlices({
      graph,
      index,
      bins,
      settings: cumulative,
      calendar: 'gregorian',
    });
    expect(undatedEdges).toBe(2);
    // a と c は日付が無いので常にいる。b は 12 から。
    expect(slices.map((s) => s.snapshot.edges.map((e) => e.key))).toEqual([
      ['ac'],
      ['ab', 'ac'],
      ['ab', 'ac'],
    ]);
  });

  it('FR-MT-07: 日付のある関係が時刻の中なら、生没年の外の端点も、その時点のノードとして残す', () => {
    const graph = graphOf(['a', 'b'], [['ab', 'a', 'b']]);
    const index = indexOf({ b: [{ start: 20, end: 100 }] }, [
      ['ab', 'a', 'b', [{ start: 3, end: 3 }]],
    ]);
    const { slices } = buildTimeSlices({
      graph,
      index,
      bins,
      settings: cumulative,
      calendar: 'gregorian',
    });
    expect(slices[0]?.snapshot.nodes.map((n) => n.key).sort()).toEqual(['a', 'b']);
  });

  it('FR-MT-07: 移動窓では、窓から外れた関係は数えない（再生の設定に従う）', () => {
    const graph = graphOf(['a', 'b'], [['ab', 'a', 'b']]);
    const index = indexOf({}, [['ab', 'a', 'b', [{ start: 2, end: 2 }]]]);
    // 窓の幅 1 年（約 365 日）なので、末日 9 の窓に入り、それより後の区切りの末日（19、29）の窓にも入る。
    // 長い年の窓でも、区切りより後で始まる関係は数えない。
    const late = indexOf({}, [['ab', 'a', 'b', [{ start: 1000, end: 1000 }]]]);
    const settings = { mode: 'window', windowYears: 1 } as const;
    expect(
      buildTimeSlices({ graph, index, bins, settings, calendar: 'gregorian' }).slices.map(
        (s) => s.edgeCount,
      ),
    ).toEqual([1, 1, 1]);
    const far = [{ earliest: 2000, latest: 2009 }];
    expect(
      buildTimeSlices({ graph, index, bins: far, settings, calendar: 'gregorian' }).slices[0]
        ?.edgeCount,
    ).toBe(0);
    expect(
      buildTimeSlices({ graph, index: late, bins, settings, calendar: 'gregorian' }).slices.map(
        (s) => s.edgeCount,
      ),
    ).toEqual([0, 0, 0]);
  });

  it('FR-MT-07: 有向グラフの種類は部分グラフでも保たれる', () => {
    const g: RelataGraph = new Graph({ type: 'directed', multi: false, allowSelfLoops: true });
    for (const n of ['a', 'b']) g.addNode(n, { label: n, type });
    g.addEdgeWithKey('ab', 'a', 'b', {
      weight: 1,
      count: 1,
      edgeIds: [toEdgeId('ab')],
      directed: true,
      missingWeightCount: 0,
    });
    const { slices } = buildTimeSlices({
      graph: g,
      index: indexOf({}, []),
      bins,
      settings: cumulative,
      calendar: 'gregorian',
    });
    expect(slices[0]?.snapshot.options.type).toBe('directed');
    expect(
      computeMetrics(slices[0]?.snapshot ?? g.export(), { nodeMetrics: ['degree'] }).kind,
    ).toBe('directed');
  });

  it('FR-MT-07: 射影のエッジ（日付のある元のエッジと無い元のエッジが混ざる）は、日付のある元のエッジで決める', () => {
    // 射影の図のエッジ a–c は、仲介 m を通る元のエッジ am（日付あり、25）と mc（日付なし）を根拠に持つ。
    const g: RelataGraph = new Graph({ type: 'undirected', multi: false, allowSelfLoops: true });
    for (const n of ['a', 'c']) g.addNode(n, { label: n, type });
    g.addEdgeWithKey('ac', 'a', 'c', {
      weight: 1,
      count: 1,
      edgeIds: [toEdgeId('am'), toEdgeId('mc')],
      directed: false,
      missingWeightCount: 0,
    });
    const index = indexOf({}, [
      ['am', 'a', 'm', [{ start: 25, end: 25 }]],
      ['mc', 'm', 'c', []],
    ]);
    const { slices, undatedEdges } = buildTimeSlices({
      graph: g,
      index,
      bins,
      settings: cumulative,
      calendar: 'gregorian',
    });
    expect(undatedEdges).toBe(0);
    expect(slices.map((s) => s.edgeCount)).toEqual([0, 0, 1]);
  });

  it('FR-MT-07: ノードが少ない・エッジが少ない時点は不安定の印が付く（D-57 補足 (4)）', () => {
    const many = Array.from({ length: UNSTABLE_MIN_NODES }, (_, i) => `n${String(i)}`);
    const ring: [string, string, string][] = many.map((n, i) => [
      `e${String(i)}`,
      n,
      many[(i + 1) % many.length] ?? n,
    ]);
    const graph = graphOf(many, ring);
    const { slices } = buildTimeSlices({
      graph,
      index: indexOf({}, []),
      bins,
      settings: cumulative,
      calendar: 'gregorian',
    });
    expect(slices.map((s) => s.unstable)).toEqual([false, false, false]);
    const small = buildTimeSlices({
      graph: graphOf(['a', 'b'], [['ab', 'a', 'b']]),
      index: indexOf({}, []),
      bins,
      settings: cumulative,
      calendar: 'gregorian',
    });
    expect(small.slices.every((s) => s.unstable)).toBe(true);
  });
});
