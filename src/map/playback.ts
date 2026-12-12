/** 地図の再生の表示を共有のユリウス通日から決める（D-38、D-56）。 */
import { makeScale } from '../core/encode';
import type { NodeSizeEncoding } from '../core/encode';
import type { TimeIndex, TimeSpan } from '../core/filter';
import type { RelataGraph } from '../core/graph';
import { toNodeId, type NodeId } from '../core/model';
import type { MapPlaybackSettings } from '../core/project';
import { meanYearDays } from '../core/time';
import type { DisplayCalendarId, TimeAxis, TimeSettings, TimeWindow } from '../core/time';

// 【TS】`Pick<ReadonlySet<NodeId>, 'has'>` は「`has` だけを持つ Set」の型。この索引は「座標があるか」を
//       `has` で尋ねるだけなので、Set でも Map のキー検査でも渡せるように、要求を最小にしている。
type LocatedNodes = Pick<ReadonlySet<NodeId>, 'has'>;

/**
 * 画面から受け取る再生の元データと表示設定。時計は持たない（再生のループは ui に 1 つだけ。D-17）。
 */
export interface MapPlaybackOptions {
  /** ノードとエッジの日付の幅の索引（グラフ図と共通。開始の幅 `startLatest` を含む）。 */
  readonly dates: TimeIndex;
  /** 年表の区切り。累積次数を区切りごとにまとめるのに使う。年表が無ければ null。 */
  readonly axis: TimeAxis | null;
  /** 年表の区切りを数える暦。移動窓を通日に直すときに使う。 */
  readonly calendar: DisplayCalendarId;
  /** 粒子と累積次数を使うか。 */
  readonly settings: MapPlaybackSettings;
  /** ノードの大きさの割り当て。累積次数を半径にする目盛りに使う。 */
  readonly nodeSize: NodeSizeEncoding;
}

/** 年表の 1 区切りの中で、あるノードに初めて現れる関係の日。累積次数を引くための索引。 */
interface DegreeBin {
  /** 区切りの開始日（通日）。年表が無い・区切りの外なら -∞。 */
  readonly start: number;
  /** この区切りより前に現れた関係の数。 */
  readonly prior: number;
  /** この区切りで現れる関係の日（昇順）。 */
  readonly arrivals: number[];
}
/** 地図に載りうるエッジ 1 本の日付の幅。 */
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
  /** 移動窓の外で薄く描くノード。 */
  readonly fadedNodes: ReadonlySet<NodeId>;
  /** 累積次数から決めた当日の半径（px）。省略時は通常の見た目の大きさ。 */
  readonly radii: ReadonlyMap<NodeId, number>;
  /**
   * 粒子を描く有向エッジと、その経路上の進み具合（0〜1）の並び。キーはグラフのエッジのキー。
   * 元の関係（日付の幅）ごとに 1 つの粒子で、新しく出発した順に最大 {@link MAX_PARTICLES_PER_EDGE} 個。
   * 終わりのある関係で、移動の途中にあり、移動窓から消えていないものだけが入る。
   */
  // 【TS】`readonly number[]` は書き換えられない配列。受け取った側が並びを変えないことを型で約束する。
  readonly particles: ReadonlyMap<string, readonly number[]>;
}

/** 選択の詳細が読む、その時点の地図の濃さ。 */
// 【TS】`Pick<型, 'a' | 'b'>` は、型から指定した項目だけを取り出した型。コマ全体ではなく、
//       濃さに関わる 2 項目だけを購読側に見せる。
export type MapPlaybackVisibility = Pick<MapPlaybackFrame, 'opacity' | 'fadedNodes'>;

/**
 * 昇順の配列で、値が `at` 以下の要素の個数（= `at` より大きい最初の要素の位置）を二分探索で求める。
 *
 * 計算量は O(log n)。累積次数の「その日までに現れた関係の数」を、毎コマ数え直さずに引くために使う。
 *
 * @param items - `value` で昇順に並んだ配列
 * @param at - 比べる値
 * @param value - 要素から比べる値を取り出す関数
 * @returns `value(item) <= at` を満たす要素の個数
 */
// 【TS】`<T>` はジェネリクス。区切りの配列（`DegreeBin`）にも日の配列（`number`）にも同じ関数を使えるよう、
//       要素の型 T を呼び出しごとに決める。`value` で比べる値の取り出し方を渡す。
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

// 期間の中で最も早い開始日。累積次数の「関係が現れる日」に使う。
const earliest = (spans: readonly TimeSpan[]): number =>
  spans.reduce((lo, span) => Math.min(lo, span.start), Infinity);

/**
 * 地図の描画対象を時刻の索引と対応づけ、累積次数を年表の区切りごとに準備する。
 *
 * 同じ区切りの中でも実際の初日で増えるよう、区切りの開始前の件数と、そこで初めて現れる関係の日を持つ。
 * 領域は O(V + E + S)。空の区切りは作らず、期限のない関係は -∞ に置く。
 * 計算量は O(E log E)（各ノードの関係の現れる日の整列が支配的。区切りの探索は二分探索で O(log B)）。
 * V はノード数、E はエッジ数、S は日付の幅の数、B は年表の区切りの数。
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
  // 【なぜ】日付なしの関係は、図に描く両端のうち遅く現れる側から数える（端点が現れる前に線だけ出さない）。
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
 * 同じ時刻のコマか。速度は、ふだんは時計が次の時刻を求めるときだけ使う。
 *
 * 粒子の進み方が「一定」（FR-EX-11）のときは、粒子が着くまでのデータの日数が速度で決まるので、
 * 速度が変われば止まっている時刻でも粒子の位置が変わる。そのときだけ速度も比べる。
 *
 * @param previous - 前に描いた時間の状態
 * @param next - 新しい時間の状態
 * @param speedMatters - 速度で絵が変わるか（粒子の進み方が「一定」のとき true）
 * @returns 時刻・方式・窓の幅（と、必要なら速度）が同じとき true
 */
export function sameMapTime(
  previous: TimeSettings | null,
  next: TimeSettings,
  speedMatters = false,
): boolean {
  return (
    previous?.at === next.at &&
    previous.mode === next.mode &&
    previous.windowYears === next.windowYears &&
    (!speedMatters || previous.speed === next.speed)
  );
}

/**
 * 粒子の進み方が「一定」のときに、粒子が送り手から受け手へ着くまでのデータの日数を求める（FR-EX-11、D-76）。
 *
 * 再生の実時間の秒数 × 速度（年/秒）× 1 年の平均の日数。再生中の画面と、止めて書き出す PNG・SVG は、
 * どちらもこの日数で進み具合を出すので、同じ時刻なら同じ位置に描かれる（D-76 の「書き出しは再生の速さから
 * データの時間に直して同じ位置に描く」）。
 *
 * 【歴史の事情】1 年の日数は、年表の区切りを数える暦の平均で換算する（ヒジュラ暦の 1 年は約 354 日）。
 * 再生の時計（`tickTime`）と同じ換算にするため。そうしないと、ヒジュラ暦の年表で粒子が決めた秒数で着かない。
 *
 * @param settings - 地図の再生中の表示の設定
 * @param speed - 再生の速度（年/秒）
 * @param calendar - 年表の区切りを数える暦
 * @returns 日数。進み方が「日付の幅」なら null
 * @example
 * // 1.5 秒・10 年/秒・西暦なら、約 5,478 日（15 年）で着く
 * constantTripDays({ ...settings, particlePace: 'constant', particleSeconds: 1.5 }, 10, 'gregorian');
 */
export function constantTripDays(
  settings: MapPlaybackSettings,
  speed: number,
  calendar: DisplayCalendarId,
): number | null {
  if (settings.particlePace === 'span') return null;
  return settings.particleSeconds * speed * meanYearDays(calendar);
}

/**
 * 1 本のエッジに同時に描く粒子の上限（PR #82 のレビュー M-02。利用者の決定）。
 *
 * 【なぜ】地点でまとめた（T4-09）エッジや、書簡の多い組では、1 本に何百もの関係が重なりうる。
 * すべて描くと粒子が線のように連なって読めず、描く数も増える（NFR-05）。新しく出発した順に残す。
 */
export const MAX_PARTICLES_PER_EDGE = 10;

/** 地図の移動窓からの退出を滑らかにする日数は、窓幅の 10%、最大 30 日。 */
const EXIT_FRACTION = 0.1;
const MAX_EXIT_DAYS = 30;

/**
 * 日付の幅 1 つの、移動窓に対する濃さ（0〜1）。
 *
 * 【歴史的事情】史料の年代は「1500 年ごろ」「15 世紀」のように 1 点に定まらないことが多い。始まりが曖昧な
 * 関係を、始まりの幅の最も早い日に唐突に最大の濃さで出すと「その日に始まった」と読まれてしまう。そこで、
 * **開始の幅（開始の earliest〜latest）の間だけ** 0 から 1 へ徐々に濃くして、不確かさを見た目で示す（R-34）。
 * 開始が 1 日に定まる（確かな）関係は、開始日に濃さ 1。終わりの日付は、濃さの上昇には使わない。
 * 40 年続いた確かな関係を 40 年かけて濃くすると、ほとんど見えなくなってしまうため。終わりは、
 * 移動窓から出たあとの薄まり（`exitDays`）にだけ使う。
 *
 * @param span - 日付の幅（`startLatest` が開始の幅の終わり）
 * @param window - 見せる日の範囲
 * @param exitDays - 窓から出たあとに 0 まで薄める日数
 * @returns 濃さ
 */
function spanOpacity(span: TimeSpan, window: TimeWindow, exitDays: number): number {
  if (window.to < span.start) return 0;
  if (window.from > span.end) return Math.max(0, 1 - (window.from - span.end) / exitDays);
  // 開始の幅の終わり。省略（確かな開始）なら幅 0。終わりを越えない（不整合な入力でも 1 を超えない）。
  const rampEnd = Math.min(span.startLatest ?? span.start, span.end);
  if (rampEnd <= span.start) return 1;
  return Math.min(1, (window.to - span.start + 1) / (rampEnd - span.start + 1));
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
 * 計算量は O(V + S + P log P + V log E)。V は地図のノード数、S は日付の幅の数（エッジ側を含む）、
 * P は移動中の粒子の数（エッジごとに出発の順に並べる）。
 * ノードの退出判定とエッジの濃さは幅を 1 回ずつ走査し、累積次数は各ノードで区切りと日を二分探索する。
 * 毎コマ、絞り込み後の索引から計算し直す（前のコマとの差分では更新しない）。
 *
 * @param index - 地図の時刻の索引
 * @param window - 時刻と、移動窓の始まり
 * @param settings - 粒子と累積次数を使うか
 * @param radius - 全期間に固定した次数の目盛り
 * @param previous - 前のコマ。変わらなかった属性を使い回すために使う
 * @param tripDays - 粒子の進み方が「一定」のとき、着くまでのデータの日数（{@link constantTripDays}）。
 *   null か省略なら、日付の幅の間に動く（D-56）
 * @returns 色・半径・粒子に渡す当日の値
 */
export function mapPlaybackFrame(
  index: MapTimeIndex,
  window: TimeWindow,
  settings: MapPlaybackSettings,
  radius: (degree: number) => number,
  previous?: MapPlaybackFrame | null,
  tripDays?: number | null,
): MapPlaybackFrame {
  const opacity = new Map<string, number>();
  const fadedNodes = new Set<NodeId>();
  const radii = new Map<NodeId, number>();
  const particles = new Map<string, readonly number[]>();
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
    // 同じ図のエッジに複数の根拠があるときは、最も濃いものを採る（どれか 1 つが見えていれば見せる）。
    let level = 0;
    // 【なぜ】粒子は元の関係ごとに出す（PR #82 のレビュー M-02）。1 本に 1 つだけにすると、同じ組の次の
    //   書簡が出発するたびに、移動中の粒子が送り手の側へ戻って見える（粒子を一定の速さにすると特に目立つ）。
    const trips: { readonly start: number; readonly end: number; readonly progress: number }[] = [];
    for (const span of edge.spans) {
      const spanLevel = spanOpacity(span, window, exitDays);
      level = Math.max(level, spanLevel);
      if (
        !settings.particles ||
        !edge.directed ||
        // 【なぜ】「一定」でも、終わりが欠損の関係には出さない。「日付の幅」と同じ対象にして、
        //   進み方を切り替えたときに粒子の出る関係が増減しないようにする（D-56 の対象の規則を保つ）。
        !Number.isFinite(span.end) ||
        span.start > window.to ||
        // 【なぜ】移動窓から出て線が消えた関係の粒子は描かない（PR #82 のレビュー M-03）。「一定」では
        //   着くまでの日数が関係の日付の幅より長いことがあり、消えた線の上を粒子が動き続けてしまう。
        spanLevel === 0
      )
        continue;
      const end = tripEnd(span, tripDays);
      if (end < window.to) continue;
      trips.push({
        start: span.start,
        end,
        progress: span.start === end ? 1 : (window.to - span.start) / (end - span.start),
      });
    }
    if (level < 1) opacity.set(edge.id, level);
    if (trips.length > 0) {
      // 新しく出発した順（同時なら先に着く順）。上限を超えた古い粒子は描かない。
      trips.sort((x, y) => y.start - x.start || x.end - y.end);
      particles.set(
        edge.id,
        trips.slice(0, MAX_PARTICLES_PER_EDGE).map((trip) => trip.progress),
      );
    }
  }
  // 累積次数: 各ノードで、当日を含む区切りを二分探索し、その区切りの中で当日までに現れた関係を数える。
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

/**
 * 粒子が受け手に着く日。「日付の幅」なら幅の終わり、「一定」なら始まりから決めた日数の後。
 *
 * @param span - 関係の日付の幅
 * @param tripDays - 「一定」のときの日数。null・省略なら「日付の幅」
 * @returns 着く日（通日。「一定」では小数になりうる）
 */
function tripEnd(span: TimeSpan, tripDays: number | null | undefined): number {
  // 【なぜ】日数が 0 以下や有限でない値なら、壊れた値で粒子が消えたり止まったりしないよう、幅の終わりに戻す。
  return typeof tripDays === 'number' && tripDays > 0 && Number.isFinite(tripDays)
    ? span.start + tripDays
    : span.end;
}

// 【なぜ】変わらない属性には同じ参照を返し、WebGL のバッファを更新しない（毎コマ新しい Map を作っても、
//   中身が同じなら deck.gl に「変化なし」と伝わる）。
// 【TS】`<K>` はジェネリクス。キーの型（NodeId か string）を保ったまま、1 つの関数で両方に使う。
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
