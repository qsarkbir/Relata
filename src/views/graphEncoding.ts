import {
  typeStyles,
  encodeNodeSizes,
  encodeEdgeWidths,
  encodeNodeColorsByCategory,
  encodeNodeColorsByNumber,
  encodeNodeColorsByRank,
} from '../core/encode';
import type {
  EncodingSettings,
  CategoryValue,
  CategoryLegend,
  GradientLegend,
  ScaleLegend,
} from '../core/encode';
import { getAttr, toNodeId, toEdgeId } from '../core/model';
import type { Dataset, Missing, NodeId } from '../core/model';
import type { RelataGraph } from '../core/graph';
import type { SceneEncoding } from '../render';
import { isCentralitySizeMetric } from './metrics/sizeMetrics';
/** 凡例を作るための、割り当ての要約（書き出しの凡例。FR-OUT-07）。 */
export interface EncodingLegends {
  /** 大きさの凡例。定数のとき、中心性の計算中のときは null。 */
  readonly size: ScaleLegend | null;
  /**
   * 大きさを中心性にしていて、その値が無いときの理由（D-81）。`pending` は計算中、`failed` は計算できなかった
   * （中止、失敗、収束しない、そのグラフの種類に無い指標）。どちらも一定の大きさで描き、凡例に理由を出す。
   * 値があれば null。
   *
   * 【なぜ】計算できなかったことを「欠損」（破線）として描かない。史料に記録が無いことと、指標を計算できなかった
   * ことは研究上まったく違うので、混同させない（PR #83 のレビュー C-01）。
   */
  readonly sizeUnavailable: 'pending' | 'failed' | null;
  /**
   * 大きさの設定の代わりに描いている値。地図の再生中の累積次数（D-56）のときだけ。凡例の見出しと要約に使う。
   */
  readonly sizeOverride?: 'cumulativeDegree';
  /** エッジの太さの凡例。定数のときは null。 */
  readonly width: ScaleLegend | null;
  /** 色の凡例。型の色のときは `nodeType`。 */
  readonly color:
    | { readonly kind: 'nodeType' }
    | { readonly kind: 'category'; readonly attr: string; readonly legend: CategoryLegend }
    | { readonly kind: 'gradient'; readonly metric: string; readonly legend: GradientLegend }
    | { readonly kind: 'community'; readonly legend: CategoryLegend; readonly pending: boolean };
}

/**
 * コミュニティの番号（ノード ID → 1 から始まる番号）。指標の計算の結果から作る（FR-MT-06）。
 * まだ計算が終わっていなければ null。
 */
export type CommunityValues = ReadonlyMap<string, number> | null;

/**
 * 大きさに使う中心性の値（ノード ID → 値）。指標の計算の結果から作る（D-81）。
 * まだ計算が終わっていなければ null。大きさが中心性でないときは使わない。
 */
export type SizeMetricValues = ReadonlyMap<string, number> | null;

/**
 * UIの割当設定を、現在のグラフの数値と元データからシーンへ接続する。
 * @param dataset - 元データ。カテゴリの色の基準集合もここから求める
 * @param graph - 絞り込みと集計後のグラフ
 * @param settings - 保存可能な見た目設定
 * @param communities - コミュニティの番号（色を「コミュニティ」にしたときだけ使う）。計算中は null
 * @param sizeValues - 大きさに使う中心性の値（大きさを中心性にしたときだけ使う）。計算中は null
 * @returns シーンへ渡すサイズ・色・形・太さ
 */
export function graphEncoding(
  dataset: Dataset,
  graph: RelataGraph,
  settings: EncodingSettings,
  communities: CommunityValues = null,
  sizeValues: SizeMetricValues = null,
): SceneEncoding {
  return graphEncodingWithLegends(dataset, graph, settings, communities, sizeValues).encoding;
}

/**
 * `graphEncoding` と同じ割り当てに、凡例の要約を添えて返す。
 *
 * 【なぜ】凡例は図と同じ割り当てから作る（食い違うと読み手が取り違える）。計算を二重に書かず、
 * 割り当ての関数が返す凡例の情報をそのまま渡す。
 * @param dataset - 元データ
 * @param graph - 絞り込みと集計後のグラフ
 * @param settings - 保存可能な見た目設定
 * @param communities - コミュニティの番号（色を「コミュニティ」にしたときだけ使う）。計算中は null
 * @param sizeValues - 大きさに使う中心性の値（大きさを中心性にしたときだけ使う）。計算中は null
 * @returns シーンの割り当てと、凡例の要約
 */
export function graphEncodingWithLegends(
  dataset: Dataset,
  graph: RelataGraph,
  settings: EncodingSettings,
  communities: CommunityValues = null,
  sizeValues: SizeMetricValues = null,
): { readonly encoding: SceneEncoding; readonly legends: EncodingLegends } {
  const styles = typeStyles(dataset.nodeTypes, settings.nodeShape);
  const ids = graph.nodes().map(toNodeId);
  const nodes = new Map(dataset.nodes.map((node) => [node.id, node]));
  const numeric = (kind: 'attr' | 'metric', key: string): Map<NodeId, number | Missing> =>
    new Map<NodeId, number | Missing>(
      ids.map((id) => {
        if (kind === 'metric') {
          // 中心性は指標の Worker の結果から取る。値の無いノード（計算できなかった等）は欠損にする（0 と偽らない）。
          if (isCentralitySizeMetric(key))
            return [id, sizeValues?.get(id) ?? { kind: 'missing', reason: 'unrecorded' }];
          const value =
            key === 'degree'
              ? graph.degree(id)
              : key === 'inDegree'
                ? graph.inDegree(id)
                : key === 'outDegree'
                  ? graph.outDegree(id)
                  : undefined;
          return [id, value ?? { kind: 'missing', reason: 'unrecorded' }];
        }
        const node = nodes.get(id);
        const attr = node === undefined ? undefined : getAttr(node.attrs, key);
        if (attr?.kind === 'missing') return [id, attr];
        if (attr?.kind === 'value') {
          const values = Array.isArray(attr.value) ? attr.value : [attr.value];
          if (
            values.length > 0 &&
            values.every((value) => typeof value === 'number' && Number.isFinite(value))
          ) {
            let sum = 0;
            for (const value of values) if (typeof value === 'number') sum += value;
            return [id, sum];
          }
        }
        return [id, { kind: 'missing', reason: 'unrecorded' }];
      }),
    );
  const source = settings.nodeSize.source;
  // 【なぜ】中心性の計算中・計算できなかったときは、一定の大きさで描き、凡例に理由を出す（D-81）。全ノードを
  //   欠損として最小の大きさ・欠損の印（破線）で描くと、データに欠けがあるように見えてしまうため。
  const centrality = source.kind === 'metric' && isCentralitySizeMetric(source.metric);
  // 空の写像は「計算できなかった」（`centralityValuesOf`、`useSizeMetricValues`）。
  const sizeUnavailable: EncodingLegends['sizeUnavailable'] = !centrality
    ? null
    : sizeValues === null
      ? 'pending'
      : sizeValues.size === 0 && ids.length > 0
        ? 'failed'
        : null;
  const sizePending = sizeUnavailable !== null;
  const sizes = encodeNodeSizes(
    ids,
    source.kind === 'constant' || sizePending
      ? new Map()
      : numeric(source.kind, source.kind === 'attr' ? source.attr : source.metric),
    sizePending ? { ...settings.nodeSize, source: { kind: 'constant' } } : settings.nodeSize,
  );
  const widths = encodeEdgeWidths(
    graph.mapEdges((id, { weight, count, missingWeightCount }) => ({
      id: toEdgeId(id),
      // 集約の和 0 と、すべての元の重みが欠損している場合を区別する。
      weight: count > 0 && missingWeightCount === count ? NaN : weight,
    })),
    settings.edgeWidth,
  );
  let colors: SceneEncoding['colors'];
  let colorLegend: EncodingLegends['color'] = { kind: 'nodeType' };
  if (settings.nodeColor.kind === 'metric') {
    const byNumber = encodeNodeColorsByNumber(numeric('metric', settings.nodeColor.metric));
    colors = byNumber.colors;
    colorLegend = { kind: 'gradient', metric: settings.nodeColor.metric, legend: byNumber.legend };
  }
  if (settings.nodeColor.kind === 'community') {
    // 【なぜ】コミュニティの番号はカテゴリとして塗る（D-71、D-23）。番号は大きい順に付いているので、
    // 番号 n に n 番目の色を当てる（大きいコミュニティから区別しやすい色になる）。絞り込みを変えると番号も
    // 付け直される。計算中（null）は欠損の色で塗り、凡例に「計算中」を出す（前の分割の色を残さない）。
    // 欠損の理由 `unrecorded` は「データに記録が無い」の意味だが、ここでは色付けのために仮に欠損として扱うだけ
    // （計算中・計算できなかったノード）。色は欠損の色になり、理由は凡例にも表にも出ない。
    const ranks = new Map<NodeId, number | Missing>(
      ids.map((id) => [id, communities?.get(id) ?? { kind: 'missing', reason: 'unrecorded' }]),
    );
    const byRank = encodeNodeColorsByRank(ranks);
    colors = byRank.colors;
    colorLegend = { kind: 'community', legend: byRank.legend, pending: communities === null };
  }
  if (settings.nodeColor.kind === 'attr') {
    const key = settings.nodeColor.attr;
    const basis = new Map<NodeId, CategoryValue>(
      dataset.nodes.map((node) => {
        const attr = getAttr(node.attrs, key);
        return [
          node.id,
          attr?.kind === 'value'
            ? Array.isArray(attr.value)
              ? attr.value
              : [attr.value]
            : attr?.kind === 'missing'
              ? attr
              : { kind: 'missing', reason: 'unrecorded' },
        ];
      }),
    );
    const byCategory = encodeNodeColorsByCategory(
      new Map(ids.map((id) => [id, basis.get(id) ?? { kind: 'missing', reason: 'unrecorded' }])),
      basis,
    );
    colors = byCategory.colors;
    colorLegend = { kind: 'category', attr: key, legend: byCategory.legend };
  }
  return {
    encoding: {
      typeColors: styles.colors,
      shapes: styles.shapes,
      sizes: sizes.sizes,
      widths: widths.widths,
      ...(colors === undefined ? {} : { colors }),
    },
    legends: { size: sizes.legend, sizeUnavailable, width: widths.legend, color: colorLegend },
  };
}
