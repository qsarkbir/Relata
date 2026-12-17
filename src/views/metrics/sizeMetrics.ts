/**
 * ノードの大きさに割り当てられる指標（FR-VG-03、FR-MT-01、D-81）。
 *
 * 次数（合計・入・出）は図のグラフからその場で数える。中心性（媒介・近接・PageRank・固有ベクトル／HITS）は
 * 指標の Worker の計算結果から取る。どちらも `NodeSizeSource` の `metric` に ID の文字列で保存する。
 *
 * 【なぜ】中心性の ID は、表の指標の列の ID（`metricColumns` の `betweenness.value` など）と同じにする。
 * 大きさに選んだ指標を、表の同じ列（`metric:` ＋ ID）と一対一で結び付けられるようにするため。
 */
import type { GraphKind, MetricsResult } from '../../core/metrics/types';
import type { MessageKey } from '../../i18n';
import { metricColumns } from './columns';

/** その場で数える次数の指標（以前からの選択肢）。 */
export const DEGREE_SIZE_METRICS = ['degree', 'inDegree', 'outDegree'] as const;

// 【TS】`satisfies` は「この型に合うかを検査するが、変数の型はリテラルのまま残す」。
//       `as const` と組み合わせると、ID の文字列の型（'betweenness.value' など）が保たれ、
//       しかも各要素が `{ id; label; kinds }` の形であることも確かめられる。
/**
 * 計算結果から取る中心性の指標。`kinds` は、その選択肢を出すグラフの種類。
 *
 * - 無向: 媒介・近接・PageRank・固有ベクトル中心性。
 * - 有向（混在を含む）: 媒介、近接の入と出、PageRank、固有ベクトル中心性の代わりの HITS のハブと権威（D-30）。
 */
export const CENTRALITY_SIZE_METRICS = [
  {
    id: 'betweenness.value',
    label: 'metrics.betweenness',
    kinds: ['undirected', 'directed', 'mixed'],
  },
  { id: 'closeness.value', label: 'metrics.closeness', kinds: ['undirected'] },
  { id: 'closeness.value', label: 'metrics.inCloseness', kinds: ['directed', 'mixed'] },
  { id: 'closeness.outgoing', label: 'metrics.outCloseness', kinds: ['directed', 'mixed'] },
  // 【なぜ】PageRank は無向・有向のどちらにもある（2026-12-17 の利用者の依頼で追加。D-81 の補足、T4-20）。
  {
    id: 'pagerank.value',
    label: 'metrics.pagerank',
    kinds: ['undirected', 'directed', 'mixed'],
  },
  { id: 'eigenvector.value', label: 'metrics.eigenvector', kinds: ['undirected'] },
  { id: 'eigenvector.hubs', label: 'metrics.hubs', kinds: ['directed', 'mixed'] },
  { id: 'eigenvector.authorities', label: 'metrics.authorities', kinds: ['directed', 'mixed'] },
] as const satisfies readonly {
  readonly id: string;
  readonly label: MessageKey;
  readonly kinds: readonly GraphKind[];
}[];

/**
 * 種類の一覧に kind が含まれるか（リテラルのタプルを、広い型の配列として受け取る）。
 *
 * @param kinds - 選択肢を出すグラフの種類の一覧
 * @param kind - 今のグラフの種類
 * @returns 含まれれば true
 */
const has = (kinds: readonly GraphKind[], kind: GraphKind): boolean => kinds.includes(kind);

/** 中心性の指標の ID（`CENTRALITY_SIZE_METRICS` の `id` の共用体型）。 */
export type CentralitySizeMetric = (typeof CENTRALITY_SIZE_METRICS)[number]['id'];

/**
 * 指標の ID が、計算結果から取る中心性かを判定する。
 *
 * @param id - `NodeSizeSource` の `metric`
 * @returns 中心性なら true
 */
// 【TS】`id is CentralitySizeMetric` は型述語。true の分岐では id を中心性の ID の型として扱える。
export function isCentralitySizeMetric(id: string): id is CentralitySizeMetric {
  return CENTRALITY_SIZE_METRICS.some((m) => m.id === id);
}

/**
 * グラフの種類に合う、大きさの指標の選択肢を返す（次数の 3 つ ＋ 中心性）。
 *
 * @param kind - グラフの種類
 * @returns 選択肢の ID と、名前のメッセージのキー
 */
export function sizeMetricOptions(
  kind: GraphKind,
): readonly { readonly id: string; readonly label: MessageKey }[] {
  return [
    ...DEGREE_SIZE_METRICS.map((id) => ({ id, label: `graph.${id}` as const })),
    ...CENTRALITY_SIZE_METRICS.filter((m) => has(m.kinds, kind)),
  ];
}

/**
 * 指標の ID から、表示の名前のメッセージのキーを引く（凡例、左下の要約）。
 *
 * @param id - 指標の ID
 * @param kind - グラフの種類。近接中心性の名前（「入」を付けるか）に使う。分からなければ無向の名前
 * @returns メッセージのキー。知らない ID なら null（呼び出し側で ID をそのまま出す）
 */
export function sizeMetricLabel(id: string, kind: GraphKind = 'undirected'): MessageKey | null {
  for (const d of DEGREE_SIZE_METRICS) if (d === id) return `graph.${d}`;
  const all = CENTRALITY_SIZE_METRICS.filter((m) => m.id === id);
  const hit = all.find((m) => has(m.kinds, kind)) ?? all[0];
  return hit?.label ?? null;
}

/** 計算できなかったときの値（空）。null（計算中）と区別する。 */
const NONE: ReadonlyMap<string, number> = new Map();

// 【なぜ】同じ結果と同じ ID なら同じ写像を返す。図の割り当て（useMemo）を無駄に作り直さないため。
const cache = new WeakMap<MetricsResult, Map<string, ReadonlyMap<string, number>>>();

/**
 * 指標の計算結果から、中心性の値の写像（ノード ID → 値）を取り出す。
 *
 * 計算量: ノード数を n として O(n)（同じ結果と ID の 2 回目からは O(1)）。
 *
 * @param result - 指標の計算結果。無ければ null
 * @param id - 中心性の ID
 * @returns 値の写像。計算中（結果が無い）なら null。その指標を計算できなかった、またはグラフの種類に
 *   無い列（無向での HITS など）なら空の写像（すべて欠損）
 */
export function centralityValuesOf(
  result: MetricsResult | null,
  id: CentralitySizeMetric,
): ReadonlyMap<string, number> | null {
  if (result === null) return null;
  let byId = cache.get(result);
  if (byId === undefined) {
    byId = new Map();
    cache.set(result, byId);
  }
  const cached = byId.get(id);
  if (cached !== undefined) return cached;
  // 【なぜ】表の列と同じ関数で値を取る（表と図の値が食い違わない。失敗は値なしにし、0 と偽らない）。
  const column = metricColumns(result).find((c) => c.id === id);
  const values = column?.values;
  const map: ReadonlyMap<string, number> =
    values === null || values === undefined
      ? NONE
      : new Map(
          result.nodeIds.flatMap((nodeId, i): [string, number][] => {
            const v = values[i];
            return v !== undefined && Number.isFinite(v) ? [[nodeId, v]] : [];
          }),
        );
  byId.set(id, map);
  return map;
}
