import Graph from 'graphology';
import { describe, expect, it } from 'vitest';
import { buildTimeIndex } from '../core/filter';
import type { RelataGraph } from '../core/graph';
import { toEdgeId, toNodeId, toNodeTypeId, type Dataset, type FuzzyDate } from '../core/model';
import { DEFAULT_TIME_SETTINGS, makeTimeAxis } from '../core/time';
import { degreeRadius, indexMapPlayback, mapPlaybackFrame, sameMapTime } from './playback';

const a = toNodeId('a');
const b = toNodeId('b');
const c = toNodeId('c');
const d = toNodeId('not-on-map');
const type = toNodeTypeId('person');

function date(earliest: number, latest = earliest): FuzzyDate {
  return { earliest, latest, calendar: 'gregorian', certainty: 'certain', label: String(earliest) };
}

function setup() {
  const dataset: Dataset = {
    graphMode: 'mixed',
    nodes: [
      {
        id: a,
        type,
        label: 'A',
        attrs: {},
        time: { kind: 'span', start: date(100), end: date(150) },
      },
      {
        id: b,
        type,
        label: 'B',
        attrs: {},
        time: { kind: 'span', start: date(120), end: date(200) },
      },
      { id: c, type, label: 'C', attrs: {} },
      { id: d, type, label: 'D', attrs: {} },
    ],
    edges: [
      {
        id: toEdgeId('fuzzy'),
        source: a,
        target: b,
        directed: true,
        attrs: {},
        weight: 1,
        time: { kind: 'span', start: date(80), end: date(100) },
      },
      {
        id: toEdgeId('open'),
        source: a,
        target: b,
        directed: true,
        attrs: {},
        weight: 1,
        time: { kind: 'span', start: date(180), end: { kind: 'missing', reason: 'unrecorded' } },
      },
      {
        id: toEdgeId('undated'),
        source: a,
        target: c,
        directed: true,
        attrs: {},
        weight: 1,
        time: { kind: 'span', start: date(101), end: date(99) },
      },
      {
        id: toEdgeId('exact'),
        source: c,
        target: a,
        directed: true,
        attrs: {},
        weight: 1,
        time: { kind: 'span', start: date(110) },
      },
    ],
    nodeTypes: [{ id: type, label: 'Person' }],
    schema: [],
    meta: { title: 'Map time' },
  };
  const graph: RelataGraph = new Graph({ type: 'mixed', multi: true });
  for (const node of dataset.nodes) graph.addNode(node.id, { label: node.label, type });
  const link = (id: string, s: string, t: string, origins: string[], directed = true) => {
    const attrs = {
      edgeIds: origins.map(toEdgeId),
      directed,
      weight: 1,
      missingWeightCount: 0,
      count: origins.length,
    };
    if (directed) graph.addDirectedEdgeWithKey(id, s, t, attrs);
    else graph.addUndirectedEdgeWithKey(id, s, t, attrs);
  };
  link('aggregate', a, b, ['fuzzy', 'undated', 'open']);
  link('inferred', a, c, ['undated']);
  link('exact', c, a, ['exact']);
  link('projected', b, c, ['fuzzy', 'exact'], false);
  link('loop', b, b, []);
  link('unplaced', a, d, ['fuzzy']);
  const dates = buildTimeIndex(dataset, { kind: 'span' }, { kind: 'span' });
  const axis = makeTimeAxis('gregorian', [
    { earliest: 90, latest: 119 },
    { earliest: 120, latest: 200 },
  ]);
  const index = indexMapPlayback(graph, new Set([a, b, c]), dates, axis);
  const scale = degreeRadius(index, {
    source: { kind: 'constant' },
    scale: 'linear',
    min: 2,
    max: 14,
  });
  const frame = (to: number, from = -Infinity, particles = true, degree = true) =>
    mapPlaybackFrame(index, { from, to }, { particles, cumulativeDegree: degree }, scale);
  return { frame, index, dates, graph, axis };
}

/**
 * 2 点だけの小さなグラフに、指定した期間のエッジを 1 本ずつ張って、再生のコマを作る。
 *
 * @param specs - エッジの ID と期間
 * @returns コマを作る関数
 */
function miniSetup(
  specs: readonly {
    id: string;
    start: FuzzyDate;
    end: FuzzyDate | { kind: 'missing'; reason: 'unrecorded' };
  }[],
) {
  const dataset: Dataset = {
    graphMode: 'directed',
    nodes: [
      { id: a, type, label: 'A', attrs: {} },
      { id: b, type, label: 'B', attrs: {} },
    ],
    edges: specs.map(({ id, start, end }) => ({
      id: toEdgeId(id),
      source: a,
      target: b,
      directed: true,
      attrs: {},
      weight: 1,
      time: { kind: 'span' as const, start, end },
    })),
    nodeTypes: [{ id: type, label: 'Person' }],
    schema: [],
    meta: { title: 'Mini' },
  };
  const graph: RelataGraph = new Graph({ type: 'mixed', multi: true });
  for (const node of dataset.nodes) graph.addNode(node.id, { label: node.label, type });
  for (const { id } of specs)
    graph.addDirectedEdgeWithKey(id, a, b, {
      edgeIds: [toEdgeId(id)],
      directed: true,
      weight: 1,
      missingWeightCount: 0,
      count: 1,
    });
  const dates = buildTimeIndex(dataset, { kind: 'span' }, { kind: 'span' });
  const index = indexMapPlayback(graph, new Set([a, b]), dates, null);
  const frame = (to: number, from = -Infinity) =>
    mapPlaybackFrame(index, { from, to }, { particles: false, cumulativeDegree: false }, () => 0);
  return { frame };
}

describe('FR-MP-03・FR-TM-03: 地図の時間アニメーション', () => {
  it('開始が確かな期間は、開始日に濃さ 1 で現れ、自分の日付があれば端点の日付より優先する', () => {
    const { frame } = setup();
    expect(frame(79).opacity.get('aggregate')).toBe(0);
    // 開始の日付（80）が 1 点に定まるので、開始日に即 1（省略）。終わり（100）まで徐々には上がらない。
    expect(frame(80).opacity.has('aggregate')).toBe(false);
    expect(frame(90).opacity.has('aggregate')).toBe(false);
    expect(frame(90).particles.get('aggregate')).toBe(0.5);
    expect(frame(90).fadedNodes.has(b)).toBe(true);
    expect(frame(100).opacity.has('aggregate')).toBe(false);
    expect(frame(100).particles.get('aggregate')).toBe(1);
    expect(frame(110).particles.get('exact')).toBe(1);
    expect(frame(111).particles.has('exact')).toBe(false);
    expect(frame(90).particles.has('projected')).toBe(false);
    expect(frame(90).opacity.has('projected')).toBe(false);
    expect(frame(185).particles.has('aggregate')).toBe(false);
    expect(frame(200, 185).opacity.has('aggregate')).toBe(false); // 終わりが欠けている
  });

  it('FR-MP-03: 40 年の確かな期間は、開始日に濃さ 1（終わりまで徐々に濃くならない）', () => {
    const { frame } = miniSetup([{ id: 'long', start: date(1000), end: date(1000 + 40 * 365) }]);
    expect(frame(999).opacity.get('long')).toBe(0);
    expect(frame(1000).opacity.has('long')).toBe(false);
    expect(frame(1000 + 10 * 365).opacity.has('long')).toBe(false);
  });

  it('FR-MP-03: 開始が 10 年幅で終わりが欠損の期間は、開始の幅の間で徐々に濃くなる', () => {
    const width = 10 * 365;
    const { frame } = miniSetup([
      {
        id: 'fuzzy',
        start: date(2000, 2000 + width),
        end: { kind: 'missing', reason: 'unrecorded' },
      },
    ]);
    expect(frame(1999).opacity.get('fuzzy')).toBe(0);
    expect(frame(2000).opacity.get('fuzzy')).toBeCloseTo(1 / (width + 1));
    expect(frame(2000 + width / 2 - 1).opacity.get('fuzzy')).toBeCloseTo(0.5);
    // 幅の終わりで 1。終わりが欠損でも、それ以後は 1 のまま（+∞ まで続く）。
    expect(frame(2000 + width).opacity.has('fuzzy')).toBe(false);
    expect(frame(2000 + 100 * width).opacity.has('fuzzy')).toBe(false);
  });

  it('FR-MP-03: 開始が幅を持ち、終わりも確かな期間は、開始の幅だけで濃くなり、終わりの後で薄まる', () => {
    const { frame } = miniSetup([{ id: 'both', start: date(500, 599), end: date(900) }]);
    expect(frame(549).opacity.get('both')).toBeCloseTo(0.5);
    expect(frame(599).opacity.has('both')).toBe(false);
    expect(frame(800).opacity.has('both')).toBe(false);
    // 終わり（900）を過ぎて窓から出ると、窓幅の 10% で 0 へ向かう。
    expect(frame(1000, 905).opacity.get('both')).toBeCloseTo(1 - 5 / 9.6);
  });

  it('移動窓から出ると薄くなり、年代が不整合・欠損の関係は端点の時刻に従う', () => {
    const { frame } = setup();
    expect(frame(90).opacity.get('inferred')).toBe(0);
    expect(frame(100).opacity.has('inferred')).toBe(false);
    expect(frame(130).particles.has('inferred')).toBe(false);
    expect(frame(150, 103).opacity.get('aggregate')).toBeCloseTo(1 - 3 / 4.8);
    expect(frame(150, 113).opacity.get('projected')).toBeCloseTo(1 - 3 / 3.8);
    expect(frame(150, 114).opacity.get('projected')).toBe(0);
    expect(frame(153, 106).opacity.get('aggregate')).toBe(0);
    expect(frame(200, 155).opacity.get('inferred')).toBe(0);
    expect(frame(200, 155).opacity.has('loop')).toBe(false); // 根拠のない図のエッジ
  });

  it('期間が空のノードも年代なしとして、ノードと日付のない関係を制約しない', () => {
    const { dates, graph, axis } = setup();
    expect(dates.nodes.some(({ id }) => id === c)).toBe(false);
    const index = indexMapPlayback(
      graph,
      new Set([a, b, c]),
      {
        ...dates,
        nodes: [...dates.nodes, { id: c, spans: [] }],
      },
      axis,
    );
    const frame = mapPlaybackFrame(
      index,
      { from: 130, to: 140 },
      { particles: true, cumulativeDegree: true },
      (degree) => degree,
    );
    expect(index.nodes.has(c)).toBe(false);
    expect(frame.fadedNodes.has(c)).toBe(false);
    expect(frame.opacity.has('inferred')).toBe(false);
  });

  it('時刻・再生方式・窓の幅が同じなら速度を変えてもコマは変わらない', () => {
    const time = { ...DEFAULT_TIME_SETTINGS, at: 150, speed: 5 } as const;
    expect(sameMapTime(null, time)).toBe(false);
    expect(sameMapTime(time, { ...time, speed: 25 })).toBe(true);
    expect(sameMapTime(time, { ...time, at: 151 })).toBe(false);
    expect(sameMapTime(time, { ...time, mode: 'window' })).toBe(false);
    expect(sameMapTime(time, { ...time, windowYears: 50 })).toBe(false);
    expect(sameMapTime(time, { ...time, at: null })).toBe(false);
  });

  it('区切りの途中の最初の日に次数が増え、集約は 1 回、自己ループは 2 回、座標なしは数えない', () => {
    const { frame, index } = setup();
    expect(index.maxDegree).toBe(4);
    expect(frame(79).radii.get(a)).toBe(2);
    expect(frame(80).radii.get(a)).toBe(5);
    expect(frame(101).radii.get(a)).toBe(8);
    expect(frame(110).radii.get(a)).toBe(11);
    expect(frame(150).radii.get(b)).toBe(14);
    expect(frame(200, 178).radii.get(a)).toBe(11);
    expect(frame(90, -Infinity, false, false).particles.size).toBe(0);
    expect(frame(90, -Infinity, false, false).radii.size).toBe(0);
    expect(frame(200).radii.has(d)).toBe(false);
  });
});
