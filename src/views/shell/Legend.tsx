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
 * @param c - 中心の座標（横と縦で同じ）
 * @returns path の d
 */
function shapePath(shape: NodeShape, r: number, c: number): string {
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

/** 大きさを表さない見本（色と形）の半径と、見本の欄の最小の幅（px）。 */
const PLAIN_RADIUS = 5;
const SWATCH_MIN = 14;
/** 大きさの見本の半径の上限（px）。これより大きい設定では、比を保って全部を縮める。 */
const SIZE_RADIUS_MAX = 12;

/**
 * 大きさの見本を縮める割合。
 *
 * 【なぜ】1 つずつ上限で切ると、違う値の丸が同じ大きさになり、凡例として読めない（2026-12-25 の利用者の
 * 画面で「0.002」と「0.004」が同じ大きさだった）。全部に同じ割合を掛け、比を保つ。既定の大きさ（最大 10 px）
 * では縮めないので、図のノードと同じ大きさになる。
 *
 * @param items - 凡例の項目
 * @returns 0 より大きく 1 以下の割合
 */
function sizeSwatchRatio(items: readonly LegendItemSpec[]): number {
  const largest = Math.max(0, ...items.map((item) => item.r ?? 0));
  return largest > SIZE_RADIUS_MAX ? SIZE_RADIUS_MAX / largest : 1;
}

/**
 * 凡例の 1 項目の見本。
 *
 * @param props - 項目、大きさの見本を縮める割合、見本の欄の幅
 * @returns 見本の SVG（文字だけの行では null）
 */
function Swatch({
  item,
  ratio,
  column,
}: {
  readonly item: LegendItemSpec;
  readonly ratio: number;
  readonly column: number;
}) {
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
  const r = item.r === undefined ? PLAIN_RADIUS : item.r * ratio;
  const side = Math.max(SWATCH_MIN, Math.ceil(2 * r));
  // 【なぜ】欄の幅は全部の行でそろえ、文字の始まりの位置を合わせる。高さは見本ごとに要る分だけにする。
  return (
    <svg
      width={column}
      height={side}
      viewBox={`${String((side - column) / 2)} 0 ${String(column)} ${String(side)}`}
      aria-hidden="true"
    >
      <path d={shapePath(item.shape ?? 'circle', r, side / 2)} fill={item.fill} />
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
  const ratio = sizeSwatchRatio(items);
  const column = Math.max(SWATCH_MIN, ...items.map((item) => Math.ceil(2 * (item.r ?? 0) * ratio)));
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
            <Swatch item={item} ratio={ratio} column={column} />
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
