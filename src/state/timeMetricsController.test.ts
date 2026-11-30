import Graph from 'graphology';
import { describe, expect, it } from 'vitest';
import type { RelataGraph } from '../core/graph';
import type { TimeIndex } from '../core/filter';
import { computeMetrics } from '../core/metrics';
import type { MetricsJob, MetricsResult } from '../core/metrics';
import { toEdgeId, toNodeTypeId } from '../core/model';
import { makeTimeAxis } from '../core/time';
import type { MetricsClient } from '../workers/metrics.client';
import { createStore } from 'zustand/vanilla';
import {
  bindTimeMetricsToData,
  createTimeMetricsController,
  sameTimeMetricsInput,
} from './timeMetricsController';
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
// 【なぜ】本物の client と同じく、`cancel` で保留中の依頼を AbortError で reject する。
function fakeClient(hold = false) {
  const jobs: MetricsJob[] = [];
  const waiting: { resolve: () => void; reject: (e: Error) => void }[] = [];
  let cancelled = 0;
  const client: MetricsClient = {
    run(job) {
      jobs.push(job);
      const result = computeMetrics(job.snapshot, job.request);
      if (!hold) return Promise.resolve(result);
      return new Promise<MetricsResult>((resolve, reject) => {
        waiting.push({
          resolve: () => {
            resolve(result);
          },
          reject,
        });
      });
    },
    cancel() {
      cancelled++;
      for (const w of waiting.splice(0)) w.reject(new DOMException('cancelled', 'AbortError'));
    },
  };
  return {
    client,
    jobs,
    release: () => waiting.shift()?.resolve(),
    cancelled: () => cancelled,
  };
}

// 待っている Promise の続きを進める（マイクロタスクを空にする）。
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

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
    await running;
    expect(controller.getSnapshot().phase).toBe('idle');
  });

  it('FR-MT-07: 計算中にもう一度 run すると、前の計算を止め、最後の入力の結果だけが残る', async () => {
    const fake = fakeClient(true);
    const controller = createTimeMetricsController(fake.client);
    const first = controller.run(inputOf());
    await flush();
    const second = inputOf();
    const again = controller.run(second);
    // 前の計算の依頼は reject される（止めた）。新しい計算を最後まで進める。
    await first;
    for (let i = 0; i < 2; i++) {
      await flush();
      fake.release();
    }
    await again;
    const view = controller.getSnapshot();
    expect(view.phase).toBe('ready');
    if (view.phase === 'ready') expect(view.input).toBe(second);
  });

  it('FR-MT-07: 誰もいない時点は Worker に送らず、空の結果にする', async () => {
    const fake = fakeClient();
    const controller = createTimeMetricsController(fake.client);
    const axis = makeTimeAxis('gregorian', [
      { earliest: -20, latest: -11 },
      { earliest: 0, latest: 9 },
    ]);
    if (axis === null) throw new Error('軸を作れません');
    // a・b・c すべてに 0 以降の日付を付け、最初の時点には誰もいないようにする。
    const dated: TimeIndex = {
      ...index,
      nodes: ['a', 'b', 'c'].map((id) => ({ id, spans: [{ start: 0, end: 100 }] })),
    };
    await controller.run({ ...inputOf(), index: dated, axis });
    expect(fake.jobs).toHaveLength(1);
    const view = controller.getSnapshot();
    expect(view.phase === 'ready' && view.result.points[0]?.result.nodeIds).toEqual([]);
  });

  it('FR-MT-07: データを置き換えると、結果を捨てる（bindTimeMetricsToData）', async () => {
    const fake = fakeClient();
    const controller = createTimeMetricsController(fake.client);
    const data = createStore<{ dataset: object | null }>()(() => ({ dataset: {} }));
    // 【なぜ】dataset の参照だけを見るので、テストでは最小の形のストアで代える。
    bindTimeMetricsToData(
      controller,
      data as unknown as Parameters<typeof bindTimeMetricsToData>[1],
    );
    await controller.run(inputOf());
    expect(controller.getSnapshot().phase).toBe('ready');
    data.setState({ dataset: {} });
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
