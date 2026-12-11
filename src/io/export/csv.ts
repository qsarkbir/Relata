/** 絞り込み後の CSV 出力（FR-OUT-02、FR-MT-04、R-12）。 */
import type { AttrValue, Dataset, TimeValue } from '../../core/model';
import { getAttr } from '../../core/model';
import type { FilterResult } from '../../core/filter';
import type { GraphOptions } from '../../core/graph';
import type { GeoSource } from '../../core/geo';
import type { MetricsResult } from '../../core/metrics';
import { GLOBAL_METRIC_IDS, NODE_METRIC_IDS } from '../../core/metrics/types';
import { protectFormula } from '../table/formula';

/** CSVセル。実際の数値は式保護して文字列化せず、数値として出す。 */
export type CsvCell = string | number | boolean;
/** UTF-8 BOM と式保護の選択。どちらも既定は true。 */
export interface CsvOptions {
  readonly bom?: boolean;
  readonly formulaProtection?: boolean;
}
/** 保存名・文字列・Blobを組にしたファイル。 */
export interface CsvFile {
  readonly name: string;
  readonly text: string;
  readonly blob: Blob;
}

/**
 * RFC 4180 の引用規則で、CSV文字列を作る。時間 O(文字数)。
 * @param rows - ヘッダを含む行
 * @param options - BOMと式保護
 * @returns CRLF区切りのCSV
 */
export function encodeCsv(rows: readonly (readonly CsvCell[])[], options: CsvOptions = {}): string {
  const encode = (cell: CsvCell): string => {
    if (typeof cell === 'number' && !Number.isFinite(cell))
      throw new RangeError('有限でない数値はCSVにできません。');
    const value =
      typeof cell === 'string' && options.formulaProtection !== false
        ? protectFormula(cell)
        : String(cell);
    return /[",\r\n]/u.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
  };
  return (
    (options.bom === false ? '' : '\ufeff') +
    rows.map((row) => row.map(encode).join(',')).join('\r\n') +
    '\r\n'
  );
}
function file(name: string, rows: readonly (readonly CsvCell[])[], options: CsvOptions): CsvFile {
  const text = encodeCsv(rows, options);
  return { name, text, blob: new Blob([text], { type: 'text/csv;charset=utf-8' }) };
}
function attribute(value: AttrValue | undefined): readonly CsvCell[] {
  if (value === undefined) return ['', '', 'not-applicable', ''];
  if (value.kind === 'missing') return ['', value.reason, 'missing', ''];
  if (value.kind === 'date') return [JSON.stringify(value.value), '', 'date', ''];
  if (
    typeof value.value === 'string' ||
    typeof value.value === 'number' ||
    typeof value.value === 'boolean'
  )
    return [value.value, '', typeof value.value, value.certainty ?? ''];
  return [JSON.stringify(value.value), '', 'multiple', value.certainty ?? ''];
}
function time(value: TimeValue | undefined): readonly CsvCell[] {
  return value === undefined
    ? ['', '', 'not-applicable']
    : value.kind === 'missing'
      ? ['', value.reason, 'missing']
      : [JSON.stringify(value), '', 'span'];
}

/**
 * 全対象のノード・元エッジをCSVへ出す。グラフの集約結果や表の1ページだけにはしない。
 * @param dataset - 元データ
 * @param filtered - 現在のフィルタ結果
 * @param options - BOMと式保護
 * @returns ノード表とエッジ表
 */
export function exportDatasetCsv(
  dataset: Dataset,
  filtered: FilterResult,
  options: CsvOptions = {},
): { readonly nodes: CsvFile; readonly edges: CsvFile } {
  // 【なぜ】警告付きプロジェクトの未宣言属性も黙って落とさない。継承したプロパティは含めない。
  const keysFor = (target: 'node' | 'edge') => {
    const records =
      target === 'node'
        ? dataset.nodes.filter((node) => filtered.nodeIds.has(node.id)).map((node) => node.attrs)
        : dataset.edges.filter((edge) => filtered.edgeIds.has(edge.id)).map((edge) => edge.attrs);
    return [
      ...new Set([
        ...dataset.schema.filter((a) => a.appliesTo === target).map((a) => a.key),
        ...records.flatMap((record) => Object.keys(record)),
      ]),
    ].map((key) => ({ key }));
  };
  const nodeAttrs = keysFor('node');
  const edgeAttrs = keysFor('edge');
  const attrs = (target: 'node' | 'edge') => (target === 'node' ? nodeAttrs : edgeAttrs);
  const headers = (target: 'node' | 'edge') =>
    attrs(target).flatMap((a) => [
      'attr.' + a.key,
      'missing.' + a.key,
      'kind.' + a.key,
      'certainty.' + a.key,
    ]);
  const values = (
    target: 'node' | 'edge',
    record: { readonly attrs: Readonly<Record<string, AttrValue>> },
  ) => attrs(target).flatMap((a) => attribute(getAttr(record.attrs, a.key)));
  const nodes: CsvCell[][] = [
    [
      'id',
      'type',
      'label',
      'lat',
      'lon',
      'geo.missing',
      'time',
      'time.missing',
      'time.kind',
      // 【なぜ】確からしさ（D-37、FR-DM-06）は予約列 `certainty`。属性の列は `attr.` などの接頭辞が付くので、
      // 属性のキーが `certainty` でも名前が衝突しない。空欄は「指定なし」。
      'certainty',
      ...headers('node'),
    ],
  ];
  for (const node of dataset.nodes)
    if (filtered.nodeIds.has(node.id)) {
      nodes.push([
        node.id,
        node.type,
        node.label,
        node.geo?.kind === 'point' ? node.geo.lat : '',
        node.geo?.kind === 'point' ? node.geo.lon : '',
        node.geo?.kind === 'missing' ? node.geo.reason : '',
        ...time(node.time),
        node.certainty ?? '',
        ...values('node', node),
      ]);
    }
  const edges: CsvCell[][] = [
    [
      'id',
      'source',
      'target',
      'directed',
      'relation',
      'weight',
      'time',
      'time.missing',
      'time.kind',
      'certainty',
      ...headers('edge'),
    ],
  ];
  for (const edge of dataset.edges)
    if (filtered.edgeIds.has(edge.id))
      edges.push([
        edge.id,
        edge.source,
        edge.target,
        edge.directed,
        edge.relation ?? '',
        edge.weight,
        ...time(edge.time),
        edge.certainty ?? '',
        ...values('edge', edge),
      ]);
  return { nodes: file('nodes.csv', nodes, options), edges: file('edges.csv', edges, options) };
}

/** 数値配列を持つ指標列。値の添字は MetricsResult.nodeIds と一致する。 */
interface NumericColumn {
  readonly name: string;
  readonly values: readonly number[];
}
function numericColumns(name: string, value: unknown): NumericColumn[] {
  if (Array.isArray(value) && value.every((item: unknown) => typeof item === 'number')) {
    // 理由: 全要素を直前で数値と確認した、外部入力ではない既知の指標結果。
    return [{ name, values: value }];
  }
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, entry]: [string, unknown]) =>
    numericColumns(name + '.' + key, entry),
  );
}

/** 指標の CSV に残す、グラフの設定の列名（行の最後に付ける）。 */
export const GRAPH_SETTING_COLUMNS = [
  'setting.weight',
  'setting.selfLoops',
  'setting.projection.target',
  'setting.projection.via',
  'setting.projection.method',
  'setting.groupBy',
  'setting.groupBy.applied',
  'setting.groupBy.issue',
  'setting.geoSource',
  'setting.geoSource.lat',
  'setting.geoSource.lon',
] as const;

/**
 * 地点でまとめる設定が、指標を計算したグラフに実際に効いたか（D-73。PR #78 のレビュー H-02）。
 *
 * 【なぜ】まとめる基準の属性が無い・地点が 1 つも無いときは、まとめずに元のグラフで計算する。
 *   要求した設定（`GraphOptions.groupBy`）だけを残すと、CSV だけを後で読んだ人が地点の指標と取り違える。
 */
export interface GroupingRecord {
  /** 実際にまとめたか。 */
  readonly applied: boolean;
  /** まとめなかった理由（`unknownAttr`、`noPlaces` など）。まとめたときは省く。 */
  readonly issue?: string;
  /** まとめに使った座標の出どころ（D-46）。座標でまとめるとき、地点の座標を決めるときに使う。 */
  readonly geoSource: GeoSource;
}

// グラフの設定（重み、自己ループ、射影、まとめ）を、CSV の 1 行ぶんのセルにする。
//
// 射影しないときは、射影の 3 列を空にし、方式を `none` とする（空欄は「設定なし」ではなく
// 「射影していない」ことを `none` で明示する）。
// 地点でまとめる基準（D-73）は、まとめないとき `none`、座標なら `geo`、属性なら `attr:キー`。
// 続けて、実際にまとめたか（`true`・`false`）と理由、座標の出どころ（`geo`、または `attrs` と緯度・経度の属性）。
// まとめないときは、この 5 列を空にする（まとめの設定が無いので、効いたかを問う意味が無い）。
function settingCells(g: GraphOptions, grouping?: GroupingRecord): readonly CsvCell[] {
  const weight = typeof g.weight === 'object' ? 'attr:' + g.weight.attr : g.weight;
  const groupBy =
    g.groupBy === undefined ? 'none' : g.groupBy.kind === 'geo' ? 'geo' : 'attr:' + g.groupBy.attr;
  const source = grouping?.geoSource;
  const groupCells: readonly CsvCell[] =
    g.groupBy === undefined || grouping === undefined
      ? ['', '', '', '', '']
      : [
          grouping.applied,
          grouping.issue ?? '',
          source?.kind ?? '',
          source?.kind === 'attrs' ? source.lat : '',
          source?.kind === 'attrs' ? source.lon : '',
        ];
  return g.projection === undefined
    ? [weight, g.selfLoops, '', '', 'none', groupBy, ...groupCells]
    : [
        weight,
        g.selfLoops,
        g.projection.target,
        g.projection.via,
        g.projection.method,
        groupBy,
        ...groupCells,
      ];
}

/**
 * ノード指標と全体指標を別CSVへ出す。失敗や非該当は空値とstatusで区別する。
 *
 * `graphOptions` を渡すと、どの設定のグラフの指標かが分かるよう、行の最後に列を足す（§9.1）:
 * 重みの選び方、自己ループ、射影の射影先・仲介・方式、地点でまとめる基準と、実際にまとめたか・理由・
 * 座標の出どころ（D-73）。
 * 【なぜ】先頭のコメント行（`# projection: …`）にすると、表計算ソフトや CSV の読み手が
 * ヘッダ行を取り違えるので、列として足す。列を最後に足すので、既存の列の位置は変わらない。
 * 射影した指標と、しない指標を取り違えると、結果の解釈が変わる（二部グラフの射影の次数は
 * 共有した仲介ノードの数に依る）ため、設定を指標のファイルに残す。
 * @param dataset - 表示名を持つデータ（地点でまとめたときは地点のデータ）
 * @param result - 現在の全計算結果（ページ分割前）
 * @param options - BOMと式保護
 * @param graphOptions - 指標を計算したグラフの設定。省略すると設定の列を付けない
 * @param grouping - 地点でまとめる設定が実際に効いたか（まとめる設定があるとき）
 * @returns ノード指標と全体指標のCSV
 */
export function exportMetricsCsv(
  dataset: Dataset,
  result: MetricsResult,
  options: CsvOptions = {},
  graphOptions?: GraphOptions,
  grouping?: GroupingRecord,
): { readonly metrics: CsvFile; readonly global: CsvFile } {
  const settingHeaders: readonly CsvCell[] =
    graphOptions === undefined ? [] : GRAPH_SETTING_COLUMNS;
  const settings: readonly CsvCell[] =
    graphOptions === undefined ? [] : settingCells(graphOptions, grouping);
  const columns = NODE_METRIC_IDS.flatMap((id) => {
    const outcome = result.node[id];
    return outcome?.ok ? numericColumns(id, outcome.value) : [];
  });
  const labels = new Map(dataset.nodes.map((node) => [String(node.id), node.label]));
  const headers = [
    'id',
    'label',
    ...columns.map((c) => c.name),
    ...NODE_METRIC_IDS.map((id) => id + '.status'),
    ...settingHeaders,
  ];
  const rows: CsvCell[][] = [headers];
  result.nodeIds.forEach((id, index) => {
    rows.push([
      id,
      labels.get(id) ?? id,
      ...columns.map((column) => {
        const value = column.values[index];
        return value !== undefined && Number.isFinite(value) ? value : '';
      }),
      ...NODE_METRIC_IDS.map((metric) => {
        const outcome = result.node[metric];
        return outcome === undefined ? 'notComputed' : outcome.ok ? 'ok' : outcome.code;
      }),
      ...settings,
    ]);
  });
  const global: CsvCell[][] = [
    ['metric', 'value', 'status', 'graphKind', 'notes', ...settingHeaders],
  ];
  for (const id of GLOBAL_METRIC_IDS) {
    const outcome = result.global[id];
    global.push([
      id,
      outcome?.ok && Number.isFinite(outcome.value) ? outcome.value : '',
      outcome === undefined ? 'notComputed' : outcome.ok ? 'ok' : outcome.code,
      result.kind,
      JSON.stringify(result.notes),
      ...settings,
    ]);
  }
  return {
    metrics: file('metrics.csv', rows, options),
    global: file('global-metrics.csv', global, options),
  };
}

/**
 * ローカルCSV Blobを保存し、ダウンロード開始後にURLを解放する。
 * @param csv - 保存するCSVファイル
 */
export function downloadCsv(csv: CsvFile): void {
  const url = URL.createObjectURL(csv.blob);
  try {
    const anchor = document.createElement('a');
    try {
      anchor.href = url;
      anchor.download = csv.name;
      document.body.append(anchor);
      anchor.click();
    } finally {
      anchor.remove();
    }
  } finally {
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 10000);
  }
}
