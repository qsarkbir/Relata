import type { Dataset } from '../../core/model';
import type { FilterState } from '../../core/filter';
import type { GraphOptions } from '../../core/graph';
import type { MetricsResult } from '../../core/metrics';
import { getVisibleResult } from '../../state';
import { useGeoSource, useNetwork } from '../useNetwork';
import {
  downloadCsv,
  exportDatasetCsv,
  exportMetricsCsv,
  type GroupingRecord,
} from '../../io/export/csv';

/** CSV の書き出しに使う、現在の入力。 */
export interface CsvExportInput {
  /** データ。まだ無ければ null（書き出せない）。 */
  readonly dataset: Dataset | null;
  /** 指標の表示名を引くデータ（地点でまとめたときは地点のデータ。D-73）。省略すれば `dataset`。 */
  readonly nodeData?: Dataset;
  readonly filter: FilterState;
  readonly result: MetricsResult | null;
  /** 指標を計算したグラフの設定（射影を含む）。指標のCSVの最後の列に残す。 */
  readonly graphOptions: GraphOptions;
}
/** CSV の種類。 */
export type CsvKind = 'nodes' | 'edges' | 'metrics' | 'global';

/** CSV の書き出しの設定。 */
export interface CsvOptions {
  /** UTF-8 の BOM を付けるか（Excel で文字化けしないように）。 */
  readonly bom: boolean;
  /** 式として解釈されうる文字列を保護するか。 */
  readonly formulaProtection: boolean;
}

/**
 * 表と指標の CSV を書き出す操作（FR-OUT-05）。書き出しのダイアログが、対象と形式を選んだ後に呼ぶ。
 *
 * 【なぜ】以前は CSV の欄にボタンを 4 つ並べていた。書き出しのダイアログを「対象→形式→実行」の形に
 * そろえるため（UI 改善 第二弾 §6.5）、ボタンを持たない操作だけをここに残す。
 *
 * @param props - 現在のデータ・フィルタ・確定した指標
 * @returns 書き出す関数と、地点でまとめているか
 */
export function useCsvExport({ dataset, nodeData, filter, result, graphOptions }: CsvExportInput) {
  const geoSource = useGeoSource();
  const network = useNetwork();
  const grouping = network?.grouping ?? { kind: 'none' };
  const groupingRecord: GroupingRecord | undefined =
    grouping.kind === 'none'
      ? undefined
      : grouping.kind === 'applied'
        ? { applied: true, geoSource }
        : { applied: false, issue: grouping.issue, geoSource };
  /**
   * CSV を書き出す。
   *
   * @param kind - CSV の種類
   * @param options - BOM と式の保護
   * @returns 書き出せたら true（データや指標がまだ無いときは false）
   */
  const save = (kind: CsvKind, options: CsvOptions): boolean => {
    if (dataset === null) return false;
    if (kind === 'nodes' || kind === 'edges') {
      downloadCsv(
        exportDatasetCsv(
          dataset,
          getVisibleResult(dataset, filter, graphOptions, geoSource),
          options,
        )[kind],
      );
      return true;
    }
    if (result === null) return false;
    downloadCsv(
      exportMetricsCsv(nodeData ?? dataset, result, options, graphOptions, groupingRecord)[kind],
    );
    return true;
  };
  return { save, grouped: grouping.kind === 'applied' };
}
