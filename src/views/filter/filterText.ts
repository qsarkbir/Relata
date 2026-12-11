/**
 * フィルタの、文字だけの説明（解除のボタンの名前と、適用中の条件のチップに使う。FR-FL-08）。
 *
 * 【なぜ】一覧（AppliedList）とチップ（PanelHeader）で同じ文を使う。どちらも `FilterState.filters` を
 * そのまま説明し、表示用の別の状態を作らない（filter-audit #2、#3）。
 */
import { assertNever } from '../../core/util/assertNever';
import { describeGeoFilter, describeTimeFilter } from '../../core/filter';
import type { FilterDef } from '../../core/filter';
import type { CalendarDisplay } from '../../core/time';
import type { Dataset } from '../../core/model';
import { categoryKeyText } from './labels';
import type { Translate } from './labels';
import { matchKey } from '../../core/text';
import { timeBoundText } from './timeText';
import { geoBoundsText } from './geoText';

/** 数値の整形関数の型。 */
// 【TS】`Intl.NumberFormat` のインスタンスから、必要な `format` だけを取り出した形（`Pick`）。
export type NumberFormatter = Pick<Intl.NumberFormat, 'format'>;

/**
 * 対象の語（ノード／エッジ）。ノード型のフィルタはノード専用。
 *
 * @param t - 翻訳の関数
 * @param f - フィルタ
 * @returns 対象の語
 */
export function targetText(t: Translate, f: FilterDef): string {
  return t(
    f.kind === 'nodeType' ||
      f.kind === 'nodeSet' ||
      f.kind === 'geo' ||
      f.kind === 'ego' ||
      f.target === 'node'
      ? 'filter.target.node'
      : 'filter.target.edge',
  );
}

/**
 * 属性のキーから列の名前を引く。
 *
 * @param dataset - データセット
 * @param target - ノードかエッジか
 * @param key - 属性のキー
 * @returns 列の名前（無ければキー）
 */
export function attrLabel(dataset: Dataset, target: 'node' | 'edge', key: string): string {
  return dataset.schema.find((d) => d.key === key && d.appliesTo === target)?.label ?? key;
}

/**
 * 範囲の端の説明（両端、片端、どちらも無し）。
 *
 * @param t - 翻訳の関数
 * @param nf - 数の書式
 * @param min - 下端
 * @param max - 上端
 * @returns 説明の文
 */
export function rangeText(t: Translate, nf: NumberFormatter, min?: number, max?: number): string {
  if (min !== undefined && max !== undefined) {
    return t('filter.summary.rangeBoth', { min: nf.format(min), max: nf.format(max) });
  }
  if (min !== undefined) return t('filter.summary.rangeMin', { min: nf.format(min) });
  if (max !== undefined) return t('filter.summary.rangeMax', { max: nf.format(max) });
  return '';
}

// 【TS】`Extract<FilterDef, { kind: 'ego' }>` は、判別共用体から `ego` の要素だけを取り出した型。
type EgoDef = Extract<FilterDef, { kind: 'ego' }>;

/**
 * エゴネットワークの中心の名前。データに無ければ ID をそのまま出す。
 * 地点でまとめているときは、まとめた地点（`centerData`）からも名前を引く（D-73。PR #78 のレビュー M-01）。
 * 同じラベルのノードが他にもあれば、ID を添える（例: 「ابن عسكر（n12）」）。
 *
 * 【なぜ】フィルタは中心を ID で持つ（同名異人を取り違えないため）。見せるときだけラベルを引く。
 *   史料の人名は同名が多い（同じ「ابن عسكر」の別人など）ので、名前だけではどの人物の周りか分からないときに ID を添える。
 *
 * @param t - 翻訳の関数
 * @param dataset - データセット
 * @param f - エゴネットワークのフィルタ
 * @param centerData - 図のノードのデータ（まとめたときは地点のデータ。`Network.dataset`）。省略できる
 * @returns 中心のノードのラベル（同名があれば ID 付き。無ければ ID）
 */
export function egoCenterLabel(
  t: Translate,
  dataset: Dataset,
  f: EgoDef,
  centerData?: Dataset,
): string {
  const own = dataset.nodes.find((n) => n.id === f.center);
  const from = own === undefined ? centerData : dataset;
  const node = own ?? centerData?.nodes.find((n) => n.id === f.center);
  if (node === undefined || from === undefined) return f.center;
  return hasHomonym(from, node)
    ? t('filter.ego.nameWithId', { name: node.label, id: node.id })
    : node.label;
}

/**
 * 同じラベルの別のノードがあるか（同名異人）。エゴの中心のチップ（D-72）と「詳細」の「戻る」（T4-05）で使う。
 *
 * @param dataset - データセット
 * @param node - 調べるノード
 * @returns 同名のノードが他にあれば true
 */
export function hasHomonym(dataset: Dataset, node: Dataset['nodes'][number]): boolean {
  // 【なぜ】同名の判定は照合キー（ゆるい照合）で行う。アラビア文字の表記の揺れ（ハムザの有無など）だけが違う
  //   ラベルも、読み手には同じ名前に見えるため（設計書 §5.2）。
  const key = matchKey(node.label);
  return dataset.nodes.some((n) => n.id !== node.id && matchKey(n.label) === key);
}

/**
 * エゴネットワークのフィルタの説明の、翻訳キーと差し込む値（条件のチップ「エゴ: 名前（2 段）」。D-72）。
 *
 * 【なぜ】文字だけの説明（`plainSummary`）と、名前を `<bdi>` で隔離する一覧（AppliedList）で、同じ文を使うため。
 *
 * @param t - 翻訳の関数
 * @param f - エゴネットワークのフィルタ
 * @returns 翻訳キーと、そのまま差し込む値（段数と向き）
 */
export function egoSummaryParts(
  t: Translate,
  f: EgoDef,
): {
  readonly key: 'filter.summary.ego' | 'filter.summary.egoDirected';
  readonly params: { readonly depth: number; readonly direction?: string };
} {
  // 【なぜ】向きは、向きを無視する（both。既定）ときは書かない。チップを短く保つため。
  return f.direction === 'both'
    ? { key: 'filter.summary.ego', params: { depth: f.depth } }
    : {
        key: 'filter.summary.egoDirected',
        params: { depth: f.depth, direction: t(`filter.ego.direction.${f.direction}`) },
      };
}

/**
 * フィルタ 1 件の、文字だけの説明（解除のボタンの名前と、条件のチップに使う）。
 *
 * @param t - 翻訳の関数
 * @param nf - 数の書式
 * @param dataset - データセット
 * @param f - フィルタ
 * @param calendar - 表示の暦
 * @param centerData - エゴの中心の名前を引く、図のノードのデータ（まとめたときは地点。省略できる）
 * @returns 説明の文
 */
export function plainSummary(
  t: Translate,
  nf: NumberFormatter,
  dataset: Dataset,
  f: FilterDef,
  calendar: CalendarDisplay,
  centerData?: Dataset,
): string {
  switch (f.kind) {
    case 'category': {
      const def = dataset.schema.find((d) => d.key === f.attr && d.appliesTo === f.target);
      return `${targetText(t, f)} ${attrLabel(dataset, f.target, f.attr)}: ${f.include
        .map((k) => categoryKeyText(t, k, def))
        .join(t('filter.summary.listSeparator'))}`;
    }
    case 'range':
      return `${targetText(t, f)} ${attrLabel(dataset, f.target, f.attr)}: ${rangeText(t, nf, f.min, f.max)}`;
    case 'time': {
      const d = describeTimeFilter(f, dataset, calendar);
      const source =
        d.source.kind === 'span' ? t('filter.time.source.span') : (d.source.label ?? d.source.attr);
      return `${targetText(t, f)} ${source}: ${timeBoundText(t, d)}${t('filter.time.matchWrap', {
        match: t(`filter.time.match.${d.match}`),
      })}${d.reversed ? ` ${t('filter.time.reversed')}` : ''}`;
    }
    case 'text':
      return `${targetText(t, f)} ${t('filter.summary.text', { query: f.query })}`;
    case 'nodeType': {
      // 【なぜ】選んでいる型の名前も入れる。読み上げで、どの「解除」ボタンかを区別できるように。
      const names = f.include
        .map((id) => dataset.nodeTypes.find((nt) => nt.id === id)?.label ?? id)
        .join(t('filter.summary.listSeparator'));
      return `${targetText(t, f)} ${t('filter.nodeTypes')}: ${names}`;
    }
    case 'nodeSet': {
      const pass = (f.passTypes ?? []).map(
        (id) => dataset.nodeTypes.find((nt) => nt.id === id)?.label ?? id,
      );
      const text =
        pass.length === 0
          ? t('filter.summary.nodeSet', { count: f.include.length })
          : t('filter.summary.nodeSetPass', {
              count: f.include.length,
              types: pass.join(t('filter.summary.listSeparator')),
            });
      return `${targetText(t, f)} ${text}`;
    }
    case 'certainty':
      return `${targetText(t, f)} ${t('filter.certainty')}: ${f.include
        .map((k) => t(`filter.certainty.${k}`))
        .join(t('filter.summary.listSeparator'))}`;
    case 'geo': {
      // 【なぜ】見える文（summary）と同じ内容にする。読み上げで「どの解除か」を区別できるように、
      // 絞る対象の型と、通す型も含める（FR-MP-04）。
      const d = describeGeoFilter(f, dataset);
      const range = geoBoundsText(t, nf, f.bbox);
      const filteredTypes = d.coordinateTypes.filter(({ id }) => !d.passTypes.includes(id));
      const pass = d.passTypes.map(
        (id) => dataset.nodeTypes.find((nt) => nt.id === id)?.label ?? id,
      );
      const source =
        d.source.kind === 'geo'
          ? t('filter.summary.geoSourcePoint')
          : t('filter.summary.geoSourceAttrs', {
              lat: d.source.latLabel ?? d.source.lat,
              lon: d.source.lonLabel ?? d.source.lon,
            });
      const parts = [
        filteredTypes.length === 0
          ? range
          : t('filter.summary.geoTypes', {
              range,
              types: filteredTypes
                .map(({ label }) => label)
                .join(t('filter.summary.listSeparator')),
            }),
        source,
        ...(pass.length > 0
          ? [t('filter.summary.geoPass', { types: pass.join(t('filter.summary.listSeparator')) })]
          : []),
      ];
      return `${targetText(t, f)} ${parts.join(t('filter.summary.geoJoin'))}`;
    }
    case 'ego': {
      // 【なぜ】チップの文は「エゴ: 名前（2 段）」（D-72）。中心が対象を決めるので、対象の語（ノード）は前に付けない。
      const { key, params } = egoSummaryParts(t, f);
      return t(key, { ...params, name: egoCenterLabel(t, dataset, f, centerData) });
    }
    default:
      return assertNever(f, 'FilterDef');
  }
}
