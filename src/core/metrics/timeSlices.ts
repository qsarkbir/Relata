/**
 * 時点ごとの指標（FR-MT-07、設計書 D-57 補足）のための、時点ごとの部分グラフを作る。
 *
 * 時点は再生の軸の区切り。各区切りの末日を時刻とし、再生の設定（累積／移動窓）で「時刻の中」にある
 * ノードとエッジだけを残したグラフを作る。判定は再生で薄くする規則（D-38）と同じ関数
 * （`outOfTime`、`fadedGraphEdges`）を使い、画面で濃く見えるものと計算するグラフを一致させる。
 *
 * 【歴史データの事情】「1500 年ごろ」のように開始に幅がある日付は、開始の早い方の日から「あった」と
 * 数える（再生と同じ）。日付の無い関係（人物にだけ生没年があるデータなど）は、両端の人物がその時点に
 * いれば、関係もあったとする。
 *
 * 計算量は O(区切りの数 ×（ノード数 + エッジ数 + 元のエッジ数）)。
 */
import type { GraphSnapshot, RelataGraph } from '../graph';
import { fadedGraphEdges, outOfTime } from '../filter';
import type { GraphEdgeRef, TimeIndex } from '../filter';
import { timeWindowOf } from '../time';
import type { DayRange, TimeSettings } from '../time';
import type { CalendarId } from '../model';

/** ノードがこの数より少ない時点は、値が不安定として印を付ける（D-57 補足 (4)）。 */
export const UNSTABLE_MIN_NODES = 10;
/** エッジがこの数より少ない時点は、値が不安定として印を付ける（D-57 補足 (4)）。 */
export const UNSTABLE_MIN_EDGES = 5;

/** 時点 1 つの部分グラフ。 */
export interface TimeSlice {
  /** 時点（年表の区切り）の日の範囲。時刻はこの `latest`。 */
  readonly bin: DayRange;
  /** その時点にあるノードとエッジだけのグラフ（Worker に送れる形）。 */
  readonly snapshot: GraphSnapshot;
  /** その時点にあるノードの数。 */
  readonly nodeCount: number;
  /** その時点にあるエッジの数。 */
  readonly edgeCount: number;
  /** ノードかエッジが少なく、値が不安定な時点か。 */
  readonly unstable: boolean;
}

/** 時点ごとの部分グラフの一覧と、画面に示す数。 */
export interface TimeSlices {
  readonly slices: readonly TimeSlice[];
  /**
   * 元のエッジがすべて日付を持たない図のエッジの数。これらは端点のノードがいる時点に数える
   * （D-57 補足 (2)）。射影の根拠のエッジだけのものも含む。
   */
  readonly undatedEdges: number;
}

/**
 * 時点ごとの部分グラフを、1 時点ずつ作るための準備。
 *
 * 【なぜ】全時点の部分グラフを先にまとめて作ると、区切りが多い（最大 2,000）・グラフが大きいときに、
 * メインのスレッドが長く止まり、全時点の写しを同時に持ってメモリが膨らむ。1 時点ずつ作って渡し、捨てる。
 */
export interface PreparedTimeSlices {
  /** 時点の数。 */
  readonly count: number;
  /** 端点に従って数える、日付のないエッジの数。 */
  readonly undatedEdges: number;
  /**
   * i 番目の時点の部分グラフを作る。計算量は O(ノード数 + エッジ数 + 元のエッジ数)。
   *
   * @param i - 時点の番号（0 から）
   * @returns 部分グラフ
   * @throws 範囲外の番号のとき
   */
  slice(i: number): TimeSlice;
}

/** `buildTimeSlices` の入力。 */
export interface TimeSlicesInput {
  /** 表示中のグラフ（絞り込み・射影・まとめの後）。 */
  readonly graph: RelataGraph;
  /** 日付の幅の索引（`buildTimeIndex`）。 */
  readonly index: TimeIndex;
  /** 時点の区切り（再生の軸の区切り。古い順）。 */
  readonly bins: readonly DayRange[];
  // 【TS】`Pick<T, 'a' | 'b'>` は T から項目 a と b だけを取り出した型。時刻（at）や速度は要らない。
  /** 再生の方式と窓の幅。 */
  readonly settings: Pick<TimeSettings, 'mode' | 'windowYears'>;
  /** 窓の幅を日数にする暦（軸の暦）。 */
  readonly calendar: CalendarId;
}

/**
 * 時点ごとの部分グラフを 1 時点ずつ作る準備をする。
 *
 * 手順:
 * 1. グラフを 1 度だけ書き出し（`graph.export()`）、図のエッジの参照（元のエッジの ID つき）を作る。
 * 2. 時点ごとに（`slice(i)`）、区切りの末日を時刻として見せる範囲（`timeWindowOf`）を求め、`outOfTime` で
 *    外のノードと元のエッジを、`fadedGraphEdges` で薄くする図のエッジを求める。
 * 3. 薄くしないエッジを残し、ノードは「外でない」ものと、残したエッジの端点を残す。
 *    【なぜ】日付のある関係が時刻の中にあるなら、その端点の人物も、その時点にいたと考える
 *    （人物の生没年が欠けている・幅があるときに、関係だけが残ってグラフが壊れるのを防ぐ）。
 *
 * 計算量は準備が O(ノード数 + エッジ数 + 元のエッジ数)、各時点も同じ。
 *
 * @param input - グラフ、日付の索引、区切り、再生の設定、暦
 * @returns 時点の数、日付のないエッジの数、時点を作る関数
 * @example
 * const prepared = prepareTimeSlices({ graph, index, bins: axis.bins, settings: { mode: 'cumulative', windowYears: 10 }, calendar: 'gregorian' });
 * const first = prepared.slice(0);
 * const result = computeMetrics(first.snapshot, { nodeMetrics: ['betweenness'] });
 */
export function prepareTimeSlices(input: TimeSlicesInput): PreparedTimeSlices {
  const { graph, index } = input;
  const exported = graph.export();
  const refs: GraphEdgeRef[] = graph.mapEdges((key, attrs, source, target) => ({
    key,
    source,
    target,
    edgeIds: attrs.edgeIds,
  }));
  let undatedEdges = 0;
  for (const ref of refs)
    if (ref.edgeIds.length > 0 && ref.edgeIds.every((id) => !index.datedEdges.has(id)))
      undatedEdges++;
  return {
    count: input.bins.length,
    undatedEdges,
    slice(i) {
      const bin = input.bins[i];
      if (bin === undefined) throw new RangeError(`時点の番号が範囲外です: ${String(i)}`);
      const window = timeWindowOf(
        { at: bin.latest, mode: input.settings.mode, windowYears: input.settings.windowYears },
        input.calendar,
      );
      const out = outOfTime(index, window);
      const faded = fadedGraphEdges(index, out, refs);
      // 【TS】`filter` の戻り値は元と同じ要素の型の配列。書き出しの形（SerializedEdge）をそのまま保つ。
      const edges = exported.edges.filter((e) => e.key === undefined || !faded.has(e.key));
      const present = new Set<string>();
      for (const n of exported.nodes) if (!out.nodes.has(n.key)) present.add(n.key);
      for (const e of edges) {
        present.add(e.source);
        present.add(e.target);
      }
      const nodes = exported.nodes.filter((n) => present.has(n.key));
      return {
        bin: { earliest: bin.earliest, latest: bin.latest },
        // 【なぜ】options と attributes は元のまま（有向・無向・多重の種類を保つ。fromSnapshot が使う）。
        snapshot: { ...exported, nodes, edges },
        nodeCount: nodes.length,
        edgeCount: edges.length,
        unstable: nodes.length < UNSTABLE_MIN_NODES || edges.length < UNSTABLE_MIN_EDGES,
      };
    },
  };
}

/**
 * 時点ごとの部分グラフを、全時点まとめて作る（テストと小さなデータ用。画面は `prepareTimeSlices` を使う）。
 *
 * @param input - グラフ、日付の索引、区切り、再生の設定、暦
 * @returns 時点ごとの部分グラフと、日付のないエッジの数
 */
export function buildTimeSlices(input: TimeSlicesInput): TimeSlices {
  const prepared = prepareTimeSlices(input);
  return {
    slices: Array.from({ length: prepared.count }, (_, i) => prepared.slice(i)),
    undatedEdges: prepared.undatedEdges,
  };
}
