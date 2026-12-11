/**
 * エゴネットワーク（FR-GR-06、設計書 D-72）。
 *
 * 構築（`buildGraph`）と射影（`projectGraph`）の後のグラフで、中心のノードから指定した段数までに
 * 届くノードを集め、そのノードの間のエッジをすべて残したグラフ（誘導部分グラフ）を作る。
 * networkx の `ego_graph(G, n, radius, undirected=...)` と同じ定義。
 *
 * 【なぜ】構築と射影の後で数える。人物と組織の 2 部グラフを人物に射影したとき、「2 段先」を
 * 「同じ組織の同僚の同僚」の意味にするため（元のデータの隣接で数えると、人物 → 組織 → 人物で 2 段になり、
 * 射影した図の見た目と食い違う）。
 */
import Graph from 'graphology';
import type { EgoDepth, EgoDirection, FilterDef, FilterResult } from '../filter';
import { toNodeId, type Dataset, type EdgeId, type NodeId } from '../model';
import { assertNever } from '../util/assertNever';
import type { RelataEdgeAttributes, RelataGraph, RelataNodeAttributes } from './build';

// 【TS】`Extract<U, X>` は、共用体 U のうち X に当てはまる要素だけを取り出すユーティリティ型。
//       ここでは FilterDef の判別共用体から `ego` の要素の型を取り出す。
/** エゴネットワークのフィルタ。 */
export type EgoFilter = Extract<FilterDef, { kind: 'ego' }>;

/**
 * エゴネットワークのフィルタ 1 件ごとの、適用の結果の注意。画面が理由を示すのに使う。
 *
 * - `center-absent`: 中心が今のグラフに無いので、0 件にした。
 *   `cause` は、`filtered`（他のフィルタや「孤立ノードを表示しない」で消えた）、
 *   `projected`（射影の結果に残らない型。射影先の型でない、など）、`not-in-data`（データに無い）、
 *   `grouping`（地点でまとめ方が違う。別の基準の地点、まとめていないときの地点、まとめているときの元のノード。D-73）。
 * - `no-overlap`: 中心はどれもグラフにあるが、複数のエゴの届く範囲に共通のノードが無いので、0 件になった。
 * - `direction-ignored`: 向き（`out`・`in`）を指定したが、グラフに有向のエッジが無いので、
 *   向きを無視して両方の向きでたどった（無向のデータ、射影の後など）。
 */
// 【TS】判別共用体。`code` の値によって持つ項目が変わる。`switch (n.code)` で分岐すると、
//       各 case の中で TypeScript が型を絞り込む。
export type EgoNote =
  | {
      readonly code: 'center-absent';
      readonly filterId: EgoFilter['id'];
      readonly cause: 'filtered' | 'projected' | 'not-in-data' | 'grouping';
    }
  | { readonly code: 'no-overlap'; readonly filterId: EgoFilter['id'] }
  | { readonly code: 'direction-ignored'; readonly filterId: EgoFilter['id'] };

/** `applyEgo` の結果。 */
export interface EgoResult {
  /** エゴネットワークのグラフ。エゴのフィルタが無ければ、入力のグラフそのもの（同じ参照）。 */
  readonly graph: RelataGraph;
  readonly notes: readonly EgoNote[];
}

/** 中心がグラフに無いとき、その理由を調べるための手がかり。呼ぶ側（state）が渡す。 */
export interface EgoContext {
  /** データにあるノードか。 */
  readonly inData: (id: NodeId) => boolean;
  /** 射影の前のグラフ（構築の後）にあるか。射影していなければ undefined。 */
  readonly inBaseGraph?: (id: NodeId) => boolean;
  /**
   * 今のまとめ方（地点でまとめる。D-73）では中心になれないノードか。別の基準で作った地点、まとめていないときの
   * 地点、まとめているときの元のノードなら true。省略すれば調べない。
   * 【なぜ】まとめ方を変えた後に残ったエゴを、「データに無い」「他のフィルタで消えた」と取り違えないため
   *   （PR #78 のレビュー H-01・M-01）。
   */
  readonly otherGrouping?: (id: NodeId) => boolean;
}

/**
 * フィルタの状態から、エゴネットワークのフィルタだけを取り出す。
 *
 * @param filters - フィルタの一覧
 * @returns `ego` のフィルタ（一覧の順）
 */
export function egoFilters(filters: readonly FilterDef[]): readonly EgoFilter[] {
  // 【TS】`(f): f is EgoFilter => ...` は型ガードの関数。filter に渡すと、結果の配列の型が EgoFilter[] に絞られる。
  return filters.filter((f): f is EgoFilter => f.kind === 'ego');
}

/**
 * 1 本のエッジを、指定した向きでたどれるか。
 *
 * 無向のエッジは、どの向きでもたどれる（混在のグラフの無向のエッジ）。
 *
 * @param directed - エッジが有向か
 * @param fromIsSource - たどる元が、エッジの始点か
 * @param direction - たどる向き
 * @returns たどれるなら true
 */
function traversable(directed: boolean, fromIsSource: boolean, direction: EgoDirection): boolean {
  if (!directed) return true;
  switch (direction) {
    case 'both':
      return true;
    case 'out':
      return fromIsSource;
    case 'in':
      return !fromIsSource;
    default:
      return assertNever(direction);
  }
}

/**
 * 中心から `depth` 段までに届くノードを集める（幅優先探索）。
 *
 * 算法: 幅優先探索（Moore, E. F. 1959 "The shortest path through a maze"）。段ごとに前線（frontier）を
 * 広げ、すでに届いたノードは二度たどらない。計算量は、届いたノードの数 V' とその接続エッジの数 E' に対して
 * O(V' + E')（グラフ全体ではなく、届いた範囲だけを見る）。
 *
 * @param graph - 構築・射影の後のグラフ
 * @param center - 中心のノード（グラフにあること）
 * @param depth - 段数
 * @param direction - たどる向き
 * @returns 届いたノードのキー（中心を含む）
 */
function reach(
  graph: RelataGraph,
  center: string,
  depth: EgoDepth,
  direction: EgoDirection,
): Set<string> {
  const seen = new Set<string>([center]);
  let frontier: string[] = [center];
  for (let step = 0; step < depth && frontier.length > 0; step++) {
    const next: string[] = [];
    for (const u of frontier) {
      // 【なぜ】forEachEdge(u, ...) は u に接続するすべてのエッジ（出る・入る・無向）を返す。
      //   向きの判定は始点・終点を見て自分で行う（有向と無向の混在のグラフでも同じ書き方で済む）。
      graph.forEachEdge(u, (_key, attrs, s, t) => {
        const other = s === u ? t : s;
        if (seen.has(other)) return;
        if (!traversable(attrs.directed, s === u, direction)) return;
        seen.add(other);
        next.push(other);
      });
    }
    frontier = next;
  }
  return seen;
}

/**
 * ノードの集合で、誘導部分グラフ（集合の中の 2 点を結ぶエッジをすべて残したグラフ）を作る。
 * 入力のグラフは書き換えない。ノードとエッジは入力のグラフの順に入れる（結果を決定的にする。NFR-08）。
 *
 * 計算量: O(V + E)。
 *
 * @param graph - 元のグラフ
 * @param keep - 残すノードのキー
 * @returns 新しいグラフ
 */
function induced(graph: RelataGraph, keep: ReadonlySet<string>): RelataGraph {
  const out: RelataGraph = new Graph<
    RelataNodeAttributes,
    RelataEdgeAttributes,
    Record<string, never>
  >({ type: graph.type, multi: graph.multi, allowSelfLoops: graph.allowSelfLoops });
  graph.forEachNode((id, a) => {
    if (keep.has(id)) out.addNode(id, a);
  });
  graph.forEachEdge((key, a, s, t, _sa, _ta, undirected) => {
    if (!keep.has(s) || !keep.has(t)) return;
    if (undirected) out.addUndirectedEdgeWithKey(key, s, t, a);
    else out.addDirectedEdgeWithKey(key, s, t, a);
  });
  return out;
}

/**
 * エゴネットワークのフィルタを、構築・射影の後のグラフに当てる（D-72）。
 *
 * - フィルタが複数あるときは、それぞれ同じ入力のグラフで届くノードを求め、その共通部分を残す
 *   （他のフィルタと同じく「かつ」。一覧の順に左右されない）。
 * - 中心がグラフに無ければ、そのフィルタの届くノードは空になり、結果は 0 件になる。理由を `notes` に返す。
 * - 向き（`out`・`in`）は有向のエッジにだけ効く。グラフに有向のエッジが 1 本も無ければ、
 *   両方の向きとしてたどり、`direction-ignored` を返す。
 *
 * @param graph - 構築・射影の後のグラフ（書き換えない）
 * @param filters - フィルタの一覧（`ego` 以外は無視する）
 * @param context - 中心が無いときの理由を調べる手がかり
 * @returns エゴネットワークのグラフと注意
 *
 * @example
 * ```ts
 * const { graph: ego } = applyEgo(projected, state.filters, { inData: (id) => ids.has(id) });
 * ```
 */
export function applyEgo(
  graph: RelataGraph,
  filters: readonly FilterDef[],
  context: EgoContext,
): EgoResult {
  const egos = egoFilters(filters);
  // 【なぜ】エゴが無ければ入力の参照をそのまま返す。配置や指標が「同じグラフ」として再利用できるように。
  if (egos.length === 0) return { graph, notes: [] };

  const notes: EgoNote[] = [];
  // 【なぜ】graphology の `directedSize` は有向のエッジの本数。無向のデータや射影の後は 0 になる。
  const hasDirected = graph.directedSize > 0;
  // 【なぜ】共通部分は「まだ 1 件も見ていない」を undefined で表す（空集合と区別するため）。
  let keep: ReadonlySet<string> | undefined;
  for (const f of egos) {
    let reached: Set<string>;
    if (graph.hasNode(f.center)) {
      if (f.direction !== 'both' && !hasDirected)
        notes.push({ code: 'direction-ignored', filterId: f.id });
      reached = reach(graph, f.center, f.depth, hasDirected ? f.direction : 'both');
    } else {
      notes.push({ code: 'center-absent', filterId: f.id, cause: absentCause(f.center, context) });
      reached = new Set();
    }
    keep = keep === undefined ? reached : intersect(keep, reached);
  }
  // 【なぜ】中心がどれもあるのに共通部分が空なら、その理由を示す（一般の「ノードがありません」では原因が分からない。
  //   NFR-07。PR #70 の C-04）。どのエゴの行にも出せるよう、エゴごとに 1 件ずつ返す。
  if (keep?.size === 0 && !notes.some((n) => n.code === 'center-absent'))
    for (const f of egos) notes.push({ code: 'no-overlap', filterId: f.id });
  return { graph: induced(graph, keep ?? new Set()), notes };
}

// 2 つの集合の共通部分。a の順を保つ。
function intersect(a: ReadonlySet<string>, b: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  for (const x of a) if (b.has(x)) out.add(x);
  return out;
}

// 中心がグラフに無い理由。まとめ方が違う → データに無い → 射影で落ちた → 他のフィルタで消えた、の順に調べる。
function absentCause(
  center: NodeId,
  context: EgoContext,
): 'filtered' | 'projected' | 'not-in-data' | 'grouping' {
  if (context.otherGrouping?.(center) === true) return 'grouping';
  if (!context.inData(center)) return 'not-in-data';
  if (context.inBaseGraph?.(center) === true) return 'projected';
  return 'filtered';
}

/**
 * エゴネットワークのグラフに合わせて、絞り込みの結果（表・年表・件数が使う集合）を狭める（D-72 の補足）。
 *
 * - ノード: エゴのグラフのノードと、そのエッジの根拠の元のエッジの端点（射影の仲介ノード、例: 組織）。
 * - エッジ: 射影しているときは、エゴのグラフのエッジの根拠になった元のエッジだけ。射影していないときは、
 *   元の絞り込みの結果のうち、両端が上のノードに入るもの。
 * - 件数の「表示」を数え直す。全体の件数と、欠損で除いた件数（FR-FL-06）は元のまま。
 *
 * 【なぜ】エゴは「適用中のフィルタ」にチップとして並ぶ。図だけが絞られて表や件数がそのままだと、
 *   一覧と実際の表示がずれて見える（filter-audit #2、#3 と同じ種類の食い違い）。
 *   射影のときは、仲介ノード（組織など）も根拠として表に残す。人物だけにすると、なぜつながるのかを表で追えない。
 *   射影のときのエッジを根拠に限るのは、図（射影の結果）と表の根拠を一致させるため。同じ組織の 2 人の間の師弟関係
 *   のように、射影に使っていない関係は出さない（2026-12-04 の利用者の決定。PR #70 の C-01）。
 *   射影しないときに「両端が残るもの」で選ぶのは、`buildGraph` が入れない自己ループも表に残すため。
 *
 * 計算量: O(V + E)。
 *
 * @param dataset - データセット
 * @param base - エゴの前の絞り込みの結果（`applyFilters`）
 * @param egoGraph - `applyEgo` の結果のグラフ
 * @param projected - エゴのグラフが射影の結果か
 * @param expand - グラフのノードを元のノードに戻す関数（地点でまとめたとき。D-73）。省略すればそのまま
 * @param innerEvidence - グラフのノード（地点）の中の関係の元のエッジ ID を返す関数（地点でまとめたとき）。
 *   図の線にはしないが、残った地点の根拠として表・件数に入れる（PR #78 の決定、案 A）。省略できる
 * @returns 狭めた結果
 */
export function egoFilterResult(
  dataset: Dataset,
  base: FilterResult,
  egoGraph: RelataGraph,
  projected: boolean,
  expand?: (id: NodeId) => readonly NodeId[],
  innerEvidence?: (id: NodeId) => readonly EdgeId[],
): FilterResult {
  const endpoints = new Map<EdgeId, readonly [NodeId, NodeId]>();
  for (const e of dataset.edges) endpoints.set(e.id, [e.source, e.target]);
  const nodeIds = new Set<NodeId>();
  // 根拠の元のエッジ: 図のエッジの `edgeIds` と、地点の中の関係（線にしないもの）。
  const evidence = new Set<EdgeId>();
  // 【TS】グラフのノードキーは string。NodeId は目印付きの string（ブランド型）なので、元の ID に戻すために変換する。
  egoGraph.forEachNode((key) => {
    const id = toNodeId(key);
    if (expand === undefined) nodeIds.add(id);
    else for (const m of expand(id)) if (base.nodeIds.has(m)) nodeIds.add(m);
    for (const e of innerEvidence?.(id) ?? []) evidence.add(e);
  });
  egoGraph.forEachEdge((_key, attrs) => {
    for (const id of attrs.edgeIds) evidence.add(id);
  });
  for (const id of evidence) {
    const ends = endpoints.get(id);
    if (ends === undefined) continue;
    if (base.nodeIds.has(ends[0])) nodeIds.add(ends[0]);
    if (base.nodeIds.has(ends[1])) nodeIds.add(ends[1]);
  }
  const edgeIds = new Set<EdgeId>();
  if (projected) {
    // データの順に入れる（表の順を決定的にする。NFR-08）。
    for (const e of dataset.edges) {
      if (evidence.has(e.id) && base.edgeIds.has(e.id)) edgeIds.add(e.id);
    }
  } else {
    for (const e of dataset.edges) {
      if (base.edgeIds.has(e.id) && nodeIds.has(e.source) && nodeIds.has(e.target))
        edgeIds.add(e.id);
    }
  }
  return {
    nodeIds,
    edgeIds,
    missingExcluded: base.missingExcluded,
    counts: {
      nodes: { shown: nodeIds.size, total: base.counts.nodes.total },
      edges: { shown: edgeIds.size, total: base.counts.edges.total },
    },
  };
}
