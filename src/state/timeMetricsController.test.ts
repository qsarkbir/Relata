import Graph from 'graphology';
import { describe, expect, it } from 'vitest';
import type { RelataGraph } from '../core/graph';
import type { TimeIndex } from '../core/filter';
import { computeMetrics } from '../core/metrics';
import type { MetricsJob, MetricsResult } from '../core/metrics';
import { toEdgeId, toNodeTypeId } from '../core/model';
import { makeTimeAxis } from '../core/time';
import type { MetricsClient } from '../workers/metrics.client';
import { createTimeMetricsController, sameTimeMetricsInput } from './timeMetricsController';
import type { TimeMetricsInput } from './timeMetricsController';

function graphOf(): RelataGraph {
  const g: RelataGraph = new Graph({ type: 'undirected', multi: false, allowSelfLoops: true });
  for (const n of ['a', 'b', 'c']) g.addNode(n, { label: n, type: toNodeTypeId('p') });
  for (const [k, s, t] of [
    ['ab', 'a', 'b'],
    ['bc', 'b', 'c'],
  ] as const)
    g.addEdgeWithKey(k, s, t, {
      weight: 1,
      count: 1,
      edgeIds: [toEdgeId(k)],
      directed: false,
      missingWeightCount: 0,
    });
  return g;
}

// c は 15 から（日付の無いノードはどの時点にもいるので、c にだけ日付を付ける）。
const index: TimeIndex = {
  nodes: [{ id: 'c', spans: [{ start: 15, end: 100 }] }],
  edges: [
    { id: 'ab', source: 'a', target: 'b', spans: [{ start: 1, end: 1 }] },
    { id: 'bc', source: 'b', target: 'c', spans: [{ start: 15, end: 15 }] },
  ],
  datedEdges: new Set(['ab', 'bc']),
};

function inputOf(graph: RelataGraph = graphOf()): TimeMetricsInput {
  const axis = makeTimeAxis('gregorian', [
    { earliest: 0, latest: 9 },
    { earliest: 10, latest: 19 },
  ]);
  if (axis === null) throw new Error('軸を作れません');
  return {
    graph,
    index,
    axis,
    settings: { mode: 'cumulative', windowYears: 10 },
    metric: 'degree',
  };
}

// その場で計算する偽の client。`hold` が true なら、解決を手で進める。
function fakeClient(hold = false) {
  const jobs: MetricsJob[] = [];
  const waiting: (() => void)[] = [];
  let cancelled = 0;
  const client: MetricsClient = {
    run(job) {
      jobs.push(job);
      const result = computeMetrics(job.snapshot, job.request);
      if (!hold) return Promise.resolve(result);
      return new Promise<MetricsResult>((resolve) => {
        waiting.push(() => {
          resolve(result);
        });
      });
    },
    cancel() {
      cancelled++;
    },
  };
  return {
    client,
    jobs,
    release: () => waiting.shift()?.(),
    cancelled: () => cancelled,
  };
}

describe('FR-MT-07: 時点ごとの指標の計算', () => {
  it('FR-MT-07: 時点ごとに 1 回ずつ Worker に頼み、進み具合を知らせ、最後に結果をまとめる', async () => {
    const fake = fakeClient();
    const controller = createTimeMetricsController(fake.client);
    const phases: string[] = [];
    controller.subscribe(() => {
      const v = controller.getSnapshot();
      phases.push(v.phase === 'running' ? `running ${String(v.done)}/${String(v.total)}` : v.phase);
    });
    await controller.run(inputOf());
    expect(phases).toEqual(['running 0/2', 'running 1/2', 'running 2/2', 'ready']);
    // 要求は選んだ指標だけ（全体の指標は計算しない）。
    expect(fake.jobs.map((j) => j.request)).toEqual([
      { nodeMetrics: ['degree'], globalMetrics: [] },
      { nodeMetrics: ['degree'], globalMetrics: [] },
    ]);
    const view = controller.getSnapshot();
    if (view.phase !== 'ready') throw new Error('結果がありません');
    // 最初の時点は a-b だけ（c はいない）。
    expect(view.result.points.map((p) => p.result.nodeIds.slice().sort())).toEqual([
      ['a', 'b'],
      ['a', 'b', 'c'],
    ]);
    expect(view.result.points.map((p) => p.unstable)).toEqual([true, true]);
  });

  it('FR-MT-07: 中止すると Worker を止め、古い計算の結果は捨てる', async () => {
    const fake = fakeClient(true);
    const controller = createTimeMetricsController(fake.client);
    const running = controller.run(inputOf());
    expect(controller.getSnapshot().phase).toBe('running');
    controller.cancel();
    expect(fake.cancelled()).toBe(1);
    fake.release();
    await running;
    expect(controller.getSnapshot().phase).toBe('idle');
  });

  it('FR-MT-07: 入力の参照・再生の方式・指標が替わると、前の結果は古いと分かる', () => {
    const a = inputOf();
    expect(sameTimeMetricsInput(a, { ...a })).toBe(true);
    expect(sameTimeMetricsInput(a, { ...a, graph: graphOf() })).toBe(false);
    expect(sameTimeMetricsInput(a, { ...a, metric: 'betweenness' })).toBe(false);
    expect(sameTimeMetricsInput(a, { ...a, settings: { mode: 'window', windowYears: 10 } })).toBe(
      false,
    );
    // 累積では窓の幅を使わないので、幅だけの変化では古くならない。
    expect(
      sameTimeMetricsInput(a, { ...a, settings: { mode: 'cumulative', windowYears: 50 } }),
    ).toBe(true);
  });
});
