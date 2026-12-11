import { describe, expect, it } from 'vitest';
import type { Dataset } from '../core/model';
import { toEdgeId, toNodeId, toNodeTypeId } from '../core/model';
import { DEFAULT_FILTER_STATE, toFilterId, type FilterState } from '../core/filter';
import type { MetricsJob, MetricsResult } from '../core/metrics';
import { DEFAULT_GRAPH_OPTIONS, toSnapshot } from '../core/graph';
import type { GraphOptions } from '../core/graph';
import { createMetricsController } from './metricsController';
import { getFilterResult } from './filterView';
import { DEFAULT_GEO_SOURCE } from '../core/geo';
import {
  getNetwork as getNetworkWith,
  getPlaceTableResult,
  getVisibleResult as getVisibleResultWith,
  selectedGraphEdges,
} from './networkView';

// 座標の出どころは既定（ノードの geo）にそろえる。まとめのテストは出どころを渡して呼ぶ。
const getNetwork = (d: Dataset, f: FilterState, o: GraphOptions) =>
  getNetworkWith(d, f, o, DEFAULT_GEO_SOURCE);
const getVisibleResult = (d: Dataset, f: FilterState, o: GraphOptions) =>
  getVisibleResultWith(d, f, o, DEFAULT_GEO_SOURCE);

const P = toNodeTypeId('person');
const O = toNodeTypeId('org');
const ids = (xs: string[]) => xs.map(toNodeId);

/** 人物 a,b,c と組織 x,y。a,b は x に、b,c は y に属す。 */
const dataset: Dataset = {
  graphMode: 'undirected',
  nodeTypes: [
    { id: P, label: 'Person' },
    { id: O, label: 'Org' },
  ],
  nodes: [
    ...ids(['a', 'b', 'c']).map((id) => ({ id, type: P, label: id, attrs: {} })),
    ...ids(['x', 'y']).map((id) => ({ id, type: O, label: id, attrs: {} })),
  ],
  edges: [
    ['1', 'a', 'x'],
    ['2', 'b', 'x'],
    ['3', 'b', 'y'],
    ['4', 'c', 'y'],
  ].map(([id, s, t]) => ({
    id: toEdgeId(id ?? ''),
    source: toNodeId(s ?? ''),
    target: toNodeId(t ?? ''),
    directed: false,
    weight: 1,
    attrs: {},
  })),
  schema: [],
  meta: { title: 't' },
};
const projecting: GraphOptions = {
  ...DEFAULT_GRAPH_OPTIONS,
  projection: { target: P, via: O, method: 'shared' },
};

describe('FR-GR-03: getNetwork（射影後のグラフを 1 か所で計算して共有する）', () => {
  it('FR-GR-03: 射影しない設定では、集約後のグラフをそのまま返す', () => {
    const n = getNetwork(dataset, DEFAULT_FILTER_STATE, DEFAULT_GRAPH_OPTIONS);
    expect(n.projection.kind).toBe('none');
    expect(n.graph.order).toBe(5);
  });

  it('FR-GR-03: 射影すると射影先の型のノードだけになり、状態は applied', () => {
    const n = getNetwork(dataset, DEFAULT_FILTER_STATE, projecting);
    expect(n.projection.kind).toBe('applied');
    expect([...n.graph.nodes()].sort()).toEqual(['a', 'b', 'c']);
    expect(n.graph.size).toBe(2); // a-b（x を介す）、b-c（y を介す）
  });

  it('FR-GR-03: 同じ入力の参照なら同じ結果の参照を返す（指標と描画で計算を共有する）', () => {
    const a = getNetwork(dataset, DEFAULT_FILTER_STATE, projecting);
    const b = getNetwork(dataset, DEFAULT_FILTER_STATE, projecting);
    expect(b).toBe(a);
    expect(getNetwork(dataset, DEFAULT_FILTER_STATE, { ...projecting })).not.toBe(a);
  });

  it('D-39: フィルタは射影の前の元のデータにかかる。仲介の組織を除くと根拠から外れる', () => {
    // 【なぜ】組織 x を除いた状態（フィルタで x が見えなくなった状態）と同じデータで比べる。
    const without: Dataset = {
      ...dataset,
      nodes: dataset.nodes.filter((nd) => nd.id !== toNodeId('x')),
      edges: dataset.edges.filter((e) => e.target !== toNodeId('x')),
    };
    const n = getNetwork(without, DEFAULT_FILTER_STATE, projecting);
    expect(n.graph.size).toBe(1);
    expect(n.graph.edges().map((k) => n.graph.getEdgeAttribute(k, 'via'))).toEqual([['y']]);
  });

  it('FR-GR-03: 無効な設定（型が無い）は射影せず、理由を返す', () => {
    const bad: GraphOptions = {
      ...DEFAULT_GRAPH_OPTIONS,
      projection: { target: P, via: toNodeTypeId('missing'), method: 'newman' },
    };
    const n = getNetwork(dataset, DEFAULT_FILTER_STATE, bad);
    expect(n.projection.kind).toBe('invalid');
    if (n.projection.kind === 'invalid')
      expect(n.projection.issues.map((i) => i.code)).toEqual(['unknownVia']);
    expect(n.graph.order).toBe(5); // 射影前のグラフを返す
  });

  it('FR-GR-03: 同じ型を射影先と仲介にした設定は無効（sameType）', () => {
    const n = getNetwork(dataset, DEFAULT_FILTER_STATE, {
      ...DEFAULT_GRAPH_OPTIONS,
      projection: { target: P, via: P, method: 'shared' },
    });
    expect(n.projection.kind).toBe('invalid');
  });
});

describe('NFR-03、FR-FL-05: 大きすぎる射影の拒否と、射影後の孤立ノード', () => {
  const big = (n: number): Dataset => ({
    ...dataset,
    nodes: [
      ...Array.from({ length: n }, (_, i) => ({
        id: toNodeId('q' + String(i)),
        type: P,
        label: 'q' + String(i),
        attrs: {},
      })),
      ...dataset.nodes.filter((nd) => nd.type === O),
    ],
    edges: Array.from({ length: n }, (_, i) => ({
      id: toEdgeId('b' + String(i)),
      source: toNodeId('q' + String(i)),
      target: toNodeId('x'),
      directed: false,
      weight: 1,
      attrs: {},
    })),
  });
  it('NFR-03: 組の数が上限を超えたら射影せず、tooLarge と大きな仲介ノードを返す', () => {
    const n = getNetwork(big(201), DEFAULT_FILTER_STATE, projecting);
    expect(n.projection.kind).toBe('invalid');
    if (n.projection.kind === 'invalid') {
      const issue = n.projection.issues[0];
      expect(issue?.code).toBe('tooLarge');
      if (issue?.code === 'tooLarge') expect(issue.hubs[0]).toEqual({ id: 'x', degree: 201 });
    }
    expect(n.graph.order).toBeGreaterThan(201); // 射影前のグラフ
  });
  it('FR-FL-05: 「孤立ノードを表示しない」のとき、射影で孤立した射影先ノードを除く', () => {
    // 人物 c だけが組織 y につながる（y には他の人物がいない）。
    const lone: Dataset = {
      ...dataset,
      edges: dataset.edges.filter((e) => e.id !== toEdgeId('3')),
    };
    const hidden = getNetwork(lone, DEFAULT_FILTER_STATE, projecting).graph;
    expect([...hidden.nodes()].sort()).toEqual(['a', 'b']);
    const shown = getNetwork(lone, { ...DEFAULT_FILTER_STATE, showIsolated: true }, projecting);
    expect([...shown.graph.nodes()].sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('FR-GR-04: selectedGraphEdges（元のエッジ ID から射影したエッジを対応づける）', () => {
  const graph = getNetwork(dataset, DEFAULT_FILTER_STATE, projecting).graph;
  const keyOf = (u: string, v: string) =>
    graph.edges().find((k) => [graph.source(k), graph.target(k)].sort().join() === [u, v].join()) ??
    '';

  it('FR-GR-04: 射影したエッジの edgeIds をすべて選べば、そのエッジだけが選ばれる', () => {
    const ab = keyOf('a', 'b');
    const selected = new Set(graph.getEdgeAttribute(ab, 'edgeIds'));
    expect(selectedGraphEdges(graph, selected)).toEqual([ab]);
  });

  it('FR-GR-04: 元のエッジ 1 本だけでは、それを根拠に含む射影したエッジは選ばれない（すべてが条件）', () => {
    expect(selectedGraphEdges(graph, new Set([toEdgeId('2')]))).toEqual([]);
  });

  it('FR-GR-04: 何も選んでいなければ空', () => {
    expect(selectedGraphEdges(graph, new Set())).toEqual([]);
  });
});

describe('FR-GR-03: 指標の controller も同じ射影後のグラフを使う', () => {
  it('FR-GR-03: Worker に渡すスナップショットが、getNetwork の射影後のグラフと一致する', async () => {
    const jobs: MetricsJob[] = [];
    const controller = createMetricsController(
      {
        run: (job) => {
          jobs.push(job);
          return new Promise<MetricsResult>(() => undefined);
        },
        cancel: () => undefined,
      },
      // 待ちなしで即実行する時計（200 ms の待ちはこのテストの対象ではない）。
      {
        delay: (callback) => {
          callback();
          return () => undefined;
        },
      },
    );
    controller.update(dataset, DEFAULT_FILTER_STATE, projecting);
    await Promise.resolve();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.snapshot).toEqual(
      toSnapshot(getNetwork(dataset, DEFAULT_FILTER_STATE, projecting).graph),
    );
  });
});

describe('FR-GR-06: エゴネットワークを構築・射影の後に当てる（D-72）', () => {
  const egoOn = (center: string, depth: 1 | 2 | 3): FilterState => ({
    ...DEFAULT_FILTER_STATE,
    filters: [
      { id: toFilterId('ego'), kind: 'ego', center: toNodeId(center), depth, direction: 'both' },
    ],
  });

  it('FR-GR-06: 射影の後のグラフで段数を数える（a から 1 段は a、b）', () => {
    const n = getNetwork(dataset, egoOn('a', 1), projecting);
    expect([...n.graph.nodes()].sort()).toEqual(['a', 'b']);
    expect(n.egoNotes).toEqual([]);
  });

  it('FR-GR-06: 射影しないときは元のグラフで数える（a から 2 段は a、x、b）', () => {
    const n = getNetwork(dataset, egoOn('a', 2), DEFAULT_GRAPH_OPTIONS);
    expect([...n.graph.nodes()].sort()).toEqual(['a', 'b', 'x']);
  });

  it('FR-GR-06 / D-72: 中心が射影先の型でなければ 0 件にし、理由を返す', () => {
    const n = getNetwork(dataset, egoOn('x', 1), projecting);
    expect(n.graph.order).toBe(0);
    expect(n.egoNotes).toEqual([{ code: 'center-absent', filterId: 'ego', cause: 'projected' }]);
  });

  it('FR-GR-06 / FR-FL-09: 表・件数の集合もエゴに合わせ、射影の根拠の組織を残す', () => {
    const state = egoOn('a', 1);
    const r = getVisibleResult(dataset, state, projecting);
    expect([...r.nodeIds].sort()).toEqual(['a', 'b', 'x']);
    expect([...r.edgeIds].sort()).toEqual(['1', '2']);
    expect(r.counts.nodes).toEqual({ shown: 3, total: 5 });
    // 同じ入力なら同じ参照（表と件数で計算を共有する）。
    expect(getVisibleResult(dataset, state, projecting)).toBe(r);
  });

  it('FR-FL-09: エゴが無ければ、getFilterResult と同じ参照を返す', () => {
    expect(getVisibleResult(dataset, DEFAULT_FILTER_STATE, projecting)).toBe(
      getFilterResult(dataset, DEFAULT_FILTER_STATE),
    );
  });
});

describe('FR-EX-09: 地点でまとめる段（射影の後、エゴの前。D-73）', () => {
  // 人物 a,b,c の町は Fès、Fès、Sabta。組織 x,y は町を持たない。
  const city = (v: string) => ({ city: { kind: 'value' as const, value: v } });
  const withCity: Dataset = {
    ...dataset,
    nodes: dataset.nodes.map((n) =>
      n.id === 'a' || n.id === 'b'
        ? { ...n, attrs: city('Fès'), geo: { kind: 'point' as const, lat: 34, lon: -5 } }
        : n.id === 'c'
          ? { ...n, attrs: city('Sabta'), geo: { kind: 'point' as const, lat: 35.9, lon: -5.3 } }
          : n,
    ),
    schema: [{ key: 'city', label: '都市', appliesTo: 'node', valueType: 'string' }],
  };
  const grouping: GraphOptions = { ...projecting, groupBy: { kind: 'attr', attr: 'city' } };
  const fes = toNodeId('@place:' + JSON.stringify(['a', 'city', 'fes']));
  const sabta = toNodeId('@place:' + JSON.stringify(['a', 'city', 'sabta']));

  it('FR-EX-09: 射影した人物を町でまとめ、表示用のデータに地点を持つ', () => {
    const n = getNetwork(withCity, DEFAULT_FILTER_STATE, grouping);
    expect(n.grouping.kind).toBe('applied');
    expect([...n.graph.nodes()].sort()).toEqual([fes, sabta].sort());
    // a—b（Fès の中）は線にせず地点に記録し、b—c は Fès—Sabta の線。
    expect(n.graph.hasEdge(fes, fes)).toBe(false);
    expect(n.graph.hasEdge(fes, sabta)).toBe(true);
    if (n.grouping.kind !== 'applied') throw new Error('applied のはず');
    expect(n.grouping.result.groups.get(fes)?.internal.count).toBe(1);
    expect(n.dataset.nodes.map((x) => x.id).sort()).toEqual([fes, sabta].sort());
    expect(n.dataset).not.toBe(withCity);
    // まとめないときは元のデータセット（同じ参照）。
    expect(getNetwork(withCity, DEFAULT_FILTER_STATE, projecting).dataset).toBe(withCity);
  });

  it('FR-EX-09: 射影しないときは、地点の無い組織を除いて件数を返す', () => {
    const n = getNetwork(withCity, DEFAULT_FILTER_STATE, {
      ...DEFAULT_GRAPH_OPTIONS,
      groupBy: { kind: 'attr', attr: 'city' },
    });
    if (n.grouping.kind !== 'applied') throw new Error('applied のはず');
    expect(n.grouping.result.excluded.map((x) => x.id)).toEqual(['x', 'y']);
    // 関係はすべて組織とのものなので、まとめると地点は孤立する。孤立ノードを表示しない設定（既定）なら 0。
    expect(n.graph.order).toBe(0);
    const shown = getNetwork(
      withCity,
      { ...DEFAULT_FILTER_STATE, showIsolated: true },
      { ...DEFAULT_GRAPH_OPTIONS, groupBy: { kind: 'attr', attr: 'city' } },
    );
    expect(shown.graph.order).toBe(2);
  });

  it('FR-EX-09: 座標でまとめる（座標の出どころを渡す）', () => {
    const n = getNetworkWith(
      withCity,
      DEFAULT_FILTER_STATE,
      { ...projecting, groupBy: { kind: 'geo' } },
      DEFAULT_GEO_SOURCE,
    );
    expect(n.grouping.kind).toBe('applied');
    expect(n.graph.order).toBe(2);
  });

  it('FR-EX-09: データに無い属性・地点が 1 つも無いときは、まとめずに理由を返す', () => {
    const unknown = getNetwork(withCity, DEFAULT_FILTER_STATE, {
      ...projecting,
      groupBy: { kind: 'attr', attr: 'town' },
    });
    expect(unknown.grouping).toMatchObject({ kind: 'invalid', issue: 'unknownAttr' });
    expect(unknown.graph.order).toBe(3);
    const none = getNetwork(dataset, DEFAULT_FILTER_STATE, {
      ...projecting,
      groupBy: { kind: 'geo' },
    });
    expect(none.grouping).toMatchObject({ kind: 'invalid', issue: 'noPlaces' });
    expect(none.dataset).toBe(dataset);
  });

  it('FR-EX-09 / FR-GR-06: エゴは地点のグラフで数え、表・件数は元のノードに戻す', () => {
    const state: FilterState = {
      ...DEFAULT_FILTER_STATE,
      filters: [{ id: toFilterId('ego'), kind: 'ego', center: sabta, depth: 1, direction: 'both' }],
    };
    const n = getNetwork(withCity, state, grouping);
    expect([...n.graph.nodes()].sort()).toEqual([fes, sabta].sort());
    expect(n.egoNotes).toEqual([]);
    const r = getVisibleResult(withCity, state, grouping);
    // 地点の元の人物 a,b,c と、射影の根拠の組織 x,y（Fès の中の関係 a—b の根拠 x も入る）。
    expect([...r.nodeIds].sort()).toEqual(['a', 'b', 'c', 'x', 'y']);
  });

  it('FR-EX-09 / PR #78 H-01: 別のまとめ方の地点や元のノードを中心にしたエゴは、理由 grouping で 0 件にする', () => {
    const egoAt = (center: string): FilterState => ({
      ...DEFAULT_FILTER_STATE,
      filters: [
        {
          id: toFilterId('ego'),
          kind: 'ego',
          center: toNodeId(center),
          depth: 1,
          direction: 'both',
        },
      ],
    });
    const note = [{ code: 'center-absent', filterId: 'ego', cause: 'grouping' }];
    // 座標でまとめているときに、属性でまとめた地点を中心にする。
    const byGeo: GraphOptions = { ...projecting, groupBy: { kind: 'geo' } };
    const stale = getNetwork(withCity, egoAt(fes), byGeo);
    expect(stale.graph.order).toBe(0);
    expect(stale.egoNotes).toEqual(note);
    // まとめているときに、元の人物を中心にする。
    expect(getNetwork(withCity, egoAt('a'), grouping).egoNotes).toEqual(note);
    // まとめていないときに、地点を中心にする。
    expect(getNetwork(withCity, egoAt(fes), projecting).egoNotes).toEqual(note);
    // データに無い ID は、従来どおり not-in-data。
    expect(getNetwork(withCity, egoAt('zz'), grouping).egoNotes).toEqual([
      { code: 'center-absent', filterId: 'ego', cause: 'not-in-data' },
    ]);
  });

  it('FR-EX-09: ノードの表は地点の行にする（getPlaceTableResult）', () => {
    const n = getNetwork(withCity, DEFAULT_FILTER_STATE, grouping);
    const base = getVisibleResult(withCity, DEFAULT_FILTER_STATE, grouping);
    const r = getPlaceTableResult(n, base);
    expect([...r.nodeIds].sort()).toEqual([fes, sabta].sort());
    expect(r.counts.nodes).toEqual({ shown: 2, total: 2 });
    expect(r.edgeIds).toBe(base.edgeIds);
    expect(getPlaceTableResult(n, base)).toBe(r);
  });
});
