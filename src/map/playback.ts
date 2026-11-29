/** 地図の再生の表示を共有のユリウス通日から決める（D-38、D-56）。 */
import { makeScale } from '../core/encode';
import type { NodeSizeEncoding } from '../core/encode';
import type { TimeIndex, TimeSpan } from '../core/filter';
import type { RelataGraph } from '../core/graph';
import { toNodeId, type CalendarId, type NodeId } from '../core/model';
import type { MapPlaybackSettings } from '../core/project';
import type { TimeAxis, TimeSettings, TimeWindow } from '../core/time';

type LocatedNodes = Pick<ReadonlySet<NodeId>, 'has'>;

/** 画面から受け取る再生の元データと表示設定。時計は持たない。 */
export interface MapPlaybackOptions {
  readonly dates: TimeIndex;
  readonly axis: TimeAxis | null;
  readonly calendar: CalendarId;
  readonly settings: MapPlaybackSettings;
  readonly nodeSize: NodeSizeEncoding;
}

interface DegreeBin {
  readonly start: number;
  readonly prior: number;
  readonly arrivals: number[];
}
interface TimedMapEdge {
  readonly id: string;
  readonly spans: readonly TimeSpan[];
  /** 日付のない関係だけが、図に描く端点の時期に従う。 */
  readonly endpoints?: readonly [NodeId, NodeId];
  readonly directed: boolean;
}

/** 位置・フィルタ・年代の出どころが変わったときにだけ作る索引。 */
export interface MapTimeIndex {
  readonly nodes: ReadonlyMap<NodeId, readonly TimeSpan[]>;
  readonly edges: readonly TimedMapEdge[];
  readonly degrees: ReadonlyMap<NodeId, readonly DegreeBin[]>;
  readonly maxDegree: number;
}

/** 1 コマの表示。濃さ・大きさ・粒子の進行だけを変え、シーンの経路は再利用する。 */
export interface MapPlaybackFrame {
  /** 省略したエッジの濃さは 1。 */
  readonly opacity: ReadonlyMap<string, number>;
  readonly fadedNodes: ReadonlySet<NodeId>;
  /** 省略時は通常の見た目の大きさ。 */
  readonly radii: ReadonlyMap<NodeId, number>;
  readonly particles: ReadonlyMap<string, number>;
}

/** 選択の詳細が読む、その時点の地図の濃さ。 */
export type MapPlaybackVisibility = Pick<MapPlaybackFrame, 'opacity' | 'fadedNodes'>;

function upperBound<T>(items: readonly T[], at: number, value: (item: T) => number): number {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const item = items[mid];
    if (item !== undefined && value(item) <= at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const earliest = (spans: readonly TimeSpan[]): number =>
  spans.reduce((lo, span) => Math.min(lo, span.start), Infinity);

/**
 * 地図の描画対象を時刻の索引と対応づけ、累積次数を年表の区切りごとに準備する。
 *
 * 同じ区切りの中でも実際の初日で増えるよう、区切りの開始前の件数と、そこで初めて現れる関係の日を持つ。
 * 領域は O(V + E + S)。空の区切りは作らず、期限のない関係は -∞ に置く。
 *
 * @param graph - 絞り込み・集約・射影後のグラフ
 * @param located - 座標のあるノード
 * @param time - グラフと共通の日付の索引
 * @param axis - 年表と共通の軸
 * @returns 通日から地図の見た目を引く索引
 */
export function indexMapPlayback(
  graph: RelataGraph,
  located: LocatedNodes,
  time: TimeIndex,
  axis: TimeAxis | null,
): MapTimeIndex {
  const nodes = new Map<NodeId, readonly TimeSpan[]>();
  for (const { id, spans } of time.nodes) {
    const node = toNodeId(id);
    if (spans.length > 0 && located.has(node)) nodes.set(node, spans);
  }
  const spansByEdge = new Map(time.edges.map(({ id, spans }) => [id, spans]));
  const arrivals = new Map<NodeId, number[]>();
  const edges: TimedMapEdge[] = [];
  const first = (node: NodeId): number => {
    const start = earliest(nodes.get(node) ?? []);
    return start === Infinity ? -Infinity : start;
  };
  for (const id of graph.nodes().map(toNodeId)) if (located.has(id)) arrivals.set(id, []);
  graph.forEachEdge((id, attrs, sourceId, targetId) => {
    const source = toNodeId(sourceId);
    const target = toNodeId(targetId);
    const a = arrivals.get(source);
    const b = arrivals.get(target);
    if (a === undefined || b === undefined) return;
    const spans = attrs.edgeIds.flatMap((edgeId) => spansByEdge.get(edgeId) ?? []);
    const endpoints = attrs.edgeIds.length > 0 && spans.length === 0;
    // 日付なしの関係は、両端が現れたときから数える。年代なしの端点は制約しない。
    const arrival =
      spans.length > 0
        ? earliest(spans)
        : endpoints
          ? Math.max(first(source), first(target))
          : -Infinity;
    a.push(arrival);
    b.push(arrival); // 自己ループは同じ配列に 2 回（入次数・出次数の和）。
    edges.push({
      id,
      spans,
      directed: attrs.directed,
      ...(endpoints ? { endpoints: [source, target] } : {}),
    });
  });

  const bins = axis?.bins ?? [];
  const degrees = new Map<NodeId, readonly DegreeBin[]>();
  let maxDegree = 0;
  for (const [id, events] of arrivals) {
    maxDegree = Math.max(maxDegree, events.length);
    events.sort((a, b) => a - b);
    const groups: DegreeBin[] = [];
    for (const [prior, day] of events.entries()) {
      const bin = bins[upperBound(bins, day, (item) => item.earliest) - 1];
      const start = bin?.earliest ?? -Infinity;
      const last = groups.at(-1);
      if (last?.start === start) last.arrivals.push(day);
      else groups.push({ start, prior, arrivals: [day] });
    }
    degrees.set(id, groups);
  }
  return { nodes, edges, degrees, maxDegree };
}

/**
 * 同じ時刻のコマか。速度は時計が次の時刻を求めるときだけ使う。
 * @param previous - 前に描いた時間の状態
 * @param next - 新しい時間の状態
 * @returns 時刻・方式・窓の幅が同じとき true
 */
export function sameMapTime(previous: TimeSettings | null, next: TimeSettings): boolean {
  return (
    previous?.at === next.at &&
    previous.mode === next.mode &&
    previous.windowYears === next.windowYears
  );
}

/** 地図の移動窓からの退出を滑らかにする日数は、窓幅の 10%、最大 30 日。 */
const EXIT_FRACTION = 0.1;
const MAX_EXIT_DAYS = 30;

function spanOpacity(span: TimeSpan, window: TimeWindow, exitDays: number): number {
  if (window.to < span.start) return 0;
  if (window.from > span.end) return Math.max(0, 1 - (window.from - span.end) / exitDays);
  if (span.start === span.end || !Number.isFinite(span.end)) return 1;
  return Math.min(1, (window.to - span.start + 1) / (span.end - span.start + 1));
}

/**
 * ノードの累積次数を半径に換算する。全期間を通した最大を目盛りの上端とする。
 *
 * @param index - 年代と次数の索引
 * @param setting - 通常の大きさの目盛りと px の範囲
 * @returns 次数から半径を引く関数
 */
export function degreeRadius(
  index: MapTimeIndex,
  setting: NodeSizeEncoding,
): (degree: number) => number {
  return makeScale([index.maxDegree], setting.scale, setting).apply;
}

/**
 * 共有の時刻を地図の当日の表示に変える。元のエッジが複数あれば最も濃い 1 件の表示を使う。
 *
 * @param index - 地図の時刻の索引
 * @param window - 時刻と、移動窓の始まり
 * @param settings - 粒子と累積次数を使うか
 * @param radius - 全期間に固定した次数の目盛り
 * @param previous - 前のコマ。変わらなかった属性を使い回すために使う
 * @returns 色・半径・粒子に渡す当日の値
 */
export function mapPlaybackFrame(
  index: MapTimeIndex,
  window: TimeWindow,
  settings: MapPlaybackSettings,
  radius: (degree: number) => number,
  previous?: MapPlaybackFrame | null,
): MapPlaybackFrame {
  const opacity = new Map<string, number>();
  const fadedNodes = new Set<NodeId>();
  const radii = new Map<NodeId, number>();
  const particles = new Map<string, number>();
  const exitDays = Math.min(
    MAX_EXIT_DAYS,
    Math.max(1, (window.to - window.from + 1) * EXIT_FRACTION),
  );
  for (const [id, spans] of index.nodes)
    if (!spans.some(({ start, end }) => start <= window.to && end >= window.from))
      fadedNodes.add(id);
  for (const edge of index.edges) {
    if (edge.spans.length === 0) {
      if (edge.endpoints?.some((id) => fadedNodes.has(id)) === true) opacity.set(edge.id, 0);
      continue;
    }
    let level = 0;
    let activeTrip: TimeSpan | undefined;
    for (const span of edge.spans) {
      level = Math.max(level, spanOpacity(span, window, exitDays));
      if (
        settings.particles &&
        edge.directed &&
        Number.isFinite(span.end) &&
        span.start <= window.to &&
        span.end >= window.to &&
        (activeTrip === undefined ||
          span.start > activeTrip.start ||
          (span.start === activeTrip.start && span.end < activeTrip.end))
      )
        activeTrip = span;
    }
    if (level < 1) opacity.set(edge.id, level);
    if (activeTrip !== undefined)
      particles.set(
        edge.id,
        activeTrip.start === activeTrip.end
          ? 1
          : (window.to - activeTrip.start) / (activeTrip.end - activeTrip.start),
      );
  }
  if (settings.cumulativeDegree)
    for (const [id, groups] of index.degrees) {
      const bin = groups[upperBound(groups, window.to, (item) => item.start) - 1];
      const degree =
        bin === undefined ? 0 : bin.prior + upperBound(bin.arrivals, window.to, (day) => day);
      radii.set(id, radius(degree));
    }
  return {
    opacity: reuseMap(previous?.opacity, opacity),
    fadedNodes: reuseSet(previous?.fadedNodes, fadedNodes),
    radii: reuseMap(previous?.radii, radii),
    particles,
  };
}

// 変わらない属性には同じ参照を返し、WebGL のバッファを更新しない。
function reuseMap<K>(previous: ReadonlyMap<K, number> | undefined, next: ReadonlyMap<K, number>) {
  if (previous?.size !== next.size) return next;
  for (const [id, value] of next) if (previous.get(id) !== value) return next;
  return previous;
}

function reuseSet<K>(previous: ReadonlySet<K> | undefined, next: ReadonlySet<K>) {
  if (previous?.size !== next.size) return next;
  for (const id of next) if (!previous.has(id)) return next;
  return previous;
}
