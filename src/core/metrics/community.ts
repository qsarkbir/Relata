/**
 * Louvain 法によるコミュニティの検出と、モジュラリティの計算（FR-MT-06、設計書 §7.3、D-71）。
 *
 * # 入力の扱い
 * - 向きは無視する（有向・混在のグラフも無向とみなす。D-71）。同じ 2 点間のエッジは向きを問わず 1 本にまとめ、
 *   重みを足す（例: a→b が 2、b→a が 3 なら、無向 a-b は 5）。混在グラフの無向エッジは 1 本のまま数える
 *   （他の指標のように両向きの 2 本にはしない。2 本にすると重みが 2 倍に数えられるため）。
 * - 重みを使う（D-71）。重み 0 のエッジは何も足さない（除いたのと同じ）。負の重みと有限でない重みは計算しない。
 * - 自己ループは残す。モジュラリティは networkx の `modularity` と同じ数え方（自己ループの重みは内部の重みに
 *   1 回、次数に 2 回数える）。
 * - 孤立ノード（重みの合計が 0 のノード）は、それぞれ 1 つのコミュニティになる。
 *
 * # 再現性（NFR-08）
 * 結果は、乱数と、ノード・エッジを調べる順に左右される。乱数は種を固定した mulberry32 にし、ノードは
 * ID のコードユニット順、エッジは端点の順位の順に graphology のグラフへ入れる。データの行の順が違っても、
 * 同じグラフと種からは同じ分割になる。
 *
 * # 番号
 * コミュニティは大きい順に 1, 2, 3…と番号を付ける。同じ大きさなら、含むノードの ID の最小（コードユニット順）で
 * 並べる。【なぜ】ライブラリが返す番号は調べた順で、意味が無い。大きい順にすれば、色（Okabe-Ito の 8 色）が
 * 大きいコミュニティから順に当たり、9 番目以降の小さなものだけが灰色になる（D-23）。
 */
import Graph from 'graphology';
import louvain from 'graphology-communities-louvain';
import type { GraphSnapshot } from '../graph';
import { mulberry32 } from '../util/random';
import { orderIndependentSum } from '../util/sum';
import type { CommunityOptions } from './types';

/** 無向にまとめたエッジ 1 本（端点は添字。`a <= b`）。 */
interface UndirectedEdge {
  readonly a: number;
  readonly b: number;
  readonly w: number;
}

/** コミュニティの検出の結果。 */
export interface CommunityResult {
  /** ノードの順（`snapshot.nodes` の順）に並んだ、コミュニティの番号（1 から）。 */
  readonly community: readonly number[];
  /** コミュニティの数（孤立ノードの 1 つずつも数える）。 */
  readonly count: number;
  /** 分割のモジュラリティ。重みの合計が 0（エッジが無いなど）なら null（定義できない）。 */
  readonly modularity: number | null;
}

/**
 * スナップショットのエッジを、向きを無視した無向のエッジにまとめる。計算量 O(E)。
 *
 * @param snapshot - グラフのスナップショット
 * @param index - ノード ID → 添字
 * @returns まとめたエッジ（重みを足したもの）。負の重みか有限でない重み、または足すと有限でなくなる重みがあれば null
 */
function undirectedEdges(
  snapshot: GraphSnapshot,
  index: ReadonlyMap<string, number>,
): UndirectedEdge[] | null {
  const n = index.size;
  // 【なぜ】対のキーは整数（小さい添字 × n + 大きい添字）にする。ID を文字でつなぐと、区切りの文字を含む ID で
  // 別の対と衝突しうる（filter-audit #9）。
  const merged = new Map<number, { a: number; b: number; ws: number[] }>();
  for (const e of snapshot.edges) {
    const s = index.get(e.source);
    const t = index.get(e.target);
    if (s === undefined || t === undefined) {
      throw new Error(`エッジ ${String(e.key)} の端点がノードにありません`);
    }
    const w = e.attributes?.weight ?? 1;
    if (!Number.isFinite(w) || w < 0) return null;
    const a = Math.min(s, t);
    const b = Math.max(s, t);
    const key = a * n + b;
    const hit = merged.get(key);
    if (hit === undefined) merged.set(key, { a, b, ws: [w] });
    else hit.ws.push(w);
  }
  // 【なぜ】同じ 2 点の重みは、小さい順に足す。往復と無向のエッジが混ざると、足す順で末尾の桁が変わり
  // （`(0.1 + 0.2) + 0.3` と `(0.3 + 0.2) + 0.1`）、Louvain 法の判定の境目で分割まで変わりうる（NFR-08）。
  const edges: UndirectedEdge[] = [];
  let total = 0;
  for (const { a, b, ws } of merged.values()) {
    const w = orderIndependentSum(ws);
    total += w;
    // 【なぜ】1 つずつは有限でも、足すと Infinity になりうる（1e308 + 1e308）。次数（和の 2 倍まで）も
    // 有限に収まらないと、モジュラリティが NaN になる。他の指標の負の重みと同じく、定義できないとする。
    if (!Number.isFinite(w) || !Number.isFinite(2 * total)) return null;
    edges.push({ a, b, w });
  }
  return edges;
}

/**
 * 分割のモジュラリティ（Newman と Girvan、2004、"Finding and evaluating community structure in networks"。
 * 解像度は Reichardt と Bornholdt、2006）を求める。networkx の `modularity`（無向）と同じ式。計算量 O(V + E)。
 *
 * Q = Σ_c [ L_c / m − γ (d_c / 2m)² ]
 * - m: 重みの合計（自己ループも 1 回）
 * - L_c: コミュニティ c の内側のエッジの重みの合計（自己ループも 1 回）
 * - d_c: c のノードの重み付き次数の合計（自己ループは 2 回）
 * - γ: 解像度
 *
 * @param nodeCount - ノード数
 * @param edges - 無向のエッジ
 * @param community - ノードの添字 → コミュニティの番号
 * @param resolution - 解像度 γ
 * @returns モジュラリティ。重みの合計が 0 なら null
 */
function modularityOf(
  nodeCount: number,
  edges: readonly UndirectedEdge[],
  community: readonly number[],
  resolution: number,
): number | null {
  let m = 0;
  const degree = new Float64Array(nodeCount);
  // 手順 1: 重みの合計 m と、ノードごとの重み付き次数を求める。
  for (const { a, b, w } of edges) {
    m += w;
    degree[a] = (degree[a] ?? 0) + w;
    degree[b] = (degree[b] ?? 0) + w;
  }
  if (!(m > 0)) return null;
  // 手順 2: コミュニティごとに、内側の重み L_c と次数の合計 d_c を足し上げる。
  const inner = new Map<number, number>();
  const total = new Map<number, number>();
  for (const { a, b, w } of edges) {
    const ca = community[a];
    if (ca !== undefined && ca === community[b]) inner.set(ca, (inner.get(ca) ?? 0) + w);
  }
  for (let v = 0; v < nodeCount; v++) {
    const c = community[v];
    if (c !== undefined) total.set(c, (total.get(c) ?? 0) + (degree[v] ?? 0));
  }
  // 手順 3: 式のとおりに足す。番号の小さい順に足す。
  // 【なぜ】浮動小数点の足し算は順に左右される（結合法則が成り立たない）。番号の順に足せば、行の順が違う
  // ファイルでも、末尾の桁まで同じ値になる（NFR-08）。
  let q = 0;
  for (const c of [...total.keys()].sort((x, y) => x - y)) {
    const d = total.get(c) ?? 0;
    q += (inner.get(c) ?? 0) / m - resolution * (d / (2 * m)) ** 2;
  }
  return q;
}

/**
 * 決めた分割のモジュラリティを求める（`detectCommunities` と同じ数え方。検算と正解値のテストに使う）。
 * 計算量 O(V + E)。
 *
 * @param snapshot - グラフのスナップショット
 * @param communityOf - ノード ID → コミュニティの番号（どの番号でもよい。同じ番号が同じコミュニティ）
 * @param resolution - 解像度
 * @returns モジュラリティ。重みの合計が 0、または重みが不正なら null
 */
export function partitionModularity(
  snapshot: GraphSnapshot,
  communityOf: (id: string) => number,
  resolution: number,
): number | null {
  const index = new Map<string, number>();
  snapshot.nodes.forEach((node, i) => index.set(node.key, i));
  const edges = undirectedEdges(snapshot, index);
  if (edges === null) return null;
  return modularityOf(
    snapshot.nodes.length,
    edges,
    snapshot.nodes.map((node) => communityOf(node.key)),
    resolution,
  );
}

/**
 * Louvain 法でコミュニティを検出する（Blondel ほか、2008、"Fast unfolding of communities in large networks"）。
 *
 * 実装は graphology-communities-louvain 2.0.2（MIT）。手順の要旨:
 * 1. 各ノードを 1 つずつのコミュニティにする。
 * 2. ノードを 1 つずつ見て、隣のコミュニティへ移したときのモジュラリティの増え方が最大の先へ移す。
 *    増えなくなるまで繰り返す（局所移動）。
 * 3. コミュニティを 1 つの点にまとめたグラフを作り、2 へ戻る。まとめても変わらなくなったら終わる。
 * 計算量はおおむね O(E log V)（Blondel ほかの実測による。最悪の場合の上界は知られていない）。
 *
 * @param snapshot - グラフのスナップショット
 * @param options - 解像度と乱数の種
 * @returns ノードの順のコミュニティの番号、数、モジュラリティ。重みが不正なら null
 *
 * @example
 * ```ts
 * const r = detectCommunities(toSnapshot(graph), { resolution: 1, seed: 1 });
 * if (r !== null) console.log(r.count, r.modularity);
 * ```
 */
export function detectCommunities(
  snapshot: GraphSnapshot,
  options: CommunityOptions,
): CommunityResult | null {
  const ids = snapshot.nodes.map((node) => node.key);
  const n = ids.length;
  const index = new Map<string, number>();
  ids.forEach((id, i) => index.set(id, i));
  const edges = undirectedEdges(snapshot, index);
  if (edges === null) return null;

  // 手順 1: ノードを ID のコードユニット順に並べ、順位を付ける（行の順に左右されないため）。
  // 【なぜ】`localeCompare` ではなく `<` で比べる。言語の設定で並びが変わらないようにする（NFR-08）。
  const order = ids
    .map((_, i) => i)
    .sort((x, y) => {
      const a = ids[x] ?? '';
      const b = ids[y] ?? '';
      return a < b ? -1 : a > b ? 1 : 0;
    });
  const rank = new Int32Array(n);
  order.forEach((v, r) => {
    rank[v] = r;
  });

  // 手順 2: graphology の無向グラフを作る。キーは順位の文字列（ID が `__proto__` などでも値を失わない）。
  // 重み 0 のエッジは入れない（何も足さないので、除いても同じ）。
  // 【TS】`Graph<ノードの属性, エッジの属性>` はジェネリクス。型引数で属性の形を決めると、`weight` の読み書きが
  //       型検査される。`Record<string, never>` は「どのキーにも値を持てない」型で、ノードに属性を持たせないことを表す。
  const g = new Graph<Record<string, never>, { weight: number }>({
    type: 'undirected',
    multi: false,
    allowSelfLoops: true,
  });
  for (let r = 0; r < n; r++) g.addNode(String(r));
  const positive = edges
    .filter((e) => e.w > 0)
    .map((e) => {
      const ra = rank[e.a] ?? 0;
      const rb = rank[e.b] ?? 0;
      return { lo: Math.min(ra, rb), hi: Math.max(ra, rb), w: e.w };
    })
    .sort((x, y) => x.lo - y.lo || x.hi - y.hi);
  for (const e of positive) g.addEdge(String(e.lo), String(e.hi), { weight: e.w });

  // 手順 3: Louvain 法。重みの合計が 0 なら、ライブラリはモジュラリティを NaN にするので呼ばずに 1 つずつにする。
  const raw = new Int32Array(n);
  if (positive.length === 0) {
    for (let v = 0; v < n; v++) raw[v] = v;
  } else {
    const mapping = louvain(g, {
      getEdgeWeight: 'weight',
      resolution: options.resolution,
      rng: mulberry32(options.seed),
    });
    for (let v = 0; v < n; v++) {
      const key = String(rank[v] ?? 0);
      // 【なぜ】`Object.hasOwn` で自分自身のキーだけを読む。
      const c: unknown = Object.hasOwn(mapping, key) ? mapping[key] : undefined;
      if (typeof c !== 'number') throw new Error('Louvain 法の結果にノードがありません');
      raw[v] = c;
    }
  }

  // 手順 4: 番号を付け直す（大きい順、同じ大きさなら含むノードの ID の最小の順）。O(V log V)。
  const groups = new Map<number, { size: number; minRank: number }>();
  for (let v = 0; v < n; v++) {
    const c = raw[v] ?? 0;
    const r = rank[v] ?? 0;
    const hit = groups.get(c);
    if (hit === undefined) groups.set(c, { size: 1, minRank: r });
    else {
      hit.size += 1;
      hit.minRank = Math.min(hit.minRank, r);
    }
  }
  // 【なぜ】順位は ID のコードユニット順なので、順位の最小が「ID の最小」になる。
  const sorted = [...groups.entries()].sort(
    (x, y) => y[1].size - x[1].size || x[1].minRank - y[1].minRank,
  );
  const number = new Map<number, number>();
  sorted.forEach(([c], i) => number.set(c, i + 1));
  const community = Array.from(raw, (c) => number.get(c) ?? 0);

  // 手順 5: モジュラリティは、付け直した番号で自前の式から求める（networkx と同じ数え方で検算できるように）。
  // 【なぜ】足す順を行の順に左右させないため、ノードとエッジを順位の順に並べ替えた形で渡す（NFR-08）。
  const byRank = new Array<number>(n);
  for (let v = 0; v < n; v++) byRank[rank[v] ?? 0] = community[v] ?? 0;
  return {
    community,
    count: sorted.length,
    modularity: modularityOf(
      n,
      positive.map((e) => ({ a: e.lo, b: e.hi, w: e.w })),
      byRank,
      options.resolution,
    ),
  };
}
