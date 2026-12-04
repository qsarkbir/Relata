/**
 * エゴネットワークの適用（構築・射影の後の段階。FR-GR-06、D-72）。
 *
 * 期待値は手で数えたもの。定義は networkx の `ego_graph`（届いたノードの誘導部分グラフ）と同じ。
 */
import { describe, expect, it } from 'vitest';
import {
  makeAttrs,
  toEdgeId,
  toNodeId,
  toNodeTypeId,
  type Dataset,
  type GraphEdge,
  type GraphMode,
} from '../model';
import { DEFAULT_FILTER_STATE, applyFilters, toFilterId, type FilterDef } from '../filter';
import { applyEgo, buildGraph, egoFilterResult, projectGraph, type RelataGraph } from './index';

const P = toNodeTypeId('person');
const O = toNodeTypeId('org');

function mk(
  mode: GraphMode,
  nodes: [string, string][],
  edges: [string, string, string, boolean?][],
): Dataset {
  return {
    graphMode: mode,
    nodeTypes: [
      { id: P, label: '人物' },
      { id: O, label: '組織' },
    ],
    nodes: nodes.map(([id, t]) => ({
      id: toNodeId(id),
      type: toNodeTypeId(t),
      label: id,
      attrs: makeAttrs([]),
    })),
    edges: edges.map(([id, s, t, directed]): GraphEdge => ({
      id: toEdgeId(id),
      source: toNodeId(s),
      target: toNodeId(t),
      directed: directed ?? mode === 'directed',
      weight: 1,
      attrs: makeAttrs([]),
    })),
    schema: [],
    meta: { title: 't' },
  };
}

const graphOf = (ds: Dataset): RelataGraph =>
  buildGraph(ds, applyFilters(ds, { ...DEFAULT_FILTER_STATE, showIsolated: true }));

const ego = (
  center: string,
  depth: 1 | 2 | 3,
  direction: 'both' | 'out' | 'in' = 'both',
  id = 'e',
): FilterDef => ({ id: toFilterId(id), kind: 'ego', center: toNodeId(center), depth, direction });

const ctx = (ds: Dataset) => ({ inData: (id: string) => ds.nodes.some((n) => n.id === id) });

const nodesOf = (g: RelataGraph) => g.nodes().sort();

// a - b - c - d - e の鎖と、b - x（枝）、孤立の z。
const chain = mk(
  'undirected',
  ['a', 'b', 'c', 'd', 'e', 'x', 'z'].map((id): [string, string] => [id, 'person']),
  [
    ['ab', 'a', 'b'],
    ['bc', 'b', 'c'],
    ['cd', 'c', 'd'],
    ['de', 'd', 'e'],
    ['bx', 'b', 'x'],
  ],
);

describe('applyEgo（FR-GR-06、D-72）', () => {
  it('FR-GR-06: エゴのフィルタが無ければ、入力のグラフをそのまま返す', () => {
    const g = graphOf(chain);
    const r = applyEgo(g, [], ctx(chain));
    expect(r.graph).toBe(g);
    expect(r.notes).toEqual([]);
  });

  it('FR-GR-06: 段数ごとに、中心から届くノードだけが残る', () => {
    const g = graphOf(chain);
    expect(nodesOf(applyEgo(g, [ego('c', 1)], ctx(chain)).graph)).toEqual(['b', 'c', 'd']);
    expect(nodesOf(applyEgo(g, [ego('c', 2)], ctx(chain)).graph)).toEqual([
      'a',
      'b',
      'c',
      'd',
      'e',
      'x',
    ]);
    expect(nodesOf(applyEgo(g, [ego('a', 3)], ctx(chain)).graph)).toEqual([
      'a',
      'b',
      'c',
      'd',
      'x',
    ]);
  });

  it('FR-GR-06: 届いたノードの間のエッジはすべて残す（誘導部分グラフ）', () => {
    // 三角形 a-b-c と、c-d。a を中心に 1 段 → a, b, c と、b-c のエッジも残る。
    const tri = mk(
      'undirected',
      ['a', 'b', 'c', 'd'].map((id): [string, string] => [id, 'person']),
      [
        ['ab', 'a', 'b'],
        ['ac', 'a', 'c'],
        ['bc', 'b', 'c'],
        ['cd', 'c', 'd'],
      ],
    );
    const r = applyEgo(graphOf(tri), [ego('a', 1)], ctx(tri)).graph;
    expect(nodesOf(r)).toEqual(['a', 'b', 'c']);
    expect(r.size).toBe(3);
    // エッジの属性（元のエッジ ID）を保つ。
    expect(
      r
        .edges()
        .flatMap((k) => r.getEdgeAttribute(k, 'edgeIds'))
        .sort(),
    ).toEqual(['ab', 'ac', 'bc']);
  });

  it('FR-GR-06: 孤立した中心は、中心だけのグラフになる', () => {
    const r = applyEgo(graphOf(chain), [ego('z', 2)], ctx(chain));
    expect(nodesOf(r.graph)).toEqual(['z']);
    expect(r.notes).toEqual([]);
  });

  it('FR-GR-06: 有向のグラフでは、向き（出る・入る・両方）に従ってたどる', () => {
    // a → b → c、d → b
    const ds = mk(
      'directed',
      ['a', 'b', 'c', 'd'].map((id): [string, string] => [id, 'person']),
      [
        ['ab', 'a', 'b'],
        ['bc', 'b', 'c'],
        ['db', 'd', 'b'],
      ],
    );
    const g = graphOf(ds);
    expect(nodesOf(applyEgo(g, [ego('b', 1, 'out')], ctx(ds)).graph)).toEqual(['b', 'c']);
    expect(nodesOf(applyEgo(g, [ego('b', 1, 'in')], ctx(ds)).graph)).toEqual(['a', 'b', 'd']);
    expect(nodesOf(applyEgo(g, [ego('a', 2, 'out')], ctx(ds)).graph)).toEqual(['a', 'b', 'c']);
    // 両方の向きなら、a → b ← d の d にも 2 段で届く。
    expect(nodesOf(applyEgo(g, [ego('a', 2, 'both')], ctx(ds)).graph)).toEqual([
      'a',
      'b',
      'c',
      'd',
    ]);
    expect(applyEgo(g, [ego('b', 1, 'out')], ctx(ds)).notes).toEqual([]);
  });

  it('FR-GR-06: 混在のグラフの無向のエッジは、向きを指定してもたどれる', () => {
    // a → b（有向）、b — c（無向）
    const ds = mk(
      'mixed',
      ['a', 'b', 'c'].map((id): [string, string] => [id, 'person']),
      [
        ['ab', 'a', 'b', true],
        ['bc', 'b', 'c', false],
      ],
    );
    const g = graphOf(ds);
    expect(nodesOf(applyEgo(g, [ego('c', 2, 'out')], ctx(ds)).graph)).toEqual(['b', 'c']);
    expect(nodesOf(applyEgo(g, [ego('c', 2, 'in')], ctx(ds)).graph)).toEqual(['a', 'b', 'c']);
  });

  it('FR-GR-06: 有向のエッジが無いグラフで向きを指定したら、両方の向きでたどり注意を返す', () => {
    const r = applyEgo(graphOf(chain), [ego('c', 1, 'out')], ctx(chain));
    expect(nodesOf(r.graph)).toEqual(['b', 'c', 'd']);
    expect(r.notes).toEqual([{ code: 'direction-ignored', filterId: 'e' }]);
  });

  it('FR-GR-06 / D-72: 中心が他のフィルタで消えていたら 0 件にし、理由を返す', () => {
    const fr = applyFilters(chain, {
      ...DEFAULT_FILTER_STATE,
      filters: [
        {
          id: toFilterId('s'),
          kind: 'nodeSet',
          include: ['a', 'b', 'd', 'e', 'x', 'z'].map(toNodeId),
        },
      ],
    });
    const g = buildGraph(chain, fr);
    expect(g.hasNode('c')).toBe(false);
    expect(g.order).toBe(5); // 孤立の z は既定（孤立ノードを表示しない）で除かれる
    const r = applyEgo(g, [ego('c', 2)], ctx(chain));
    expect(r.graph.order).toBe(0);
    expect(r.notes).toEqual([{ code: 'center-absent', filterId: 'e', cause: 'filtered' }]);
  });

  it('FR-GR-06: 中心がデータに無ければ 0 件にし、理由（not-in-data）を返す', () => {
    const r = applyEgo(graphOf(chain), [ego('nobody', 1)], ctx(chain));
    expect(r.graph.order).toBe(0);
    expect(r.notes).toEqual([{ code: 'center-absent', filterId: 'e', cause: 'not-in-data' }]);
  });

  it('FR-GR-06 / D-72: 射影の後のグラフで段数を数える（人物 → 組織 → 人物は 1 段）', () => {
    // p1, p2 は o1 に、p2, p3 は o2 に、p3, p4 は o3 に属する。
    const ds = mk(
      'undirected',
      [
        ['p1', 'person'],
        ['p2', 'person'],
        ['p3', 'person'],
        ['p4', 'person'],
        ['o1', 'org'],
        ['o2', 'org'],
        ['o3', 'org'],
      ],
      [
        ['e1', 'p1', 'o1'],
        ['e2', 'p2', 'o1'],
        ['e3', 'p2', 'o2'],
        ['e4', 'p3', 'o2'],
        ['e5', 'p3', 'o3'],
        ['e6', 'p4', 'o3'],
      ],
    );
    const base = graphOf(ds);
    const projected = projectGraph(base, { target: P, via: O, method: 'shared' }).graph;
    const context = { ...ctx(ds), inBaseGraph: (id: string) => base.hasNode(id) };
    // 射影の後: p1 — p2 — p3 — p4。p1 から 2 段で p3 まで。
    expect(nodesOf(applyEgo(projected, [ego('p1', 2)], context).graph)).toEqual(['p1', 'p2', 'p3']);
    // 中心が組織（射影の結果に残らない型）なら 0 件で、理由は projected。
    const r = applyEgo(projected, [ego('o1', 1)], context);
    expect(r.graph.order).toBe(0);
    expect(r.notes).toEqual([{ code: 'center-absent', filterId: 'e', cause: 'projected' }]);
  });

  it('FR-GR-06: エゴのフィルタが複数あれば、届くノードの共通部分を残す（順に左右されない）', () => {
    const g = graphOf(chain);
    const a = ego('a', 2, 'both', 'e1');
    const d = ego('d', 2, 'both', 'e2');
    // a から 2 段: a, b, c, x。d から 2 段: b, c, d, e。共通: b, c。
    expect(nodesOf(applyEgo(g, [a, d], ctx(chain)).graph)).toEqual(['b', 'c']);
    expect(nodesOf(applyEgo(g, [d, a], ctx(chain)).graph)).toEqual(['b', 'c']);
  });

  it('FR-GR-06 / NFR-07: 共通のノードが無ければ 0 件にし、エゴごとに no-overlap を返す', () => {
    const r = applyEgo(
      graphOf(chain),
      [ego('a', 1, 'both', 'e1'), ego('e', 1, 'both', 'e2')],
      ctx(chain),
    );
    expect(r.graph.order).toBe(0);
    expect(r.notes).toEqual([
      { code: 'no-overlap', filterId: 'e1' },
      { code: 'no-overlap', filterId: 'e2' },
    ]);
  });

  it('FR-GR-06 / NFR-08: 入力のグラフを書き換えず、同じ入力から同じ順の結果を返す', () => {
    const g = graphOf(chain);
    const before = g.export();
    const r1 = applyEgo(g, [ego('c', 2)], ctx(chain)).graph;
    const r2 = applyEgo(g, [ego('c', 2)], ctx(chain)).graph;
    expect(g.export()).toEqual(before);
    expect(r1.nodes()).toEqual(r2.nodes());
    expect(r1.edges()).toEqual(r2.edges());
  });
});

describe('egoFilterResult（表・年表・件数の集合。FR-GR-06、FR-FL-09、D-72）', () => {
  it('FR-GR-06 / FR-FL-09: エゴのノードと、その間のエッジだけに狭め、表示の件数を数え直す', () => {
    const base = applyFilters(chain, { ...DEFAULT_FILTER_STATE, showIsolated: true });
    const g = applyEgo(buildGraph(chain, base), [ego('c', 1)], ctx(chain)).graph;
    const r = egoFilterResult(chain, base, g, false);
    expect([...r.nodeIds].sort()).toEqual(['b', 'c', 'd']);
    expect([...r.edgeIds].sort()).toEqual(['bc', 'cd']);
    expect(r.counts).toEqual({ nodes: { shown: 3, total: 7 }, edges: { shown: 2, total: 5 } });
    expect(r.missingExcluded).toBe(base.missingExcluded);
  });

  it('FR-GR-06: 射影のときは、根拠の仲介ノード（組織）と根拠の元のエッジだけを残す（C-01）', () => {
    const ds = mk(
      'undirected',
      [
        ['p1', 'person'],
        ['p2', 'person'],
        ['p3', 'person'],
        ['o1', 'org'],
        ['o2', 'org'],
        ['o9', 'org'],
      ],
      [
        ['e1', 'p1', 'o1'],
        ['e2', 'p2', 'o1'],
        ['e3', 'p2', 'o2'],
        ['e4', 'p3', 'o2'],
        ['e5', 'p1', 'o9'], // o9 は p1 だけの組織。射影のエッジの根拠にならない。
        ['e7', 'p1', 'p2'], // 人物どうしの関係（師弟など）。組織を介した射影には使わない。
      ],
    );
    const base = applyFilters(ds, DEFAULT_FILTER_STATE);
    const projected = projectGraph(buildGraph(ds, base), {
      target: P,
      via: O,
      method: 'shared',
    }).graph;
    // p1 から 1 段: p1, p2。根拠は o1（e1、e2）。
    const g = applyEgo(projected, [ego('p1', 1)], ctx(ds)).graph;
    const r = egoFilterResult(ds, base, g, true);
    expect([...r.nodeIds].sort()).toEqual(['o1', 'p1', 'p2']);
    expect([...r.edgeIds].sort()).toEqual(['e1', 'e2']);
  });

  it('FR-GR-06: 中心が無くエゴが 0 件なら、表も 0 件になる', () => {
    const base = applyFilters(chain, DEFAULT_FILTER_STATE);
    const g = applyEgo(buildGraph(chain, base), [ego('nobody', 1)], ctx(chain)).graph;
    const r = egoFilterResult(chain, base, g, false);
    expect(r.nodeIds.size).toBe(0);
    expect(r.edgeIds.size).toBe(0);
    expect(r.counts.nodes).toEqual({ shown: 0, total: 7 });
  });
});
