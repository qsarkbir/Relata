/**
 * コミュニティ（Louvain 法）のテスト（FR-MT-06、D-71、NFR-08）。
 *
 * 正解値は tests/golden/community/generate.py が networkx で作った golden.json。
 * Louvain 法は実装と乱数で分割が少し変わるので、分割そのものは networkx と比べない（D-71）。代わりに、
 * (1) 決めた分割のモジュラリティが networkx と一致すること、(2) 自分の分割のモジュラリティが networkx の
 * Louvain 法の最良の値を大きく下回らないこと、(3) 構造のはっきりしたグラフで期待の分割になることを確かめる。
 */
import { describe, expect, it } from 'vitest';
import Graph from 'graphology';
import golden from '../../../tests/golden/community/golden.json';
import { toNodeTypeId, type NodeTypeId } from '../model';
import {
  toSnapshot,
  type GraphSnapshot,
  type RelataEdgeAttributes,
  type RelataGraph,
  type RelataNodeAttributes,
} from '../graph';
import { detectCommunities, partitionModularity } from './community';
import { computeMetrics } from './compute';
import { DEFAULT_COMMUNITY_OPTIONS, isCommunityOptions, type MetricOutcome } from './types';

interface GoldenEdge {
  source: string;
  target: string;
  weight: number;
  directed: boolean;
}
interface GoldenPartition {
  communities: string[][];
  resolution: number;
  modularity: number;
}
interface GoldenCase {
  type: 'directed' | 'undirected' | 'mixed';
  nodes: string[];
  edges: GoldenEdge[];
  expected?: string[][];
  partitions: GoldenPartition[];
  louvainBest: Record<string, number>;
}
// 理由: 形は generate.py が保証している。形が違えば、下のテストが値の欠けで失敗する。
const cases = golden.cases as unknown as Record<string, GoldenCase>;

const PERSON = toNodeTypeId('person');

/**
 * テスト用のスナップショットを作る。
 * @param type - グラフの種類
 * @param nodes - ノード ID（この順でグラフに入れる）
 * @param edges - エッジ
 * @param typeOf - ノード ID → ノード型
 * @returns スナップショット
 */
function snapshotOf(
  type: 'directed' | 'undirected' | 'mixed',
  nodes: readonly string[],
  edges: readonly GoldenEdge[],
  typeOf: (id: string) => NodeTypeId = () => PERSON,
): GraphSnapshot {
  const g: RelataGraph = new Graph<
    RelataNodeAttributes,
    RelataEdgeAttributes,
    Record<string, never>
  >({ type, multi: false, allowSelfLoops: true });
  for (const id of nodes) g.addNode(id, { label: id, type: typeOf(id) });
  edges.forEach((e, i) => {
    const attrs: RelataEdgeAttributes = {
      weight: e.weight,
      count: 1,
      edgeIds: [],
      directed: e.directed,
      missingWeightCount: 0,
    };
    // 【なぜ】混在グラフでは、同じ 2 点間に無向と有向のエッジが両方ありうる（D-30 の mixed_overlap）。
    if (type === 'undirected' || !e.directed)
      g.addUndirectedEdgeWithKey(`e${String(i)}`, e.source, e.target, attrs);
    else g.addDirectedEdgeWithKey(`e${String(i)}`, e.source, e.target, attrs);
  });
  return toSnapshot(g);
}

function goldenCase(name: string): GoldenCase {
  const c = cases[name];
  if (c === undefined) throw new Error(`正解値にケースがありません: ${name}`);
  return c;
}

function goldenSnapshot(name: string): GraphSnapshot {
  const c = goldenCase(name);
  return snapshotOf(c.type, c.nodes, c.edges);
}

function ok<T>(outcome: MetricOutcome<T> | undefined): T {
  if (outcome === undefined) throw new Error('指標が結果にありません');
  if (!outcome.ok) throw new Error(`指標が失敗: ${outcome.code} ${outcome.message}`);
  return outcome.value;
}

/**
 * 分割を「ノード ID の集合の集合」にして比べられる形にする（番号の付け方に左右されない）。
 * @param ids - ノード ID（結果の順）
 * @param numbers - コミュニティの番号
 * @returns 各コミュニティのノード ID を並べた文字列の、並べ替えた一覧
 */
function groupsOf(ids: readonly string[], numbers: readonly number[]): string[] {
  const groups = new Map<number, string[]>();
  ids.forEach((id, i) => {
    const c = numbers[i] ?? -1;
    groups.set(c, [...(groups.get(c) ?? []), id]);
  });
  return [...groups.values()].map((g) => [...g].sort().join(',')).sort();
}

describe('FR-MT-06: 決めた分割のモジュラリティが networkx の modularity と一致する', () => {
  for (const [name, c] of Object.entries(cases)) {
    it(`FR-MT-06: ${name}（${c.type}）`, () => {
      const snapshot = goldenSnapshot(name);
      for (const p of c.partitions) {
        const of = new Map<string, number>();
        p.communities.forEach((members, i) => {
          for (const id of members) of.set(id, i);
        });
        const got = partitionModularity(snapshot, (id) => of.get(id) ?? -1, p.resolution);
        if (got === null) throw new Error('モジュラリティが求まりません');
        expect(Math.abs(got - p.modularity), `解像度 ${String(p.resolution)}`).toBeLessThan(
          Math.max(1e-9, 1e-9 * Math.abs(p.modularity)),
        );
      }
    });
  }
});

describe('FR-MT-06: Louvain 法の分割', () => {
  for (const [name, c] of Object.entries(cases)) {
    for (const resolution of [1, 0.5, 2]) {
      it(`FR-MT-06: ${name} の解像度 ${String(resolution)}: 報告するモジュラリティは分割から求めた値と同じで、networkx の最良の値を 0.02 より下回らない`, () => {
        const snapshot = goldenSnapshot(name);
        const r = detectCommunities(snapshot, { resolution, seed: 1 });
        if (r === null) throw new Error('検出できません');
        const ids = snapshot.nodes.map((n) => n.key);
        const of = new Map(ids.map((id, i) => [id, r.community[i] ?? -1]));
        const recomputed = partitionModularity(snapshot, (id) => of.get(id) ?? -1, resolution);
        // 【なぜ】足す順が違う（行の順と ID の順）ので、末尾の桁だけ違いうる。
        expect(Math.abs((r.modularity ?? Number.NaN) - (recomputed ?? Number.NaN))).toBeLessThan(
          1e-12,
        );
        const best = c.louvainBest[String(resolution)];
        if (best === undefined) throw new Error('正解値がありません');
        expect(r.modularity ?? -Infinity).toBeGreaterThan(best - 0.02);
      });
    }
  }

  it('FR-MT-06: クリークを細くつないだ輪では、クリークごとに分かれる', () => {
    const c = goldenCase('ring_of_cliques');
    const snapshot = goldenSnapshot('ring_of_cliques');
    const r = detectCommunities(snapshot, DEFAULT_COMMUNITY_OPTIONS);
    if (r === null) throw new Error('検出できません');
    const ids = snapshot.nodes.map((n) => n.key);
    expect(groupsOf(ids, r.community)).toEqual(
      (c.expected ?? []).map((g) => [...g].sort().join(',')).sort(),
    );
    expect(r.count).toBe(4);
  });

  it('FR-MT-06: 空手クラブ（Zachary 1977）は 3〜4 個のコミュニティに分かれ、モジュラリティは 0.4 を超える', () => {
    const r = detectCommunities(goldenSnapshot('karate'), DEFAULT_COMMUNITY_OPTIONS);
    if (r === null) throw new Error('検出できません');
    expect(r.count).toBeGreaterThanOrEqual(3);
    expect(r.count).toBeLessThanOrEqual(4);
    expect(r.modularity ?? 0).toBeGreaterThan(0.4);
  });
});

describe('FR-MT-06: 番号の付け方（D-71）', () => {
  it('FR-MT-06: 大きい順に 1, 2, 3…。同じ大きさなら、含むノードの ID の最小の順', () => {
    // 大きさ 4 の塊（z1〜z4）と、大きさ 3 の塊が 2 つ（b?、a?）。行の順は番号に関わらない。
    const clique = (names: string[]): GoldenEdge[] =>
      names.flatMap((s, i) =>
        names.slice(i + 1).map((t) => ({ source: s, target: t, weight: 1, directed: false })),
      );
    const nodes = ['b1', 'b2', 'b3', 'z1', 'z2', 'z3', 'z4', 'a1', 'a2', 'a3'];
    const edges = [
      ...clique(['b1', 'b2', 'b3']),
      ...clique(['z1', 'z2', 'z3', 'z4']),
      ...clique(['a1', 'a2', 'a3']),
    ];
    const snapshot = snapshotOf('undirected', nodes, edges);
    const r = detectCommunities(snapshot, DEFAULT_COMMUNITY_OPTIONS);
    if (r === null) throw new Error('検出できません');
    const byId = new Map(snapshot.nodes.map((n, i) => [n.key, r.community[i]]));
    expect(byId.get('z1')).toBe(1);
    expect(byId.get('a1')).toBe(2);
    expect(byId.get('b1')).toBe(3);
  });

  it('FR-MT-06: 孤立ノードは 1 つずつのコミュニティになり、数に含める', () => {
    const snapshot = snapshotOf(
      'undirected',
      ['a', 'b', 'c', 'x', 'y'],
      [
        { source: 'a', target: 'b', weight: 1, directed: false },
        { source: 'b', target: 'c', weight: 1, directed: false },
        { source: 'a', target: 'c', weight: 1, directed: false },
      ],
    );
    const r = detectCommunities(snapshot, DEFAULT_COMMUNITY_OPTIONS);
    expect(r?.community).toEqual([1, 1, 1, 2, 3]);
    expect(r?.count).toBe(3);
  });

  it('FR-MT-06: エッジが無い（重みの合計が 0）ときは 1 つずつにし、モジュラリティは定義できない', () => {
    const snapshot = snapshotOf(
      'undirected',
      ['b', 'a', 'c'],
      [{ source: 'a', target: 'b', weight: 0, directed: false }],
    );
    const r = detectCommunities(snapshot, DEFAULT_COMMUNITY_OPTIONS);
    // 番号は ID の順（a、b、c）。並びはスナップショットの順（b、a、c）。
    expect(r?.community).toEqual([2, 1, 3]);
    expect(r?.modularity).toBeNull();
    const m = computeMetrics(snapshot);
    expect(ok(m.node.community)).toEqual([2, 1, 3]);
    expect(ok(m.global.communityCount)).toBe(3);
    const q = m.global.modularity;
    expect(q?.ok).toBe(false);
    if (q !== undefined && !q.ok) expect(q.code).toBe('notDefined');
  });
});

describe('NFR-08: 同じグラフと種なら同じ分割になる', () => {
  it('NFR-08: ノードとエッジの並びを変えても、同じ種なら同じ分割と番号になる', () => {
    const c = goldenCase('karate');
    const a = snapshotOf(c.type, c.nodes, c.edges);
    const b = snapshotOf(c.type, [...c.nodes].reverse(), [...c.edges].reverse());
    const ra = detectCommunities(a, DEFAULT_COMMUNITY_OPTIONS);
    const rb = detectCommunities(b, DEFAULT_COMMUNITY_OPTIONS);
    const mapOf = (s: GraphSnapshot, numbers: readonly number[] | undefined) =>
      new Map(s.nodes.map((n, i) => [n.key, numbers?.[i]]));
    expect(mapOf(b, rb?.community)).toEqual(mapOf(a, ra?.community));
    expect(rb?.modularity).toBe(ra?.modularity);
  });

  it('NFR-08: 同じ 2 点の小数の重み（往復と無向）を、どの順に並べても末尾の桁まで同じモジュラリティになる', () => {
    // 【なぜ】(0.1 + 0.2) + 0.3 は 0.6000000000000001、(0.3 + 0.2) + 0.1 は 0.6。足す順を決めないと、
    // 行の順だけで値が変わる（レビュー M-02）。
    const pair: GoldenEdge[] = [
      { source: 'a', target: 'b', weight: 0.1, directed: true },
      { source: 'b', target: 'a', weight: 0.2, directed: true },
      { source: 'a', target: 'b', weight: 0.3, directed: false },
    ];
    const rest: GoldenEdge[] = [{ source: 'c', target: 'd', weight: 0.1, directed: false }];
    const orders = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ];
    const results = orders.map((order) => {
      const edges = [...order.map((i) => pair[i]).filter((e) => e !== undefined), ...rest];
      const snapshot = snapshotOf('mixed', ['a', 'b', 'c', 'd'], edges);
      const r = detectCommunities(snapshot, DEFAULT_COMMUNITY_OPTIONS);
      // 分割は決まった 1 つの分割で、モジュラリティも同じ分割から自前で求めて比べる。
      const fixed = partitionModularity(snapshot, (id) => (id < 'c' ? 1 : 2), 1);
      return { community: r?.community, modularity: r?.modularity, fixed };
    });
    for (const r of results) {
      expect(r.community).toEqual(results[0]?.community);
      expect(Object.is(r.modularity, results[0]?.modularity)).toBe(true);
      expect(Object.is(r.fixed, results[0]?.fixed)).toBe(true);
    }
  });

  it('NFR-08: 2 回計算しても同じ結果になる', () => {
    const s = goldenSnapshot('karate');
    expect(detectCommunities(s, { resolution: 1, seed: 7 })).toEqual(
      detectCommunities(s, { resolution: 1, seed: 7 }),
    );
  });

  it('FR-MT-06: 解像度を上げるとコミュニティは減らない', () => {
    const s = goldenSnapshot('karate');
    const low = detectCommunities(s, { resolution: 0.5, seed: 1 });
    const high = detectCommunities(s, { resolution: 2, seed: 1 });
    expect(high?.count ?? 0).toBeGreaterThanOrEqual(low?.count ?? 0);
  });
});

describe('FR-MT-06: 指標の計算への組み込み', () => {
  it('FR-MT-06: ノードの指標 community と、全体の指標 modularity・communityCount が同じ分割から出る', () => {
    const s = goldenSnapshot('weighted_selfloop');
    const m = computeMetrics(s, { community: { resolution: 1, seed: 3 } });
    const r = detectCommunities(s, { resolution: 1, seed: 3 });
    expect(ok(m.node.community)).toEqual(r?.community);
    expect(ok(m.global.modularity)).toBe(r?.modularity);
    expect(ok(m.global.communityCount)).toBe(r?.count);
  });

  it('FR-MT-06: 有向グラフでは、向きを無視したことを注意に含める', () => {
    const m = computeMetrics(goldenSnapshot('directed_reciprocal'));
    const note = m.notes.find((n) => n.code === 'directedAsUndirected');
    expect(note?.nodeMetrics).toContain('community');
    expect(note?.globalMetrics).toEqual(expect.arrayContaining(['modularity', 'communityCount']));
  });

  it('FR-MT-05: ノード型が 2 種類以上なら、コミュニティとモジュラリティにも注意を出す', () => {
    const c = goldenCase('weighted_selfloop');
    const s = snapshotOf(c.type, c.nodes, c.edges, (id) =>
      id < 'd' ? PERSON : toNodeTypeId('place'),
    );
    const note = computeMetrics(s).notes.find((n) => n.code === 'multipleNodeTypes');
    expect(note?.nodeMetrics).toContain('community');
    expect(note?.globalMetrics).toContain('modularity');
  });

  it('FR-MT-06: 負の重みがあれば、コミュニティは定義できない失敗になる', () => {
    const s = snapshotOf(
      'undirected',
      ['a', 'b'],
      [{ source: 'a', target: 'b', weight: -1, directed: false }],
    );
    const m = computeMetrics(s, { nodeMetrics: ['community'], globalMetrics: ['modularity'] });
    expect(m.node.community?.ok).toBe(false);
    expect(m.global.modularity?.ok).toBe(false);
  });

  it('FR-MT-06: 1 本ずつは有限でも、足すと有限でなくなる重みなら、コミュニティは定義できない失敗になる', () => {
    // 【なぜ】1e308 + 1e308 は Infinity になる。そのまま渡すとモジュラリティが NaN になる（レビュー C-03）。
    const s = snapshotOf(
      'mixed',
      ['a', 'b', 'c'],
      [
        { source: 'a', target: 'b', weight: 1e308, directed: true },
        { source: 'b', target: 'a', weight: 1e308, directed: true },
        { source: 'b', target: 'c', weight: 1, directed: false },
      ],
    );
    const m = computeMetrics(s, { nodeMetrics: ['community'], globalMetrics: ['modularity'] });
    expect(m.node.community?.ok).toBe(false);
    expect(m.global.modularity?.ok).toBe(false);
    // 合計だけが大きすぎる場合（1 組ずつは有限）も同じ。
    const t = snapshotOf(
      'undirected',
      ['a', 'b', 'c'],
      [
        { source: 'a', target: 'b', weight: 1e308, directed: false },
        { source: 'b', target: 'c', weight: 1e308, directed: false },
      ],
    );
    expect(detectCommunities(t, DEFAULT_COMMUNITY_OPTIONS)).toBeNull();
  });

  it('FR-MT-07: 要求していなければ Louvain 法を計算しない（時点ごとの指標は community を求めない）', () => {
    const m = computeMetrics(goldenSnapshot('karate'), {
      nodeMetrics: ['degree'],
      globalMetrics: [],
    });
    expect(m.node.community).toBeUndefined();
    expect(m.global.modularity).toBeUndefined();
  });
});

describe('NFR-04: 5,000 ノード・20,000 エッジでの実行時間の目安', () => {
  // 【なぜ】core は Date を使えないので時間は測らない（compute.test.ts の NFR-04 と同じ）。止まらずに終わることを
  // 確かめ、実測は完了報告と compute.ts の TSDoc に書く。
  it('NFR-04: Louvain 法が終わり、すべてのノードに番号が付く', { timeout: 10000 }, () => {
    let seed = 12345;
    const rand = (n: number): number => {
      seed = (seed * 48271) % 2147483647; // MINSTD。積が 2^53 に収まる。
      return seed % n;
    };
    const nodes = Array.from({ length: 5000 }, (_, i) => `n${String(i)}`);
    const seen = new Set<string>();
    const edges: GoldenEdge[] = [];
    while (edges.length < 20000) {
      const s = rand(5000);
      const t = rand(5000);
      const key = `${String(Math.min(s, t))}-${String(Math.max(s, t))}`;
      if (s === t || seen.has(key)) continue;
      seen.add(key);
      edges.push({ source: `n${String(s)}`, target: `n${String(t)}`, weight: 1, directed: false });
    }
    const r = detectCommunities(snapshotOf('undirected', nodes, edges), DEFAULT_COMMUNITY_OPTIONS);
    expect(r?.community.every((c) => c >= 1)).toBe(true);
  });
});

describe('FR-MT-06: 設定の検査', () => {
  it('FR-MT-06: 解像度は 0.1〜10、種は 0〜2^32−1 の整数だけを受け付ける', () => {
    expect(isCommunityOptions({ resolution: 1, seed: 1 })).toBe(true);
    expect(isCommunityOptions({ resolution: 0.1, seed: 0 })).toBe(true);
    expect(isCommunityOptions({ resolution: 10, seed: 0xffffffff })).toBe(true);
    expect(isCommunityOptions({ resolution: 0.05, seed: 1 })).toBe(false);
    expect(isCommunityOptions({ resolution: 11, seed: 1 })).toBe(false);
    expect(isCommunityOptions({ resolution: Number.NaN, seed: 1 })).toBe(false);
    expect(isCommunityOptions({ resolution: 1, seed: 1.5 })).toBe(false);
    expect(isCommunityOptions({ resolution: 1, seed: -1 })).toBe(false);
    expect(isCommunityOptions({ resolution: 1 })).toBe(false);
    expect(isCommunityOptions(null)).toBe(false);
  });
});
