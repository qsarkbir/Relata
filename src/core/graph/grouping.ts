/**
 * 地点でまとめる（FR-EX-09、設計書 D-73、R-51）。
 *
 * 処理の位置: `applyFilters` → `buildGraph` → 射影（設定があれば）→ **地点でまとめる** → エゴ。
 * 同じ地点（利用者が選んだ属性の値、または座標）に結び付いたノードを 1 つのノードにまとめ、
 * 地点と地点の間のエッジを 1 本にする。人物を射影した後にまとめると、町と町の関係になる。
 *
 * 【歴史の事情】史料の地名は表記が揺れる（Fès / Fez / فاس、ʿAyn / Ayn など）。属性でまとめるときは、
 * 検索・ファセットと同じ照合キー（FR-FL-12）で比べ、元の表記は書き換えない。まとめたノードの名前は、
 * 元のノードで最も多い表記にする。座標は推定を含むので、同じ値のときだけ同じ地点とみなす。
 */
import Graph from 'graphology';
import { nodeGeo, type GeoCoordinate, type GeoSource } from '../geo';
import type { TimeIndex, TimeSpan } from '../filter';
import {
  getAttr,
  toNodeId,
  toNodeTypeId,
  type AttributeDef,
  type AttrValue,
  type Attrs,
  type Dataset,
  type EdgeId,
  type GraphNode,
  type GeoValue,
  type NodeId,
  type NodeTypeId,
  type Scalar,
} from '../model';
import { matchKey } from '../text';
import { assertNever } from '../util/assertNever';
import { orderIndependentSum } from '../util/sum';
import type { RelataEdgeAttributes, RelataGraph, RelataNodeAttributes } from './build';
import type { GroupBy } from './options';

/**
 * まとめたノードの型の ID。
 *
 * 【なぜ】まとめたノードは、元の型（人物、地名など）をまたいで 1 つになるので、専用の型にする。
 *   利用者のデータの型 ID と重ならないよう、読み込みでは付かない `@` で始める。
 */
export const PLACE_NODE_TYPE: NodeTypeId = toNodeTypeId('@place');

/** まとめたノードの ID の頭に付ける文字列。 */
const PLACE_ID_PREFIX = '@place:';

/**
 * まとめたノードの ID を作る。
 *
 * 【なぜ】照合キーや座標をそのまま ID にすると、元のノードの ID と重なりうる。頭に `@place:` を付け、
 *   キーは JSON で書いて区切りの衝突を避ける（filter-audit #9 と同じ考え方）。
 *   キーには、まとめる基準（属性のキー、座標の出どころ）も入れる。出生地でまとめた「فاس」と没地でまとめた
 *   「فاس」は、元のノードの集まりが違う別の地点なので、同じ ID にしない（エゴの中心などが別の地点に
 *   すり替わらないように。PR #78 のレビュー H-01）。
 *
 * @param key - 地点のキー（照合キー、または座標の組）
 * @returns まとめたノードの ID
 */
function placeNodeId(key: string): NodeId {
  return toNodeId(PLACE_ID_PREFIX + key);
}

/**
 * ノード ID が、まとめたノードのものかを判定する。
 *
 * @param id - ノード ID
 * @returns まとめたノードなら true
 */
export function isPlaceNodeId(id: string): boolean {
  return id.startsWith(PLACE_ID_PREFIX);
}

/**
 * まとめから除いたノードの理由。
 *
 * - `missing`: 地点が無い（属性が無い・欠損・空、または座標が取り出せない）
 * - `multiple`: 属性に照合キーの違う値が 2 つ以上ある（どの地点にも決められない）
 */
export type PlaceExcludeReason = 'missing' | 'multiple';

/**
 * 同じ地点の中の関係（両端の元のノードが同じ地点にまとまるエッジ）の集計（PR #78 の決定、案 A）。
 *
 * 【なぜ】同じ町の人物どうしの関係は、まとめると自己ループになる。自己ループは図を見にくくし、次数・PageRank・
 *   コミュニティなどの指標も変える。そこでエッジにはせず、地点の詳細として件数と根拠を残す（根拠を黙って落とさない）。
 */
export interface PlaceInternal {
  /** 元の関係の数（`count` の和。集約したエッジは元の行の数を持つ）。 */
  readonly count: number;
  /** 重みの和（小さい順に足す。NFR-08）。 */
  readonly weight: number;
  /** 根拠の元のエッジ ID（ID の昇順）。 */
  readonly edgeIds: readonly EdgeId[];
  /** 射影の後なら、仲介のノード（ID の昇順）。射影していなければ空。 */
  readonly via: readonly NodeId[];
}

/** まとめたノード 1 つ（地点）。 */
export interface PlaceGroup {
  /** まとめたノードの ID（`@place:` で始まる）。 */
  readonly id: NodeId;
  /** 名前。属性なら元のノードで最も多い表記、座標なら「緯度, 経度」。 */
  readonly label: string;
  /** まとめた元のノードの ID（ID の昇順）。 */
  readonly members: readonly NodeId[];
  /** 地点の座標。元のノードに座標が 1 つも無ければ null。 */
  readonly point: GeoCoordinate | null;
  /**
   * 属性でまとめたとき、元のノードの座標が食い違った数（座標の種類の数）。食い違いが無ければ 0。
   * 【なぜ】最も多い座標を使うが、黙って選ばず、警告に出す（D-73）。
   */
  readonly conflictingPoints: number;
  /** 同じ地点の中の関係（エッジにはしない）。 */
  readonly internal: PlaceInternal;
}

/** {@link groupByPlace} の入力のうち、元のノードの情報。 */
export interface PlaceNodeInfo {
  readonly type: NodeTypeId;
  readonly attrs: Attrs;
  readonly geo?: GeoValue;
}

/** {@link groupByPlace} の実行時の選択肢。 */
export interface GroupingRunOptions {
  /** 座標の出どころ（地図と共通の設定。D-46）。座標でまとめるとき、地点の座標を決めるときに使う。 */
  readonly geoSource: GeoSource;
  /** true なら、まとめた後に 1 本もエッジを持たない地点を除く（孤立ノードを表示しない。FR-FL-05）。 */
  readonly dropIsolated?: boolean;
}

/** まとめの結果。 */
export interface GroupingResult {
  /** まとめたグラフ。ノードはすべて {@link PLACE_NODE_TYPE} の型。 */
  readonly graph: RelataGraph;
  /** まとめたノード（ID の昇順）。グラフから孤立で除いたものは含めない。 */
  readonly groups: ReadonlyMap<NodeId, PlaceGroup>;
  /** 元のノード ID → まとめたノードの ID。 */
  readonly memberOf: ReadonlyMap<NodeId, NodeId>;
  /** まとめから除いたノード（地点が無いもの。ID の昇順）。黙って落とさず件数を示す（D-73）。 */
  readonly excluded: readonly { readonly id: NodeId; readonly reason: PlaceExcludeReason }[];
  /**
   * 「孤立ノードを表示しない」で隠した地点（ID の昇順）。他の地点との関係が無い地点（同じ地点の中の関係だけの
   * 地点を含む）。【なぜ】隠した地点の元のノードは `memberOf` にも `excluded` にも入らないので、
   * 行方が分かるよう別に返す（PR #78 のレビュー）。
   */
  readonly hiddenIsolated: readonly PlaceGroup[];
  /**
   * まとめる前のすべての地点の ID（孤立で隠したものも含む）。エゴの中心が「今のまとめ方の地点か」を
   * 調べるのに使う（PR #78 のレビュー M-01）。
   */
  readonly allPlaceIds: ReadonlySet<NodeId>;
}

/**
 * まとめる基準を、地点の ID に入れる形にする（属性のキー、または座標の出どころ）。
 *
 * @param groupBy - まとめる基準
 * @param geoSource - 座標の出どころ
 * @returns ID に入れる値
 */
function basisKey(groupBy: GroupBy, geoSource: GeoSource): readonly string[] {
  switch (groupBy.kind) {
    case 'attr':
      return ['a', groupBy.attr];
    case 'geo':
      return geoSource.kind === 'geo' ? ['g', 'geo'] : ['g', geoSource.lat, geoSource.lon];
    default:
      return assertNever(groupBy, 'GroupBy');
  }
}

// 属性の値 1 つを、まとめに使う文字列にする。文字列・数・真偽値だけを使う。
function scalarText(v: Scalar): string {
  return typeof v === 'string' ? v : String(v);
}

/** 属性から読んだ地点。`key` は照合キー、`text` は元の表記。 */
type AttrPlace =
  | { readonly ok: true; readonly key: string; readonly text: string }
  | { readonly ok: false; readonly reason: PlaceExcludeReason };

/**
 * ノードの属性から地点を読む。
 *
 * - 値が 1 つなら、その値。複数値（FR-DM-07）でも、照合キーがすべて同じなら 1 つとみなす。
 * - 照合キーの違う値が 2 つ以上あれば `multiple`（どちらの地点か決められないので除く）。
 * - 属性が無い・欠損・日付・照合キーが空なら `missing`。
 *
 * @param attrs - ノードの属性
 * @param attr - 属性のキー
 * @returns 地点、または除く理由
 */
function attrPlace(attrs: Attrs, attr: string): AttrPlace {
  const a = getAttr(attrs, attr);
  // 【なぜ】日付の属性は地点にならない（画面の選択肢にも出さない）。
  if (a?.kind !== 'value') return { ok: false, reason: 'missing' };
  const values: readonly Scalar[] = Array.isArray(a.value) ? a.value : [a.value];
  let found: { key: string; text: string } | null = null;
  for (const v of values) {
    const text = scalarText(v);
    const key = matchKey(text);
    if (key === '') continue;
    if (found === null) found = { key, text };
    else if (found.key !== key) return { ok: false, reason: 'multiple' };
  }
  return found === null ? { ok: false, reason: 'missing' } : { ok: true, ...found };
}

// 座標の組をキーにする。【なぜ】数をそのまま JSON にするので、同じ値だけが同じキーになる。
function pointKey(p: GeoCoordinate): string {
  return JSON.stringify([p.lat, p.lon]);
}

function byId(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * 出現の数が最も多いものを選ぶ。同数なら先に出たもの（呼ぶ側が ID の順に数えるので決定的）。
 *
 * @param counts - 値 → 数（Map は挿入順を保つ）
 * @returns 最も多い値。空なら undefined
 */
function mostFrequent<T>(counts: ReadonlyMap<T, number>): T | undefined {
  let best: T | undefined;
  let bestCount = 0;
  for (const [value, count] of counts) {
    if (count > bestCount) {
      best = value;
      bestCount = count;
    }
  }
  return best;
}

/** まとめる途中の地点。 */
interface Draft {
  readonly key: string;
  readonly members: NodeId[];
  /** 元の表記 → 数（名前を決める）。 */
  readonly texts: Map<string, number>;
  /** 座標のキー → 座標と数（地点の座標を決める）。 */
  readonly points: Map<string, { readonly point: GeoCoordinate; count: number }>;
}

/** まとめる途中の、同じ地点の中の関係。 */
interface InternalDraft {
  readonly weights: number[];
  count: number;
  readonly edgeIds: Set<EdgeId>;
  readonly via: Set<NodeId>;
}

/** まとめる途中のエッジ。 */
interface EdgeDraft {
  readonly source: NodeId;
  readonly target: NodeId;
  readonly directed: boolean;
  readonly weights: number[];
  count: number;
  missing: number;
  readonly edgeIds: Set<EdgeId>;
  readonly via: Set<NodeId>;
}

// まとめたエッジのキー。`buildGraph` と同じ形（無向は端点を並べ替える）。
function edgeKey(directed: boolean, s: NodeId, t: NodeId): string {
  if (directed) return JSON.stringify(['d', s, t]);
  return JSON.stringify(s <= t ? ['u', s, t] : ['u', t, s]);
}

/**
 * グラフのノードを地点でまとめる。入力は書き換えない。
 *
 * 手順:
 * 1. グラフのノードを ID の順に見て、地点のキーを決める（属性なら照合キー、座標なら緯度・経度の組）。
 *    地点が無いノードは除き、理由を記録する。
 * 2. 地点ごとに、名前（最も多い元の表記。座標なら「緯度, 経度」）と座標（最も多い座標）を決める。
 * 3. エッジを、端点の地点の組ごとに 1 本にまとめる。重みは元の重みの和（小さい順に足す。NFR-08）、
 *    `count` は和、`edgeIds` は元のエッジの和集合（日付を保つ。再生と時点ごとの指標が使う）、
 *    射影の後なら `via` も和集合。無向のエッジの端点は ID の順に並べる（データの行の順に左右されない。NFR-08）。
 *    同じ地点の中の関係はエッジにせず、地点の `internal` に集計する（PR #78 の決定、案 A）。
 *    端点の片方でも除いたノードなら、そのエッジは入れない。
 * 4. 「孤立ノードを表示しない」なら、他の地点との関係が無い地点を隠し、`hiddenIsolated` に返す。
 *
 * 計算量: ノード数 V、エッジ数 E、元のエッジ ID の総数 M に対して O(V log V + E + M log M)
 * （照合キーの計算は名前の長さに比例。並べ替えは ID の順を決めるため）。
 *
 * @param graph - 構築（と射影）の後のグラフ
 * @param nodeOf - 元のノードの情報を ID で引く関数（データセットから）
 * @param groupBy - まとめる基準
 * @param options - 座標の出どころ、自己ループ、孤立ノード
 * @returns まとめたグラフと、地点・除いたノードの一覧
 *
 * @example
 * ```ts
 * const byId = new Map(dataset.nodes.map((n) => [n.id, n]));
 * const { graph } = groupByPlace(built, (id) => byId.get(id), { kind: 'attr', attr: 'city' }, {
 *   geoSource: { kind: 'geo' },
 * });
 * ```
 */
export function groupByPlace(
  graph: RelataGraph,
  nodeOf: (id: NodeId) => PlaceNodeInfo | undefined,
  groupBy: GroupBy,
  options: GroupingRunOptions,
): GroupingResult {
  // 1. ノードごとに地点を決める。
  const ids = graph.nodes().map(toNodeId).sort(byId);
  const basis = basisKey(groupBy, options.geoSource);
  const drafts = new Map<string, Draft>();
  const excluded: { id: NodeId; reason: PlaceExcludeReason }[] = [];
  for (const id of ids) {
    const node = nodeOf(id);
    let key: string;
    let text: string;
    const geo = node === undefined ? null : nodeGeo(node, options.geoSource);
    const point = geo?.kind === 'point' ? { lat: geo.lat, lon: geo.lon } : null;
    switch (groupBy.kind) {
      case 'attr': {
        const p: AttrPlace =
          node === undefined
            ? { ok: false, reason: 'missing' }
            : attrPlace(node.attrs, groupBy.attr);
        if (!p.ok) {
          excluded.push({ id, reason: p.reason });
          continue;
        }
        key = JSON.stringify([...basis, p.key]);
        text = p.text;
        break;
      }
      case 'geo': {
        if (point === null) {
          excluded.push({ id, reason: 'missing' });
          continue;
        }
        key = JSON.stringify([...basis, point.lat, point.lon]);
        // 【なぜ】座標だけでは地名が分からないので、座標そのものを名前にする（表示の桁は画面が決めない）。
        text = `${String(point.lat)}, ${String(point.lon)}`;
        break;
      }
      default:
        return assertNever(groupBy, 'GroupBy');
    }
    let d = drafts.get(key);
    if (d === undefined) {
      d = { key, members: [], texts: new Map(), points: new Map() };
      drafts.set(key, d);
    }
    d.members.push(id);
    d.texts.set(text, (d.texts.get(text) ?? 0) + 1);
    if (point !== null) {
      const pk = pointKey(point);
      const c = d.points.get(pk);
      if (c === undefined) d.points.set(pk, { point, count: 1 });
      else c.count += 1;
    }
  }

  // 2. 地点ごとに名前と座標を決め、ノードを入れる（ID の順。配置の結果をデータの行の順に左右させない）。
  const out: RelataGraph = new Graph<
    RelataNodeAttributes,
    RelataEdgeAttributes,
    Record<string, never>
  >({ type: graph.type, multi: false, allowSelfLoops: true });
  // 【TS】`Omit<T, K>` は、型 T から K の項目を除いた型。地点内の関係は手順 3 の後で足す。
  const groupList: Omit<PlaceGroup, 'internal'>[] = [];
  for (const d of drafts.values()) {
    const counts = new Map([...d.points].map(([k, v]) => [k, v.count]));
    const best = mostFrequent(counts);
    groupList.push({
      id: placeNodeId(d.key),
      label: mostFrequent(d.texts) ?? '',
      members: d.members,
      point: best === undefined ? null : (d.points.get(best)?.point ?? null),
      conflictingPoints: d.points.size > 1 ? d.points.size : 0,
    });
  }
  groupList.sort((a, b) => byId(a.id, b.id));
  const memberOf = new Map<NodeId, NodeId>();
  for (const g of groupList) {
    out.addNode(g.id, { label: g.label, type: PLACE_NODE_TYPE });
    for (const m of g.members) memberOf.set(m, g.id);
  }

  // 3. エッジを地点の組ごとにまとめる。同じ地点の中の関係は、エッジにせず地点ごとに集計する。
  const edges = new Map<string, EdgeDraft>();
  const internals = new Map<NodeId, InternalDraft>();
  graph.forEachEdge((_key, attrs, s, t) => {
    const gs = memberOf.get(toNodeId(s));
    const gt = memberOf.get(toNodeId(t));
    if (gs === undefined || gt === undefined) return;
    if (gs === gt) {
      let d = internals.get(gs);
      if (d === undefined) {
        d = { weights: [], count: 0, edgeIds: new Set(), via: new Set() };
        internals.set(gs, d);
      }
      d.weights.push(attrs.weight);
      d.count += attrs.count;
      for (const id of attrs.edgeIds) d.edgeIds.add(id);
      for (const id of attrs.via ?? []) d.via.add(id);
      return;
    }
    const k = edgeKey(attrs.directed, gs, gt);
    let e = edges.get(k);
    if (e === undefined) {
      // 【なぜ】無向のエッジは、端点を ID の順に並べる。最初に出会ったエッジの向きにすると、データの行の順で
      //   始点・終点が入れ替わる（NFR-08。PR #78 のレビュー）。
      const [source, target] = attrs.directed || gs <= gt ? [gs, gt] : [gt, gs];
      e = {
        source,
        target,
        directed: attrs.directed,
        weights: [],
        count: 0,
        missing: 0,
        edgeIds: new Set(),
        via: new Set(),
      };
      edges.set(k, e);
    }
    e.weights.push(attrs.weight);
    e.count += attrs.count;
    e.missing += attrs.missingWeightCount;
    for (const id of attrs.edgeIds) e.edgeIds.add(id);
    for (const id of attrs.via ?? []) e.via.add(id);
  });
  const projected = graph.someEdge((_k, a) => a.via !== undefined);
  for (const [k, e] of [...edges].sort((a, b) => byId(a[0], b[0]))) {
    const attrs: RelataEdgeAttributes = {
      weight: orderIndependentSum(e.weights),
      count: e.count,
      edgeIds: [...e.edgeIds].sort(byId),
      directed: e.directed,
      missingWeightCount: e.missing,
      ...(projected ? { via: [...e.via].sort(byId) } : {}),
    };
    if (e.directed) out.addDirectedEdgeWithKey(k, e.source, e.target, attrs);
    else out.addUndirectedEdgeWithKey(k, e.source, e.target, attrs);
  }

  const full: PlaceGroup[] = groupList.map((g) => {
    const d = internals.get(g.id);
    return {
      ...g,
      internal:
        d === undefined
          ? { count: 0, weight: 0, edgeIds: [], via: [] }
          : {
              count: d.count,
              weight: orderIndependentSum(d.weights),
              edgeIds: [...d.edgeIds].sort(byId),
              via: [...d.via].sort(byId),
            },
    };
  });

  // 4. 「孤立ノードを表示しない」をまとめた後のグラフにも当てる（射影と同じ。FR-FL-05）。
  if (options.dropIsolated === true) {
    for (const id of out.nodes()) if (out.degree(id) === 0) out.dropNode(id);
  }
  const groups = new Map<NodeId, PlaceGroup>();
  const hiddenIsolated: PlaceGroup[] = [];
  for (const g of full) {
    if (out.hasNode(g.id)) groups.set(g.id, g);
    else hiddenIsolated.push(g);
  }
  // 【なぜ】孤立で除いた地点の元のノードは、どの地点にも属さないことにする（表や件数で数えないため）。
  //   その数は `hiddenIsolated` で示す。
  for (const [m, g] of memberOf) if (!groups.has(g)) memberOf.delete(m);
  return {
    graph: out,
    groups,
    memberOf,
    excluded,
    hiddenIsolated,
    allPlaceIds: new Set(full.map((g) => g.id)),
  };
}

/**
 * まとめたグラフに対応するデータセットを作る（表示用。指標の表、色・ラベル、地図の座標、詳細が使う）。
 *
 * - ノード: 地点ごとに 1 つ。型は {@link PLACE_NODE_TYPE}、名前は地点の名前、座標は地点の座標（`geo`）。
 *   属性でまとめたときは、その属性に地点の名前を入れる（色・ラベルの割り当てで選べるように）。
 * - エッジ: 元のエッジのまま（ID、日付、属性）。まとめたエッジは `edgeIds` で元のエッジを指すので、
 *   根拠の一覧、エッジの色・幅の割り当て、再生の日付は元のエッジの記録から読む。
 *
 * 【なぜ】まとめたノードは元のデータに無いので、ID でデータを引く画面の部品がそのまま動くよう、
 *   形をそろえたデータセットを渡す。絞り込み（FilterState）は元のデータにかかったまま（フィルタ → 構築 → まとめ）。
 *
 * @param dataset - 元のデータセット
 * @param result - {@link groupByPlace} の結果
 * @param groupBy - まとめる基準
 * @param typeLabel - まとめたノードの型の名前（画面の言語で。呼ぶ側が決める）
 * @param geoSource - 座標の出どころ。緯度・経度の属性なら、地点のノードにも同じ属性で座標を入れる
 * @returns 表示用のデータセット
 */
export function placeDataset(
  dataset: Dataset,
  result: GroupingResult,
  groupBy: GroupBy,
  typeLabel: string,
  geoSource: GeoSource,
): Dataset {
  const attrDef =
    groupBy.kind === 'attr'
      ? dataset.schema.find((d) => d.appliesTo === 'node' && d.key === groupBy.attr)
      : undefined;
  const geoAttrs = geoSource.kind === 'attrs' ? geoSource : null;
  // 【なぜ】まとめる基準の属性が座標の属性（緯度・経度）と同じなら、名前（文字列）を入れず、座標（数）を入れる。
  //   同じキーに文字列と数を重ねると、値と型の定義（schema）が食い違う（PR #78 のレビュー M-04）。
  //   その属性の値は座標そのものなので、数として持てば色・数値の割り当ても元のデータと同じに使える。
  const nameAttr =
    groupBy.kind === 'attr' &&
    !(geoAttrs !== null && (groupBy.attr === geoAttrs.lat || groupBy.attr === geoAttrs.lon))
      ? groupBy.attr
      : null;
  const nodes: GraphNode[] = [];
  for (const g of result.groups.values()) {
    // 【TS】`Record<string, AttrValue>` は書き換えられる表。組み立て終えてから `Attrs`（読み取り専用）として渡す。
    const attrs: Record<string, AttrValue> = {};
    if (nameAttr !== null) attrs[nameAttr] = { kind: 'value', value: g.label };
    // 【なぜ】座標の出どころが属性なら、地点のノードにも同じ属性で座標を入れる。地図・地理座標の配置が
    //   出どころを切り替えずにそのまま地点の座標を読めるようにするため（`geo` の出どころなら `geo` を読む）。
    if (geoAttrs !== null && g.point !== null) {
      attrs[geoAttrs.lat] = { kind: 'value', value: g.point.lat };
      attrs[geoAttrs.lon] = { kind: 'value', value: g.point.lon };
    }
    nodes.push({
      id: g.id,
      type: PLACE_NODE_TYPE,
      label: g.label,
      attrs,
      ...(g.point === null ? {} : { geo: { kind: 'point', lat: g.point.lat, lon: g.point.lon } }),
    });
  }
  const schema: AttributeDef[] = dataset.schema.filter((d) => d.appliesTo === 'edge');
  const nodeDefs: AttributeDef[] = [];
  if (nameAttr !== null) {
    nodeDefs.push({
      key: nameAttr,
      label: attrDef?.label ?? nameAttr,
      appliesTo: 'node',
      valueType: 'string',
    });
  }
  if (geoAttrs !== null) {
    for (const key of [geoAttrs.lat, geoAttrs.lon]) {
      if (nodeDefs.some((d) => d.key === key)) continue;
      const def = dataset.schema.find((d) => d.appliesTo === 'node' && d.key === key);
      nodeDefs.push({ key, label: def?.label ?? key, appliesTo: 'node', valueType: 'number' });
    }
  }
  schema.unshift(...nodeDefs);
  return {
    graphMode: dataset.graphMode,
    nodeTypes: [{ id: PLACE_NODE_TYPE, label: typeLabel }],
    nodes,
    edges: dataset.edges,
    schema,
    meta: dataset.meta,
  };
}

/**
 * 再生の日付の索引に、まとめたノードの日付の幅を足す（D-73）。元のノードの索引はそのまま残す。
 *
 * まとめたノードの時期は、元のノードの日付の幅の最も早い日〜最も遅い日（元のノードの幅を覆う 1 つの幅）。
 * 開始の不確かさ（`startLatest`）は、元のノードの開始の最も遅い日のうち最も早いもの。
 * エッジは元のエッジのまま（日付を保つ）で、端点だけをまとめたノードに付け替える（日付の無いエッジが
 * 端点で薄くなる規則を、まとめたノードで判定するため）。
 *
 * 計算量: O(索引の要素数 + 元のノード数)。
 *
 * @param index - 元のデータの索引（`buildTimeIndex`）
 * @param result - {@link groupByPlace} の結果
 * @returns まとめたノードを含む索引
 */
export function placeTimeIndex(index: TimeIndex, result: GroupingResult): TimeIndex {
  const spansOf = new Map(index.nodes.map((n) => [n.id, n.spans]));
  // 【なぜ】元のノードの索引も残す。射影とまとめを併せたとき、仲介のノード（組織など）はエッジの端点として
  //   元の ID のまま残るので、その時期を引けるようにする（地点の ID は `@place:` で始まり、元の ID と重ならない）。
  const nodes: { id: string; spans: readonly TimeSpan[] }[] = [...index.nodes];
  for (const g of result.groups.values()) {
    let start = Infinity;
    let end = -Infinity;
    let startLatest = Infinity;
    for (const m of g.members) {
      for (const s of spansOf.get(m) ?? []) {
        start = Math.min(start, s.start);
        end = Math.max(end, s.end);
        startLatest = Math.min(startLatest, s.startLatest ?? s.start);
      }
    }
    if (start === Infinity) continue; // 元のノードがどれも日付を持たない
    nodes.push({
      id: g.id,
      spans: [{ start, end, ...(startLatest > start ? { startLatest } : {}) }],
    });
  }
  const placeOf = (id: string): string => result.memberOf.get(toNodeId(id)) ?? id;
  const edges = index.edges.map((e) => ({
    ...e,
    source: placeOf(e.source),
    target: placeOf(e.target),
  }));
  return { nodes, edges, datedEdges: index.datedEdges };
}
