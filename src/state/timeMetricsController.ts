/**
 * 時点ごとの指標の計算の寿命（FR-MT-07、設計書 D-57 補足）。
 *
 * 利用者が「計算」を押したときだけ動く。時点ごとの部分グラフをメインのスレッドで作り、指標の Worker に
 * 1 時点ずつ渡して、進み具合を知らせる。結果は保存しない（入力から作り直せる。D-17）。
 *
 * 【なぜ】表の指標（`metricsController`）とは別の Worker の client を使う。同じ client だと、表の指標の
 * 計算が始まるたびに時点ごとの計算を止め（`cancel`）、互いに終わらなくなるため。
 */
import type { RelataGraph } from '../core/graph';
import type { TimeIndex } from '../core/filter';
import { buildTimeSlices } from '../core/metrics';
import type { MetricsResult, NodeMetricId } from '../core/metrics';
import type { DayRange, TimeAxis, TimeSettings } from '../core/time';
import { createMetricsClient, type MetricsClient } from '../workers/metrics.client';

/**
 * 計算の入力。どれかの参照が替わったら、前の結果は今の画面に合わない（古い）。
 *
 * 【なぜ】結果と入力を組で持ち、画面が今の入力と比べて「古い結果」を見分けられるようにする。
 */
export interface TimeMetricsInput {
  /** 表示中のグラフ（絞り込み・射影・まとめの後）。 */
  readonly graph: RelataGraph;
  /** 日付の幅の索引。 */
  readonly index: TimeIndex;
  /** 再生の軸（時点の区切り）。 */
  readonly axis: TimeAxis;
  /** 再生の方式と窓の幅。 */
  readonly settings: Pick<TimeSettings, 'mode' | 'windowYears'>;
  /** 計算する指標。 */
  readonly metric: NodeMetricId;
}

/** 時点 1 つの結果。 */
export interface TimeMetricPoint {
  /** 時点の日の範囲。 */
  readonly bin: DayRange;
  readonly nodeCount: number;
  readonly edgeCount: number;
  /** 値が不安定な時点か（ノードかエッジが少ない）。 */
  readonly unstable: boolean;
  /** その時点の部分グラフの指標（選んだ指標だけ）。ノードの順は `result.nodeIds`。 */
  readonly result: MetricsResult;
}

/** 計算の結果。 */
export interface TimeMetricsResult {
  readonly points: readonly TimeMetricPoint[];
  /** 端点に従って数えた、日付のないエッジの数。 */
  readonly undatedEdges: number;
}

// 【TS】判別共用体。`phase` で、持つ項目（進み具合、結果）が決まる。
/** 計算の状態。 */
export type TimeMetricsView =
  | { readonly phase: 'idle' }
  | {
      readonly phase: 'running';
      readonly input: TimeMetricsInput;
      /** 終えた時点の数。 */
      readonly done: number;
      readonly total: number;
    }
  | {
      readonly phase: 'ready';
      readonly input: TimeMetricsInput;
      readonly result: TimeMetricsResult;
    }
  | { readonly phase: 'error'; readonly input: TimeMetricsInput; readonly error: string };

/** 時点ごとの指標の計算を管理する口。 */
export interface TimeMetricsController {
  readonly getSnapshot: () => TimeMetricsView;
  readonly subscribe: (listener: () => void) => () => void;
  /**
   * 計算を始める。計算中なら、前の計算を止めてから始める。
   *
   * @param input - グラフ、日付の索引、軸、再生の設定、指標
   * @returns 計算が終わる（止められた、失敗したも含む）と解決する Promise
   */
  run(input: TimeMetricsInput): Promise<void>;
  /** 計算を止め、結果を消す。 */
  cancel(): void;
  /** 結果を消す（データを置き換えたときなど）。計算中なら止める。 */
  reset(): void;
}

/**
 * 今の入力と、結果を作った入力が同じかを調べる。
 *
 * @param a - 今の入力
 * @param b - 結果を作った入力
 * @returns すべての項目が同じ参照・値なら true
 */
export function sameTimeMetricsInput(a: TimeMetricsInput, b: TimeMetricsInput): boolean {
  return (
    a.graph === b.graph &&
    a.index === b.index &&
    a.axis === b.axis &&
    a.settings.mode === b.settings.mode &&
    // 【なぜ】累積では窓の幅を使わない。幅を変えても累積の結果は古くならない。
    (a.settings.mode === 'cumulative' || a.settings.windowYears === b.settings.windowYears) &&
    a.metric === b.metric
  );
}

/**
 * 時点ごとの指標の計算を管理するものを作る。
 *
 * @param client - 指標の Worker の client（テストでは偽物）
 * @returns 計算の開始・中止と、状態の購読口
 */
export function createTimeMetricsController(client: MetricsClient): TimeMetricsController {
  // 【なぜ】版番号。止めた後に届いた古い計算の結果を捨てる（Worker が中止を待たずに返すことがあるため）。
  let revision = 0;
  let view: TimeMetricsView = { phase: 'idle' };
  const listeners = new Set<() => void>();
  const publish = (next: TimeMetricsView): void => {
    view = next;
    for (const listener of listeners) listener();
  };
  const stop = (): void => {
    revision++;
    client.cancel();
  };
  return {
    getSnapshot: () => view,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async run(input) {
      if (view.phase === 'running') stop();
      const mine = ++revision;
      const { slices, undatedEdges } = buildTimeSlices({
        graph: input.graph,
        index: input.index,
        bins: input.axis.bins,
        settings: input.settings,
        calendar: input.axis.calendar,
      });
      publish({ phase: 'running', input, done: 0, total: slices.length });
      const points: TimeMetricPoint[] = [];
      try {
        for (const slice of slices) {
          // 1 時点ずつ渡す。進み具合を知らせ、途中で止められるようにする。
          const result = await client.run({
            snapshot: slice.snapshot,
            request: { nodeMetrics: [input.metric], globalMetrics: [] },
          });
          if (mine !== revision) return;
          points.push({
            bin: slice.bin,
            nodeCount: slice.nodeCount,
            edgeCount: slice.edgeCount,
            unstable: slice.unstable,
            result,
          });
          publish({ phase: 'running', input, done: points.length, total: slices.length });
        }
        publish({ phase: 'ready', input, result: { points, undatedEdges } });
      } catch (error) {
        // 止めたとき（AbortError）は、止めた側が状態を決めている。
        if (mine !== revision) return;
        publish({
          phase: 'error',
          input,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
    cancel() {
      stop();
      publish({ phase: 'idle' });
    },
    reset() {
      if (view.phase === 'running') stop();
      if (view.phase !== 'idle') publish({ phase: 'idle' });
    },
  };
}

/** アプリ全体の、時点ごとの指標の計算。表の指標とは別の Worker を使う。 */
export const timeMetricsController: TimeMetricsController =
  createTimeMetricsController(createMetricsClient());
