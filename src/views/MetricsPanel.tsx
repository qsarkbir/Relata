import { useEffect, useMemo } from 'react';
import type { MessageKey } from '../i18n';
import {
  GLOBAL_METRIC_IDS,
  type GlobalMetricId,
  type MetricFailureCode,
  type MetricsNote,
  type MetricsResult,
} from '../core/metrics/types';
import { metricsController } from '../state';
import { getTableColumns, workspaceStore } from '../state';
import { useData, useT, useUi, useWorkspaceView } from './hooks';
import { metricTableColumns } from './data/metricColumns';
import { Icon } from './ui/icons';
import { useNetwork } from './useNetwork';
import { InfoTip } from './ui/InfoTip';
import { NODE_METRIC_LABELS, metricColumns } from './metrics/columns';
import { useCurrentMetrics } from './metrics/useCurrentMetrics';
import { CommunitySection } from './metrics/CommunitySection';
import './metrics/metrics.css';

const globalNames: Record<GlobalMetricId, MessageKey> = {
  nodeCount: 'metrics.nodeCount',
  edgeCount: 'metrics.edgeCount',
  density: 'metrics.density',
  averageDegree: 'metrics.averageDegree',
  components: 'metrics.components',
  transitivity: 'metrics.transitivity',
  reciprocity: 'metrics.reciprocity',
  modularity: 'metrics.modularity',
  communityCount: 'metrics.communityCount',
};
const globalHelp: Record<GlobalMetricId, MessageKey> = {
  nodeCount: 'metrics.help.nodeCount',
  edgeCount: 'metrics.help.edgeCount',
  density: 'metrics.help.density',
  averageDegree: 'metrics.help.averageDegree',
  components: 'metrics.help.components',
  transitivity: 'metrics.help.transitivity',
  reciprocity: 'metrics.help.reciprocity',
  modularity: 'metrics.help.modularity',
  communityCount: 'metrics.help.communityCount',
};
const failureNames: Record<MetricFailureCode | 'notComputed', MessageKey> = {
  notApplicable: 'metrics.failure.notApplicable',
  notDefined: 'metrics.failure.notDefined',
  noConvergence: 'metrics.failure.noConvergence',
  unexpected: 'metrics.failure.unexpected',
  notComputed: 'metrics.failure.notComputed',
};
const noteNames: Record<MetricsNote['code'], MessageKey> = {
  mixedAsBidirectional: 'metrics.note.mixedAsBidirectional',
  directedAsUndirected: 'metrics.note.directedAsUndirected',
  multipleNodeTypes: 'metrics.note.multipleNodeTypes',
};
/** 注意ごとの詳しい説明。ダイアログで、短い文の後に続けて示す。 */
const noteDetails: Record<MetricsNote['code'], MessageKey> = {
  mixedAsBidirectional: 'metrics.noteDetail.mixedAsBidirectional',
  directedAsUndirected: 'metrics.noteDetail.directedAsUndirected',
  multipleNodeTypes: 'metrics.noteDetail.multipleNodeTypes',
};

/**
 * 絞り込み後の全体・ノード指標、進行と中止、日英の短い説明を表示する。
 * @returns 指標パネル
 */
export function MetricsPanel() {
  const t = useT();
  const { dataset, filter, graphOptions, community, phase, result, error } = useCurrentMetrics();
  useEffect(() => {
    metricsController.update(dataset, filter, graphOptions, community);
    return () => {
      metricsController.cancel();
    };
  }, [dataset, filter, graphOptions, community]);
  const busy = phase === 'waiting' || phase === 'running';
  return (
    <section className="metrics-panel" aria-labelledby="metrics-title">
      <h2 id="metrics-title">{t('metrics.title')}</h2>
      <p role="status" aria-live="polite">
        {phase === 'empty'
          ? t('metrics.empty')
          : phase === 'waiting'
            ? t('metrics.waiting')
            : phase === 'running'
              ? t('metrics.running')
              : phase === 'cancelled'
                ? t('metrics.cancelled')
                : ''}
      </p>
      {busy && <progress aria-label={t('metrics.running')} />}
      {dataset !== null && (
        <div className="metrics-actions">
          {busy ? (
            <button
              type="button"
              onClick={() => {
                metricsController.cancel();
              }}
            >
              {t('metrics.cancel')}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                metricsController.update(dataset, filter, graphOptions, community);
              }}
            >
              {t('metrics.recalculate')}
            </button>
          )}
        </div>
      )}
      {phase === 'error' && (
        <div role="alert">
          <p>{t('metrics.failed')}</p>
          <bdi>{error}</bdi>
        </div>
      )}
      {result !== null && <MetricResults result={result} />}
      {dataset !== null && <CommunitySection result={result} busy={busy} />}
    </section>
  );
}

/**
 * 計算の結果（全体の指標、計算上の注意、ノードごとの指標の表への入口）を表示する。
 *
 * 【なぜ】ノードごとの指標の表は、データ表示のノードの表の列にまとめた（方針 §3.6、決定 Q2）。ここには
 * 全体の指標と注意を残し、表へ移るボタンを置く。注意は隠さず、常に見える行で件数と要旨を出す。
 *
 * @param props - 計算結果
 * @returns 結果の要素
 */
function MetricResults({ result }: { readonly result: MetricsResult }) {
  const t = useT();
  const locale = useUi((s) => s.locale);
  const dataset = useData((s) => s.dataset);
  const table = useWorkspaceView((s) => s.table);
  const projected = useNetwork()?.projection.kind === 'applied';
  const nf = useMemo(
    () => new Intl.NumberFormat(locale, { maximumSignificantDigits: 6 }),
    [locale],
  );
  const counts = useMemo(() => new Intl.NumberFormat(locale), [locale]);
  const columns = useMemo(() => metricColumns(result), [result]);
  const definitions = new Map<MessageKey, MessageKey>();
  for (const column of columns) definitions.set(column.name, column.help);
  for (const id of GLOBAL_METRIC_IDS) definitions.set(globalNames[id], globalHelp[id]);
  /** データ表示のノードの表を開き、指標の列を出す。 */
  const openTable = () => {
    if (dataset === null) return;
    const ws = workspaceStore.getState();
    const base = getTableColumns(dataset, 'node');
    const current = table.node.columns ?? base.filter((c) => c.defaultVisible).map((c) => c.key);
    const metricKeys = metricTableColumns(result).map((c) => c.key);
    ws.patchTable({
      target: 'node',
      node: {
        ...table.node,
        columns: [...current, ...metricKeys.filter((k) => !current.includes(k))],
      },
    });
    ws.patchWorkspace({ mainView: 'data', dataTab: 'table' });
  };
  return (
    <>
      <section aria-labelledby="metrics-global-title">
        <h3 id="metrics-global-title">
          {t('metrics.global')}{' '}
          {projected && (
            <span className="metrics-projected" title={t('metrics.projectedDetail')}>
              {t('metrics.projected')}
            </span>
          )}{' '}
          <InfoTip topic={t('metrics.info.topic')} count={result.notes.length}>
            {result.notes.length > 0 && (
              <section>
                <h3>{t('metrics.notes.title')}</h3>
                {result.notes.map((note) => {
                  const affected = [
                    ...note.nodeMetrics.map((id) => t(NODE_METRIC_LABELS[id])),
                    ...note.globalMetrics.map((id) => t(globalNames[id])),
                  ];
                  return (
                    <section key={note.code} className="metrics-note">
                      <h4>{t(noteNames[note.code])}</h4>
                      {affected.length > 0 && (
                        <p>
                          <strong>{t('metrics.notes.affected')}</strong> {affected.join(', ')}
                        </p>
                      )}
                      <p>{t(noteDetails[note.code])}</p>
                    </section>
                  );
                })}
              </section>
            )}
            <section>
              <h3>{t('metrics.explanations')}</h3>
              <dl className="metrics-definitions">
                {[...definitions].map(([name, help]) => (
                  <div key={name}>
                    <dt>{t(name)}</dt>
                    <dd>{t(help)}</dd>
                  </div>
                ))}
              </dl>
            </section>
            <p className="hint">{t('metrics.notes.docs')}</p>
          </InfoTip>
        </h3>
        {/* 【なぜ】計算上の注意は隠さない（方針 §3.6）。件数と要旨を常に見える行で出す。全文は (i) の中。 */}
        {result.notes.length > 0 && (
          <ul className="metrics-note-lines" aria-label={t('metrics.notes.title')}>
            {result.notes.map((note) => (
              <li key={note.code}>
                <Icon name="warning" />
                {t(noteNames[note.code])}
              </li>
            ))}
          </ul>
        )}
        <dl className="metrics-global">
          {GLOBAL_METRIC_IDS.map((id) => {
            const outcome = result.global[id];
            const value =
              outcome?.ok && Number.isFinite(outcome.value)
                ? (['nodeCount', 'edgeCount', 'components', 'communityCount'].includes(id)
                    ? counts
                    : nf
                  ).format(outcome.value)
                : t(
                    failureNames[
                      outcome === undefined || outcome.ok ? 'notComputed' : outcome.code
                    ],
                  );
            return (
              <div key={id}>
                <dt title={t(globalHelp[id])}>{t(globalNames[id])}</dt>
                <dd
                  data-testid={'metric-global-' + id}
                  title={outcome?.ok === true ? String(outcome.value) : undefined}
                >
                  {value}
                </dd>
              </div>
            );
          })}
        </dl>
      </section>
      <section aria-labelledby="metrics-nodes-title">
        <h3 id="metrics-nodes-title">
          {t('metrics.nodes')}
          <InfoTip topic={t('metrics.nodes')}>
            <p>{t('metrics.nodesHint')}</p>
          </InfoTip>
        </h3>
        <button type="button" onClick={openTable}>
          <Icon name="viewData" />
          {t('metrics.openTable')}
        </button>
      </section>
    </>
  );
}
