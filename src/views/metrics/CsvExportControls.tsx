import { useState } from 'react';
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
import { useT } from '../hooks';
import { InfoTip } from '../ui/InfoTip';

/** CSVボタンの現在の入力。 */
interface CsvExportControlsProps {
  readonly dataset: Dataset;
  /** 指標の表示名を引くデータ（地点でまとめたときは地点のデータ。D-73）。省略すれば `dataset`。 */
  readonly nodeData?: Dataset;
  readonly filter: FilterState;
  readonly result: MetricsResult | null;
  /** 指標を計算したグラフの設定（射影を含む）。指標のCSVの最後の列に残す。 */
  readonly graphOptions: GraphOptions;
}
/**
 * 現在の全対象を書き出す。古い指標がある間は指標CSVだけを無効にする。
 * @param props - 現在のデータ・フィルタ・確定した指標
 * @returns BOM/式保護の選択と4つのダウンロードボタン
 */
export function CsvExportControls({
  dataset,
  nodeData,
  filter,
  result,
  graphOptions,
}: CsvExportControlsProps) {
  const t = useT();
  const geoSource = useGeoSource();
  const network = useNetwork();
  const grouping = network?.grouping ?? { kind: 'none' };
  // 【なぜ】指標の CSV には、まとめる設定が実際に効いたか（効かなければ理由）と座標の出どころを残す
  //   （D-73。PR #78 のレビュー H-02）。指標は `network.graph` で計算するので、同じ `network` の状態を書く。
  const groupingRecord: GroupingRecord | undefined =
    grouping.kind === 'none'
      ? undefined
      : grouping.kind === 'applied'
        ? { applied: true, geoSource }
        : { applied: false, issue: grouping.issue, geoSource };
  const names = {
    nodes: 'csv.nodes',
    edges: 'csv.edges',
    metrics: 'csv.metrics',
    global: 'csv.global',
  } as const;
  const [bom, setBom] = useState(true);
  const [formulaProtection, setFormulaProtection] = useState(true);
  const [failed, setFailed] = useState(false);
  const save = (kind: 'nodes' | 'edges' | 'metrics' | 'global'): void => {
    setFailed(false);
    try {
      const options = { bom, formulaProtection };
      if (kind === 'nodes' || kind === 'edges')
        // 【なぜ】表と同じ「表示中の要素」を書き出す。エゴネットワークも反映する（D-72。PR #70 の C-07）。
        downloadCsv(
          exportDatasetCsv(
            dataset,
            getVisibleResult(dataset, filter, graphOptions, geoSource),
            options,
          )[kind],
        );
      else if (result !== null)
        downloadCsv(
          exportMetricsCsv(nodeData ?? dataset, result, options, graphOptions, groupingRecord)[
            kind
          ],
        );
    } catch {
      setFailed(true);
    }
  };
  return (
    <fieldset className="csv-export">
      <legend>
        {t('csv.options')}{' '}
        <InfoTip topic={t('csv.options')}>
          <p>{t('csv.hint')}</p>
        </InfoTip>
      </legend>
      <label>
        <input
          type="checkbox"
          checked={bom}
          onChange={(event) => {
            setBom(event.target.checked);
          }}
        />
        {t('csv.bom')}
      </label>
      <label>
        <input
          type="checkbox"
          checked={formulaProtection}
          onChange={(event) => {
            setFormulaProtection(event.target.checked);
          }}
        />
        {t('csv.protection')}
      </label>
      <div className="metrics-actions">
        {(['nodes', 'edges', 'metrics', 'global'] as const).map((kind) => (
          <button
            key={kind}
            type="button"
            disabled={(kind === 'metrics' || kind === 'global') && result === null}
            onClick={() => {
              save(kind);
            }}
          >
            {t(names[kind])}
          </button>
        ))}
      </div>
      {grouping.kind === 'applied' && (
        // 【なぜ】まとめている間、表のノードは地点の行だが、ノード・エッジの CSV は元の研究データ（まとめる前）を
        //   書き出す。表と CSV の中身が違うことを、黙らずに示す（PR #78 のレビュー M-03）。
        <p className="hint" data-testid="csv-grouping-note">
          {t('csv.groupingNote')}
        </p>
      )}
      <div role="alert">{failed ? t('csv.failed') : ''}</div>
    </fieldset>
  );
}
