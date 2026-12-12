import { useMemo, useState } from 'react';
import { useStore } from 'zustand';
import type { NodeShape } from '../../core/model';
import { DEFAULT_GRAPH_VIEW } from '../../core/project';
import type { LegendItemSpec } from '../../render';
import { graphViewStore } from '../../state';
import { graphEncodingWithLegends } from '../graphEncoding';
import { cumulativeDegreeLegends, useCumulativeDegreeMax } from '../mapCumulativeDegree';
import { useCommunityValues, useSizeMetricValues } from '../metrics/useCurrentMetrics';
import { nodeLegendItems } from '../figureLegend';
import { useData, useMapView, useT, useUi, useWorkspaceView } from '../hooks';
import { getNumberFormat } from '../intl';
import { useNetwork, useNetworkDataset } from '../useNetwork';
import { Icon } from '../ui/icons';

/**
 * 見本の図形（SVG の path）。書き出しの凡例と同じ 4 つの形。
 *
 * @param shape - 形
 * @param r - 半径
 * @returns path の d
 */
function shapePath(shape: NodeShape, r: number): string {
  const c = 7;
  switch (shape) {
    case 'circle':
      return `M${String(c - r)} ${String(c)}a${String(r)} ${String(r)} 0 1 0 ${String(2 * r)} 0a${String(r)} ${String(r)} 0 1 0 ${String(-2 * r)} 0`;
    case 'square':
      return `M${String(c - r)} ${String(c - r)}h${String(2 * r)}v${String(2 * r)}h${String(-2 * r)}z`;
    case 'triangle':
      return `M${String(c)} ${String(c - r)}L${String(c + r)} ${String(c + r * 0.8)}H${String(c - r)}z`;
    case 'diamond':
      return `M${String(c)} ${String(c - r)}L${String(c + r)} ${String(c)}L${String(c)} ${String(c + r)}L${String(c - r)} ${String(c)}z`;
  }
}

/**
 * 凡例の 1 項目の見本。
 *
 * @param props - 項目
 * @returns 見本の SVG（文字だけの行では null）
 */
function Swatch({ item }: { readonly item: LegendItemSpec }) {
  if (item.mark === 'none') return null;
  if (item.mark === 'line' || item.mark === 'arrow') {
    return (
      <svg width="18" height="14" viewBox="0 0 18 14" aria-hidden="true">
        <line
          x1="1"
          y1="7"
          x2="17"
          y2="7"
          stroke={item.fill}
          strokeOpacity={item.opacity ?? 1}
          strokeWidth={Math.min(6, item.lineWidth ?? 1.5)}
        />
      </svg>
    );
  }
  // 【なぜ】大きさの見本は半径の比を保ちつつ、行の高さ（14px）に収める。
  const r = Math.max(2.5, Math.min(6.5, item.r ?? 5));
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <path d={shapePath(item.shape ?? 'circle', r)} fill={item.fill} />
    </svg>
  );
}

/**
 * 右上の、畳める凡例のカード（FR-UI-07。方針 §3.5）。見えているビュー（グラフか地図）の、色・形・大きさの
 * 意味を出す。中身は書き出しの凡例と同じ関数（`nodeLegendItems`）から作る。
 *
 * 【なぜ】畳むかどうかは、この部品だけの一時的な状態（保存しない）。図を広く見たいときに畳む。
 *
 * @returns 凡例のカード。出すものが無ければ null
 */
export function Legend() {
  const t = useT();
  const locale = useUi((s) => s.locale);
  const dataset = useData((s) => s.dataset);
  const mainView = useWorkspaceView((s) => s.workspace.mainView);
  const graphView = useStore(graphViewStore, (s) => s.view);
  const mapEncoding = useMapView((s) => s.map.encoding);
  const network = useNetwork();
  // 【なぜ】凡例は図のノードの型・属性を読むので、地点でまとめたときは地点のデータを使う（D-73）。
  const nodeData = useNetworkDataset(network) ?? dataset;
  const [open, setOpen] = useState(true);
  const graph = network?.graph ?? null;
  const settings = mainView === 'map' ? mapEncoding : (graphView ?? DEFAULT_GRAPH_VIEW).encoding;
  const communityValues = useCommunityValues();
  const communities = settings.nodeColor.kind === 'community' ? communityValues : null;
  const sizeValues = useSizeMetricValues(settings);
  // 地図の再生中に累積次数で大きさを描いているときは、凡例も累積次数にする（PR #83 のレビュー M-01）。
  const mapPlayback = useMapView((s) => s.map.playback);
  const cumulativeMax = useCumulativeDegreeMax(
    nodeData,
    graph,
    mainView === 'map' && mapPlayback.cumulativeDegree,
  );
  const items = useMemo(() => {
    if (nodeData === null || graph === null || graph.order === 0) return [];
    const nf = getNumberFormat(locale);
    const { encoding, legends } = graphEncodingWithLegends(
      nodeData,
      graph,
      settings,
      communities,
      sizeValues,
    );
    return nodeLegendItems({
      t,
      formatNumber: (n) => nf.format(n),
      dataset: nodeData,
      graph,
      settings,
      encoding,
      legends:
        cumulativeMax === null
          ? legends
          : cumulativeDegreeLegends(legends, settings.nodeSize, cumulativeMax),
    });
  }, [nodeData, graph, settings, communities, sizeValues, cumulativeMax, t, locale]);
  if (items.length === 0) return null;
  const label = t(open ? 'legend.collapse' : 'legend.expand');
  return (
    <section className="shell-legend shell-float" aria-labelledby="shell-legend-title">
      <div className="shell-legend-head">
        <h2 id="shell-legend-title">{t('legend.title')}</h2>
        <button
          type="button"
          className="shell-icon-button shell-icon-button-sm"
          aria-label={label}
          title={label}
          aria-expanded={open}
          aria-controls="shell-legend-body"
          onClick={() => {
            setOpen((v) => !v);
          }}
        >
          <Icon name={open ? 'chevronUp' : 'chevronDown'} />
        </button>
      </div>
      <ul id="shell-legend-body" className="shell-legend-body" hidden={!open}>
        {items.map((item, index) => (
          <li
            key={index}
            className={item.bold === true ? 'shell-legend-heading' : 'shell-legend-item'}
            dir="auto"
          >
            <Swatch item={item} />
            <bdi>{item.label}</bdi>
          </li>
        ))}
        {settings.nodeSize.source.kind === 'constant' && cumulativeMax === null && (
          <li className="shell-legend-heading">{t('legend.sizeConstant')}</li>
        )}
      </ul>
    </section>
  );
}
