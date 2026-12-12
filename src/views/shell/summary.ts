import type { EncodingSettings } from '../../core/encode';
import type { Dataset } from '../../core/model';
import type { MessageKey, MessageParams } from '../../i18n';
import type { GraphKind } from '../../core/metrics/types';
import { sizeMetricLabel } from '../metrics/sizeMetrics';

/** 翻訳の関数の型。 */
type Translate = (key: MessageKey, params?: MessageParams) => string;

/**
 * 割り当ての元にできる指標の名前（EncodingControls の選択肢と同じ。中心性を含む。D-81）。
 *
 * @param id - 指標の ID
 * @param kind - 図のグラフの種類
 * @returns メッセージのキー（知らない ID なら次数）
 */
const metricKey = (id: string, kind?: GraphKind): MessageKey =>
  sizeMetricLabel(id, kind) ?? 'graph.degree';

/**
 * 属性のキーから、データの列の名前を引く。
 *
 * @param dataset - データセット
 * @param key - 属性のキー
 * @returns 列の名前（無ければキー）
 */
function attrName(dataset: Dataset, key: string): string {
  return dataset.schema.find((a) => a.key === key && a.appliesTo === 'node')?.label ?? key;
}

/**
 * 見た目の割り当て（大きさ・色）の要約の部分を作る（方針 §4。左下の要約）。
 *
 * @param t - 翻訳の関数
 * @param dataset - データセット
 * @param encoding - 割り当て
 * @param options - 図のグラフの種類（射影・集約の後の `graph.type`。有向の近接中心性を「入」の名前にする）と、
 *   地図の再生中に累積次数で大きさを描いているか
 * @returns 「大きさ 一定」「色 ノード型」のような部分
 */
export function encodingSummaryParts(
  t: Translate,
  dataset: Dataset,
  encoding: EncodingSettings,
  options: { readonly kind?: GraphKind; readonly cumulativeDegree?: boolean } = {},
): string[] {
  const size = encoding.nodeSize.source;
  const { kind } = options;
  // 【なぜ】凡例と同じ名前にする（PR #83 のレビュー L-01、M-01）。
  const sizeText = options.cumulativeDegree
    ? t('legend.cumulativeDegree')
    : size.kind === 'constant'
      ? t('summary.constant')
      : size.kind === 'attr'
        ? attrName(dataset, size.attr)
        : t(metricKey(size.metric, kind));
  const color = encoding.nodeColor;
  const colorText =
    color.kind === 'nodeType'
      ? t('summary.nodeType')
      : color.kind === 'attr'
        ? attrName(dataset, color.attr)
        : color.kind === 'community'
          ? t('graph.community')
          : t(metricKey(color.metric, kind));
  return [t('summary.size', { value: sizeText }), t('summary.color', { value: colorText })];
}

/**
 * 束ねるかどうかの要約の部分。
 *
 * @param t - 翻訳の関数
 * @param enabled - 束ねるか
 * @returns 「束ね あり」など
 */
export function bundlingSummaryPart(t: Translate, enabled: boolean): string {
  return t('summary.bundling', { value: t(enabled ? 'summary.on' : 'summary.off') });
}
