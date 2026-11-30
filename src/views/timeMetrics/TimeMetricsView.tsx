import { useMemo, useSyncExternalStore } from 'react';
import { NODE_METRIC_IDS } from '../../core/metrics';
import type { GraphKind, NodeMetricId } from '../../core/metrics';
import { binIndexOfTime, describeDayRange } from '../../core/time';
import type { TimeAxis } from '../../core/time';
import { isTimeMetricColumn } from '../../core/project';
import { downloadBlob, withExtension } from '../../io/export';
import {
  getPlaybackAxis,
  getTimeIndex,
  sameTimeMetricsInput,
  selectFilterState,
  timeMetricsController,
  timeStore,
  workspaceStore,
} from '../../state';
import type { TimeMetricsInput } from '../../state';
import { exportBaseName, localDateString } from '../export/exportActions';
import { renderingsText } from '../filter/timeText';
import {
  useData,
  useDisplay,
  useFilter,
  useSelection,
  useT,
  useTime,
  useTimelineView,
  useUi,
  useWorkspaceView,
} from '../hooks';
import { getNumberFormat } from '../intl';
import { useNetwork } from '../useNetwork';
import { TimeMetricChart, MAX_SERIES } from './TimeMetricChart';
import type { ChartSeries } from './TimeMetricChart';
import { columnSeries, metricOfColumn, timeMetricOptions, timeMetricsCsv } from './series';
import './timeMetrics.css';

/** 指標を選んでいないときの列。媒介中心性（利用者の着想の例。D-57）。 */
const DEFAULT_COLUMN = 'betweenness.value';

// 【TS】型ガード。`NODE_METRIC_IDS` に含まれる文字列だけを `NodeMetricId` として扱う。
function isNodeMetricId(x: string): x is NodeMetricId {
  return (NODE_METRIC_IDS as readonly string[]).includes(x);
}

/**
 * 下の段の「時点ごとの指標」（FR-MT-07、設計書 D-57 補足）。
 *
 * 指標を 1 つ選んで「計算」を押すと、再生の軸の区切りごとの部分グラフで指標を計算する（自動では計算しない）。
 * 選んだノード（共有の選択の先頭 5 つ）の値の変化を折れ線で示し、再生の時刻に縦線を引く。
 * 今の時点の値を表でも示す（色や線を見られない人にも同じ情報を渡す）。値は横長の CSV で書き出せる。
 *
 * @param root0 - 引数
 * @param root0.active - タブが見えているか。隠れている間は軸や索引を求めない
 * @returns 時点ごとの指標の画面
 */
export function TimeMetricsView({ active }: { readonly active: boolean }) {
  const t = useT();
  const locale = useUi((s) => s.locale);
  const nf = getNumberFormat(locale);
  const dataset = useData((s) => s.dataset);
  const network = useNetwork();
  const timeline = useTimelineView((s) => s.timeline);
  const display = useDisplay((s) => s.calendar);
  const filters = useFilter(selectFilterState);
  const mode = useTime((s) => s.mode);
  const windowYears = useTime((s) => s.windowYears);
  const at = useTime((s) => s.at);
  const selected = useSelection((s) => s.nodes);
  const savedColumn = useWorkspaceView((s) => s.workspace.timeMetric);
  const view = useSyncExternalStore(
    timeMetricsController.subscribe,
    timeMetricsController.getSnapshot,
  );

  const graph = network?.graph ?? null;
  // 【TS】graphology の `type` は 'directed' | 'undirected' | 'mixed'。指標の種類（GraphKind）と同じ値。
  const kind: GraphKind = graph?.type ?? 'undirected';
  const options = useMemo(() => timeMetricOptions(kind), [kind]);
  const column =
    savedColumn !== undefined && options.some((o) => o.id === savedColumn)
      ? savedColumn
      : (options.find((o) => o.id === DEFAULT_COLUMN)?.id ?? options[0]?.id ?? DEFAULT_COLUMN);
  const metric = metricOfColumn(column);

  // 今の入力。タブが見えていなければ求めない（軸と索引はキャッシュされるが、データの切り替え直後は重い）。
  const axis: TimeAxis | null = useMemo(
    () =>
      !active || dataset === null ? null : getPlaybackAxis(dataset, timeline, display, filters),
    [active, dataset, timeline, display, filters],
  );
  const input: TimeMetricsInput | null = useMemo(
    () =>
      dataset === null || graph === null || axis === null || !isNodeMetricId(metric)
        ? null
        : {
            graph,
            index: getTimeIndex(dataset, timeline),
            axis,
            settings: { mode, windowYears },
            metric,
          },
    [dataset, graph, axis, timeline, mode, windowYears, metric],
  );
  const fresh = input !== null && view.phase !== 'idle' && sameTimeMetricsInput(input, view.input);
  const result = view.phase === 'ready' && fresh ? view.result : null;
  const series = useMemo(
    () => (result === null ? null : columnSeries(result, column)),
    [result, column],
  );
  const binLabels = useMemo(
    () =>
      (result?.points ?? []).map((p) =>
        renderingsText(t, describeDayRange(p.bin, display, 'year')),
      ),
    [result, display, t],
  );

  if (dataset === null) return null;

  const labels = new Map(dataset.nodes.map((n) => [String(n.id), n.label]));
  // 選んだノードのうち、表示中のグラフにあるもの（先頭 MAX_SERIES 個を折れ線にする）。
  const chosen = graph === null ? [] : [...selected].filter((id) => graph.hasNode(id));
  const chartSeries: ChartSeries[] = chosen
    .slice(0, MAX_SERIES)
    .map((id) => ({ id, label: labels.get(id) ?? id }));
  const current = axis === null || at === null || series === null ? -1 : binIndexOfTime(at, axis);
  const format = (v: number): string => nf.format(Number(v.toPrecision(3)));
  const running = view.phase === 'running' && fresh;

  const start = (): void => {
    if (input !== null) void timeMetricsController.run(input);
  };
  const saveCsv = (): void => {
    if (series === null || graph === null) return;
    const text = timeMetricsCsv({
      series,
      nodes: graph.mapNodes((id) => ({ id, label: labels.get(id) ?? id })),
      binLabels,
      unstableNote: t('timeMetrics.csv.unstable'),
    });
    const date = localDateString();
    downloadBlob(
      new Blob([text], { type: 'text/csv;charset=utf-8' }),
      withExtension(`${exportBaseName(dataset.meta.title, date)}-time-${column}`, 'csv'),
    );
  };

  return (
    <div className="time-metrics" aria-busy={running}>
      <p className="hint">{t('timeMetrics.hint')}</p>
      <div className="time-metrics-controls">
        <label>
          {t('timeMetrics.metric')}{' '}
          <select
            value={column}
            onChange={(e) => {
              if (isTimeMetricColumn(e.target.value))
                workspaceStore.getState().patchWorkspace({ timeMetric: e.target.value });
            }}
          >
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {t(o.name)}
              </option>
            ))}
          </select>
        </label>
        {running ? (
          <button
            type="button"
            onClick={() => {
              timeMetricsController.cancel();
            }}
          >
            {t('timeMetrics.cancel')}
          </button>
        ) : (
          <button type="button" disabled={input === null} onClick={start}>
            {result === null ? t('timeMetrics.compute') : t('timeMetrics.recompute')}
          </button>
        )}
        <button type="button" disabled={series === null} onClick={saveCsv}>
          {t('timeMetrics.csv')}
        </button>
      </div>
      <div role="status" className="hint">
        {axis === null && active
          ? t('timeMetrics.noAxis')
          : running
            ? t('timeMetrics.progress', {
                done: nf.format(view.done),
                total: nf.format(view.total),
              })
            : view.phase === 'error' && fresh
              ? t('timeMetrics.failed')
              : view.phase !== 'idle' && !fresh && input !== null
                ? t('timeMetrics.stale')
                : ''}
      </div>
      {result !== null && series !== null && (
        <>
          <ul className="hint time-metrics-notes">
            <li>
              {t(
                mode === 'cumulative' ? 'timeMetrics.note.cumulative' : 'timeMetrics.note.window',
                {
                  years: String(windowYears),
                },
              )}
            </li>
            {result.undatedEdges > 0 && (
              <li>{t('timeMetrics.note.undated', { n: nf.format(result.undatedEdges) })}</li>
            )}
            {series.some((p) => p.unstable) && <li>{t('timeMetrics.note.unstable')}</li>}
            <li>{t('timeMetrics.note.absent')}</li>
          </ul>
          {chartSeries.length === 0 ? (
            <p className="hint">{t('timeMetrics.selectNodes')}</p>
          ) : (
            <>
              {chosen.length > MAX_SERIES && (
                <p className="hint">
                  {t('timeMetrics.tooMany', { max: String(MAX_SERIES), n: String(chosen.length) })}
                </p>
              )}
              <TimeMetricChart
                points={series}
                series={chartSeries}
                binLabels={binLabels}
                current={current}
                format={format}
                title={t('timeMetrics.chart', {
                  metric: t(options.find((o) => o.id === column)?.name ?? 'metrics.betweenness'),
                })}
                onSeek={(index) => {
                  const bin = series[index]?.bin;
                  if (bin !== undefined) timeStore.getState().seek(bin.latest);
                }}
              />
              <table className="time-metrics-table">
                <caption>
                  {current >= 0
                    ? t('timeMetrics.table.at', { range: binLabels[current] ?? '' })
                    : t('timeMetrics.table.noTime')}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{t('timeMetrics.table.node')}</th>
                    <th scope="col">{t('timeMetrics.table.value')}</th>
                  </tr>
                </thead>
                <tbody>
                  {chartSeries.map((s) => {
                    const point = series[current];
                    const v = point?.values.get(s.id);
                    return (
                      <tr key={s.id}>
                        <th scope="row">{s.label}</th>
                        <td>
                          {point === undefined
                            ? '—'
                            : v === undefined
                              ? point.failure !== null
                                ? t(`metrics.failure.${point.failure}`)
                                : t('timeMetrics.absent')
                              : format(v) +
                                (point.unstable ? ` ${t('timeMetrics.unstableMark')}` : '')}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </>
          )}
        </>
      )}
    </div>
  );
}
