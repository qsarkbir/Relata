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

/** 点の印を描く、時点の間隔の下限（px）。これより詰まると印が重なって見分けられないので、線だけにする。 */
const MIN_MARKER_STEP = 8;
const INNER_W = W - PAD.left - PAD.right;
const INNER_H = H - PAD.top - PAD.bottom;

// i 番目の時点の横の位置。値に依らず、時点の数だけで決まる（縦線と押した位置の計算で共通に使う）。
function xAt(i: number, n: number): number {
  return PAD.left + (n > 1 ? (i * INNER_W) / (n - 1) : INNER_W / 2);
}

/** `ChartBody` の引数（縦線と押す処理を含まない。memo を効かせるため）。 */
interface ChartBodyProps {
  readonly points: readonly SeriesPoint[];
  readonly series: readonly ChartSeries[];
  readonly binLabels: readonly string[];
  readonly format: (v: number) => string;
}

/**
 * 折れ線の本体（軸、不安定な時点の背景、線、点）。再生の時刻では変わらない。
 *
 * - その時点にいないノード（値が無い）では線を切る（0 に落とさない。D-57 補足 (3)）。
 * - 値が不安定な時点（ノードかエッジが少ない）は、背景を灰色にし、点を白抜きにする（D-57 補足 (4)）。
 *   【なぜ】時点が多いと点を描かない（重なって見分けられない）ので、背景の灰色でも示す。
 *
 * 計算量は O(時点の数 × 折れ線の数)。
 *
 * @param props - 値、折れ線、時点の文字、整形
 * @returns SVG の要素の集まり
 */
function ChartBodyImpl(props: ChartBodyProps) {
  const { points, series, binLabels, format } = props;
  const n = points.length;
  // 最小と最大。【なぜ】`Math.min(...values)` は値の数だけ引数に展開するので、多いと遅く、
  // 上限を超えると例外になる。単純な繰り返しで求める。
  // 【なぜ】縦軸は 0 を含める（値の差が実際より大きく見えないように。D-23 の目盛りと同じ考え方）。
  let min = 0;
  let dataMax = 0;
  for (const p of points)
    for (const s of series) {
      const v = p.values.get(s.id);
      if (v === undefined) continue;
      if (v < min) min = v;
      if (v > dataMax) dataMax = v;
    }
  // 目盛りの計算用の上端。すべて同じ値（0 だけなど）のときも割り算が成り立つよう、わずかに上げる。
  // 目盛りの文字には使わない（`1e-9` のような値を見せない）。
  const max = dataMax > min ? dataMax : min + 1;
  const yOf = (v: number): number => PAD.top + INNER_H - ((v - min) / (max - min)) * INNER_H;
  const step = n > 1 ? INNER_W / (n - 1) : INNER_W;
  const markers = n === 1 || step >= MIN_MARKER_STEP;

  // 不安定な時点が続く範囲を、1 つの四角にまとめる（時点が多くても要素を増やさない）。
  let unstable = '';
  for (let i = 0; i < n; i++) {
    if (points[i]?.unstable !== true) continue;
    let j = i;
    while (j + 1 < n && points[j + 1]?.unstable === true) j++;
    const left = Math.max(PAD.left, xAt(i, n) - step / 2);
    const right = Math.min(W - PAD.right, xAt(j, n) + step / 2);
    unstable += `M${f(left)} ${f(PAD.top)} H${f(right)} V${f(PAD.top + INNER_H)} H${f(left)} Z `;
    i = j;
  }

  return (
    <>
      {unstable !== '' && <path className="time-metrics-unstable" d={unstable} />}
      {/* 縦軸の目盛り（最小と最大）と、最初と最後の時点 */}
      <g className="time-metrics-axis" fontSize="11">
        <line x1={PAD.left} x2={PAD.left} y1={PAD.top} y2={PAD.top + INNER_H} />
        <line x1={PAD.left} x2={W - PAD.right} y1={PAD.top + INNER_H} y2={PAD.top + INNER_H} />
        {dataMax > min && (
          <text x={PAD.left - 4} y={yOf(dataMax) + 4} textAnchor="end">
            {format(dataMax)}
          </text>
        )}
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
          d += `${open ? 'L' : 'M'}${f(xAt(i, n))} ${f(yOf(v))} `;
          open = true;
        });
        return (
          <g key={s.id} data-series={s.id} pointerEvents="none">
            <path d={d} fill="none" stroke={color} strokeWidth={2} />
            {markers &&
              points.map((p, i) => {
                const v = p.values.get(s.id);
                if (v === undefined) return null;
                return (
                  <path
                    key={i}
                    d={markerPath(marker, xAt(i, n), yOf(v), 4)}
                    fill={p.unstable ? '#ffffff' : color}
                    stroke={color}
                    strokeWidth={1.5}
                    data-unstable={p.unstable ? 'true' : undefined}
                  />
                );
              })}
          </g>
        );
      })}
    </>
  );
}

// 【なぜ】本体は、再生の時刻（縦線）が動いても描き直さない（時点が多いと要素が数万になるため）。
const ChartBody = memo(ChartBodyImpl);

/**
 * 時点ごとの値の折れ線（FR-MT-07）。SVG で描く。
 *
 * 本体（`ChartBody`）は memo で守り、再生の時刻の縦線だけを描き直す。図を押すと、押した位置に最も近い
 * 時点へ再生の時刻を移す（時点ごとの要素を作らず、押した位置から計算する）。キーボードでは、画面の
 * 「前の時点」「次の時点」で移す。値は下の表でも読める。
 *
 * @param props - 値、折れ線、時点の文字、今の時点、整形、題、時点を押したときの処理
 * @returns 折れ線の図
 */
export function TimeMetricChart(props: TimeMetricChartProps) {
  const { points, series, binLabels, current, format, onSeek } = props;
  const n = points.length;
  return (
    <figure className="time-metrics-chart">
      <svg
        viewBox={`0 0 ${String(W)} ${String(H)}`}
        role="img"
        aria-label={props.title}
        preserveAspectRatio="xMinYMin meet"
      >
        <ChartBody points={points} series={series} binLabels={binLabels} format={format} />
        {current >= 0 && current < n && (
          <line
            className="time-metrics-cursor"
            x1={xAt(current, n)}
            x2={xAt(current, n)}
            y1={PAD.top}
            y2={PAD.top + INNER_H}
          />
        )}
        {/* 押す場所（1 枚）。読み上げには出さない（ボタンと表で同じことができる）。 */}
        <rect
          className="time-metrics-hit"
          aria-hidden="true"
          x={PAD.left}
          y={PAD.top}
          width={INNER_W}
          height={INNER_H}
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            if (box.width <= 0 || n === 0) return;
            const ratio = (e.clientX - box.left) / box.width;
            onSeek(n > 1 ? Math.min(n - 1, Math.max(0, Math.round(ratio * (n - 1)))) : 0);
          }}
        />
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
                {/* 右書きの名前が、隣の文字の並びを崩さないよう隔離する（NFR-09）。 */}
                <bdi>{s.label}</bdi>
              </li>
            );
          })}
        </ul>
      </figcaption>
    </figure>
  );
}
