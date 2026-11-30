import { memo } from 'react';
import { assertNever } from '../../core/util/assertNever';
import type { SeriesPoint } from './series';

/** 折れ線にするノードの上限。色と点の形で見分けられる数に限る。 */
export const MAX_SERIES = 5;

// 【なぜ】Okabe-Ito（Okabe & Ito 2008）の色から、白地で見やすい 5 色。色だけに頼らず、点の形も変える。
// 【TS】`as const` で、配列を書き換えられない「文字列リテラルの組」にする。
const COLORS = ['#0072b2', '#d55e00', '#009e73', '#cc79a7', '#e69f00'] as const;
// 【なぜ】形はすべて塗りのある形にする。塗りの無い形（×印など）は、不安定な時点の「白抜き」と区別できないため。
type Marker = 'circle' | 'square' | 'triangle' | 'diamond' | 'triangleDown';
const MARKERS: readonly Marker[] = ['circle', 'square', 'triangle', 'diamond', 'triangleDown'];

/** 折れ線 1 本（ノード 1 つ）。 */
export interface ChartSeries {
  readonly id: string;
  readonly label: string;
}

/** `TimeMetricChart` の引数。 */
export interface TimeMetricChartProps {
  readonly points: readonly SeriesPoint[];
  readonly series: readonly ChartSeries[];
  /** 時点ごとの範囲の文字。 */
  readonly binLabels: readonly string[];
  /** 再生の時刻の時点の番号。無ければ -1。 */
  readonly current: number;
  /** 値の整形。 */
  readonly format: (v: number) => string;
  /** 図の題（読み上げ）。 */
  readonly title: string;
  /** 時点を押したとき、その時点へ再生の時刻を移す。 */
  readonly onSeek: (index: number) => void;
}

const W = 640;
const H = 220;
const PAD = { left: 56, right: 12, top: 12, bottom: 28 };

// 座標を SVG の数値の文字にする（小数 2 桁まで）。
function f(n: number): string {
  return String(Math.round(n * 100) / 100);
}
// 頂点の並びを閉じた多角形の `d` にする。
// 【TS】`readonly [number, number]` は「数 2 つの組（タプル）」。座標の x と y を順に持つ。
function polygon(pts: readonly (readonly [number, number])[]): string {
  return pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${f(x)} ${f(y)}`).join(' ') + ' Z';
}

function markerPath(marker: Marker, x: number, y: number, r: number): string {
  switch (marker) {
    case 'circle':
      return `M${f(x - r)} ${f(y)} a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0 a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0`;
    case 'square':
      return polygon([
        [x - r, y - r],
        [x + r, y - r],
        [x + r, y + r],
        [x - r, y + r],
      ]);
    case 'triangle':
      return polygon([
        [x, y - r * 1.2],
        [x + r * 1.1, y + r * 0.8],
        [x - r * 1.1, y + r * 0.8],
      ]);
    case 'diamond':
      return polygon([
        [x, y - r * 1.3],
        [x + r * 1.3, y],
        [x, y + r * 1.3],
        [x - r * 1.3, y],
      ]);
    case 'triangleDown':
      return polygon([
        [x, y + r * 1.2],
        [x + r * 1.1, y - r * 0.8],
        [x - r * 1.1, y - r * 0.8],
      ]);
    default:
      return assertNever(marker, 'Marker');
  }
}

/**
 * 時点ごとの値の折れ線（FR-MT-07）。SVG で描く。
 *
 * - その時点にいないノード（値が無い）では線を切る（0 に落とさない。D-57 補足 (3)）。
 * - 値が不安定な時点（ノードかエッジが少ない）は、点を白抜きにする（D-57 補足 (4)）。
 * - 再生の時刻の時点に縦線を引く。時点の帯を押すと、その時点へ再生の時刻を移す。
 *   キーボードでは、再生のつまみで時点を移す（同じ時刻を共有する）。値は下の表でも読める。
 *
 * 計算量は O(時点の数 × 折れ線の数)。
 *
 * @param props - 値、折れ線、時点の文字、今の時点、整形、題、時点を押したときの処理
 * @returns 折れ線の図
 */
function TimeMetricChartImpl(props: TimeMetricChartProps) {
  const { points, series, binLabels, current, format } = props;
  const n = points.length;
  const values = points.flatMap((p) => series.flatMap((s) => p.values.get(s.id) ?? []));
  // 【なぜ】縦軸は 0 を含める（値の差が実際より大きく見えないように。D-23 の目盛りと同じ考え方）。
  const min = Math.min(0, ...values);
  const max = Math.max(min + 1e-9, ...values);
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const step = n > 1 ? innerW / (n - 1) : 0;
  const xOf = (i: number): number => PAD.left + (n > 1 ? i * step : innerW / 2);
  const yOf = (v: number): number => PAD.top + innerH - ((v - min) / (max - min)) * innerH;
  const band = n > 1 ? step : innerW;

  return (
    <figure className="time-metrics-chart">
      <svg
        viewBox={`0 0 ${String(W)} ${String(H)}`}
        role="img"
        aria-label={props.title}
        preserveAspectRatio="xMinYMin meet"
      >
        {/* 縦軸の目盛り（最小と最大） */}
        <g className="time-metrics-axis" fontSize="11">
          <line x1={PAD.left} x2={PAD.left} y1={PAD.top} y2={PAD.top + innerH} />
          <line x1={PAD.left} x2={W - PAD.right} y1={PAD.top + innerH} y2={PAD.top + innerH} />
          <text x={PAD.left - 4} y={yOf(max) + 4} textAnchor="end">
            {format(max)}
          </text>
          <text x={PAD.left - 4} y={yOf(min) + 4} textAnchor="end">
            {format(min)}
          </text>
          <text x={PAD.left} y={H - 8} textAnchor="start">
            {binLabels[0] ?? ''}
          </text>
          {n > 1 && (
            <text x={W - PAD.right} y={H - 8} textAnchor="end">
              {binLabels[n - 1] ?? ''}
            </text>
          )}
        </g>
        {/* 時点の帯（押すとその時点へ移る）。読み上げには出さない（つまみと表で同じことができる）。 */}
        <g aria-hidden="true">
          {points.map((_p, i) => (
            <rect
              key={i}
              className="time-metrics-band"
              x={Math.max(PAD.left, xOf(i) - band / 2)}
              y={PAD.top}
              // 両端の帯は、図の枠の外にはみ出さないよう切る。
              width={
                Math.min(W - PAD.right, xOf(i) + band / 2) - Math.max(PAD.left, xOf(i) - band / 2)
              }
              height={innerH}
              onClick={() => {
                props.onSeek(i);
              }}
            >
              <title>{binLabels[i] ?? ''}</title>
            </rect>
          ))}
        </g>
        {current >= 0 && current < n && (
          <line
            className="time-metrics-cursor"
            x1={xOf(current)}
            x2={xOf(current)}
            y1={PAD.top}
            y2={PAD.top + innerH}
          />
        )}
        {series.map((s, k) => {
          const color = COLORS[k % COLORS.length] ?? '#0072b2';
          const marker = MARKERS[k % MARKERS.length] ?? 'circle';
          // 値の無い時点で線を切る（区間ごとの `M … L …`）。
          let d = '';
          let open = false;
          points.forEach((p, i) => {
            const v = p.values.get(s.id);
            if (v === undefined) {
              open = false;
              return;
            }
            d += `${open ? 'L' : 'M'}${f(xOf(i))} ${f(yOf(v))} `;
            open = true;
          });
          return (
            <g key={s.id} data-series={s.id} pointerEvents="none">
              <path d={d} fill="none" stroke={color} strokeWidth={2} />
              {points.map((p, i) => {
                const v = p.values.get(s.id);
                if (v === undefined) return null;
                const hollow = p.unstable;
                return (
                  <path
                    key={i}
                    d={markerPath(marker, xOf(i), yOf(v), 4)}
                    fill={hollow ? '#ffffff' : color}
                    stroke={color}
                    strokeWidth={1.5}
                    data-unstable={p.unstable ? 'true' : undefined}
                  />
                );
              })}
            </g>
          );
        })}
      </svg>
      <figcaption>
        <ul className="time-metrics-legend">
          {series.map((s, k) => {
            const color = COLORS[k % COLORS.length] ?? '#0072b2';
            const marker = MARKERS[k % MARKERS.length] ?? 'circle';
            return (
              <li key={s.id}>
                <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                  <path
                    d={markerPath(marker, 7, 7, 4)}
                    fill={color}
                    stroke={color}
                    strokeWidth={1.5}
                  />
                </svg>{' '}
                {s.label}
              </li>
            );
          })}
        </ul>
      </figcaption>
    </figure>
  );
}

/**
 * 時点ごとの値の折れ線（`TimeMetricChartImpl` を memo で包んだもの）。
 *
 * 【なぜ】引数が同じなら描き直さない（親が時点の番号以外で再描画しても、SVG を作り直さない）。
 */
export const TimeMetricChart = memo(TimeMetricChartImpl);
