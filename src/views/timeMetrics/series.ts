/**
 * 時点ごとの指標（FR-MT-07）の結果を、画面と CSV のための形にする。React に依存しない。
 *
 * Worker の結果は時点ごとの `MetricsResult`（その時点の部分グラフのノードの順）。ここで、選んだ列
 * （例: 媒介中心性、入次数）を取り出し、ノードの ID で引ける形にそろえる。
 */
import type { GraphKind, MetricFailureCode } from '../../core/metrics';
import type { DayRange } from '../../core/time';
import { encodeCsv } from '../../io/export/csv';
import type { CsvCell } from '../../io/export/csv';
import type { MessageKey } from '../../i18n';
import type { TimeMetricsResult } from '../../state';
import { metricColumns } from '../metrics/columns';

/** 選べる列 1 つ。 */
export interface TimeMetricOption {
  /** 列の ID（`指標.列`。例: `betweenness.value`）。 */
  readonly id: string;
  /** 列の名前の文言のキー。 */
  readonly name: MessageKey;
}

/**
 * グラフの種類で選べる列の一覧を返す。表の指標の列と同じ（有向なら入・出、HITS のハブと権威）。
 *
 * @param kind - グラフの種類
 * @returns 列の一覧（表の並び）
 */
export function timeMetricOptions(kind: GraphKind): TimeMetricOption[] {
  // 【なぜ】列の作り方は表の指標（`metricColumns`）に任せる。値の無い結果を渡し、列の ID と名前だけを使う。
  // 【なぜ】コミュニティは時点ごとの指標に入れない（D-71。時点ごとに番号が付け直され、比べられないため）。
  return metricColumns({ kind, nodeIds: [], node: {}, global: {}, notes: [] })
    .filter((c) => c.id !== 'community.value')
    .map((c) => ({ id: c.id, name: c.name }));
}

/**
 * 列の ID から、計算する指標（`NodeMetricId`）の部分を取り出す。
 *
 * @param column - 列の ID
 * @returns 指標の ID の文字列（`.` の前）
 */
export function metricOfColumn(column: string): string {
  const dot = column.indexOf('.');
  return dot < 0 ? column : column.slice(0, dot);
}

/** 時点 1 つの、選んだ列の値。 */
export interface SeriesPoint {
  readonly bin: DayRange;
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly unstable: boolean;
  // 【TS】文字列リテラルの共用体に `| null` を足した型。失敗の理由のコードか、「失敗していない」の null。
  /** その時点で計算できなかった理由。計算できたら null。 */
  readonly failure: MetricFailureCode | 'notComputed' | null;
  /**
   * ノードの ID から値。その時点にいないノードは入らない（欠損。0 にしない。D-57 補足 (3)）。
   * 【TS】`ReadonlyMap` は、読むだけの Map（`set` や `delete` が型の上で無い）。
   * 有限でない値も入れない。
   */
  readonly values: ReadonlyMap<string, number>;
}

/**
 * 結果から、選んだ列の時点ごとの値を取り出す。計算量は O(時点の数 × ノード数)。
 *
 * @param result - 時点ごとの指標の結果
 * @param column - 列の ID
 * @returns 時点ごとの値
 */
export function columnSeries(result: TimeMetricsResult, column: string): SeriesPoint[] {
  return result.points.map((p) => {
    const col = metricColumns(p.result).find((c) => c.id === column);
    const values = new Map<string, number>();
    if (col?.values != null)
      p.result.nodeIds.forEach((id, i) => {
        const v = col.values?.[i];
        if (v !== undefined && Number.isFinite(v)) values.set(id, v);
      });
    return {
      bin: p.bin,
      nodeCount: p.nodeCount,
      edgeCount: p.edgeCount,
      unstable: p.unstable,
      // 【なぜ】ノードが 1 つも無い時点は、計算の失敗ではなく「誰もいない」。失敗の印を付けない。
      failure: p.nodeCount === 0 ? null : col === undefined ? 'notComputed' : col.failure,
      values,
    };
  });
}

/** CSV の入力。 */
export interface TimeMetricsCsvInput {
  readonly series: readonly SeriesPoint[];
  /** 行にするノード（表示中のグラフのノード）。 */
  readonly nodes: readonly { readonly id: string; readonly label: string }[];
  /** 時点ごとの列名（時点の範囲を表示する暦で書いたもの）。 */
  readonly binLabels: readonly string[];
  /** 不安定な時点の列名に付ける注記（例: 「（値が不安定）」）。 */
  readonly unstableNote: string;
  /** 計算できなかった時点の列名に付ける注記（空欄が「いない」と区別できるように）。 */
  readonly failedNote: string;
}

/**
 * 時点ごとの値を、横長の CSV（行がノード、列が時点）にする（D-57 補足）。
 *
 * その時点にいないノード・計算できなかった時点は空欄。不安定な時点と計算できなかった時点は、列名に注記を
 * 付ける（空欄の意味を見分けられるように）。
 * 文字列は式の保護を通す（表計算ソフトで式として動かないように。`encodeCsv`）。
 *
 * @param input - 値、ノード、列名、注記
 * @returns CSV の文字列（BOM 付き、CRLF）
 */
export function timeMetricsCsv(input: TimeMetricsCsvInput): string {
  const header: CsvCell[] = [
    'id',
    'label',
    ...input.series.map(
      (p, i) =>
        (input.binLabels[i] ?? '') +
        (p.unstable ? input.unstableNote : '') +
        (p.failure !== null ? input.failedNote : ''),
    ),
  ];
  const rows: CsvCell[][] = [header];
  for (const node of input.nodes)
    rows.push([node.id, node.label, ...input.series.map((p) => p.values.get(node.id) ?? '')]);
  return encodeCsv(rows);
}
