import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { NODE_METRIC_IDS } from '../../core/metrics/types';
import type { GraphKind, NodeMetricId } from '../../core/metrics';
import type { RelataGraph } from '../../core/graph';
import { binIndexOfTime, describeDayRange } from '../../core/time';
import type { TimeAxis } from '../../core/time';
import { isTimeMetricColumn } from '../../core/project';
import { downloadBlob, withExtension } from '../../io/export';
import {
  getPlaybackAxis,
  getNetworkTimeIndex,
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
  // 【なぜ】`as` は、読み取り専用のタプルを string の配列として読むだけ（型を広げる向きなので安全）。
  //   `includes` の引数の型を string にするために要る。
  return (NODE_METRIC_IDS as readonly string[]).includes(x);
}

// グラフのノードの名前（図と同じ名前）。無ければ ID。
function labelOf(graph: RelataGraph, id: string): string {
  return graph.hasNode(id) ? graph.getNodeAttribute(id, 'label') : id;
}

/** `TimeMetricsView` の引数。 */
export interface TimeMetricsViewProps {
  /** タブが見えているか（下の段が開いていて、このタブを選んでいる）。隠れている間は何も求めない。 */
  readonly active: boolean;
}

/**
 * 下の段の「時点ごとの指標」（FR-MT-07、設計書 D-57 補足）。
 *
 * 指標を 1 つ選んで「計算」を押すと、再生の軸の区切りごとの部分グラフで指標を計算する（自動では計算しない）。
 * 選んだノード（共有の選択の先頭 5 つ）の値の変化を折れ線で示し、再生の時刻の時点に縦線を引く。
 * 今の時点の値を表でも示す（色や線を見られない人にも同じ情報を渡す）。「前の時点」「次の時点」で、
 * キーボードだけでも時点を移せる。値は横長の CSV で書き出せる。
 *
 * 【なぜ】再生の時刻（`at`）そのものは購読せず、時刻が入る時点の番号だけを購読する。時点が変わるときだけ
 * 描き直し、再生の毎コマで描き直さない（NFR-05）。タブが隠れている間は、何も求めない。
 *
 * @param props - 引数
 * @param props.active - タブが見えているか
 * @returns 時点ごとの指標の画面
 */
export function TimeMetricsView(props: TimeMetricsViewProps) {
  const { active } = props;
  const t = useT();
  const locale = useUi((s) => s.locale);
  const nf = getNumberFormat(locale);
  // 表の値は、表の指標（MetricsPanel）と同じ有効数字 6 桁。縦軸の目盛りだけ 3 桁にする。
  const valueFormat = useMemo(
    () => new Intl.NumberFormat(locale, { maximumSignificantDigits: 6 }),
    [locale],
  );
  const dataset = useData((s) => s.dataset);
  const network = useNetwork();
  const timeline = useTimelineView((s) => s.timeline);
  const display = useDisplay((s) => s.calendar);
  const filters = useFilter(selectFilterState);
  const mode = useTime((s) => s.mode);
  const windowYears = useTime((s) => s.windowYears);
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

  // 今の入力。タブが見えていなければ求めない。
  const axis: TimeAxis | null = useMemo(
    () =>
      !active || dataset === null ? null : getPlaybackAxis(dataset, timeline, display, filters),
    [active, dataset, timeline, display, filters],
  );
  // 再生の時刻が入る時点の番号。時点が変わるときだけ再描画する（毎コマではない）。
  const current = useTime((s) =>
    axis === null || s.at === null ? -1 : binIndexOfTime(s.at, axis),
  );
  const input: TimeMetricsInput | null = useMemo(
    () =>
      dataset === null ||
      network === null ||
      graph === null ||
      axis === null ||
      !isNodeMetricId(metric)
        ? null
        : {
            graph,
            // 【なぜ】地点でまとめたときは、地点の時期を足した索引を使う（D-73。再生と同じ）。
            index: getNetworkTimeIndex(dataset, timeline, network),
            axis,
            settings: { mode, windowYears },
            metric,
          },
    [dataset, network, graph, axis, timeline, mode, windowYears, metric],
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
  // 選んだノードのうち、表示中のグラフにあるもの（先頭 MAX_SERIES 個を折れ線にする）。
  const chosen = useMemo(
    () => (graph === null ? [] : [...selected].filter((id) => graph.hasNode(id))),
    [graph, selected],
  );
  const chartSeries: ChartSeries[] = useMemo(
    () =>
      graph === null
        ? []
        : chosen.slice(0, MAX_SERIES).map((id) => ({ id, label: labelOf(graph, id) })),
    [graph, chosen],
  );
  // 縦軸の目盛りは有効数字 3 桁。【なぜ】小数の桁数で丸める書式（既定は小数 3 桁まで）だと、正規化した
  // 媒介中心性など 0.0005 未満の値が 0 と出て、上端と下端が同じ「0」になるため。
  const axisFormat = useMemo(() => {
    const f = new Intl.NumberFormat(locale, { maximumSignificantDigits: 3 });
    return (v: number): string => f.format(v);
  }, [locale]);
  // 時点へ再生の時刻を移す。【なぜ】参照を保ち、折れ線の図（memo）を無駄に描き直さない。
  const seekTo = useCallback(
    (index: number): void => {
      const bin = axis?.bins[index];
      if (bin !== undefined) timeStore.getState().seek(bin.latest);
    },
    [axis],
  );

  if (dataset === null || !active) return null;

  const running = view.phase === 'running';
  const chartTitle = t('timeMetrics.chart', {
    metric: t(options.find((o) => o.id === column)?.name ?? 'metrics.betweenness'),
  });
  const start = (): void => {
    if (input !== null) void timeMetricsController.run(input);
  };
  const saveCsv = (): void => {
    if (series === null || graph === null) return;
    const text = timeMetricsCsv({
      series,
      nodes: graph.mapNodes((id) => ({ id, label: labelOf(graph, id) })),
      binLabels,
      unstableNote: t('timeMetrics.csv.unstable'),
      failedNote: t('timeMetrics.csv.failed'),
    });
    const date = localDateString();
    downloadBlob(
      new Blob([text], { type: 'text/csv;charset=utf-8' }),
      withExtension(`${exportBaseName(dataset.meta.title, date)}-time-${column}`, 'csv'),
    );
  };
  // 読み上げる知らせ。進み具合は <progress> で示し、ここには始まり・終わり・失敗・古さだけを書く
  // （時点ごとに読み上げが溜まらないように）。
  const status =
    axis === null
      ? t('timeMetrics.noAxis')
      : running
        ? fresh
          ? t('timeMetrics.started', { total: nf.format(view.total) })
          : t('timeMetrics.runningStale')
        : view.phase === 'error' && fresh
          ? t('timeMetrics.failed')
          : result !== null
            ? t('timeMetrics.done', { total: nf.format(result.points.length) })
            : view.phase !== 'idle' && !fresh && input !== null
              ? t('timeMetrics.stale')
              : '';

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
        {/* 【なぜ】計算中は、条件が変わった後でも中止できる（前の条件の計算を裏で走らせ続けない）。 */}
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
        {running && (
          <progress
            max={view.total}
            value={view.done}
            aria-label={t('timeMetrics.progress', {
              done: nf.format(view.done),
              total: nf.format(view.total),
            })}
          />
        )}
      </div>
      <div role="status" className="hint">
        {status}
      </div>
      {result !== null && series !== null && (
        <>
          <ul className="hint time-metrics-notes">
            <li>
              {t(
                mode === 'cumulative' ? 'timeMetrics.note.cumulative' : 'timeMetrics.note.window',
                { years: nf.format(windowYears) },
              )}
            </li>
            <li>{t('timeMetrics.note.binEnd')}</li>
            {result.undatedEdges > 0 && (
              <li>{t('timeMetrics.note.undated', { n: nf.format(result.undatedEdges) })}</li>
            )}
            {series.some((p) => p.unstable) && <li>{t('timeMetrics.note.unstable')}</li>}
            <li>{t('timeMetrics.note.absent')}</li>
          </ul>
          <div className="time-metrics-controls" role="group" aria-label={t('timeMetrics.seek')}>
            <button
              type="button"
              disabled={current <= 0}
              onClick={() => {
                seekTo(current - 1);
              }}
            >
              {t('timeMetrics.prev')}
            </button>
            <button
              type="button"
              disabled={current >= series.length - 1}
              onClick={() => {
                seekTo(current + 1);
              }}
            >
              {t('timeMetrics.next')}
            </button>
          </div>
          {chartSeries.length === 0 ? (
            <p className="hint">{t('timeMetrics.selectNodes')}</p>
          ) : (
            <>
              {chosen.length > MAX_SERIES && (
                <p className="hint">
                  {t('timeMetrics.tooMany', {
                    max: nf.format(MAX_SERIES),
                    n: nf.format(chosen.length),
                  })}
                </p>
              )}
              <TimeMetricChart
                points={series}
                series={chartSeries}
                binLabels={binLabels}
                current={current}
                format={axisFormat}
                title={chartTitle}
                onSeek={seekTo}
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
                        <th scope="row">
                          {/* 右書きの名前が、隣の文字や数字の並びを崩さないよう隔離する（NFR-09）。 */}
                          <bdi>{s.label}</bdi>
                        </th>
                        <td>
                          {point === undefined
                            ? '—'
                            : v === undefined
                              ? point.failure !== null
                                ? t(`metrics.failure.${point.failure}`)
                                : t('timeMetrics.absent')
                              : valueFormat.format(v) +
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
