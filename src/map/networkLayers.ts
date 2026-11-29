/** 地図のシーンから deck.gl の描画の層を作る（FR-MP-02、D-54）。 */
import type { Color, Layer, LayersList, UpdateParameters } from '@deck.gl/core';
import { LayerExtension } from '@deck.gl/core';
import { PathStyleExtension, type PathStyleExtensionProps } from '@deck.gl/extensions';
import { PathLayer, ScatterplotLayer, SolidPolygonLayer } from '@deck.gl/layers';
import type { NodeId } from '../core/model';
import type { EdgePoint } from '../render/edges/geometry';
import type { SceneBundleRibbon, SceneEdge, SceneNode } from '../render/scene/types';
import { edgeDash, MISSING_TAPER_FILL_OPACITY, nodeDash } from '../render/scene/missingStyle';
import { FADED_OPACITY } from '../render/scene/timeFade';
import { toDeckPosition, type MapNetwork, type MapScene } from './scene';
import type { MapPlaybackFrame } from './playback';

/** 地図上でクリックしたもの。エッジは集約・射影後のグラフのキー。 */
export type MapPick =
  { readonly kind: 'node'; readonly id: NodeId } | { readonly kind: 'edge'; readonly id: string };

// 【なぜ】loadOptions は MapboxOverlay の設定ではなく、loaders.gl を呼ぶ層ごとの設定。
// core.worker は現行の設定名、worker は旧版の設定名。どちらも切り、外部の Worker 取得を防ぐ（NFR-02）。
const LAYER_PROPS = {
  coordinateSystem: 'cartesian',
  positionFormat: 'XY',
  loadOptions: { worker: false, core: { worker: false } },
  pickable: true,
} as const;

const PATH_DASH = new PathStyleExtension({ dashMode: 'path' });
const OUTLINE_DASH = new PathStyleExtension({ dash: true });
const SOLID: readonly [number, number] = [0, 0];
type SelectedFeatures = Pick<MapNetwork, 'selected' | 'selectedEdgeKeys'>;
type Rgba = [number, number, number, number];

// 透明な関係の断片は、通常の描画とピッキングの両方で捨てる。deck のピッキング色への置き換えより先に実行する。
class EdgeVisibility extends LayerExtension {
  override getShaders() {
    return { inject: { 'fs:DECKGL_FILTER_COLOR': 'if (color.a <= 0.0) discard;' } };
  }
}

// 同じ SceneBundle.color の帯・矢じりだけに使う。RGB が一定なので、premultiplied RGBA の
// 各チャンネルの最大は最も濃い帯に一致する。選択の強調や欠損の線は別の層に描く。
class BandBlend extends LayerExtension {
  override getShaders() {
    return {
      inject: { 'fs:DECKGL_FILTER_COLOR': 'if (picking.isActive < 0.5) color.rgb *= color.a;' },
    };
  }
}

// deck.gl は _dataDiff が行を返したら updateTriggers を比較しない。形を更新する行とは別に、
// 変わった色のアクセサーだけを無効にする。拡張の updateState は属性を転送する前に呼ばれる。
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
      if (Array.isArray(next) && (!Array.isArray(previous) || next[0] !== previous[0]))
        this.getAttributeManager()?.invalidate(name);
    }
  }
}

const EDGE_VISIBILITY = new EdgeVisibility();
const BAND_BLEND = new BandBlend();
const PATH_PAINT = new PlaybackPaint(['getColor']);
const AREA_PAINT = new PlaybackPaint(['getFillColor']);
const NODE_PAINT = new PlaybackPaint(['getFillColor', 'getLineColor']);

interface Line {
  readonly pick: MapPick;
  readonly path: [number, number][];
  readonly color: Rgba | Rgba[];
  readonly width: number;
}
interface DashedLine extends Line {
  readonly dash: readonly [number, number];
}
interface Area {
  readonly pick: MapPick;
  readonly polygon: [number, number][];
  readonly color: Rgba;
}
interface Dot {
  readonly pick: MapPick;
  readonly position: [number, number];
  readonly node: SceneNode;
  readonly fill: Rgba;
  readonly stroke: Rgba;
}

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

const isGradient = (color: Rgba | Rgba[]): color is Rgba[] => Array.isArray(color[0]);

interface Route {
  readonly points: readonly [number, number][];
  readonly distances: readonly number[];
  readonly total: number;
}

interface Particle {
  readonly route: Route;
  readonly progress: number;
  readonly position: [number, number];
}

function makeRoute(points: readonly [number, number][]): Route {
  let total = 0;
  const distances = points.map((p, i) => {
    const prev = points[i - 1];
    if (prev !== undefined) total += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
    return total;
  });
  return { points, distances, total };
}

function particleAt(route: Route, progress: number): [number, number] | undefined {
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

interface RowRange {
  startRow: number;
  endRow: number;
}

// deck.gl は falsy の差分を全件更新として扱う。型宣言は配列だけを許すため、その値をここに閉じ込める。
const FULL_UPDATE = null as unknown as RowRange[];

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

function retainRows<T>(previous: readonly T[], next: readonly T[]): readonly T[] {
  return previous.length === next.length && next.every((row, i) => previous[i] === row)
    ? previous
    : next;
}

// 二次ベジェ曲線を折れ線にする。中央での弦からのずれを基準に、1 px 未満になる分割数を選ぶ。
// 【なぜ】分割数を最大 64 にし、全世界にわたる曲線を拡大しても頂点数が増え続けないようにする。
function samplePath(edge: SceneEdge): EdgePoint[] {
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

function edgeColor(edge: SceneEdge, network: SelectedFeatures): string {
  // 束に欠損の破線と選択の強調を重ねるときは、色が同じだと破線が強調線に埋もれる。
  if (edge.role === 'missing') return edge.color;
  if (network.selectedEdgeKeys.has(edge.id)) return '#191919';
  if (network.selected.has(edge.source)) return '#2166ac';
  if (network.selected.has(edge.target)) return edge.directed ? '#a54232' : '#2166ac';
  return edge.color;
}

function pathColors(
  edge: SceneEdge,
  path: readonly EdgePoint[],
  color: string,
  opacity: number,
): Rgba | Rgba[] {
  const g = edge.gradient;
  if (g === undefined) return rgba(color, opacity);
  const dx = g.end.x - g.start.x;
  const dy = g.end.y - g.start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return rgba(color, opacity);
  // SVG の userSpaceOnUse の線形グラデーションと同じく、始点→終点の軸に射影して濃さを決める。
  return path.map((p) => {
    const t = ((p.x - g.start.x) * dx + (p.y - g.start.y) * dy) / lengthSquared;
    return rgba(color, opacity * (0.15 + 0.85 * Math.max(0, Math.min(1, t))));
  });
}

interface DrawnEdge {
  readonly line?: Line;
  readonly dashed?: DashedLine;
  readonly areas: readonly Area[];
  readonly route?: Route;
}

/**
 * 形を WebGL の層に割り当てる。ズームと選択が確定してから、図形ごとに変換結果を使い回す。
 *
 * @param zoom - シーンのズーム
 * @param network - 選択中のノードとエッジ
 * @returns 新しいシーンと再生のコマを描く関数
 */
export function networkLayers(
  zoom: number,
  network: SelectedFeatures,
): (scene: MapScene, frame: MapPlaybackFrame | null) => LayersList {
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
    const color = edgeColor(edge, network);
    const opacity = color === edge.color ? edge.opacity : 1;
    const path = samplePath(edge);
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
        const row = {
          pick,
          path: path.map(project),
          color: pathColors(edge, path, color, opacity),
          width: edge.width,
        };
        if (edge.dashed) outline = { ...row, dash: edgeDash(edge.attrMissing === true) };
        else line = row;
      }
    }
    if (edge.head !== undefined && edge.head.length >= 3) {
      polygons.push({ pick, polygon: edge.head.map(project), color: rgba(color, opacity) });
    }
    if (edge.ribbon !== undefined && edge.ribbon.length >= 3) {
      const polygon = edge.ribbon.map(project);
      const fillOpacity = edge.dashed ? opacity * MISSING_TAPER_FILL_OPACITY : opacity;
      polygons.push({ pick, polygon, color: rgba(color, fillOpacity) });
      // SVG と同じく先細りの形を残し、輪郭を破線で示す。
      const first = polygon[0];
      if (edge.dashed && first !== undefined)
        outline = {
          pick,
          path: [...polygon, first],
          color: rgba(color, opacity),
          width: 1,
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
    const color = bundle === undefined ? undefined : rgba(bundle.color, bundle.opacity);
    bands = retainRows(
      bands,
      color === undefined
        ? []
        : (bundle?.ribbons ?? []).flatMap((ribbon) => {
            const cached = bandCache.get(ribbon);
            if (cached !== undefined) return cached;
            const pick: MapPick = { kind: 'edge', id: ribbon.edgeId };
            const polygons = [ribbon.polygon, ribbon.head].flatMap((polygon) =>
              polygon === undefined || polygon.length < 3
                ? []
                : [{ pick, polygon: polygon.map(project), color }],
            );
            bandCache.set(ribbon, polygons);
            return polygons;
          }),
    );
    previousScene = scene;
  };

  const previousLayers = new Map<
    string,
    { data: readonly unknown[]; paint: unknown; layer: Layer }
  >();
  const keepLayer = (
    id: string,
    data: readonly unknown[],
    paint: unknown,
    create: () => Layer,
  ): Layer => {
    const entry = previousLayers.get(id);
    if (entry?.data === data && entry.paint === paint) return entry.layer;
    const layer = create();
    previousLayers.set(id, { data, paint, layer });
    return layer;
  };
  let previousParticles = new Map<string, Particle>();
  let particles: readonly [number, number][] = [];
  return (scene, frame) => {
    if (scene !== previousScene) update(scene);
    const opacity = frame?.opacity;
    const getLevel = (id: string): number => opacity?.get(id) ?? 1;
    const getLineColor = (line: Line): Color | Color[] => {
      const level = getLevel(line.pick.id);
      if (level === 1) return line.color;
      return isGradient(line.color)
        ? line.color.map((color) => withAlpha(color, level))
        : withAlpha(line.color, level);
    };
    const getAreaColor = (area: Area): Color => withAlpha(area.color, getLevel(area.pick.id));
    const nextParticles: [number, number][] = [];
    const particleCache = new Map<string, Particle>();
    for (const [id, progress] of frame?.particles ?? []) {
      const route = routes.get(id);
      if (route === undefined) continue;
      const cached = previousParticles.get(id);
      const position =
        cached?.route === route && cached.progress === progress
          ? cached.position
          : particleAt(route, progress);
      if (position === undefined) continue;
      particleCache.set(id, { route, progress, position });
      nextParticles.push(position);
    }
    previousParticles = particleCache;
    particles = retainRows(particles, nextParticles);
    const nodeLevel = (id: NodeId): number =>
      frame?.fadedNodes.has(id) === true ? FADED_OPACITY : 1;
    return [
      keepLayer(
        'map-bundle-bands',
        bands,
        opacity,
        () =>
          new SolidPolygonLayer<Area>({
            ...LAYER_PROPS,
            id: 'map-bundle-bands',
            data: bands,
            _dataDiff: diffAreas,
            getPolygon: (d) => d.polygon,
            getFillColor: getAreaColor,
            updateTriggers: { getFillColor: [opacity] },
            extensions: [EDGE_VISIBILITY, BAND_BLEND, AREA_PAINT],
            parameters: { blendColorOperation: 'max', blendAlphaOperation: 'max' },
          }),
      ),
      keepLayer(
        'map-edge-paths',
        lines,
        opacity,
        () =>
          new PathLayer<Line>({
            ...LAYER_PROPS,
            id: 'map-edge-paths',
            data: lines,
            _dataDiff: diffLines,
            getPath: (d) => d.path,
            getColor: getLineColor,
            updateTriggers: { getColor: [opacity] },
            extensions: [EDGE_VISIBILITY, PATH_PAINT],
            getWidth: (d) => d.width,
            widthUnits: 'pixels',
            jointRounded: true,
          }),
      ),
      keepLayer(
        'map-edge-heads-and-tapers',
        areas,
        opacity,
        () =>
          new SolidPolygonLayer<Area>({
            ...LAYER_PROPS,
            id: 'map-edge-heads-and-tapers',
            data: areas,
            _dataDiff: diffAreas,
            getPolygon: (d) => d.polygon,
            getFillColor: getAreaColor,
            updateTriggers: { getFillColor: [opacity] },
            extensions: [EDGE_VISIBILITY, AREA_PAINT],
          }),
      ),
      keepLayer(
        'map-edge-missing-paths',
        dashed,
        opacity,
        () =>
          new PathLayer<DashedLine, PathStyleExtensionProps<DashedLine>>({
            ...LAYER_PROPS,
            id: 'map-edge-missing-paths',
            data: dashed,
            _dataDiff: diffLines,
            extensions: [PATH_DASH, EDGE_VISIBILITY, PATH_PAINT],
            getPath: (d) => d.path,
            getColor: getLineColor,
            updateTriggers: { getColor: [opacity] },
            getWidth: (d) => d.width,
            getDashArray: (d) => d.dash,
            widthUnits: 'pixels',
            dashUnits: 'pixels',
            dashGapPickable: true,
            jointRounded: true,
          }),
      ),
      keepLayer(
        'map-nodes',
        dots,
        frame?.fadedNodes,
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
            getLineColor: (d) => withAlpha(d.stroke, nodeLevel(d.node.id)),
            updateTriggers: {
              getFillColor: [frame?.fadedNodes],
              getLineColor: [frame?.fadedNodes],
            },
            getLineWidth: (d) => d.node.strokeWidth,
            getDashArray: ({ node }) => {
              if (!node.dashed || node.strokeWidth <= 0) return SOLID;
              const [dash, gap] = nodeDash(node.attrMissing === true);
              // ScatterplotLayer の破線は線幅を単位とするので、SVG の px を線幅で割る。
              return [dash / node.strokeWidth, gap / node.strokeWidth];
            },
          }),
      ),
      keepLayer(
        'map-particles',
        particles,
        undefined,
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
