/** 地図のシーンから deck.gl の描画の層を作る（FR-MP-02、D-54）。選択の強調もここで重ねる（FR-MP-04）。 */
// 【TS】`import type` は型だけを取り込み、実行時には消える。`LayerExtension` と各 Layer クラスは値として使う。
import type { Color, Layer, LayersList, UpdateParameters } from '@deck.gl/core';
import { LayerExtension } from '@deck.gl/core';
import { PathStyleExtension, type PathStyleExtensionProps } from '@deck.gl/extensions';
import { PathLayer, ScatterplotLayer, SolidPolygonLayer } from '@deck.gl/layers';
import type { NodeId } from '../core/model';
import type { EdgePoint } from '../render/edges/geometry';
import type { SceneBundleRibbon, SceneEdge, SceneNode } from '../render/scene/types';
import { edgeDash, MISSING_TAPER_FILL_OPACITY, nodeDash } from '../render/scene/missingStyle';
import {
  SELECTION_EDGE_COLOR,
  SELECTION_IN_COLOR,
  SELECTION_OUT_COLOR,
  UNRELATED_EDGE_OPACITY,
  selectedEdgeWidth,
} from '../render/scene/selectionStyle';
import { FADED_OPACITY } from '../render/scene/timeFade';
import { toDeckPosition, type MapNetwork, type MapScene } from './scene';
import type { MapPlaybackFrame } from './playback';

/** 地図上でクリックしたもの。エッジは集約・射影後のグラフのキー。 */
export type MapPick =
  { readonly kind: 'node'; readonly id: NodeId } | { readonly kind: 'edge'; readonly id: string };

// 【TS】`as const` は、オブジェクトの中身をすべて読み取り専用のリテラル型にする。`worker: false` が
//       `boolean` ではなく `false` として型に残り、設定の書き間違いをコンパイルで検出できる。
// 【なぜ】loadOptions は MapboxOverlay の設定ではなく、loaders.gl を呼ぶ層ごとの設定。
// core.worker は現行の設定名、worker は旧版の設定名。どちらも切り、外部の Worker 取得を防ぐ（NFR-02）。
// 全層がこの設定を展開して使うことは、単体テストで確かめている。
const LAYER_PROPS = {
  coordinateSystem: 'cartesian',
  positionFormat: 'XY',
  loadOptions: { worker: false, core: { worker: false } },
  pickable: true,
} as const;

const PATH_DASH = new PathStyleExtension({ dashMode: 'path' });
const OUTLINE_DASH = new PathStyleExtension({ dash: true });
// 【TS】`readonly [number, number]` は「長さ 2 で書き換えない数の組」（タプル）。破線の「線・間」の長さを表す。
const SOLID: readonly [number, number] = [0, 0];
/** 選択の状態。ノードとエッジのどちらも、集合の参照が変わったときだけ再描画する。 */
// 【TS】`Pick<型, 'a' | 'b'>` は、型から指定した項目だけを取り出した型。地図のデータのうち選択だけを受け取る。
export type MapSelection = Pick<MapNetwork, 'selected' | 'selectedEdgeKeys'>;
const NO_SELECTION: MapSelection = { selected: new Set(), selectedEdgeKeys: new Set() };
type Rgba = [number, number, number, number];
/** 選んだノードの縁取り。`render/scene/build.ts` のグラフ図と同じ（黒、太さ 3）。 */
const SELECTED_STROKE: Rgba = [0, 0, 0, 255];
export const SELECTED_STROKE_WIDTH = 3;
/** 束ねた帯の上に引く、選んだエッジの強調線の太さ（px）。`bundled.ts` の強調線と同じ。 */
export const BUNDLE_HIGHLIGHT_WIDTH = 1.5;
/** 選んだエッジの図形の輪郭線（矢じり・先細り・帯）の太さ（px）。太さでも選択を示す。 */
export const OUTLINE_WIDTH = 2;

// 透明な関係の断片は、通常の描画とピッキングの両方で捨てる。deck のピッキング色への置き換えより先に実行する。
// 【TS】`class A extends LayerExtension` は deck.gl の拡張の書き方。`getShaders()` が返す `inject` で、
//       層のシェーダー（GPU のプログラム）の決まった場所に GLSL を差し込む。
class EdgeVisibility extends LayerExtension {
  override getShaders() {
    return { inject: { 'fs:DECKGL_FILTER_COLOR': 'if (color.a <= 0.0) discard;' } };
  }
}

// 同じ SceneBundle.color の帯・矢じりだけに使う。RGB が一定なので、premultiplied RGBA の
// 各チャンネルの最大は最も濃い帯に一致する。選択の強調や欠損の線は別の層に描く。
// 【なぜ】帯どうしが重なる所（束の合流部）で、普通の「重ねて混ぜる」合成をすると、重なった数だけ濃くなり、
//   「重なりの多さ」が「重みの大きさ」に見えてしまう。重みは帯の太さで表しているので、色は最も濃い 1 枚に
//   そろえたい。そこで、αを RGB に掛けた（premultiplied）値を最大値で合成する（`blend…Operation: 'max'`）。
//   同じ RGB なら、最大を取ると「いちばん濃い帯の色」だけが残り、重なっても濃くならない。
//   ピッキング（どの帯か当てる）の描画では、色の掛け算が ID の色を壊すので `picking.isActive` で除く。
//   別の色の線（選択・欠損）を同じ層に入れると最大値の合成で他の色が混ざるため、層を分けている。
class BandBlend extends LayerExtension {
  override getShaders() {
    return {
      inject: { 'fs:DECKGL_FILTER_COLOR': 'if (picking.isActive < 0.5) color.rgb *= color.a;' },
    };
  }
}

// 【注意】deck.gl の非公開の動きに依存する（deck.gl 9.4.2 の `layer.js` の `updateState` と、`props.js` の
//   `dataChanged` に依存。版を上げるときは、E2E の画素テスト map-playback を確認する）。
// 【なぜ】deck.gl は `_dataDiff` が行の範囲を返したら、`updateTriggers` を比べない（変わった行だけを
//   書き換える）。すると、再生で濃さだけが変わったとき、色のバッファが更新されない。そこで、形を更新する
//   行とは別に、変わった色・太さのアクセサーだけを無効にする。拡張の `updateState` は、属性を GPU へ
//   転送する前に呼ばれるので、ここで `invalidate` すれば、同じ更新で転送される。
// 【TS】`this: Layer` は、メソッドの `this` の型を宣言する書き方（引数ではなく、型の検査だけに使う）。
//       deck.gl は拡張の `updateState` を、層を `this` にして呼ぶ。
// 【TS】`LayerExtension<readonly string[]>` のジェネリクスは、拡張が受け取る設定（`opts`）の型。
//       ここでは「無効にするアクセサーの名前の一覧」。
class PlaybackPaint extends LayerExtension<readonly string[]> {
  override updateState(
    this: Layer,
    { props, oldProps, changeFlags }: UpdateParameters<Layer>,
    extension: PlaybackPaint,
  ): void {
    if (!Array.isArray(changeFlags.dataChanged)) return;
    for (const name of extension.opts) {
      const next: unknown = props.updateTriggers[name];
      const previous: unknown = oldProps.updateTriggers[name];
      if (Array.isArray(next) && !sameTrigger(next, previous))
        this.getAttributeManager()?.invalidate(name);
    }
  }
}

// updateTriggers の配列を、要素ごとに参照で比べる（再生の濃さと選択のどちらが変わっても更新する）。
function sameTrigger(next: readonly unknown[], previous: unknown): boolean {
  return (
    Array.isArray(previous) &&
    previous.length === next.length &&
    next.every((v, i) => previous[i] === v)
  );
}

const EDGE_VISIBILITY = new EdgeVisibility();
const BAND_BLEND = new BandBlend();
const PATH_PAINT = new PlaybackPaint(['getColor', 'getWidth']);
const AREA_PAINT = new PlaybackPaint(['getFillColor']);
const NODE_PAINT = new PlaybackPaint([
  'getFillColor',
  'getLineColor',
  'getLineWidth',
  'getDashArray',
]);

/** 選択の見た目を決めるための、エッジの両端。 */
export interface EdgeEnds {
  readonly source: NodeId | undefined;
  readonly target: NodeId | undefined;
  readonly directed: boolean;
}

/**
 * 選択がエッジに与える見た目。`undefined` の項目は、元の見た目のまま。
 *
 * グラフ図（`GraphView`）と同じ規則: 選んだエッジと両端が選択にあるエッジと無向の関係は紫、
 * 出る関係は青、入る関係は朱。関係のないエッジは薄くする。選んだエッジは太さも変える（色だけで伝えない）。
 */
export interface EdgeLook {
  readonly color: string | undefined;
  readonly opacity: number | undefined;
  readonly widen: boolean;
}
export const PLAIN: EdgeLook = { color: undefined, opacity: undefined, widen: false };
const DIMMED: EdgeLook = { color: undefined, opacity: UNRELATED_EDGE_OPACITY, widen: false };
const SELECTED_EDGE: EdgeLook = { color: SELECTION_EDGE_COLOR, opacity: undefined, widen: true };
const RELATED_BOTH: EdgeLook = { color: SELECTION_EDGE_COLOR, opacity: undefined, widen: false };
const RELATED_OUT: EdgeLook = { color: SELECTION_OUT_COLOR, opacity: undefined, widen: false };
const RELATED_IN: EdgeLook = { color: SELECTION_IN_COLOR, opacity: undefined, widen: false };

/**
 * エッジ 1 本の、選択による見た目を決める。計算量は O(1)（集合の検索だけ）。
 *
 * @param id - グラフのエッジのキー
 * @param ends - 両端のノードと向き
 * @param selection - 選んでいるノードとエッジ
 * @returns 選択がなければ `PLAIN`
 */
export function edgeLook(id: string, ends: EdgeEnds, selection: MapSelection): EdgeLook {
  const { selected, selectedEdgeKeys } = selection;
  if (selected.size === 0 && selectedEdgeKeys.size === 0) return PLAIN;
  if (selectedEdgeKeys.has(id)) return SELECTED_EDGE;
  const fromSelected = ends.source !== undefined && selected.has(ends.source);
  const toSelected = ends.target !== undefined && selected.has(ends.target);
  if (fromSelected && toSelected) return RELATED_BOTH;
  if (!fromSelected && !toSelected) return DIMMED;
  if (!ends.directed) return RELATED_BOTH;
  return toSelected ? RELATED_IN : RELATED_OUT;
}

/** 色を作り直せる行（選択で色と濃さが変わる）。 */
interface Paintable {
  /** 元の色（`#rrggbb`）。 */
  readonly hex: string;
  /** 元の不透明度。 */
  readonly opacity: number;
  /** 選択で色を替えてよいか。束の上の欠損の破線と、色をそろえた帯は替えない（濃さだけ変える）。 */
  readonly recolor: boolean;
  /** 線の濃淡（始点から終点へ、頂点ごとの不透明度の倍率）。 */
  readonly factors?: readonly number[];
}
/** 線の 1 行（PathLayer）。形は選択によらず、色と太さだけをアクセサーで選択に合わせる。 */
interface Line extends Paintable {
  readonly pick: MapPick;
  readonly path: [number, number][];
  /** 選択のないときの色（頂点ごとの配列なら濃淡つき）。 */
  readonly color: Rgba | Rgba[];
  readonly width: number;
  readonly ends: EdgeEnds;
}
interface DashedLine extends Line {
  readonly dash: readonly [number, number];
}
/** 面の 1 行（矢じり、先細り、束の帯）。 */
interface Area extends Paintable {
  readonly pick: MapPick;
  readonly polygon: [number, number][];
  readonly color: Rgba;
  readonly ends: EdgeEnds;
}
interface Dot {
  readonly pick: MapPick;
  readonly position: [number, number];
  readonly node: SceneNode;
  readonly fill: Rgba;
  readonly stroke: Rgba;
}

/**
 * `#rrggbb` と不透明度から、deck.gl の色（0〜255 の 4 つ組）を作る。
 *
 * @param hex - 色
 * @param opacity - 不透明度（0〜1）
 * @returns RGBA
 */
function rgba(hex: string, opacity = 1): Rgba {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
    Math.round(opacity * 255),
  ];
}

function withAlpha(color: Rgba, level: number): Rgba {
  return level === 1 ? color : [color[0], color[1], color[2], Math.round(color[3] * level)];
}

// 【TS】`color is Rgba[]` は「型ガード」。true を返した分岐では、TypeScript が `color` を `Rgba[]`
//       （頂点ごとの色の配列）として扱う。1 色（`Rgba`）との共用体を、`as` なしで絞り込める。
const isGradient = (color: Rgba | Rgba[]): color is Rgba[] => Array.isArray(color[0]);

/**
 * 行の色を、選択の見た目で作り直す。濃淡があれば頂点ごとの配列になる。
 *
 * @param row - 元の色・不透明度・濃淡
 * @param look - 選択による見た目
 * @returns 1 色、または頂点ごとの色
 */
function paintOf(row: Paintable, look: EdgeLook): Rgba | Rgba[] {
  const hex = row.recolor ? (look.color ?? row.hex) : row.hex;
  const opacity = look.opacity ?? row.opacity;
  return row.factors === undefined
    ? rgba(hex, opacity)
    : row.factors.map((factor) => rgba(hex, opacity * factor));
}

/** 粒子の位置を引くための、経路の折れ線と累積の長さ。 */
export interface Route {
  readonly points: readonly [number, number][];
  readonly distances: readonly number[];
  readonly total: number;
}

interface Particle {
  readonly route: Route;
  readonly progress: number;
  readonly position: [number, number];
}

/**
 * 経路の折れ線に、始点からの累積の長さを付ける（粒子の位置を引くための前処理）。計算量は O(n)。
 *
 * @param points - 折れ線の頂点（deck.gl の座標）
 * @returns 頂点・累積の長さ・全長
 */
export function makeRoute(points: readonly [number, number][]): Route {
  let total = 0;
  const distances = points.map((p, i) => {
    const prev = points[i - 1];
    if (prev !== undefined) total += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
    return total;
  });
  return { points, distances, total };
}

/**
 * 経路上の、進み具合（0〜1）の位置を返す。粒子の描画に使う。
 *
 * 全長 × 進み具合の距離まで、累積の長さを順に探し（O(n)）、見つけた区間の中を線形補間する。
 * 進み具合が範囲外でも 0〜1 に丸め、長さが 0 の区間は終点を返す（0 除算を避ける）。
 *
 * @param route - {@link makeRoute} の結果
 * @param progress - 進み具合
 * @returns 経路上の位置。経路が空なら undefined
 */
export function particleAt(route: Route, progress: number): [number, number] | undefined {
  const distance = route.total * Math.max(0, Math.min(1, progress));
  const end = route.distances.findIndex((d) => d >= distance);
  if (end < 0) return route.points.at(-1);
  const b = route.points[end];
  const a = route.points[end - 1];
  const d0 = route.distances[end - 1];
  const d1 = route.distances[end];
  if (a === undefined || b === undefined || d0 === undefined || d1 === undefined || d1 === d0)
    return b;
  const t = (distance - d0) / (d1 - d0);
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** deck.gl の `_dataDiff` が返す、書き換える行の範囲（`endRow` を含まない）。 */
interface RowRange {
  startRow: number;
  endRow: number;
}

// deck.gl は falsy の差分を全件更新として扱う。型宣言は配列だけを許すため、その値をここに閉じ込める。
// 【TS】`null as unknown as RowRange[]` は二段の型アサーション。`unknown` を経由すると、無関係な型への
//       変換もコンパイラが許す。型宣言の不備を 1 か所に閉じ込める例外で、他では使わない。
// 【注意】deck.gl 9.4.2 の `props.js` の `dataChanged` の扱い（`_dataDiff` が falsy なら全件）に依存する。
const FULL_UPDATE = null as unknown as RowRange[];

/**
 * 行ごとの差分を求める `_dataDiff` を作る。参照が同じ行は変わっていないとみなし、変わった行だけを返す。
 *
 * 頂点の数が変わる行があると、後続の行のバッファ上の位置もずれるので、全件更新にする。
 * 計算量は O(行数)。
 *
 * @param sameSize - 2 つの行が同じ頂点数（バッファの大きさ）か
 * @returns deck.gl の `_dataDiff` に渡す関数
 */
// 【TS】`rowDiff<T>` は行の型 T を呼び出しごとに決めるジェネリクス。`Line` の層にも `Dot` の層にも使う。
function rowDiff<T>(sameSize: (a: T, b: T) => boolean) {
  return (next: unknown, previous?: unknown): RowRange[] => {
    if (!Array.isArray(next) || !Array.isArray(previous) || next.length !== previous.length)
      return FULL_UPDATE;
    // 【TS】この関数は T の層の data にだけ渡す。deck.gl は新旧の data をそのまま渡す。
    const rows = next as readonly T[];
    const old = previous as readonly T[];
    const ranges: RowRange[] = [];
    for (const [i, row] of rows.entries()) {
      const before = old[i];
      if (before === row) continue;
      // 頂点・インデックスの数が変わると、後続の行のバッファ上の位置も変わる。
      if (before === undefined || !sameSize(row, before)) return FULL_UPDATE;
      const last = ranges.at(-1);
      if (last?.endRow === i) last.endRow++;
      else ranges.push({ startRow: i, endRow: i + 1 });
    }
    return ranges;
  };
}

/**
 * 始点と終点が同じ（閉じた）経路か。閉じた経路は、deck.gl が頂点の扱いを変える。
 *
 * @param path - 経路の頂点
 * @returns 閉じていれば true
 */
function isClosed(path: Line['path']): boolean {
  const first = path[0];
  const last = path.at(-1);
  return first !== undefined && first[0] === last?.[0] && first[1] === last[1];
}

const diffLines = rowDiff<Line>(
  (a, b) => a.path.length === b.path.length && isClosed(a.path) === isClosed(b.path),
);
const diffDots = rowDiff<Dot>(() => true);

function isTriangle({ polygon }: Area): boolean {
  const [a, b, c] = polygon;
  return (
    polygon.length === 3 &&
    a !== undefined &&
    b !== undefined &&
    c !== undefined &&
    (b[0] - a[0]) * (c[1] - a[1]) !== (b[1] - a[1]) * (c[0] - a[0])
  );
}

// 退化していない矢じりは三角形 1 個。帯や先細りは同じ頂点数でも三角形分割が変わり得る。
const diffAreas = rowDiff<Area>((a, b) => isTriangle(a) && isTriangle(b));

/**
 * 中身の行が同じなら、前の配列をそのまま返す（層のデータの参照を変えず、再作成を避ける）。
 *
 * @param previous - 前の配列
 * @param next - 新しい配列
 * @returns 同じ行ならば `previous`、違えば `next`
 */
function retainRows<T>(previous: readonly T[], next: readonly T[]): readonly T[] {
  return previous.length === next.length && next.every((row, i) => previous[i] === row)
    ? previous
    : next;
}

/**
 * エッジの経路（直線と 2 次ベジェ曲線）を、deck.gl の PathLayer に渡す折れ線にする。
 *
 * 2 次ベジェ曲線 B(t) = (1-t)²P0 + 2(1-t)t·C + t²P1 を等間隔の t で n 分割する。中点の弦からのずれは
 * d = |P0 - 2C + P1| / 4 で、n 分割した折れ線の最大の誤差はおよそ d / n²。これを 1 px 未満にするため
 * n = ceil(√d) とする。計算量は経路の頂点数に比例する（1 本あたり O(n)、n ≤ 64）。
 *
 * 【なぜ】分割数を最大 64 にし、全世界にわたる曲線を拡大しても頂点数が増え続けないようにする。
 * 濃淡（gradient）のある直線は、頂点ごとの色で濃淡を作るため 24 分割する。
 *
 * @param edge - シーンのエッジ
 * @returns シーンの座標の折れ線
 */
export function samplePath(edge: SceneEdge): EdgePoint[] {
  const points: EdgePoint[] = [];
  for (const p of edge.path) {
    const previous = points.at(-1);
    const count =
      p.type === 'Q' && previous !== undefined
        ? Math.min(
            64,
            Math.ceil(
              Math.sqrt(Math.hypot(2 * p.cx - previous.x - p.x, 2 * p.cy - previous.y - p.y) / 4),
            ),
          )
        : edge.gradient !== undefined && edge.path.length === 2
          ? 24
          : 1;
    if (previous !== undefined)
      for (let step = 1; step < count; step++) {
        const t = step / count;
        const u = 1 - t;
        points.push(
          p.type === 'Q'
            ? {
                x: u * u * previous.x + 2 * u * t * p.cx + t * t * p.x,
                y: u * u * previous.y + 2 * u * t * p.cy + t * t * p.y,
              }
            : { x: u * previous.x + t * p.x, y: u * previous.y + t * p.y },
        );
      }
    points.push({ x: p.x, y: p.y });
  }
  return points;
}

/**
 * 濃淡のあるエッジの、頂点ごとの不透明度の倍率（始点で 0.15、終点で 1）を返す。濃淡のないエッジは undefined。
 *
 * SVG の `userSpaceOnUse` の線形グラデーションと同じく、始点→終点の軸に頂点を射影して決める。
 * 色そのものは選択で変わるので、色ではなく倍率だけを持ち、描くときに色と掛ける。
 *
 * @param edge - シーンのエッジ
 * @param path - 折れ線
 * @returns 頂点ごとの倍率。濃淡がない（または軸が 0 長）なら undefined
 */
function gradientFactors(edge: SceneEdge, path: readonly EdgePoint[]): number[] | undefined {
  const g = edge.gradient;
  if (g === undefined) return undefined;
  const dx = g.end.x - g.start.x;
  const dy = g.end.y - g.start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return undefined;
  return path.map((p) => {
    const t = ((p.x - g.start.x) * dx + (p.y - g.start.y) * dy) / lengthSquared;
    return 0.15 + 0.85 * Math.max(0, Math.min(1, t));
  });
}

/** 1 本のエッジを描くための行。ズーム・形・半径が同じなら使い回す。 */
interface DrawnEdge {
  readonly line?: Line;
  readonly dashed?: DashedLine;
  readonly areas: readonly Area[];
  readonly route?: Route;
}

/**
 * 形を WebGL の層に割り当てる。ズームが確定してから、図形ごとに変換結果を使い回す。
 *
 * 選択は図形を作り直さず、描くときに色と太さのアクセサー（と `updateTriggers`）で反映する。
 * 返す関数は、新しいシーンと再生のコマと選択を受け取って層の一覧を返す。
 *
 * @param zoom - シーンのズーム
 * @returns 新しいシーン・再生のコマ・選択から層を作る関数
 */
export function networkLayers(
  zoom: number,
): (scene: MapScene, frame: MapPlaybackFrame | null, selection?: MapSelection) => LayersList {
  const scale = 2 ** zoom;
  const project = (p: EdgePoint): [number, number] => toDeckPosition(p, scale);
  let lines: readonly Line[] = [];
  let dashed: readonly DashedLine[] = [];
  let areas: readonly Area[] = [];
  let bands: readonly Area[] = [];
  let dots: readonly Dot[] = [];
  let routes = new Map<string, Route>();
  let previousScene: MapScene | undefined;
  const dotCache = new WeakMap<SceneNode, Dot>();
  const edgeCache = new WeakMap<SceneEdge, DrawnEdge>();
  const routeCache = new WeakMap<readonly EdgePoint[], Route>();
  let bandCache = new WeakMap<SceneBundleRibbon, readonly Area[]>();

  const drawEdge = (
    edge: SceneEdge,
    routeFor: (source: NodeId, target: NodeId, points: readonly EdgePoint[]) => Route | undefined,
  ): DrawnEdge => {
    const cached = edgeCache.get(edge);
    if (cached !== undefined) return cached;
    const pick: MapPick = { kind: 'edge', id: edge.id };
    const ends: EdgeEnds = { source: edge.source, target: edge.target, directed: edge.directed };
    // 【なぜ】束の上の欠損の破線は、帯の色と区別するため元の色のまま。選択では濃さだけが変わる。
    const recolor = edge.role !== 'missing';
    const opacity = edge.opacity;
    const path = samplePath(edge);
    const factors = gradientFactors(edge, path);
    const paint = (alpha: number): Paintable => ({
      hex: edge.color,
      opacity: alpha,
      recolor,
    });
    const route =
      edge.directed && edge.role === undefined
        ? routeFor(
            edge.source,
            edge.target,
            edge.head?.[0] === undefined ? path : [...path, edge.head[0]],
          )
        : undefined;
    let line: Line | undefined;
    let outline: DashedLine | undefined;
    const polygons: Area[] = [];
    if (edge.ribbon === undefined && edge.width > 0) {
      if (path.length >= 2) {
        const lineFields: Paintable = {
          ...paint(opacity),
          ...(factors === undefined ? {} : { factors }),
        };
        const row: Line = {
          ...lineFields,
          pick,
          path: path.map(project),
          color: paintOf(lineFields, PLAIN),
          width: edge.width,
          ends,
        };
        if (edge.dashed) outline = { ...row, dash: edgeDash(edge.attrMissing === true) };
        else line = row;
      }
    }
    if (edge.head !== undefined && edge.head.length >= 3) {
      polygons.push({
        ...paint(opacity),
        pick,
        polygon: edge.head.map(project),
        color: rgba(edge.color, opacity),
        ends,
      });
    }
    if (edge.ribbon !== undefined && edge.ribbon.length >= 3) {
      const polygon = edge.ribbon.map(project);
      const fillOpacity = edge.dashed ? opacity * MISSING_TAPER_FILL_OPACITY : opacity;
      polygons.push({
        ...paint(fillOpacity),
        pick,
        polygon,
        color: rgba(edge.color, fillOpacity),
        ends,
      });
      // SVG と同じく先細りの形を残し、輪郭を破線で示す。
      const first = polygon[0];
      if (edge.dashed && first !== undefined)
        outline = {
          ...paint(opacity),
          pick,
          path: [...polygon, first],
          color: rgba(edge.color, opacity),
          width: 1,
          ends,
          dash: edgeDash(edge.attrMissing === true),
        };
    }
    const drawn = {
      areas: polygons,
      ...(line === undefined ? {} : { line }),
      ...(outline === undefined ? {} : { dashed: outline }),
      ...(route === undefined ? {} : { route }),
    };
    edgeCache.set(edge, drawn);
    return drawn;
  };

  const update = (scene: MapScene): void => {
    dots = retainRows(
      dots,
      scene.nodes.map((node): Dot => {
        const cached = dotCache.get(node);
        if (cached !== undefined) return cached;
        const dot: Dot = {
          pick: { kind: 'node', id: node.id },
          position: project(node),
          node,
          fill: rgba(node.fill),
          // 【なぜ】選択の縁取り（黒・太さ 3）はシーンに入れず、描くときに重ねる。選択のたびに形を作り直さない。
          stroke: rgba(node.stroke),
        };
        dotCache.set(node, dot);
        return dot;
      }),
    );
    const byNode = new Map(dots.map((dot) => [dot.node.id, dot.position]));
    const routeFor = (source: NodeId, target: NodeId, points: readonly EdgePoint[]) => {
      const a = byNode.get(source);
      const b = byNode.get(target);
      return a === undefined || b === undefined
        ? undefined
        : makeRoute([a, ...points.map(project), b]);
    };
    const nextRoutes = new Map<string, Route>();
    for (const edge of scene.bundleLayout?.edges ?? []) {
      const path = scene.bundlePaths?.get(edge.id);
      if (!edge.directed || path === undefined) continue;
      const route = routeCache.get(path) ?? routeFor(edge.sourceId, edge.targetId, path);
      if (route !== undefined) {
        routeCache.set(path, route);
        nextRoutes.set(edge.id, route);
      }
    }
    const nextLines: Line[] = [];
    const nextDashed: DashedLine[] = [];
    const nextAreas: Area[] = [];
    for (const edge of scene.edges) {
      const drawn = drawEdge(edge, routeFor);
      if (drawn.line !== undefined) nextLines.push(drawn.line);
      if (drawn.dashed !== undefined) nextDashed.push(drawn.dashed);
      nextAreas.push(...drawn.areas);
      if (drawn.route !== undefined && !nextRoutes.has(edge.id))
        nextRoutes.set(edge.id, drawn.route);
    }
    routes = nextRoutes;
    lines = retainRows(lines, nextLines);
    dashed = retainRows(dashed, nextDashed);
    areas = retainRows(areas, nextAreas);
    const bundle = scene.bundle;
    const oldBundle = previousScene?.bundle;
    if (bundle?.color !== oldBundle?.color || bundle?.opacity !== oldBundle?.opacity)
      bandCache = new WeakMap();
    // 帯の両端（選択の見た目を決めるのに使う）。帯の行がキャッシュに無いときだけ、1 回作る。
    let endsById: Map<string, EdgeEnds> | undefined;
    const endsOf = (id: string): EdgeEnds => {
      endsById ??= new Map(
        (scene.bundleLayout?.edges ?? []).map((edge) => [
          edge.id,
          { source: edge.sourceId, target: edge.targetId, directed: edge.directed },
        ]),
      );
      return endsById.get(id) ?? { source: undefined, target: undefined, directed: false };
    };
    bands = retainRows(
      bands,
      bundle === undefined
        ? []
        : bundle.ribbons.flatMap((ribbon) => {
            const cached = bandCache.get(ribbon);
            if (cached !== undefined) return cached;
            const pick: MapPick = { kind: 'edge', id: ribbon.edgeId };
            const ends = endsOf(ribbon.edgeId);
            const polygons = [ribbon.polygon, ribbon.head].flatMap((polygon) =>
              polygon === undefined || polygon.length < 3
                ? []
                : [
                    {
                      pick,
                      polygon: polygon.map(project),
                      color: rgba(bundle.color, bundle.opacity),
                      hex: bundle.color,
                      opacity: bundle.opacity,
                      // 【なぜ】帯の色は MAX 合成のために全エッジで同じ RGB を保つ。選択では濃さだけを変える。
                      recolor: false,
                      ends,
                    },
                  ],
            );
            bandCache.set(ribbon, polygons);
            return polygons;
          }),
    );
    previousScene = scene;
  };

  // ---- 選択だけに依る、軽い重ね描き。選択の集合が変わったときに作り直す。
  // 選んだエッジの図形の輪郭（矢じり・先細り・帯にも「太さ」の手がかりを与える）。
  let outlines: readonly Line[] = [];
  let outlineSource: { areas: unknown; bands: unknown; keys: unknown } | undefined;
  const outlineRows = (selection: MapSelection): readonly Line[] => {
    const keys = selection.selectedEdgeKeys;
    if (
      outlineSource?.areas === areas &&
      outlineSource.bands === bands &&
      outlineSource.keys === keys
    )
      return outlines;
    outlineSource = { areas, bands, keys };
    const rows: Line[] = [];
    if (keys.size > 0)
      for (const area of [...areas, ...bands]) {
        const first = area.polygon[0];
        if (first === undefined || !keys.has(area.pick.id)) continue;
        rows.push({
          pick: area.pick,
          path: [...area.polygon, first],
          color: rgba(SELECTION_EDGE_COLOR),
          hex: SELECTION_EDGE_COLOR,
          opacity: 1,
          recolor: false,
          width: OUTLINE_WIDTH,
          ends: area.ends,
        });
      }
    outlines = rows;
    return rows;
  };
  // 束ねた帯の上の強調線（選んだノードのエッジ。帯の色は替えられないので、中心線を重ねる）。
  let highlights: readonly Line[] = [];
  let highlightCache = new WeakMap<readonly EdgePoint[], Line>();
  let highlightSelection: MapSelection | undefined;
  const highlightRows = (scene: MapScene, selection: MapSelection): readonly Line[] => {
    const layout = scene.bundleLayout;
    const paths = scene.bundlePaths;
    if (scene.bundle?.style !== 'bands' || layout === undefined || paths === undefined)
      return highlights.length === 0 ? highlights : (highlights = []);
    if (
      highlightSelection?.selected !== selection.selected ||
      highlightSelection.selectedEdgeKeys !== selection.selectedEdgeKeys
    ) {
      highlightSelection = selection;
      highlightCache = new WeakMap();
    }
    const rows: Line[] = [];
    for (const edge of layout.edges) {
      const ends: EdgeEnds = {
        source: edge.sourceId,
        target: edge.targetId,
        directed: edge.directed,
      };
      const look = edgeLook(edge.id, ends, selection);
      const path = paths.get(edge.id);
      if (look.color === undefined || path === undefined) continue;
      let row = highlightCache.get(path);
      if (row === undefined) {
        row = {
          pick: { kind: 'edge', id: edge.id },
          path: path.map(project),
          color: rgba(look.color, 0.9),
          hex: look.color,
          opacity: 0.9,
          recolor: false,
          width: look.widen ? selectedEdgeWidth(BUNDLE_HIGHLIGHT_WIDTH) : BUNDLE_HIGHLIGHT_WIDTH,
          ends,
        };
        highlightCache.set(path, row);
      }
      rows.push(row);
    }
    highlights = retainRows(highlights, rows);
    return highlights;
  };

  const previousLayers = new Map<
    string,
    { data: readonly unknown[]; paint: readonly unknown[]; layer: Layer }
  >();
  // 【なぜ】データと「見た目を決める値」（濃さ・選択）が前と同じなら、同じ層を返す。deck.gl は層の
  //   参照が同じなら何も比べないので、毎コマの比較の費用がかからない。
  const keepLayer = (
    id: string,
    data: readonly unknown[],
    paint: readonly unknown[],
    create: () => Layer,
  ): Layer => {
    const entry = previousLayers.get(id);
    if (
      entry?.data === data &&
      entry.paint.length === paint.length &&
      entry.paint.every((value, i) => value === paint[i])
    )
      return entry.layer;
    const layer = create();
    previousLayers.set(id, { data, paint, layer });
    return layer;
  };
  let previousParticles = new Map<string, Particle>();
  let particles: readonly [number, number][] = [];
  return (scene, frame, selection = NO_SELECTION) => {
    if (scene !== previousScene) update(scene);
    const opacity = frame?.opacity;
    const getLevel = (id: string): number => opacity?.get(id) ?? 1;
    const look = (row: { pick: MapPick; ends: EdgeEnds }): EdgeLook =>
      edgeLook(row.pick.id, row.ends, selection);
    const levelColor = (color: Rgba | Rgba[], level: number): Color | Color[] =>
      level === 1
        ? color
        : isGradient(color)
          ? color.map((c) => withAlpha(c, level))
          : withAlpha(color, level);
    const getLineColor = (line: Line): Color | Color[] => {
      const level = getLevel(line.pick.id);
      const l = look(line);
      const color = l === PLAIN ? line.color : paintOf(line, l);
      if (level === 1) return color;
      return isGradient(color) ? color.map((c) => withAlpha(c, level)) : withAlpha(color, level);
    };
    const getLineWidth = (line: Line): number =>
      line.recolor && look(line).widen ? selectedEdgeWidth(line.width) : line.width;
    const areaColor = (area: Area): Rgba => {
      const l = look(area);
      return l === PLAIN
        ? area.color
        : rgba(area.recolor ? (l.color ?? area.hex) : area.hex, l.opacity ?? area.opacity);
    };
    const getAreaColor = (area: Area): Color => withAlpha(areaColor(area), getLevel(area.pick.id));
    const nextParticles: [number, number][] = [];
    const particleCache = new Map<string, Particle>();
    for (const [id, progresses] of frame?.particles ?? []) {
      const route = routes.get(id);
      if (route === undefined) continue;
      for (const [i, progress] of progresses.entries()) {
        // 同じエッジの何番目の粒子か（新しく出発した順）をキーに含め、止まっている粒子の位置を使い回す。
        const key = `${id}\u0000${String(i)}`;
        const cached = previousParticles.get(key);
        const position =
          cached?.route === route && cached.progress === progress
            ? cached.position
            : particleAt(route, progress);
        if (position === undefined) continue;
        particleCache.set(key, { route, progress, position });
        nextParticles.push(position);
      }
    }
    previousParticles = particleCache;
    particles = retainRows(particles, nextParticles);
    const nodeLevel = (id: NodeId): number =>
      frame?.fadedNodes.has(id) === true ? FADED_OPACITY : 1;
    const { selected, selectedEdgeKeys } = selection;
    // 濃さ（再生）と選択のどちらが変わっても、色と太さを取り直す。
    const paintKey = [opacity, selected, selectedEdgeKeys] as const;
    const selectionKey = [selected, selectedEdgeKeys] as const;
    const outlineData = outlineRows(selection);
    const highlightData = highlightRows(scene, selection);
    return [
      keepLayer(
        'map-bundle-bands',
        bands,
        [opacity],
        () =>
          new SolidPolygonLayer<Area>({
            ...LAYER_PROPS,
            id: 'map-bundle-bands',
            data: bands,
            _dataDiff: diffAreas,
            getPolygon: (d) => d.polygon,
            // 【なぜ】グラフ図は帯を薄めない。地図も揃え、再生の濃さだけを掛ける（強調は中心線の別層）。
            getFillColor: (d) => withAlpha(d.color, getLevel(d.pick.id)),
            updateTriggers: { getFillColor: [opacity] },
            extensions: [EDGE_VISIBILITY, BAND_BLEND, AREA_PAINT],
            parameters: { blendColorOperation: 'max', blendAlphaOperation: 'max' },
          }),
      ),
      keepLayer(
        'map-edge-paths',
        lines,
        paintKey,
        () =>
          // 【TS】`PathLayer<Line>` の `<Line>` は、行（データ 1 件）の型。アクセサー（`getPath` など）の
          //       引数 `d` が `Line` と推論される。
          new PathLayer<Line>({
            ...LAYER_PROPS,
            id: 'map-edge-paths',
            data: lines,
            _dataDiff: diffLines,
            getPath: (d) => d.path,
            getColor: getLineColor,
            updateTriggers: { getColor: [...paintKey], getWidth: [...selectionKey] },
            extensions: [EDGE_VISIBILITY, PATH_PAINT],
            getWidth: getLineWidth,
            widthUnits: 'pixels',
            jointRounded: true,
          }),
      ),
      keepLayer(
        'map-edge-heads-and-tapers',
        areas,
        paintKey,
        () =>
          new SolidPolygonLayer<Area>({
            ...LAYER_PROPS,
            id: 'map-edge-heads-and-tapers',
            data: areas,
            _dataDiff: diffAreas,
            getPolygon: (d) => d.polygon,
            getFillColor: getAreaColor,
            updateTriggers: { getFillColor: [...paintKey] },
            extensions: [EDGE_VISIBILITY, AREA_PAINT],
          }),
      ),
      keepLayer(
        'map-edge-missing-paths',
        dashed,
        paintKey,
        () =>
          // 【TS】第 2 のジェネリクス `PathStyleExtensionProps<DashedLine>` は、拡張が足す props
          //       （`getDashArray` など）の型。これを渡すと、拡張の props が型検査の対象になる。
          new PathLayer<DashedLine, PathStyleExtensionProps<DashedLine>>({
            ...LAYER_PROPS,
            id: 'map-edge-missing-paths',
            data: dashed,
            _dataDiff: diffLines,
            extensions: [PATH_DASH, EDGE_VISIBILITY, PATH_PAINT],
            getPath: (d) => d.path,
            getColor: getLineColor,
            updateTriggers: { getColor: [...paintKey], getWidth: [...selectionKey] },
            getWidth: getLineWidth,
            getDashArray: (d) => d.dash,
            widthUnits: 'pixels',
            dashUnits: 'pixels',
            dashGapPickable: true,
            jointRounded: true,
          }),
      ),
      keepLayer(
        'map-selected-outlines',
        outlineData,
        [opacity],
        () =>
          new PathLayer<Line>({
            ...LAYER_PROPS,
            id: 'map-selected-outlines',
            pickable: false,
            data: outlineData,
            visible: outlineData.length > 0,
            getPath: (d) => d.path,
            // 【なぜ】強調線も再生の濃さに従う。時刻の前（濃さ 0）のエッジに強調だけが残らないよう、
            //   濃さを掛け、透明な断片は EDGE_VISIBILITY が捨てる。
            getColor: (d) => levelColor(d.color, getLevel(d.pick.id)),
            updateTriggers: { getColor: [opacity] },
            extensions: [EDGE_VISIBILITY],
            getWidth: (d) => d.width,
            widthUnits: 'pixels',
            jointRounded: true,
          }),
      ),
      keepLayer(
        'map-selected-bundle-paths',
        highlightData,
        [opacity],
        () =>
          new PathLayer<Line>({
            ...LAYER_PROPS,
            id: 'map-selected-bundle-paths',
            pickable: false,
            data: highlightData,
            visible: highlightData.length > 0,
            getPath: (d) => d.path,
            // 【なぜ】強調線も再生の濃さに従う。時刻の前（濃さ 0）のエッジに強調だけが残らないよう、
            //   濃さを掛け、透明な断片は EDGE_VISIBILITY が捨てる。
            getColor: (d) => levelColor(d.color, getLevel(d.pick.id)),
            updateTriggers: { getColor: [opacity] },
            extensions: [EDGE_VISIBILITY],
            getWidth: (d) => d.width,
            widthUnits: 'pixels',
            jointRounded: true,
          }),
      ),
      keepLayer(
        'map-nodes',
        dots,
        [frame?.fadedNodes, selected],
        () =>
          new ScatterplotLayer<Dot, PathStyleExtensionProps<Dot>>({
            ...LAYER_PROPS,
            id: 'map-nodes',
            data: dots,
            _dataDiff: diffDots,
            extensions: [OUTLINE_DASH, NODE_PAINT],
            stroked: true,
            radiusUnits: 'pixels',
            lineWidthUnits: 'pixels',
            getPosition: (d) => d.position,
            // ScatterplotLayer は線幅の半分を半径の外に足す。縁での切断と同じ外接半径になる。
            getRadius: (d) => d.node.r,
            getFillColor: (d) => withAlpha(d.fill, nodeLevel(d.node.id)),
            getLineColor: (d) =>
              withAlpha(selected.has(d.node.id) ? SELECTED_STROKE : d.stroke, nodeLevel(d.node.id)),
            updateTriggers: {
              getFillColor: [frame?.fadedNodes],
              getLineColor: [frame?.fadedNodes, selected],
              getLineWidth: [selected],
              getDashArray: [selected],
            },
            getLineWidth: (d) =>
              selected.has(d.node.id) ? SELECTED_STROKE_WIDTH : d.node.strokeWidth,
            getDashArray: ({ node }) => {
              // 描くときの線幅（選択時は太くなる）で割らないと、選んだ破線ノードの間隔がずれる。
              const width = selected.has(node.id) ? SELECTED_STROKE_WIDTH : node.strokeWidth;
              if (!node.dashed || width <= 0) return SOLID;
              const [dash, gap] = nodeDash(node.attrMissing === true);
              // ScatterplotLayer の破線は線幅を単位とするので、SVG の px を線幅で割る。
              return [dash / width, gap / width];
            },
          }),
      ),
      keepLayer(
        'map-particles',
        particles,
        [],
        () =>
          new ScatterplotLayer<[number, number]>({
            ...LAYER_PROPS,
            id: 'map-particles',
            pickable: false,
            data: particles,
            visible: particles.length > 0,
            stroked: true,
            radiusUnits: 'pixels',
            lineWidthUnits: 'pixels',
            getPosition: (d) => d,
            getRadius: 3.5,
            getFillColor: [240, 176, 31],
            getLineColor: [55, 40, 14],
            getLineWidth: 1,
          }),
      ),
    ];
  };
}
