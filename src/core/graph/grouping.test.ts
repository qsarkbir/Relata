import { describe, expect, it } from 'vitest';
import {
  makeAttrs,
  toEdgeId,
  toNodeId,
  toNodeTypeId,
  type AttrValue,
  type Dataset,
  type GraphEdge,
  type GraphMode,
  type GraphNode,
  type NodeId,
} from '../model';
import { applyFilters, buildTimeIndex, DEFAULT_FILTER_STATE } from '../filter';
import { gregorianToJdn } from '../time';
import {
  buildGraph,
  groupByPlace,
  isPlaceNodeId,
  parseGraphOptions,
  placeDataset,
  placeTimeIndex,
  projectGraph,
  PLACE_NODE_TYPE,
  type GroupBy,
  type GroupingRunOptions,
} from './index';

const P = toNodeTypeId('person');
const O = toNodeTypeId('org');
const GEO = { kind: 'geo' } as const;
const RUN: GroupingRunOptions = { geoSource: GEO, selfLoops: true };

const text = (v: string | readonly string[]): AttrValue => ({ kind: 'value', value: v });

interface NodeSpec {
  readonly id: string;
  readonly type?: string;
  readonly city?: AttrValue;
  readonly at?: readonly [number, number];
  readonly years?: readonly [number, number];
}

function node(spec: NodeSpec): GraphNode {
  return {
    id: toNodeId(spec.id),
    type: toNodeTypeId(spec.type ?? 'person'),
    label: spec.id,
    attrs: makeAttrs(spec.city === undefined ? [] : [['city', spec.city]]),
    ...(spec.at === undefined ? {} : { geo: { kind: 'point', lat: spec.at[0], lon: spec.at[1] } }),
    ...(spec.years === undefined
      ? {}
      : {
          time: {
            kind: 'span',
            start: {
              earliest: gregorianToJdn(spec.years[0], 1, 1),
              latest: gregorianToJdn(spec.years[0], 12, 31),
              certainty: 'certain',
              calendar: 'gregorian',
              label: String(spec.years[0]),
            },
            end: {
              earliest: gregorianToJdn(spec.years[1], 1, 1),
              latest: gregorianToJdn(spec.years[1], 12, 31),
              certainty: 'certain',
              calendar: 'gregorian',
              label: String(spec.years[1]),
            },
          },
        }),
  };
}

function mk(
  nodes: readonly NodeSpec[],
  edges: readonly [string, string, string, number?][],
  mode: GraphMode = 'directed',
): Dataset {
  return {
    graphMode: mode,
    nodeTypes: [
      { id: P, label: '人物' },
      { id: O, label: '組織' },
    ],
    nodes: nodes.map(node),
    edges: edges.map(([id, s, t, w]): GraphEdge => ({
      id: toEdgeId(id),
      source: toNodeId(s),
      target: toNodeId(t),
      directed: mode !== 'undirected',
      weight: w ?? 1,
      attrs: makeAttrs([]),
    })),
    schema: [{ key: 'city', label: '都市', appliesTo: 'node', valueType: 'string' }],
    meta: { title: 't' },
  };
}

function group(ds: Dataset, by: GroupBy, run: GroupingRunOptions = RUN) {
  const graph = buildGraph(ds, applyFilters(ds, { ...DEFAULT_FILTER_STATE, showIsolated: true }));
  const byId = new Map(ds.nodes.map((n) => [n.id, n]));
  return groupByPlace(graph, (id) => byId.get(id), by, run);
}

const CITY: GroupBy = { kind: 'attr', attr: 'city' };
const place = (key: string): NodeId => toNodeId('@place:' + JSON.stringify(['a', key]));

// マグリブの見本と同じ形: 同じ町の人物どうしの関係と、町をまたぐ関係。
const maghrib = mk(
  [
    { id: 'a', city: text('Fès'), at: [34.03, -5] },
    { id: 'b', city: text('fes'), at: [34.03, -5] },
    { id: 'c', city: text('Marrākush'), at: [31.63, -8] },
    { id: 'd', city: text('Marrakush'), at: [31.63, -8] },
    { id: 'x' }, // 地点なし
  ],
  [
    ['e1', 'a', 'b'], // 同じ町（Fès）の中
    ['e2', 'a', 'c'],
    ['e3', 'b', 'd'],
    ['e4', 'd', 'a', 2],
    ['e5', 'a', 'x'], // 地点の無いノードへの関係は落ちる
  ],
);

describe('groupByPlace（FR-EX-09、D-73）', () => {
  it('FR-EX-09: 属性の照合キーで同じ地点をまとめ、名前は最も多い表記にする', () => {
    const r = group(maghrib, CITY);
    expect([...r.groups.keys()]).toEqual([place('fes'), place('marrakush')]);
    expect(r.groups.get(place('fes'))?.members).toEqual(['a', 'b']);
    // 同数なら ID の順で先に出た表記（a の「Fès」）。
    expect(r.graph.getNodeAttribute(place('fes'), 'label')).toBe('Fès');
    expect(r.graph.getNodeAttribute(place('fes'), 'type')).toBe(PLACE_NODE_TYPE);
    expect(r.memberOf.get(toNodeId('c'))).toBe(place('marrakush'));
  });

  it('FR-EX-09: 地点の無いノードは除き、理由を返す（黙って落とさない）', () => {
    const r = group(maghrib, CITY);
    expect(r.excluded).toEqual([{ id: 'x', reason: 'missing' }]);
    expect(r.graph.order).toBe(2);
  });

  it('FR-EX-09: 地点の間のエッジは 1 本にまとめ、重みは和、元のエッジ ID を保つ', () => {
    const r = group(maghrib, CITY);
    const f = place('fes');
    const m = place('marrakush');
    const fm = r.graph.directedEdge(f, m);
    const mf = r.graph.directedEdge(m, f);
    expect(fm).toBeDefined();
    expect(mf).toBeDefined();
    if (fm === undefined || mf === undefined) return;
    expect(r.graph.getEdgeAttributes(fm)).toMatchObject({
      weight: 2,
      count: 2,
      edgeIds: ['e2', 'e3'],
    });
    expect(r.graph.getEdgeAttributes(mf)).toMatchObject({ weight: 2, count: 1, edgeIds: ['e4'] });
    // 地点の無い x への e5 は、どのエッジにも入らない。
    const all = r.graph.mapEdges((_k, a) => a.edgeIds).flat();
    expect(all).not.toContain('e5');
  });

  it('FR-EX-09: 同じ地点の中の関係は自己ループ。自己ループを含めない設定なら除く（FR-GR-02）', () => {
    const f = place('fes');
    expect(group(maghrib, CITY).graph.hasDirectedEdge(f, f)).toBe(true);
    const r = group(maghrib, CITY, { ...RUN, selfLoops: false });
    expect(r.graph.hasDirectedEdge(f, f)).toBe(false);
  });

  it('FR-EX-09: 座標でまとめるときは、同じ値の座標だけを同じ地点にする', () => {
    const ds = mk(
      [
        { id: 'a', at: [34.03, -5] },
        { id: 'b', at: [34.03, -5] },
        { id: 'c', at: [34.0301, -5] },
        { id: 'x' },
      ],
      [['e1', 'a', 'c']],
    );
    const r = group(ds, { kind: 'geo' });
    expect(r.groups.size).toBe(2);
    const first = [...r.groups.values()][0];
    expect(first?.members).toEqual(['a', 'b']);
    expect(first?.label).toBe('34.03, -5');
    expect(first?.point).toEqual({ lat: 34.03, lon: -5 });
    expect(r.excluded).toEqual([{ id: 'x', reason: 'missing' }]);
  });

  it('FR-EX-09: 属性でまとめて座標が食い違うときは、最も多い座標を使い、種類の数を返す', () => {
    const ds = mk(
      [
        { id: 'a', city: text('Fès'), at: [34, -5] },
        { id: 'b', city: text('Fès'), at: [34.1, -5] },
        { id: 'c', city: text('Fès'), at: [34.1, -5] },
        { id: 'd', city: text('Tilimsān') },
      ],
      [],
    );
    const r = group(ds, CITY);
    expect(r.groups.get(place('fes'))).toMatchObject({
      point: { lat: 34.1, lon: -5 },
      conflictingPoints: 2,
    });
    // 座標が 1 つも無い地点は null。食い違いもない。
    expect(r.groups.get(place('tilimsan'))).toMatchObject({ point: null, conflictingPoints: 0 });
  });

  it('FR-EX-09: 複数値は照合キーが同じなら 1 つ、違えば multiple として除く', () => {
    const ds = mk(
      [
        { id: 'a', city: text(['Fès', 'fes']) },
        { id: 'b', city: text(['Fès', 'Sabta']) },
        { id: 'c', city: text('  ') },
        { id: 'd', city: { kind: 'missing', reason: 'unrecorded' } },
      ],
      [],
    );
    const r = group(ds, CITY);
    expect([...r.groups.keys()]).toEqual([place('fes')]);
    expect(r.excluded).toEqual([
      { id: 'b', reason: 'multiple' },
      { id: 'c', reason: 'missing' },
      { id: 'd', reason: 'missing' },
    ]);
  });

  it('FR-EX-09: 孤立ノードを表示しない設定なら、まとめた後に孤立した地点を除く（FR-FL-05）', () => {
    const ds = mk(
      [
        { id: 'a', city: text('Fès') },
        { id: 'b', city: text('Sabta') },
        { id: 'c', city: text('Sabta') },
      ],
      [['e1', 'b', 'c']],
    );
    const r = group(ds, CITY, { ...RUN, dropIsolated: true });
    expect([...r.groups.keys()]).toEqual([place('sabta')]);
    expect(r.memberOf.has(toNodeId('a'))).toBe(false);
  });

  it('FR-EX-09: 射影の後にまとめると、町と町の関係になり、根拠の仲介ノードを保つ（D-73 の順序）', () => {
    const ds = mk(
      [
        { id: 'a', city: text('Fès') },
        { id: 'b', city: text('Sabta') },
        { id: 'c', city: text('Sabta') },
        { id: 'o1', type: 'org' },
        { id: 'o2', type: 'org' },
      ],
      [
        ['e1', 'a', 'o1'],
        ['e2', 'b', 'o1'],
        ['e3', 'c', 'o2'],
        ['e4', 'b', 'o2'],
      ],
      'undirected',
    );
    const built = buildGraph(ds, applyFilters(ds, { ...DEFAULT_FILTER_STATE, showIsolated: true }));
    const projected = projectGraph(built, { target: P, via: O, method: 'shared' }).graph;
    const byId = new Map(ds.nodes.map((n) => [n.id, n]));
    const r = groupByPlace(projected, (id) => byId.get(id), CITY, RUN);
    const fs = r.graph.undirectedEdge(place('fes'), place('sabta'));
    const ss = r.graph.undirectedEdge(place('sabta'), place('sabta'));
    expect(fs).toBeDefined();
    expect(ss).toBeDefined();
    if (fs === undefined || ss === undefined) return;
    expect(r.graph.getEdgeAttributes(fs)).toMatchObject({ count: 1, via: ['o1'] });
    expect(r.graph.getEdgeAttributes(ss)).toMatchObject({ count: 1, via: ['o2'] });
  });

  it('FR-EX-09: データの行の順を変えても同じ結果になる（NFR-08）', () => {
    const reversed: Dataset = {
      ...maghrib,
      nodes: [...maghrib.nodes].reverse(),
      edges: [...maghrib.edges].reverse(),
    };
    const a = group(maghrib, CITY).graph.export();
    const b = group(reversed, CITY).graph.export();
    expect(b.nodes).toEqual(a.nodes);
    expect([...b.edges].sort((x, y) => (x.key ?? '').localeCompare(y.key ?? ''))).toEqual(
      [...a.edges].sort((x, y) => (x.key ?? '').localeCompare(y.key ?? '')),
    );
  });

  it('FR-EX-09: まとめたノードの ID は元の ID と区別できる', () => {
    expect(isPlaceNodeId(place('fes'))).toBe(true);
    expect(isPlaceNodeId('a')).toBe(false);
  });
});

describe('placeDataset（FR-EX-09）', () => {
  it('FR-EX-09: 地点のノード（名前・属性・座標）と元のエッジを持つデータを作る', () => {
    const r = group(maghrib, CITY);
    const ds = placeDataset(maghrib, r, CITY, '地点', GEO);
    expect(ds.nodeTypes).toEqual([{ id: PLACE_NODE_TYPE, label: '地点' }]);
    expect(ds.nodes.map((n) => n.id)).toEqual([place('fes'), place('marrakush')]);
    expect(ds.nodes[0]).toMatchObject({
      label: 'Fès',
      attrs: { city: { kind: 'value', value: 'Fès' } },
      geo: { kind: 'point', lat: 34.03, lon: -5 },
    });
    expect(ds.edges).toBe(maghrib.edges);
    expect(ds.schema.filter((d) => d.appliesTo === 'node').map((d) => d.key)).toEqual(['city']);
  });

  it('FR-EX-09: 座標の出どころが属性なら、地点のノードにも同じ属性で座標を入れる（D-46）', () => {
    const r = group(maghrib, CITY);
    const ds = placeDataset(maghrib, r, CITY, '', { kind: 'attrs', lat: 'lat', lon: 'lon' });
    expect(ds.nodes[0]?.attrs).toMatchObject({
      lat: { kind: 'value', value: 34.03 },
      lon: { kind: 'value', value: -5 },
    });
    expect(ds.schema.filter((d) => d.appliesTo === 'node').map((d) => d.key)).toEqual([
      'city',
      'lat',
      'lon',
    ]);
  });
});

describe('placeTimeIndex（FR-EX-09、D-73）', () => {
  it('FR-EX-09: 地点の時期は元のノードの最も早い日〜最も遅い日。エッジの端点は地点に付け替える', () => {
    const ds = mk(
      [
        { id: 'a', city: text('Fès'), years: [1000, 1050] },
        { id: 'b', city: text('Fès'), years: [1020, 1090] },
        { id: 'c', city: text('Sabta') },
      ],
      [['e1', 'a', 'c']],
    );
    const r = group(ds, CITY);
    const index = placeTimeIndex(buildTimeIndex(ds, { kind: 'span' }, undefined), r);
    expect(index.nodes).toEqual([
      {
        id: place('fes'),
        spans: [
          {
            start: gregorianToJdn(1000, 1, 1),
            end: gregorianToJdn(1090, 12, 31),
            startLatest: gregorianToJdn(1000, 12, 31),
          },
        ],
      },
    ]);
    expect(index.edges[0]).toMatchObject({
      id: 'e1',
      source: place('fes'),
      target: place('sabta'),
    });
  });
});

describe('parseGraphOptions の groupBy（FR-EX-09、FR-PJ-01）', () => {
  it('FR-EX-09: 属性と座標の基準を読み、壊れた値は失敗にする', () => {
    expect(parseGraphOptions({ groupBy: { kind: 'attr', attr: 'city' } })).toMatchObject({
      ok: true,
      value: { groupBy: { kind: 'attr', attr: 'city' } },
    });
    expect(parseGraphOptions({ groupBy: { kind: 'geo', extra: 1 } })).toMatchObject({
      ok: true,
      value: { groupBy: { kind: 'geo' } },
    });
    expect(parseGraphOptions({ groupBy: { kind: 'attr', attr: '' } })).toMatchObject({
      ok: false,
      path: 'groupBy.attr',
    });
    expect(parseGraphOptions({ groupBy: { kind: 'town' } })).toMatchObject({
      ok: false,
      path: 'groupBy.kind',
    });
    expect(parseGraphOptions({ groupBy: 'city' })).toMatchObject({ ok: false, path: 'groupBy' });
    // 射影と一緒でも両方を保つ。
    const both = parseGraphOptions({
      groupBy: { kind: 'geo' },
      projection: { target: 'person', via: 'org', method: 'shared' },
    });
    expect(both).toMatchObject({ ok: true, value: { groupBy: { kind: 'geo' }, projection: {} } });
  });
});
