import Graph from 'graphology';
import { describe, expect, it } from 'vitest';
import { buildTimeIndex } from '../core/filter';
import type { RelataGraph } from '../core/graph';
import { toEdgeId, toNodeId, toNodeTypeId, type Dataset, type FuzzyDate } from '../core/model';
import { DEFAULT_MAP_VIEW, type MapPlaybackSettings } from '../core/project';
import {
  advancePlayback,
  DEFAULT_TIME_SETTINGS,
  makeTimeAxis,
  meanYearDays,
  type TimeState,
} from '../core/time';
import {
  constantTripDays,
  degreeRadius,
  MAX_PARTICLES_PER_EDGE,
  indexMapPlayback,
  mapPlaybackFrame,
  sameMapTime,
} from './playback';

/**
 * 既定の再生中の表示（粒子は日付の幅）に、指定した項目だけを上書きする。
 *
 * @param patch - 上書きする項目
 * @returns 再生中の表示の設定
 */
const settings = (patch: Partial<MapPlaybackSettings> = {}): MapPlaybackSettings => ({
  ...DEFAULT_MAP_VIEW.playback,
  ...patch,
});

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
  const frame = (
    to: number,
    from = -Infinity,
    particles = true,
    degree = true,
    tripDays: number | null = null,
  ) =>
    mapPlaybackFrame(
      index,
      { from, to },
      settings({ particles, cumulativeDegree: degree }),
      scale,
      null,
      tripDays,
    );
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
    mapPlaybackFrame(
      index,
      { from, to },
      settings({ particles: false, cumulativeDegree: false }),
      () => 0,
    );
  return { frame };
}

describe('FR-MP-03・FR-TM-03: 地図の時間アニメーション', () => {
  it('開始が確かな期間は、開始日に濃さ 1 で現れ、自分の日付があれば端点の日付より優先する', () => {
    const { frame } = setup();
    expect(frame(79).opacity.get('aggregate')).toBe(0);
    // 開始の日付（80）が 1 点に定まるので、開始日に即 1（省略）。終わり（100）まで徐々には上がらない。
    expect(frame(80).opacity.has('aggregate')).toBe(false);
    expect(frame(90).opacity.has('aggregate')).toBe(false);
    expect(frame(90).particles.get('aggregate')?.[0]).toBe(0.5);
    expect(frame(90).fadedNodes.has(b)).toBe(true);
    expect(frame(100).opacity.has('aggregate')).toBe(false);
    expect(frame(100).particles.get('aggregate')?.[0]).toBe(1);
    expect(frame(110).particles.get('exact')?.[0]).toBe(1);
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
    const frame = mapPlaybackFrame(index, { from: 130, to: 140 }, settings(), (degree) => degree);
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

describe('FR-EX-11: 粒子の速さを一定に', () => {
  it('FR-EX-11: 一定では、日付の幅の始まりに出発し、決めた日数で受け手に着く', () => {
    const { frame } = setup();
    // 「fuzzy」は 80〜100 日の幅。日付の幅なら 90 日で半分だが、一定（10 日）なら 90 日で着く。
    expect(frame(85, -Infinity, true, true, 10).particles.get('aggregate')?.[0]).toBe(0.5);
    expect(frame(90, -Infinity, true, true, 10).particles.get('aggregate')?.[0]).toBe(1);
    expect(frame(91, -Infinity, true, true, 10).particles.has('aggregate')).toBe(false);
    expect(frame(91).particles.get('aggregate')?.[0]).toBeCloseTo(0.55);
    // 1 日だけの「exact」（110 日）は、日付の幅なら当日だけ受け手に出るが、一定なら 10 日かけて動く。
    expect(frame(110, -Infinity, true, true, 10).particles.get('exact')?.[0]).toBe(0);
    expect(frame(115, -Infinity, true, true, 10).particles.get('exact')?.[0]).toBe(0.5);
    expect(frame(120, -Infinity, true, true, 10).particles.get('exact')?.[0]).toBe(1);
    expect(frame(121, -Infinity, true, true, 10).particles.has('exact')).toBe(false);
    expect(frame(115).particles.has('exact')).toBe(false);
  });

  it('FR-EX-11: 一定でも、終わりが欠けた関係・無向の関係・粒子を切った設定には出さない', () => {
    const { frame } = setup();
    expect(frame(185, -Infinity, true, true, 10).particles.has('aggregate')).toBe(false);
    expect(frame(85, -Infinity, true, true, 10).particles.has('projected')).toBe(false);
    expect(frame(85, -Infinity, false, true, 10).particles.size).toBe(0);
  });

  it('FR-EX-11: 日数が壊れた値（0 以下・有限でない）なら、日付の幅に戻す', () => {
    const { frame } = setup();
    for (const days of [0, -5, Number.NaN, Infinity])
      expect(frame(90, -Infinity, true, true, days).particles.get('aggregate')?.[0]).toBe(0.5);
  });

  it('FR-EX-11: 着くまでの日数は、秒数 × 速度 × 区切りの暦の 1 年の日数', () => {
    const constant = settings({ particlePace: 'constant', particleSeconds: 1.5 });
    expect(constantTripDays(settings(), 10, 'gregorian')).toBeNull();
    expect(constantTripDays(constant, 10, 'gregorian')).toBeCloseTo(1.5 * 10 * 365.2425);
    // ヒジュラ暦の年表では、再生の時計と同じ平均の年（約 354.4 日）で換算する。
    expect(constantTripDays(constant, 10, 'hijri')).toBeCloseTo(1.5 * 10 * meanYearDays('hijri'));
  });

  it('FR-EX-11: 一定のときは、速度が変わると止まっている時刻でもコマを作り直す', () => {
    const time = { ...DEFAULT_TIME_SETTINGS, at: 150, speed: 5 } as const;
    expect(sameMapTime(time, { ...time, speed: 25 }, true)).toBe(false);
    expect(sameMapTime(time, { ...time }, true)).toBe(true);
    expect(sameMapTime(time, { ...time, speed: 25 }, false)).toBe(true);
  });

  it('FR-EX-11: 再生の時計で動かすと、速度・コマの速さ・暦によらず決めた秒数で着く（1 コマ以内）', () => {
    for (const calendar of ['gregorian', 'hijri'] as const) {
      const axis = makeTimeAxis(calendar, [{ earliest: 0, latest: 10_000_000 }]);
      if (axis === null) throw new Error('軸を作れない');
      for (const seconds of [0.5, 1.5, 5] as const)
        for (const speed of [1, 10, 100] as const)
          for (const hz of [60, 144, 240]) {
            const days = constantTripDays(
              settings({ particlePace: 'constant', particleSeconds: seconds }),
              speed,
              calendar,
            );
            if (days === null) throw new Error('一定なのに日数が無い');
            // 時刻 0 に出発した粒子が、進み具合 1（= 0 + days 日）に届くまでのコマを数える。
            let state: TimeState = { ...DEFAULT_TIME_SETTINGS, at: 0, speed, playing: true };
            let carry = 0;
            let frames = 0;
            while ((state.at ?? 0) < days) {
              const r = advancePlayback(state, 1000 / hz, axis, carry);
              state = r.state;
              carry = r.carryDays;
              frames++;
            }
            expect(Math.abs(frames / hz - seconds)).toBeLessThanOrEqual(1 / hz + 1e-9);
          }
    }
  });

  /**
   * 送り手 A から受け手 B への 1 本のエッジに、複数の関係（書簡）をまとめたコマを作る。
   *
   * @param spans - 関係ごとの開始日と終了日
   * @returns 時刻・窓の始まり・着くまでの日数からコマを作る関数
   */
  function letters(spans: readonly (readonly [number, number])[]) {
    const ids = spans.map((_, i) => `letter-${String(i)}`);
    const dataset: Dataset = {
      graphMode: 'directed',
      nodes: [
        { id: a, type, label: 'A', attrs: {} },
        { id: b, type, label: 'B', attrs: {} },
      ],
      edges: spans.map(([start, end], i) => ({
        id: toEdgeId(ids[i] ?? ''),
        source: a,
        target: b,
        directed: true,
        attrs: {},
        weight: 1,
        time: { kind: 'span' as const, start: date(start), end: date(end) },
      })),
      nodeTypes: [{ id: type, label: 'Person' }],
      schema: [],
      meta: { title: 'Letters' },
    };
    const graph: RelataGraph = new Graph({ type: 'mixed', multi: true });
    for (const node of dataset.nodes) graph.addNode(node.id, { label: node.label, type });
    graph.addDirectedEdgeWithKey('ab', a, b, {
      edgeIds: ids.map(toEdgeId),
      directed: true,
      weight: ids.length,
      missingWeightCount: 0,
      count: ids.length,
    });
    const dates = buildTimeIndex(dataset, { kind: 'span' }, { kind: 'span' });
    const index = indexMapPlayback(graph, new Set([a, b]), dates, null);
    return (to: number, from: number, tripDays: number | null) =>
      mapPlaybackFrame(index, { from, to }, settings(), () => 0, null, tripDays).particles.get(
        'ab',
      );
  }

  it('FR-EX-11: 同じエッジの関係ごとに粒子を出し、新しく出発した順に並べる（レビュー M-02）', () => {
    // 100 日・120 日・140 日の書簡。一定（50 日）なら 145 日には 3 つとも移動中。
    const frame = letters([
      [100, 100],
      [120, 120],
      [140, 140],
    ]);
    expect(frame(145, -Infinity, 50)).toEqual([0.1, 0.5, 0.9]);
    // 日付の幅に合わせるときも、重なる幅の関係はそれぞれ出す（D-56 の改め）。
    const fuzzy = letters([
      [100, 200],
      [150, 250],
    ]);
    expect(fuzzy(175, -Infinity, null)).toEqual([0.25, 0.75]);
  });

  it(`FR-EX-11: 1 本のエッジの粒子は新しい順に ${String(MAX_PARTICLES_PER_EDGE)} 個まで（レビュー M-02）`, () => {
    const frame = letters(Array.from({ length: 25 }, (_, i) => [100 + i, 100 + i] as const));
    const shown = frame(130, -Infinity, 100);
    expect(shown).toHaveLength(MAX_PARTICLES_PER_EDGE);
    // 最も新しい書簡（124 日）が先頭。
    expect(shown?.[0]).toBeCloseTo(0.06);
  });

  it('FR-EX-11: 移動窓から出て線が消えた関係の粒子は描かない（レビュー M-03）', () => {
    const frame = letters([[100, 100]]);
    // 一定（1,000 日）なら 500 日はまだ移動中。窓の始まりが 100 日の 30 日後を過ぎると線と一緒に消える。
    expect(frame(500, 120, 1000)).toEqual([0.4]);
    expect(frame(500, 130, 1000)).toBeUndefined();
    expect(frame(500, -Infinity, 1000)).toEqual([0.4]);
  });
});
