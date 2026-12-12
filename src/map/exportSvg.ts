/**
 * 地図の書き出し用の図を、地図のシーン（D-54）から組み立てる（FR-OUT-06、D-60）。
 *
 * この図は 3 つの SVG 文字列になる。
 * - `svg`: SVG ファイルそのもの（背景・ノード・エッジ・ラベル・出典・凡例の欄）。
 * - `backgroundSvg`: 簡易背景（海と陸）だけ。PNG が背景を倍率に合わせて描き直すのに使う。
 * - `overlaySvg`: ラベル・帰属表示・凡例の欄だけ（透明）。PNG が点と線の上に重ねる。
 *
 * 【なぜ】PNG は MapLibre と deck.gl の canvas を重ねて作るが、文字はアラビア文字の連結と右から左の並びを
 * ブラウザの組版に任せるため SVG を画像として描く（D-50 補足、NFR-09）。図形（点と線）は、SVG では
 * このファイルが地図のシーンから作り、PNG では deck.gl が同じシーンから描く。
 *
 * 【なぜ】座標は、画面と同じ表示範囲（中心・ズーム・枠の大きさ）から決める。背景の陸地は d3-geo のメルカトル
 * （緯度を ±85.05° に収める）で投影し、ノードとエッジは地図のシーンの平面座標を、画面の px に平行移動と
 * 拡大だけで写す（Web メルカトルは平面なので、同じ式で一致する）。
 *
 * このファイルは純粋な関数だけで、DOM も WebGL も使わない（単体テストで中身を確かめられる）。
 */
// 【TS】`import type` は型だけの import。実行時には消える。
import { geoPath, geoProjection } from 'd3-geo';
import type { GeoPermissibleObjects } from 'd3-geo';
import { mercator } from '../core/layout/geo';
import { assertNever } from '../core/util/assertNever';
import type { NodeId } from '../core/model';
import type { MapViewport } from '../core/project';
import { renderSvg } from '../render/svg/render';
import { escapeXml, num } from '../render/svg/escape';
import { layoutLegend } from '../render/scene/build';
import type { EdgePoint } from '../render/edges/geometry';
import { SELECTION_EDGE_COLOR, selectedEdgeWidth } from '../render/scene/selectionStyle';
import type { LegendSpec } from '../render/scene/build';
import type {
  PathCommand,
  Scene,
  SceneBundle,
  SceneEdge,
  SceneLabel,
  SceneNode,
} from '../render/scene/types';
import { detectDirection } from '../render/text/direction';
import { OSM_FIX_THE_MAP_URL, LAND_COLOR, LAND_OUTLINE_COLOR, SEA_COLOR } from './background';
import type { BackgroundKind, MapAttribution } from './background';
import {
  BUNDLE_HIGHLIGHT_WIDTH,
  OUTLINE_WIDTH,
  PLAIN,
  SELECTED_STROKE_WIDTH,
  edgeLook,
  makeRoute,
  particleAt,
  samplePath,
} from './networkLayers';
import type { MapPlaybackFrame } from './playback';
import { mapLabels } from './scene';
import type { MapNetwork, MapScene } from './scene';
import { WORLD_SIZE_AT_ZOOM_0, wrapLongitude } from './viewport';

/** 簡易背景の出典の文字（SVG の帰属表示と出典表記に使う固有名。翻訳しない）。 */
export const NATURAL_EARTH_NAME = 'Natural Earth';

/** Web メルカトルの緯度の限界（度）。MapLibre・deck.gl と同じ。 */
const MAX_MERCATOR_LAT = 85.0511287798;
/** 見えるコピー（世界の繰り返し）の数の上限（片側）。 */
const MAX_COPIES = 8;
/** 枠の外へはみ出して描く余白（px）。縁の太い線や矢じりが切れないように。 */
const CULL_MARGIN = 24;
/** 凡例の欄の内側の余白（px）。 */
const PANEL_PAD = 8;
/** 帰属表示の文字の大きさ（px）と行の高さ。 */
const ATTRIBUTION_FONT = 11;
const ATTRIBUTION_LINE = 14;
const ATTRIBUTION_PAD = 4;
/** 粒子の見た目。`networkLayers` の `map-particles` と同じ。 */
const PARTICLE_RADIUS = 3.5;
const PARTICLE_FILL = '#f0b01f';
const PARTICLE_STROKE = '#37280e';

// ---------------------------------------------------------------------------
// 陸地のデータ
// ---------------------------------------------------------------------------

/** 陸地の 1 つの多角形（外周と穴）と、その外接矩形（度）。 */
interface LandPolygon {
  readonly rings: readonly (readonly (readonly [number, number])[])[];
  readonly west: number;
  readonly south: number;
  readonly east: number;
  readonly north: number;
}

/**
 * 簡易背景の陸地。`parseLand` が作る。多角形ごとの外接矩形を持ち、見えない多角形を描かずに済ませる。
 */
export interface LandPolygons {
  readonly polygons: readonly LandPolygon[];
}

// 【TS】`Array.isArray` は値を `any[]` に絞る。`any` が広がらないよう、理由を書いて `unknown[]` に受け直す。
function listOf(value: unknown): readonly unknown[] | null {
  // 【なぜ】`as unknown[]` は、要素の型を「何も分からない」に戻すだけの安全な変換（`any` を避ける）。
  return Array.isArray(value) ? (value as unknown[]) : null;
}

// 【TS】`value is readonly [number, number]` は「型ガード」。true を返した分岐では、TypeScript が
//       `value` を 2 つの数の組として扱う。
function isPoint(value: unknown): value is readonly [number, number] {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number' &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1])
  );
}

function toPolygon(value: unknown): LandPolygon | null {
  const rawRings = listOf(value);
  if (rawRings === null) return null;
  const rings: (readonly [number, number])[][] = [];
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const rawRing of rawRings) {
    const points = listOf(rawRing);
    if (points === null) return null;
    const ring: [number, number][] = [];
    for (const p of points) {
      if (!isPoint(p)) return null;
      ring.push([p[0], p[1]]);
      west = Math.min(west, p[0]);
      east = Math.max(east, p[0]);
      south = Math.min(south, p[1]);
      north = Math.max(north, p[1]);
    }
    rings.push(ring);
  }
  return rings.length === 0 ? null : { rings, west, south, east, north };
}

/**
 * 読み込んだ GeoJSON（`public/geo/land-50m.geojson`）を、陸地の多角形の一覧にする。
 *
 * 外から来る JSON なので `unknown` で受け、必要な形（FeatureCollection の Polygon／MultiPolygon）だけを
 * 確かめて使う。形が合わない部分は捨て、1 つも読めなければ null。
 *
 * @param json - 読み込んだ JSON
 * @returns 陸地。読めなければ null
 */
export function parseLand(json: unknown): LandPolygons | null {
  if (typeof json !== 'object' || json === null) return null;
  // 【TS】`in` で項目の有無を確かめてから読む（型アサーションを使わない）。
  const features = listOf('features' in json ? json.features : undefined);
  if (features === null) return null;
  const polygons: LandPolygon[] = [];
  for (const feature of features) {
    if (typeof feature !== 'object' || feature === null || !('geometry' in feature)) continue;
    const geometry: unknown = feature.geometry;
    if (typeof geometry !== 'object' || geometry === null) continue;
    const type: unknown = 'type' in geometry ? geometry.type : undefined;
    const coordinates: unknown = 'coordinates' in geometry ? geometry.coordinates : undefined;
    if (type === 'Polygon') {
      const p = toPolygon(coordinates);
      if (p !== null) polygons.push(p);
    } else if (type === 'MultiPolygon') {
      for (const member of listOf(coordinates) ?? []) {
        const p = toPolygon(member);
        if (p !== null) polygons.push(p);
      }
    }
  }
  return polygons.length === 0 ? null : { polygons };
}

// ---------------------------------------------------------------------------
// 画面との座標の対応
// ---------------------------------------------------------------------------

/** 地図のシーンの平面を、図の px へ写す変換。`x' = x * scale + tx + copy * world`。 */
interface FrameTransform {
  readonly scale: number;
  readonly tx: number;
  readonly ty: number;
  /** 世界 1 周の幅（px）。 */
  readonly world: number;
  /** 中心の経度（[-180, 180)）と、1 度あたりの px。 */
  readonly lon: number;
  readonly pxPerDegree: number;
  /** 中心の緯度。 */
  readonly lat: number;
}

function pixelsPerDegree(zoom: number): number {
  return (WORLD_SIZE_AT_ZOOM_0 / 360) * 2 ** zoom;
}

function frameTransform(
  scene: MapScene,
  viewport: MapViewport,
  width: number,
  height: number,
): FrameTransform {
  const cs = pixelsPerDegree(viewport.zoom);
  const ss = pixelsPerDegree(scene.zoom);
  const lon = wrapLongitude(viewport.lon);
  const center = mercator(viewport);
  return {
    scale: cs / ss,
    tx: width / 2 - lon * cs,
    ty: height / 2 - center.y * cs,
    world: 360 * cs,
    lon,
    pxPerDegree: cs,
    lat: viewport.lat,
  };
}

/**
 * 枠に見えている世界のコピーの番号（0 は中心の経度を含むコピー）。
 *
 * 低いズームでは、世界が枠より狭く、同じ世界が横に繰り返して見える（`renderWorldCopies`）。
 * 計算量は O(コピーの数)。
 *
 * @param t - 変換
 * @param width - 枠の幅（px）
 * @returns 番号の昇順
 */
function visibleCopies(t: FrameTransform, width: number): number[] {
  const out: number[] = [];
  for (let k = -MAX_COPIES; k <= MAX_COPIES; k++) {
    const left = t.tx + (360 * k - 180) * t.pxPerDegree;
    if (left < width && left + t.world > 0) out.push(k);
  }
  return out;
}

// ---------------------------------------------------------------------------
// 背景（海と陸地）
// ---------------------------------------------------------------------------

// 緯度を Web メルカトルの範囲に収めた、メルカトルの生の投影。
//
// 【なぜ】d3 の `geoMercator` は緯度 ±90°（南極大陸の下の縁）で y が無限大になり、パスが壊れる。
// MapLibre と同じ ±85.05° に収め、南極は地図の下の縁に沿う形で描く。
function rawMercator(lambda: number, phi: number): [number, number] {
  const limit = (MAX_MERCATOR_LAT * Math.PI) / 180;
  const p = Math.max(-limit, Math.min(limit, phi));
  return [lambda, Math.log(Math.tan(Math.PI / 4 + p / 2))];
}

// メルカトルの y（度の単位、南が正の `mercator()` の逆）から緯度（度）へ。
function latitudeOfMercatorY(y: number): number {
  const rad = (-y * Math.PI) / 180;
  return (Math.asin(Math.tanh(rad)) * 180) / Math.PI;
}

/**
 * 海と陸地の SVG 断片（枠の左上を原点とする）。見えるコピーごとに陸地を描く。
 *
 * 手順: (1) 枠に見える経度・緯度の範囲を求める。(2) コピーごとに、その範囲に入る多角形だけを選ぶ
 * （外接矩形で判定）。(3) d3-geo のメルカトルで投影して 1 本のパスにする。
 * 【なぜ】`preclip` を恒等にする。陸地のデータは 180° の線で東西に切ってあるので、d3 の日付変更線の
 * 切り方を通すと、線上の頂点で塗りが壊れることがある（D-50）。多角形の向きに依らず、環をそのまま描く。
 * 計算量は O(選んだ多角形の点の数 × コピーの数)。
 *
 * @param land - 陸地。null なら海だけ
 * @param t - 変換
 * @param width - 枠の幅（px）
 * @param height - 枠の高さ（px）
 * @param copies - 見えるコピー
 * @returns SVG の断片
 */
function backgroundFragment(
  land: LandPolygons | null,
  t: FrameTransform,
  width: number,
  height: number,
  copies: readonly number[],
): string {
  const out: string[] = [
    `<g id="background-map">`,
    `<rect id="sea" width="${num(width)}" height="${num(height)}" fill="${SEA_COLOR}"/>`,
  ];
  if (land !== null) {
    const yTop = mercator({ lat: t.lat, lon: 0 }).y - height / 2 / t.pxPerDegree;
    const yBottom = mercator({ lat: t.lat, lon: 0 }).y + height / 2 / t.pxPerDegree;
    const north = latitudeOfMercatorY(yTop) + 1;
    const south = latitudeOfMercatorY(yBottom) - 1;
    const margin = CULL_MARGIN / t.pxPerDegree;
    const lonMin = t.lon - width / 2 / t.pxPerDegree - margin;
    const lonMax = t.lon + width / 2 / t.pxPerDegree + margin;
    const world = t.world;
    for (const k of copies) {
      // このコピーに見える経度の範囲（データの経度は -180〜180 なので、コピーの分だけずらして比べる）。
      const lo = lonMin - 360 * k;
      const hi = lonMax - 360 * k;
      const chosen = land.polygons.filter(
        (p) => p.east >= lo && p.west <= hi && p.north >= south && p.south <= north,
      );
      if (chosen.length === 0) continue;
      const projection = geoProjection(rawMercator)
        .preclip((stream) => stream)
        .scale(world / (2 * Math.PI))
        .center([t.lon, Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, t.lat))])
        .translate([width / 2 + k * world, height / 2])
        .precision(0);
      const shape: GeoPermissibleObjects = {
        type: 'MultiPolygon',
        coordinates: chosen.map((p) => p.rings.map((ring) => ring.map((pt) => [pt[0], pt[1]]))),
      };
      const d = geoPath(projection).digits(2)(shape);
      if (d === null || d === '') continue;
      out.push(
        `<path id="land-${String(k)}" d="${d}" fill="${LAND_COLOR}" stroke="${LAND_OUTLINE_COLOR}" stroke-width="0.6" stroke-linejoin="round"/>`,
      );
    }
  }
  out.push('</g>');
  return out.join('\n');
}

// ---------------------------------------------------------------------------
// 点・線・ラベル
// ---------------------------------------------------------------------------

type Mover = (p: EdgePoint) => EdgePoint;

function moveCommand(c: PathCommand, f: Mover): PathCommand {
  switch (c.type) {
    case 'M':
    case 'L': {
      const p = f(c);
      return { type: c.type, x: p.x, y: p.y };
    }
    case 'Q': {
      const control = f({ x: c.cx, y: c.cy });
      const p = f(c);
      return { type: 'Q', cx: control.x, cy: control.y, x: p.x, y: p.y };
    }
    default:
      // 【TS】`assertNever` の引数は `never` 型。命令の種類を足して `case` を書き忘れると、ここで型エラーになる。
      return assertNever(c, 'PathCommand');
  }
}

// 図形の外接矩形が、枠（余白つき）と重なるか。
function overlapsFrame(
  points: readonly EdgePoint[],
  width: number,
  height: number,
  margin: number,
): boolean {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    x1 = Math.max(x1, p.x);
    y0 = Math.min(y0, p.y);
    y1 = Math.max(y1, p.y);
  }
  return x1 >= -margin && x0 <= width + margin && y1 >= -margin && y0 <= height + margin;
}

function edgePoints(e: SceneEdge): EdgePoint[] {
  const out: EdgePoint[] = [];
  for (const c of e.path) {
    out.push({ x: c.x, y: c.y });
    if (c.type === 'Q') out.push({ x: c.cx, y: c.cy });
  }
  if (e.head !== undefined) out.push(...e.head);
  if (e.ribbon !== undefined) out.push(...e.ribbon);
  return out;
}

/** 図に載せる点と線。凡例の判定に使うので、`Scene` の形で持つ。 */
interface Shapes {
  readonly nodes: readonly SceneNode[];
  readonly edges: readonly SceneEdge[];
  readonly bundle?: SceneBundle;
  /** 粒子の位置（図の px）。 */
  readonly particles: readonly EdgePoint[];
}

// 地図のシーンから、図に描く点と線を作る。
//
// - 平行移動と拡大で、画面の px に写す。見えるコピーの数だけ繰り返す。
// - 枠の外のもの（余白を超えるもの）は、ファイルが大きくならないよう省く。
// - 選択の強調（`edgeLook`）、再生の濃さ（`frame`）、粒子は、画面（`networkLayers`）と同じ規則で重ねる。
//
// 計算量は O((N + E + 帯の数) × コピーの数)。
function buildShapes(
  scene: MapScene,
  network: MapNetwork,
  frame: MapPlaybackFrame | null,
  t: FrameTransform,
  width: number,
  height: number,
  copies: readonly number[],
): Shapes {
  const nodes: SceneNode[] = [];
  const edges: SceneEdge[] = [];
  // 【TS】`SceneBundle['ribbons']` は「型の項目の型」（添字アクセス型）、`[number]` はその配列の要素の型。
  //       帯 1 本分の型に名前を付けずに取り出す。
  const ribbons: SceneBundle['ribbons'][number][] = [];
  const particles: EdgePoint[] = [];
  const level = (id: string): number => frame?.opacity.get(id) ?? 1;
  const bundle = scene.bundle;
  // 帯ごとに線形に探さないよう、束の端点を ID で引ける表にしておく。
  const layoutEdges = new Map((scene.bundleLayout?.edges ?? []).map((x) => [x.id, x] as const));
  const nodePosition = new Map(scene.nodes.map((n) => [n.id, n] as const));

  // 粒子の経路。通常のエッジは端点・曲線・矢じりの先、束ねたエッジは束の経路から作る（`networkLayers` と同じ）。
  // 【TS】`ReturnType<typeof f>` は関数 f の戻り値の型。経路の型を `makeRoute` の変更に自動で追随させる。
  const routes = new Map<string, ReturnType<typeof makeRoute>>();
  if (frame !== null && frame.particles.size > 0) {
    const ends = (source: NodeId, target: NodeId, mid: readonly EdgePoint[]) => {
      const a = nodePosition.get(source);
      const b = nodePosition.get(target);
      if (a === undefined || b === undefined) return undefined;
      return makeRoute([a, ...mid, b].map((p): [number, number] => [p.x, p.y]));
    };
    for (const edge of scene.bundleLayout?.edges ?? []) {
      const path = scene.bundlePaths?.get(edge.id);
      if (!edge.directed || path === undefined) continue;
      const route = ends(edge.sourceId, edge.targetId, path);
      if (route !== undefined) routes.set(edge.id, route);
    }
    for (const edge of scene.edges) {
      if (!edge.directed || edge.role !== undefined || routes.has(edge.id)) continue;
      const path = samplePath(edge);
      const route = ends(
        edge.source,
        edge.target,
        edge.head?.[0] === undefined ? path : [...path, edge.head[0]],
      );
      if (route !== undefined) routes.set(edge.id, route);
    }
  }

  for (const k of copies) {
    const move: Mover = (p) => ({ x: p.x * t.scale + t.tx + k * t.world, y: p.y * t.scale + t.ty });

    for (const n of scene.nodes) {
      const p = move(n);
      const reach = n.r + n.strokeWidth * 2 + CULL_MARGIN;
      if (p.x < -reach || p.x > width + reach || p.y < -reach || p.y > height + reach) continue;
      const selected = network.selected.has(n.id);
      nodes.push({
        ...n,
        x: p.x,
        y: p.y,
        // 選んだノードの縁取りは、画面と同じ（黒・太さ 3）。
        ...(selected
          ? { stroke: '#000000', strokeWidth: SELECTED_STROKE_WIDTH, selected: true }
          : {}),
        ...(frame?.fadedNodes.has(n.id) === true ? { faded: true } : {}),
      });
    }

    for (const e of scene.edges) {
      const lv = level(e.id);
      if (lv <= 0) continue;
      const moved: SceneEdge = {
        ...e,
        path: e.path.map((c) => moveCommand(c, move)),
        ...(e.head === undefined ? {} : { head: e.head.map(move) }),
        ...(e.ribbon === undefined ? {} : { ribbon: e.ribbon.map(move) }),
        ...(e.gradient === undefined
          ? {}
          : { gradient: { start: move(e.gradient.start), end: move(e.gradient.end) } }),
      };
      if (!overlapsFrame(edgePoints(moved), width, height, e.width + CULL_MARGIN)) continue;
      const look = edgeLook(
        e.id,
        { source: e.source, target: e.target, directed: e.directed },
        network,
      );
      // 束の上の欠損の破線は、帯と区別するため元の色のまま（濃さだけが変わる）。
      const recolor = e.role !== 'missing';
      edges.push({
        ...moved,
        color: recolor ? (look.color ?? e.color) : e.color,
        opacity: (look.opacity ?? e.opacity) * lv,
        width:
          recolor && look.widen && e.ribbon === undefined ? selectedEdgeWidth(e.width) : e.width,
      });
      if (network.selectedEdgeKeys.has(e.id))
        for (const polygon of [moved.head, moved.ribbon]) {
          const line =
            polygon === undefined
              ? null
              : outlineEdge(e.id, polygon, e.source, e.target, e.directed, lv);
          if (line !== null) edges.push(line);
        }
    }

    if (bundle !== undefined)
      for (const r of bundle.ribbons) {
        const lv = level(r.edgeId);
        if (lv <= 0) continue;
        const polygon = r.polygon.map(move);
        if (!overlapsFrame(polygon, width, height, CULL_MARGIN)) continue;
        const head = r.head?.map(move);
        ribbons.push({
          ...r,
          polygon,
          ...(head === undefined ? {} : { head }),
          // 【なぜ】帯の濃さは層（`<g opacity>`）ごとに 1 つ。途中の濃さは 0.25 刻みの数段にまとめ、段ごとに層を
          // 分ける（開始に幅のある年代では途中の濃さが長く続くので、1 つの「薄い層」にはまとめない）。
          // 画面は連続の濃さで描くので、段の間（最大 0.125）だけ違う。
          ...(lv < 1 ? { opacityLevel: quantizeLevel(lv) } : {}),
        });
        const be = network.selectedEdgeKeys.has(r.edgeId) ? layoutEdges.get(r.edgeId) : undefined;
        if (be !== undefined)
          for (const part of [polygon, head]) {
            const line =
              part === undefined
                ? null
                : outlineEdge(r.edgeId, part, be.sourceId, be.targetId, be.directed, lv);
            if (line !== null) edges.push(line);
          }
      }

    // 束ねた帯の上の強調線（選んだノード・エッジの中心線）。帯の色は変えられないので、線を重ねる。
    if (bundle?.style === 'bands' && scene.bundleLayout !== undefined)
      for (const be of scene.bundleLayout.edges) {
        const path = scene.bundlePaths?.get(be.id);
        const look = edgeLook(
          be.id,
          { source: be.sourceId, target: be.targetId, directed: be.directed },
          network,
        );
        const lv = level(be.id);
        if (look === PLAIN || look.color === undefined || path === undefined || lv <= 0) continue;
        const pts = path.map(move);
        if (pts.length < 2 || !overlapsFrame(pts, width, height, CULL_MARGIN)) continue;
        edges.push({
          id: be.id,
          source: be.sourceId,
          target: be.targetId,
          path: pts.map((p, i): PathCommand => ({ type: i === 0 ? 'M' : 'L', x: p.x, y: p.y })),
          width: look.widen ? selectedEdgeWidth(BUNDLE_HIGHLIGHT_WIDTH) : BUNDLE_HIGHLIGHT_WIDTH,
          color: look.color,
          opacity: 0.9 * lv,
          directed: be.directed,
          dashed: false,
          role: 'highlight',
        });
      }

    if (frame !== null)
      for (const [id, progresses] of frame.particles) {
        const route = routes.get(id);
        if (route === undefined) continue;
        // 同じエッジの粒子は、関係ごとに 1 つずつ（画面の `map-particles` と同じ）。
        for (const progress of progresses) {
          const at = particleAt(route, progress);
          if (at === undefined) continue;
          const p = move({ x: at[0], y: at[1] });
          if (p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height) particles.push(p);
        }
      }
  }

  return {
    nodes,
    edges,
    ...(bundle === undefined ? {} : { bundle: { ...bundle, ribbons } }),
    particles,
  };
}

// 濃さ（0 より大きく 1 未満）を 0.25 刻みの段にする（最小 0.25）。
function quantizeLevel(level: number): number {
  return Math.min(1, Math.max(0.25, Math.round(level * 4) / 4));
}

// 選んだエッジの図形（矢じり・先細り・帯）の輪郭線。色だけでなく太さと線でも選択を示す（画面と同じ。
// `networkLayers` の `map-selected-outlines`）。
function outlineEdge(
  id: string,
  polygon: readonly EdgePoint[],
  source: NodeId,
  target: NodeId,
  directed: boolean,
  opacity: number,
): SceneEdge | null {
  const first = polygon[0];
  if (first === undefined || polygon.length < 3) return null;
  return {
    id,
    source,
    target,
    path: [...polygon, first].map((p, i): PathCommand => ({
      type: i === 0 ? 'M' : 'L',
      x: p.x,
      y: p.y,
    })),
    width: OUTLINE_WIDTH,
    color: SELECTION_EDGE_COLOR,
    opacity,
    directed,
    dashed: false,
    role: 'highlight',
  };
}

function particlesFragment(particles: readonly EdgePoint[]): string {
  if (particles.length === 0) return '';
  return [
    `<g id="particles" fill="${PARTICLE_FILL}" stroke="${PARTICLE_STROKE}" stroke-width="1">`,
    ...particles.map(
      (p) => `<circle cx="${num(p.x)}" cy="${num(p.y)}" r="${num(PARTICLE_RADIUS)}"/>`,
    ),
    '</g>',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// 帰属表示、凡例の欄
// ---------------------------------------------------------------------------

/**
 * 帰属表示の文の行。画面の右下の帰属表示から、リンクだけの部分（「地図の誤りを報告」）を除いたもの。
 *
 * 【なぜ】画像の中ではリンクを押せないので、押すための案内は要らない。著作権の表記（© OpenStreetMap
 * contributors など）は必ず残す。
 *
 * @param attribution - 画面の帰属表示
 * @returns 表示する部分の文字
 */
export function attributionTexts(attribution: MapAttribution): string[] {
  return attribution
    .filter((p) => p.href !== OSM_FIX_THE_MAP_URL && p.text !== '')
    .map((p) => p.text);
}

// 枠の右下に置く帰属表示の SVG 断片（半透明の白の下地と文字）。
//
// 1 行に収まらなければ、部分ごとに行を分ける。凡例の欄は枠の外にあるので、重ならない。
function attributionFragment(
  texts: readonly string[],
  width: number,
  height: number,
  textWidth: (text: string) => number,
): string {
  if (texts.length === 0) return '';
  const joined = texts.join(' | ');
  const room = width - ATTRIBUTION_PAD * 4;
  const lines = textWidth(joined) <= room ? [joined] : [...texts];
  const lineWidths = lines.map(textWidth);
  const boxW = Math.min(width, Math.max(...lineWidths) + ATTRIBUTION_PAD * 3);
  const boxH = Math.min(height, lines.length * ATTRIBUTION_LINE + ATTRIBUTION_PAD * 2);
  const boxX = width - boxW;
  const boxY = height - boxH;
  const labels: SceneLabel[] = lines.map((text, i) => ({
    nodeId: null,
    text,
    x: width - ATTRIBUTION_PAD * 1.5,
    y: boxY + ATTRIBUTION_PAD + (i + 1) * ATTRIBUTION_LINE - 4,
    fontSize: ATTRIBUTION_FONT,
    direction: detectDirection(text),
    anchor: 'right',
  }));
  const text = renderSvg(emptyScene(width, height, { labels }), { idPrefix: 'attribution-' });
  return [
    `<g id="map-attribution">`,
    `<rect x="${num(boxX)}" y="${num(boxY)}" width="${num(boxW)}" height="${num(boxH)}" fill="#ffffff" fill-opacity="0.8"/>`,
    text,
    '</g>',
  ].join('\n');
}

function emptyScene(
  width: number,
  height: number,
  // 【TS】`Pick<Scene, …>` で必要な項目だけを取り出し、`Partial` で全部を省略可能にする（空の図に足す部分だけ渡す）。
  parts: Partial<Pick<Scene, 'nodes' | 'edges' | 'bundle' | 'labels' | 'legend'>> = {},
): Scene {
  return {
    width,
    height,
    fontFamily: 'sans-serif',
    nodes: [],
    edges: [],
    labels: [],
    omitted: {
      nodesWithoutPosition: [],
      edgesWithoutEndpoint: 0,
      selfLoops: 0,
      widthsUnmatched: false,
    },
    ...parts,
  };
}

// ---------------------------------------------------------------------------
// 全体の組み立て
// ---------------------------------------------------------------------------

/** 書き出す図の入力。画面の今の状態（地図の部品が持つ）。 */
export interface MapFigureInput {
  readonly scene: MapScene;
  readonly network: MapNetwork;
  readonly viewport: MapViewport;
  /** 地図の枠の大きさ（px）。 */
  readonly size: { readonly width: number; readonly height: number };
  /** 再生中の今のコマ。再生していなければ null。 */
  readonly frame: MapPlaybackFrame | null;
  /** 文字の幅（px）を測る関数（ラベルの配置と凡例の欄の幅に使う）。 */
  readonly textWidth: (text: string) => number;
  /** 画面の背景の種類。 */
  readonly background: BackgroundKind;
  /** 画面の右下の帰属表示（PNG の画像に入れる）。 */
  readonly screenAttribution: MapAttribution;
}

/** 書き出す図の指定。 */
export interface MapFigureOptions {
  /** 図の題（`<title>`）。 */
  readonly title: string;
  /** 簡易背景の陸地。null なら陸地は描かない（海だけ）。 */
  readonly land: LandPolygons | null;
  /**
   * 凡例の指定を作る関数（views が文言を付けて作る）。図に載った点と線を `Scene` にして渡すので、
   * 図に現れた破線の種類などから凡例を決められる。凡例も出典表記も要らなければ、省くか undefined を返す。
   */
  readonly legendFor?: (figure: Scene) => LegendSpec | undefined;
}

/** 組み立てた図。 */
export interface MapFigure {
  /** SVG ファイル（XML 宣言なし）。 */
  readonly svg: string;
  /** 簡易背景だけ（海と陸地）。PNG が倍率に合わせて描き直す。透明の部分は白で塗ってから重ねる。 */
  readonly backgroundSvg: string;
  /** ラベル・帰属表示・凡例の欄だけ（透明）。PNG の最前面。 */
  readonly overlaySvg: string;
  /** 図全体の大きさ（px）。凡例の欄を含む。 */
  readonly width: number;
  readonly height: number;
  /** 地図の枠の大きさ（px）。図の左上にある。 */
  readonly frameWidth: number;
  readonly frameHeight: number;
  /** 見えている世界のコピーの数。 */
  readonly copies: number;
  /** 図に描いたノードとエッジの数（コピーごとに数える。枠の外を省いた後）。 */
  readonly drawn: { readonly nodes: number; readonly edges: number };
}

// 図に載る点と線を、画面と同じ表示範囲で作る（書き出しの図と、凡例だけの書き出しで共通）。
function figureShapes(input: MapFigureInput): {
  t: ReturnType<typeof frameTransform>;
  copies: ReturnType<typeof visibleCopies>;
  shapes: ReturnType<typeof buildShapes>;
  figureScene: Scene;
} {
  const { width, height } = input.size;
  const t = frameTransform(input.scene, input.viewport, width, height);
  const copies = visibleCopies(t, width);
  const shapes = buildShapes(input.scene, input.network, input.frame, t, width, height, copies);
  const figureScene = emptyScene(width, height, {
    nodes: shapes.nodes,
    edges: shapes.edges,
    ...(shapes.bundle === undefined ? {} : { bundle: shapes.bundle }),
  });
  return { t, copies, shapes, figureScene };
}

/**
 * 書き出す地図の図に載る点と線だけのシーンを作る（凡例だけの書き出し用。FR-OUT-09）。
 *
 * 【なぜ】凡例の内容（欠損の破線の種類など）は、図に実際に載ったものから決める（D-42）。凡例だけを
 * 書き出すときも、図を書き出すときと同じ点と線から決め、図の凡例と食い違わないようにする。
 * 背景・ラベル・帰属表示は作らない（陸地も読まない）。
 *
 * @param input - 画面の今の状態
 * @returns 図に載る点・線・帯のシーン（大きさは地図の枠）
 */
export function mapFigureScene(input: MapFigureInput): Scene {
  return figureShapes(input).figureScene;
}

/**
 * 画面と同じ表示範囲の、書き出し用の図を作る。
 *
 * @param input - 画面の今の状態
 * @param options - 題、陸地、凡例の作り方
 * @returns 3 種類の SVG と寸法
 * @example
 * const figure = buildMapFigure(input, { title: 'Map', land: parseLand(json) });
 * downloadBlob(new Blob([figure.svg], { type: 'image/svg+xml' }), 'map.svg');
 */
export function buildMapFigure(input: MapFigureInput, options: MapFigureOptions): MapFigure {
  const { width, height } = input.size;
  const { t, copies, shapes, figureScene } = figureShapes(input);

  // ラベルは中心に最も近いコピーにだけ付ける（`mapLabels` が経度を折り返して置く。D-58）。
  const labels = mapLabels(
    input.scene,
    input.network,
    input.viewport,
    input.size,
    input.textWidth,
    input.frame,
  );

  // 凡例の欄は、地図の枠の右に置く。画面と同じ範囲を隠さず、帰属表示とも重ならない。
  const spec = options.legendFor?.(figureScene);
  const legend =
    spec === undefined || spec.items.length === 0
      ? undefined
      : layoutLegend(spec, PANEL_PAD, PANEL_PAD, 12, input.textWidth);
  const panelWidth = legend === undefined ? 0 : legend.width + PANEL_PAD * 2;
  const totalWidth = width + panelWidth;
  const totalHeight = Math.max(height, legend === undefined ? 0 : legend.height + PANEL_PAD * 2);
  const panel =
    legend === undefined
      ? ''
      : renderSvg(emptyScene(panelWidth, totalHeight, { legend }), { idPrefix: 'legend-' });
  const panelFragment =
    panel === ''
      ? ''
      : `<svg x="${num(width)}" y="0" width="${num(panelWidth)}" height="${num(totalHeight)}" viewBox="0 0 ${num(panelWidth)} ${num(totalHeight)}">${panel}</svg>`;

  const open = (id: string): string =>
    `<svg id="${id}" x="0" y="0" width="${num(width)}" height="${num(height)}" viewBox="0 0 ${num(width)} ${num(height)}">`;
  const frameBorder = `<rect id="map-frame" x="0.5" y="0.5" width="${num(width - 1)}" height="${num(height - 1)}" fill="none" stroke="#999999"/>`;
  // 【なぜ】点と線の層（`map-`）とラベルの層で id が重ならないよう、接頭辞を分ける（1 つの文書に入るため）。
  const labelsSvg = renderSvg(emptyScene(width, height, { labels }), { idPrefix: 'maplabels-' });
  const shapesSvg = renderSvg(figureScene, { idPrefix: 'map-' });
  const particles = particlesFragment(shapes.particles);
  const background = input.background === 'custom-empty' ? null : (options.land ?? null);
  const backgroundFragmentText = backgroundFragment(background, t, width, height, copies);
  const root = (inner: string[]): string =>
    [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${num(totalWidth)}" height="${num(totalHeight)}" viewBox="0 0 ${num(totalWidth)} ${num(totalHeight)}" font-family="sans-serif">`,
      ...inner,
      '</svg>',
    ].join('\n');

  // SVG ファイル: 背景は簡易背景（タイルは含めない）。帰属表示は Natural Earth。
  const fileAttribution =
    input.background === 'custom-empty'
      ? ''
      : attributionFragment([NATURAL_EARTH_NAME], width, height, input.textWidth);
  const svg = root([
    `<title>${escapeXml(options.title)}</title>`,
    `<rect id="background" width="${num(totalWidth)}" height="${num(totalHeight)}" fill="#ffffff"/>`,
    open('map-content'),
    backgroundFragmentText,
    shapesSvg,
    particles,
    labelsSvg,
    '</svg>',
    frameBorder,
    fileAttribution,
    panelFragment,
  ]);

  const screenAttribution = attributionFragment(
    attributionTexts(input.screenAttribution),
    width,
    height,
    input.textWidth,
  );
  const overlaySvg = root([
    open('map-content'),
    labelsSvg,
    '</svg>',
    frameBorder,
    screenAttribution,
    panelFragment,
  ]);
  const backgroundSvg = root([open('map-content'), backgroundFragmentText, '</svg>']);

  return {
    svg,
    backgroundSvg,
    overlaySvg,
    width: totalWidth,
    height: totalHeight,
    frameWidth: width,
    frameHeight: height,
    copies: copies.length,
    drawn: { nodes: shapes.nodes.length, edges: shapes.edges.length },
  };
}

/**
 * SVG の root の `width` と `height` だけを書き換える（`viewBox` は元のまま）。
 *
 * 【なぜ】PNG は倍率ごとの画素数を root の大きさに入れてから画像にする。1 倍の大きさのまま画像にして
 * 拡大すると、ブラウザによっては 1 倍でラスタ化され、2・4 倍でぼける。最初の開始タグだけを書き換え、
 * 入れ子の `<svg>` や図形の属性には触れない。
 *
 * @param svg - `buildMapFigure` が作った SVG
 * @param width - 新しい幅（px）
 * @param height - 新しい高さ（px）
 * @returns 書き換えた SVG
 */
export function withRootSize(svg: string, width: number, height: number): string {
  const end = svg.indexOf('>');
  if (end < 0) return svg;
  const tag = svg
    .slice(0, end)
    .replace(/ width="[^"]*"/, ` width="${num(width)}"`)
    .replace(/ height="[^"]*"/, ` height="${num(height)}"`);
  return tag + svg.slice(end);
}
