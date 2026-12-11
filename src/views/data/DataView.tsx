import { getVisibleResult, selectFilterState, workspaceStore } from '../../state';
import { useGeoSource, useGraphOptions } from '../useNetwork';
import { useData, useFilter, useT, useUi, useWorkspaceView } from '../hooks';
import { getNumberFormat } from '../intl';
import { MissingView } from '../MissingView';
import { TableView } from '../TableView';
import { Icon } from '../ui/icons';
import { Tabs } from '../ui/Tabs';
import { tabElementId, tabPanelElementId } from '../ui/tabIds';
import './data.css';

/** データ表示の小タブの ID。 */
type DataSubTab = 'node' | 'edge' | 'missing';

/** タブとパネルを結ぶ ID の接頭辞。 */
const PREFIX = 'data';

/**
 * データ表示（D-48 改訂、方針 §7）。中央を表に使う。上部に「ノード｜エッジ｜欠損」の切り替え（アイコンのみ）と
 * 件数「絞り込み後 n 件 / 全 N 件」を置く。左パネルは残し、絞り込みが表に効く。
 *
 * 【なぜ】ノードの表とエッジの表は同じ部品（`TableView`）で、対象は `view.table.target` に持つ（形は変えない）。
 * 小タブは `view.workspace.dataTab`（表か欠損か）と `view.table.target` の組み合わせで表す。
 * 表と欠損は描いたまま隠す（D-48）。並べ替え・ページ・スクロールは、切り替えても保つ。
 *
 * @returns データ表示の要素
 */
export function DataView() {
  const t = useT();
  const locale = useUi((s) => s.locale);
  const dataset = useData((s) => s.dataset);
  const state = useFilter(selectFilterState);
  const graphOptions = useGraphOptions();
  const geoSource = useGeoSource();
  const dataTab = useWorkspaceView((s) => s.workspace.dataTab);
  const target = useWorkspaceView((s) => s.table.target);
  const nf = getNumberFormat(locale);
  const selected: DataSubTab = dataTab === 'missing' ? 'missing' : target;
  const counts =
    dataset === null ? null : getVisibleResult(dataset, state, graphOptions, geoSource).counts;
  const shown =
    counts === null
      ? null
      : selected === 'edge'
        ? counts.edges
        : selected === 'node'
          ? counts.nodes
          : null;

  return (
    <section className="data-view" aria-labelledby="data-view-title">
      <h2 id="data-view-title" className="visually-hidden">
        {t('main.view.data')}
      </h2>
      <div className="data-head">
        <div className="data-tabs shell-segmented">
          <Tabs
            label={t('data.tabs')}
            idPrefix={PREFIX}
            iconOnly
            tabs={[
              { id: 'node' as const, label: t('table.target.node'), icon: <Icon name="nodes" /> },
              { id: 'edge' as const, label: t('table.target.edge'), icon: <Icon name="edges" /> },
              {
                id: 'missing' as const,
                label: t('workspace.tab.missing'),
                icon: <Icon name="missing" />,
              },
            ]}
            selected={selected}
            onSelect={(id) => {
              const ws = workspaceStore.getState();
              if (id === 'missing') ws.patchWorkspace({ dataTab: 'missing' });
              else {
                ws.patchWorkspace({ dataTab: 'table' });
                ws.patchTable({ target: id });
              }
            }}
          />
        </div>
        {shown !== null && (
          <span className="data-count">
            {t('data.count', { shown: nf.format(shown.shown), total: nf.format(shown.total) })}
          </span>
        )}
        <span className="data-note hint">{t('data.note')}</span>
      </div>
      <div
        // 【なぜ】ノードとエッジの表は同じ部品なので、パネルの ID は今の対象に合わせる（タブの aria-controls と結ぶ）。
        id={tabPanelElementId(PREFIX, target)}
        role="tabpanel"
        aria-labelledby={tabElementId(PREFIX, target)}
        className="data-body"
        hidden={selected === 'missing'}
      >
        <TableView embedded />
      </div>
      <div
        id={tabPanelElementId(PREFIX, 'missing')}
        role="tabpanel"
        aria-labelledby={tabElementId(PREFIX, 'missing')}
        className="data-body data-body-missing"
        hidden={selected !== 'missing'}
      >
        <MissingView />
      </div>
    </section>
  );
}
