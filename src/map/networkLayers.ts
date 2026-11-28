/** 地図のシーンから deck.gl の描画の層を作る（FR-MP-02、D-54）。 */
import type { Color, LayersList } from '@deck.gl/core';
import { LayerExtension } from '@deck.gl/core';
import { PathStyleExtension, type PathStyleExtensionProps } from '@deck.gl/extensions';
import { PathLayer, ScatterplotLayer, SolidPolygonLayer } from '@deck.gl/layers';
import type { NodeId } from '../core/model';
import type { EdgePoint } from '../render/edges/geometry';
import type { SceneEdge, SceneNode } from '../render/scene/types';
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

// 同じ色の帯が重なったら、濃い方だけを残す。premultiplied RGBA を各チャンネルの max で合成する。
class BandBlend extends LayerExtension {
  override getShaders() {
    return {
      inject: { 'fs:DECKGL_FILTER_COLOR': 'if (picking.isActive < 0.5) color.rgb *= color.a;' },
    };
  }
}
const EDGE_VISIBILITY = new EdgeVisibility();
const BAND_BLEND = new BandBlend();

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
  const distance = route.total * progress;
  const end = route.distances.findIndex((d) => d >= distance);
  const b = route.points[end];
  const a = route.points[end - 1];
  const d0 = route.distances[end - 1];
  const d1 = route.distances[end];
  if (a === undefined || b === undefined || d0 === undefined || d1 === undefined || d1 === d0)
    return b;
  const t = (distance - d0) / (d1 - d0);
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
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

/**
 * 形を WebGL の層に割り当てる。線の幅と点の半径は画面の px。
 *
 * @param scene - ズームが確定したときの地図のシーン
 * @param network - 選択中のノードとエッジ
 * @returns 物理的な経路を使い回し、コマごとの色・半径・粒子だけを差し替える関数
 */
export function networkLayers(
  scene: MapScene,
  network: SelectedFeatures,
): (frame: MapPlaybackFrame | null) => LayersList {
  const scale = 2 ** scene.zoom;
  const project = (p: EdgePoint): [number, number] => toDeckPosition(p, scale);
  const lines: Line[] = [];
  const dashed: DashedLine[] = [];
  const areas: Area[] = [];
  const routes = new Map<string, Route>();
  const dots = scene.nodes.map((node): Dot => ({
    pick: { kind: 'node', id: node.id },
    position: project(node),
    node,
    fill: rgba(node.fill),
    stroke: rgba(node.stroke),
  }));
  const byNode = new Map(dots.map((d) => [d.node.id, d.position]));
  const addRoute = (
    id: string,
    source: NodeId,
    target: NodeId,
    points: readonly EdgePoint[],
  ): void => {
    const a = byNode.get(source);
    const b = byNode.get(target);
    if (a !== undefined && b !== undefined)
      routes.set(id, makeRoute([a, ...points.map(project), b]));
  };
  for (const edge of scene.bundleLayout?.edges ?? []) {
    const path = scene.bundlePaths?.get(edge.id);
    if (edge.directed && path !== undefined) addRoute(edge.id, edge.sourceId, edge.targetId, path);
  }
  for (const edge of scene.edges) {
    const pick: MapPick = { kind: 'edge', id: edge.id };
    const color = edgeColor(edge, network);
    const opacity = color === edge.color ? edge.opacity : 1;
    const path = samplePath(edge);
    if (edge.directed && !routes.has(edge.id))
      addRoute(
        edge.id,
        edge.source,
        edge.target,
        edge.head?.[0] === undefined ? path : [...path, edge.head[0]],
      );
    if (edge.ribbon === undefined && edge.width > 0) {
      if (path.length >= 2) {
        const line = {
          pick,
          path: path.map(project),
          color: pathColors(edge, path, color, opacity),
          width: edge.width,
        };
        if (edge.dashed) dashed.push({ ...line, dash: edgeDash(edge.attrMissing === true) });
        else lines.push(line);
      }
    }
    if (edge.head !== undefined && edge.head.length >= 3) {
      areas.push({ pick, polygon: edge.head.map(project), color: rgba(color, opacity) });
    }
    if (edge.ribbon !== undefined && edge.ribbon.length >= 3) {
      const polygon = edge.ribbon.map(project);
      const fillOpacity = edge.dashed ? opacity * MISSING_TAPER_FILL_OPACITY : opacity;
      areas.push({ pick, polygon, color: rgba(color, fillOpacity) });
      // SVG と同じく先細りの形を残し、輪郭を破線で示す。
      const first = polygon[0];
      if (edge.dashed && first !== undefined)
        dashed.push({
          pick,
          path: [...polygon, first],
          color: rgba(color, opacity),
          width: 1,
          dash: edgeDash(edge.attrMissing === true),
        });
    }
  }
  const bands: Area[] = [];
  const bundle = scene.bundle;
  if (bundle !== undefined) {
    const color = rgba(bundle.color, bundle.opacity);
    for (const ribbon of bundle.ribbons) {
      const pick: MapPick = { kind: 'edge', id: ribbon.edgeId };
      for (const polygon of [ribbon.polygon, ribbon.head]) {
        if (polygon !== undefined && polygon.length >= 3)
          bands.push({ pick, polygon: polygon.map(project), color });
      }
    }
  }
  return (frame) => {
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
    const particles: [number, number][] = [];
    for (const [id, progress] of frame?.particles ?? []) {
      const route = routes.get(id);
      const point = route === undefined ? undefined : particleAt(route, progress);
      if (point !== undefined) particles.push(point);
    }
    const nodeLevel = (id: NodeId): number =>
      frame?.fadedNodes.has(id) === true ? FADED_OPACITY : 1;
    return [
      new SolidPolygonLayer<Area>({
        ...LAYER_PROPS,
        id: 'map-bundle-bands',
        data: bands,
        getPolygon: (d) => d.polygon,
        getFillColor: getAreaColor,
        updateTriggers: { getFillColor: [opacity] },
        extensions: [EDGE_VISIBILITY, BAND_BLEND],
        parameters: { blendColorOperation: 'max', blendAlphaOperation: 'max' },
      }),
      new PathLayer<Line>({
        ...LAYER_PROPS,
        id: 'map-edge-paths',
        data: lines,
        getPath: (d) => d.path,
        getColor: getLineColor,
        updateTriggers: { getColor: [opacity] },
        extensions: [EDGE_VISIBILITY],
        getWidth: (d) => d.width,
        widthUnits: 'pixels',
        jointRounded: true,
      }),
      new SolidPolygonLayer<Area>({
        ...LAYER_PROPS,
        id: 'map-edge-heads-and-tapers',
        data: areas,
        getPolygon: (d) => d.polygon,
        getFillColor: getAreaColor,
        updateTriggers: { getFillColor: [opacity] },
        extensions: [EDGE_VISIBILITY],
      }),
      new PathLayer<DashedLine, PathStyleExtensionProps<DashedLine>>({
        ...LAYER_PROPS,
        id: 'map-edge-missing-paths',
        data: dashed,
        extensions: [PATH_DASH, EDGE_VISIBILITY],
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
      new ScatterplotLayer<Dot, PathStyleExtensionProps<Dot>>({
        ...LAYER_PROPS,
        id: 'map-nodes',
        data: dots,
        extensions: [OUTLINE_DASH],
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
    ];
  };
}
