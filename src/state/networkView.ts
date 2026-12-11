/**
 * 指標・配置・描画が共有する「射影後のグラフ」の計算（FR-GR-03〜05、設計書 D-39）。
 *
 * 処理の順: `applyFilters`（`getFilterResult`）→ `buildGraph`（重みの集約）→ 射影（設定があり有効なとき）
 * → 地点でまとめる（設定があり有効なとき。FR-EX-09、D-73）→ エゴネットワーク（`ego` のフィルタがあるとき。D-72）。
 * 指標の controller、配置、描画がそれぞれ別々に作ると、設定の食い違いや二重の計算が起きるので、
 * ここ 1 か所にまとめ、同じ入力（同じ参照）なら同じ結果を返す（`filterView.ts` と同じ考え方）。
 * 結果はストアに入れない（`Dataset`、`FilterState`、`GraphOptions` から導き出せるため）。
 */
import {
  applyEgo,
  buildGraph,
  egoFilterResult,
  checkProjectionSize,
  groupByPlace,
  isPlaceNodeId,
  placeDataset,
  projectGraph,
  validateProjection,
} from '../core/graph';
import type {
  EgoNote,
  GraphOptions,
  GroupBy,
  GroupingResult,
  ProjectionIssue,
  ProjectionOptions,
  ProjectionWarning,
  RelataGraph,
} from '../core/graph';
import type { FilterResult, FilterState } from '../core/filter';
import type { GeoSource } from '../core/geo';
import { toNodeId, type Dataset, type EdgeId, type GraphNode, type NodeId } from '../core/model';
import { getFilterResult } from './filterView';

/**
 * 射影の状態。画面はこれを見て、適用中の値や理由を表示する。
 *
 * - `none`: 射影の設定がない
 * - `applied`: 射影した。`warnings` は計算時の注意（有向を無向として扱った、など）
 * - `invalid`: 設定が今のデータで使えない（型が無い、など）。射影はせず、射影前のグラフを返す
 */
// 【TS】判別共用体。`kind` の値で、持つ項目が決まる（`switch` で絞り込める）。
export type ProjectionStatus =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'applied';
      readonly options: ProjectionOptions;
      readonly warnings: readonly ProjectionWarning[];
    }
  | {
      readonly kind: 'invalid';
      readonly options: ProjectionOptions;
      readonly issues: readonly ProjectionIssue[];
    };

/**
 * 地点でまとめる状態（FR-EX-09、D-73）。
 *
 * - `none`: まとめる設定がない
 * - `applied`: まとめた。`result` は地点と除いたノードの一覧
 * - `invalid`: 設定が今のデータで使えない。まとめず、まとめる前のグラフを返す。
 *   `unknownAttr`＝ノードの属性に無い、`noPlaces`＝地点を持つノードが 1 つも無い
 */
export type GroupingStatus =
  | { readonly kind: 'none' }
  | { readonly kind: 'applied'; readonly options: GroupBy; readonly result: GroupingResult }
  | {
      readonly kind: 'invalid';
      readonly options: GroupBy;
      readonly issue: 'unknownAttr' | 'noPlaces';
    };

/** 指標・配置・描画の入力になるグラフと、射影の状態。 */
export interface Network {
  /** エゴネットワークの適用後（無ければまとめ・射影の後、どちらもしないときは集約後）のグラフ。 */
  readonly graph: RelataGraph;
  readonly projection: ProjectionStatus;
  readonly grouping: GroupingStatus;
  /**
   * グラフのノードに対応するデータセット。まとめていなければ元のデータセット（同じ参照）、まとめたら
   * 地点のノードを持つ表示用のデータセット（`placeDataset`。型の名前は空なので、画面が言語に合わせて付ける）。
   * 【なぜ】色・ラベル・座標・詳細など、グラフのノードを ID でデータから引く部品が、まとめても同じ形で動くように。
   */
  readonly dataset: Dataset;
  /**
   * エゴネットワークの適用の注意（中心が無いので 0 件にした、など。D-72）。エゴが無ければ空。
   * 【なぜ】フィルタの問題（`getFilterIssues`）はデータだけで決まるが、こちらは構築・射影の後で決まるので分ける。
   */
  readonly egoNotes: readonly EgoNote[];
}

// 【TS】WeakMap はキーの参照で引く Map。キーが使われなくなれば自動で捨てられる。
//       3 段にして、Dataset → FilterState → GraphOptions の参照が同じときだけ結果を再利用する。
//       4 段目は座標の出どころを文字列にしたキー（まとめないときは空文字列。出どころは結果に効かない）。
const cache = new WeakMap<
  Dataset,
  WeakMap<FilterState, WeakMap<GraphOptions, Map<string, Network>>>
>();

/**
 * 射影・まとめの後のグラフを返す。同じ `dataset`、`filter`、`graphOptions`（同じ参照）と同じ座標の出どころなら
 * 同じ結果を返す。
 *
 * 【なぜ】フィルタは射影の前の元のデータにかかる。組織を絞り込めば射影の根拠からも外れる（D-39）。
 * 設定が無効なら射影せず、`projection.kind === 'invalid'` で理由を返す（画面が示す）。まとめも同じ。
 * 座標の出どころ（地図と共通の設定。D-46）は、座標でまとめるときと、地点の座標を決めるときに使う。
 *
 * @param dataset - データセット
 * @param filter - フィルタの状態
 * @param graphOptions - 構築の設定（重み、自己ループ、射影、まとめ）
 * @param geoSource - 座標の出どころ（`currentGeoSource` の値）
 * @returns グラフと射影・まとめの状態
 */
export function getNetwork(
  dataset: Dataset,
  filter: FilterState,
  graphOptions: GraphOptions,
  geoSource: GeoSource,
): Network {
  let byFilter = cache.get(dataset);
  if (byFilter === undefined) {
    byFilter = new WeakMap();
    cache.set(dataset, byFilter);
  }
  let byOptions = byFilter.get(filter);
  if (byOptions === undefined) {
    byOptions = new WeakMap();
    byFilter.set(filter, byOptions);
  }
  let bySource = byOptions.get(graphOptions);
  if (bySource === undefined) {
    bySource = new Map();
    byOptions.set(graphOptions, bySource);
  }
  const key = graphOptions.groupBy === undefined ? '' : JSON.stringify(geoSource);
  let network = bySource.get(key);
  if (network === undefined) {
    network = computeNetwork(dataset, filter, graphOptions, geoSource);
    bySource.set(key, network);
  }
  return network;
}

function computeNetwork(
  dataset: Dataset,
  filter: FilterState,
  options: GraphOptions,
  geoSource: GeoSource,
): Network {
  const { base, graph: projectedGraph, projection } = computeProjected(dataset, filter, options);
  const { graph, grouping } = computeGrouped(dataset, filter, options, geoSource, projectedGraph);
  const grouped = grouping.kind === 'applied';
  // 【なぜ】エゴネットワークは、構築・射影・まとめの後のグラフで段数を数える（D-72、D-73）。
  //   中心が無いときの理由を分けるため、データのノードと、射影の前のグラフを手がかりに渡す。
  //   まとめたときは、今のまとめ方で作った地点（孤立で隠したものも含む）を「データにある」とみなす
  //   （孤立で隠れたなら `filtered`）。別の基準の地点や、まとめていないときの地点、まとめているときの元のノードは
  //   `grouping`（PR #78 のレビュー H-01・M-01）。
  const places = grouped ? grouping.result.allPlaceIds : null;
  const ego = applyEgo(graph, filter.filters, {
    inData: (id) => places?.has(id) ?? dataset.nodes.some((n) => n.id === id),
    otherGrouping: (id) =>
      places === null
        ? isPlaceNodeId(id)
        : !places.has(id) && (isPlaceNodeId(id) || dataset.nodes.some((n) => n.id === id)),
    ...(projection.kind === 'applied' && !grouped ? { inBaseGraph: (id) => base.hasNode(id) } : {}),
  });
  return {
    graph: ego.graph,
    projection,
    grouping,
    // 【なぜ】型の名前は画面の言語で付けるので空にしておく（views の `useNetworkDataset`）。
    dataset: grouped
      ? placeDataset(dataset, grouping.result, grouping.options, '', geoSource)
      : dataset,
    egoNotes: ego.notes,
  };
}

// 地点でまとめる（設定があり有効なとき）。無効なら、まとめる前のグラフと理由を返す。
function computeGrouped(
  dataset: Dataset,
  filter: FilterState,
  options: GraphOptions,
  geoSource: GeoSource,
  graph: RelataGraph,
): { readonly graph: RelataGraph; readonly grouping: GroupingStatus } {
  const groupBy = options.groupBy;
  if (groupBy === undefined) return { graph, grouping: { kind: 'none' } };
  if (
    groupBy.kind === 'attr' &&
    !dataset.schema.some((d) => d.appliesTo === 'node' && d.key === groupBy.attr)
  ) {
    return { graph, grouping: { kind: 'invalid', options: groupBy, issue: 'unknownAttr' } };
  }
  const byId = new Map<NodeId, GraphNode>();
  for (const n of dataset.nodes) if (!byId.has(n.id)) byId.set(n.id, n);
  const result = groupByPlace(graph, (id) => byId.get(id), groupBy, {
    geoSource,
    dropIsolated: !filter.showIsolated,
  });
  // 【なぜ】表示するノードがあるのに 1 つも地点が無いなら、空の図にせず、まとめずに理由を示す。
  if (graph.order > 0 && result.memberOf.size === 0 && result.excluded.length === graph.order) {
    return { graph, grouping: { kind: 'invalid', options: groupBy, issue: 'noPlaces' } };
  }
  return { graph: result.graph, grouping: { kind: 'applied', options: groupBy, result } };
}

// 構築と射影（設定があり有効なとき）まで。`base` は射影の前（構築の後）のグラフ。
// 【TS】`Pick<T, K>` は、型 T から K の項目だけを取り出した型を作るユーティリティ型。
function computeProjected(
  dataset: Dataset,
  filter: FilterState,
  options: GraphOptions,
): Pick<Network, 'graph' | 'projection'> & { readonly base: RelataGraph } {
  const base = buildGraph(dataset, getFilterResult(dataset, filter), options);
  const projection = options.projection;
  if (projection === undefined) return { base, graph: base, projection: { kind: 'none' } };
  const issues: ProjectionIssue[] = [...validateProjection(projection, dataset)];
  // 【なぜ】型の問題が無いときだけ大きさを調べる（型が無いと数えられない）。重い射影は画面を固めるので、
  // 計算する前に止めて理由を示す（NFR-03）。
  if (issues.length === 0) {
    const tooLarge = checkProjectionSize(base, projection);
    if (tooLarge !== null) issues.push(tooLarge);
  }
  if (issues.length > 0) {
    return { base, graph: base, projection: { kind: 'invalid', options: projection, issues } };
  }
  // 【なぜ】「孤立ノードを表示しない」は射影後のグラフにも当てる。射影で新たに孤立した射影先ノードも除く
  // （統括役の決定。FR-FL-05）。
  const projected = projectGraph(base, projection, { dropIsolated: !filter.showIsolated });
  return {
    base,
    graph: projected.graph,
    projection: { kind: 'applied', options: projection, warnings: projected.warnings },
  };
}

const visibleCache = new WeakMap<Network, FilterResult>();

/**
 * 表・年表・件数・欠損率が使う「表示中の要素」の集合を返す（FR-FL-09、D-72 の補足）。
 *
 * エゴネットワークのフィルタが無ければ `getFilterResult` と同じもの（同じ参照）を返す。
 * あれば、エゴのグラフ（構築・射影の後）に合わせて狭めた結果を返す（`egoFilterResult`）。
 *
 * 【なぜ】エゴは構築・射影の後で決まるので、`applyFilters` だけでは表や件数に効かない。
 *   図と表・件数で別々に計算すると食い違うので、ここ 1 か所で `getNetwork` の結果から導く。
 *
 * @param dataset - データセット
 * @param filter - フィルタの状態
 * @param graphOptions - 構築の設定
 * @param geoSource - 座標の出どころ（まとめるときに使う）
 * @returns 表示中の要素の集合と件数
 */
export function getVisibleResult(
  dataset: Dataset,
  filter: FilterState,
  graphOptions: GraphOptions,
  geoSource: GeoSource,
): FilterResult {
  const base = getFilterResult(dataset, filter);
  if (!filter.filters.some((f) => f.kind === 'ego')) return base;
  const network = getNetwork(dataset, filter, graphOptions, geoSource);
  let result = visibleCache.get(network);
  if (result === undefined) {
    const grouping = network.grouping;
    result = egoFilterResult(
      dataset,
      base,
      network.graph,
      network.projection.kind === 'applied',
      // 【なぜ】まとめたときは、地点のノードを元のノードに戻して表・件数に出す（D-73）。
      grouping.kind === 'applied'
        ? (id) => grouping.result.groups.get(id)?.members ?? [id]
        : undefined,
      // 【なぜ】地点の中の関係は線にしないが、残った地点の根拠なので表・件数に入れる（PR #78 の決定、案 A）。
      grouping.kind === 'applied'
        ? (id) => grouping.result.groups.get(id)?.internal.edgeIds ?? []
        : undefined,
    );
    visibleCache.set(network, result);
  }
  return result;
}

const placeTableCache = new WeakMap<Network, WeakMap<FilterResult, FilterResult>>();

/**
 * 地点でまとめたときの、ノードの表の行の集合（D-73）。ノードは図の地点、エッジは元の結果のまま。
 *
 * 【なぜ】まとめたグラフの指標は地点ごとの値なので、ノードの表を地点の行にすると、指標の列がそのまま読める。
 *   元のノードの行は、まとめるのをやめれば見られる。
 *
 * @param network - `getNetwork` の結果（まとめを適用したもの）
 * @param base - 表示中の要素（`getVisibleResult`）
 * @returns 地点の行の集合。同じ入力なら同じ参照
 */
export function getPlaceTableResult(network: Network, base: FilterResult): FilterResult {
  let byBase = placeTableCache.get(network);
  if (byBase === undefined) {
    byBase = new WeakMap();
    placeTableCache.set(network, byBase);
  }
  let out = byBase.get(base);
  if (out === undefined) {
    const nodeIds = new Set<NodeId>(network.graph.mapNodes((id) => toNodeId(id)));
    out = {
      ...base,
      nodeIds,
      counts: {
        ...base.counts,
        nodes: { shown: nodeIds.size, total: network.dataset.nodes.length },
      },
    };
    byBase.set(base, out);
  }
  return out;
}

/**
 * 選択中の元のエッジ ID に対応する、グラフ上のエッジのキーを返す（D-40）。
 *
 * 集約したエッジや射影したエッジは、元のエッジ ID の一覧（`edgeIds`）を持つ。そのすべてが選択に
 * 含まれるエッジを「選ばれている」とみなす。
 * 【なぜ】「どれか 1 つ」ではなく「すべて」にする。射影では、1 本の元のエッジが複数の射影したエッジの
 * 根拠になる（人物 A と組織 X のエッジは、A—B と A—C の両方の根拠）。「どれか 1 つ」にすると、A—B を選んだだけで
 * A—C まで選ばれてしまう。
 *
 * @param graph - 表示中のグラフ
 * @param selected - 選択中の元のエッジ ID
 * @returns グラフ上のエッジのキー（グラフの順）
 */
export function selectedGraphEdges(
  graph: RelataGraph,
  selected: ReadonlySet<EdgeId>,
): readonly string[] {
  if (selected.size === 0) return [];
  return graph.filterEdges((_key, attrs) => attrs.edgeIds.every((id) => selected.has(id)));
}
