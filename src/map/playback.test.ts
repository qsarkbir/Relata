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

describe('FR-MP-03・FR-TM-03: 地図の時間アニメーション', () => {
  it('幅のある日付は初日から末日まで現れ、自分の日付があれば端点の日付より優先する', () => {
    const { frame } = setup();
    expect(frame(79).opacity.get('aggregate')).toBe(0);
    expect(frame(80).opacity.get('aggregate')).toBeCloseTo(1 / 21);
    expect(frame(90).opacity.get('aggregate')).toBeCloseTo(11 / 21);
    expect(frame(90).particles.get('aggregate')).toBe(0.5);
    expect(frame(90).fadedNodes.has(b)).toBe(true);
    expect(frame(100).opacity.has('aggregate')).toBe(false);
    expect(frame(100).particles.get('aggregate')).toBe(1);
    expect(frame(110).particles.get('exact')).toBe(1);
    expect(frame(111).particles.has('exact')).toBe(false);
    expect(frame(90).particles.has('projected')).toBe(false);
    expect(frame(90).opacity.get('projected')).toBeCloseTo(11 / 21);
    expect(frame(185).particles.has('aggregate')).toBe(false);
    expect(frame(200, 185).opacity.has('aggregate')).toBe(false); // 終わりが欠けている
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
