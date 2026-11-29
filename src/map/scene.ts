/** 地図のシーン（FR-MP-02、D-54）。地図と SVG の書き出しで同じ平面上の図形を使う。 */
import { mercator } from '../core/layout/geo';
import type { RelataGraph } from '../core/graph';
import type { NodeId } from '../core/model';
import type { MapEdgeDirection, MapEdgeShape, MapLabels, MapViewport } from '../core/project';
import type { EdgePoint } from '../render/edges/geometry';
import {
  buildSceneNetwork,
  drawSceneEdge,
  layoutNodeLabels,
  nodeExtent,
  type SceneEncoding,
} from '../render/scene/build';
import { layoutBundled, type SceneBundling } from '../render/scene/bundled';
import type { SceneLabel, SceneNode } from '../render/scene/types';
import { WORLD_SIZE_AT_ZOOM_0, wrapLongitude } from './viewport';
import type { MapPlaybackFrame } from './playback';

/** 地図のデータと表示設定。座標は `mercator` の単位（経度 1 度 = 1）で、北が上。 */
export interface MapNetwork {
  readonly graph: RelataGraph;
  readonly positions: ReadonlyMap<NodeId, EdgePoint>;
  readonly encoding: SceneEncoding;
  readonly selected: ReadonlySet<NodeId>;
  readonly selectedEdgeKeys: ReadonlySet<string>;
  readonly direction: MapEdgeDirection;
  readonly edgeShape: MapEdgeShape;
  readonly labels: MapLabels;
  readonly bundled?: SceneBundling;
}

/** 位置は赤道と本初子午線の交点を原点とした、確定したズームでの平面メルカトルの px。 */
export interface MapScene extends ReturnType<typeof buildSceneNetwork> {
  readonly zoom: number;
}

const POINT_SHAPES: NonNullable<SceneEncoding['shapes']> = new Map();

function pixelsPerDegree(zoom: number): number {
  return (WORLD_SIZE_AT_ZOOM_0 / 360) * 2 ** zoom;
}

/**
 * 指定のズームでノードの縁までの経路、矢じり、束の幅を作る。パンや枠の大きさで図形は変わらない。
 *
 * @param network - グラフと、ズームに依らないメルカトルの座標
 * @param zoom - MapLibre と共通のズーム
 * @returns Web メルカトル上の図形。半径・線幅は px
 */
export function buildMapScene(network: MapNetwork, zoom: number): MapScene {
  const { graph, positions, encoding, selected, selectedEdgeKeys, direction, edgeShape, bundled } =
    network;
  // 【なぜ】地図ではすべてのノードを点で描く。色・大きさ・エッジ幅の割当はグラフと同じものを使う。
  return {
    ...buildSceneNetwork(
      graph,
      positions,
      { ...encoding, shapes: POINT_SHAPES },
      {
        zoom: pixelsPerDegree(zoom),
        includeSelection: true,
        selected,
        selectedEdgeKeys,
        directedStyle: direction,
        edgeShape,
        captureGeometry: true,
        ...(bundled === undefined ? {} : { bundled }),
      },
    ),
    zoom,
  };
}

/**
 * 当日の半径と束の太さで、端点の切断・矢じり・束の中心線を更新する。
 * 半径が変わっていない通常の経路と、Worker が作った束の経路や区間は使い回す。
 *
 * @param base - 通常の半径のシーン。時刻を解除するとこの半径に戻る
 * @param current - 直前に描いたシーン
 * @param radii - このコマの半径。無ければ通常の半径
 * @param bundled - 全期間の経路と目盛り、当日の区間の重み
 * @returns 現在の半径と帯に合うシーン
 */
export function updateMapGeometry(
  base: MapScene,
  current: MapScene,
  radii: ReadonlyMap<NodeId, number> | undefined,
  bundled: SceneBundling | undefined,
): MapScene {
  const changed = new Set<NodeId>();
  const nextNodes = base.nodes.map((ordinary, i) => {
    const node = current.nodes[i] ?? ordinary;
    const r = radii?.get(node.id) ?? ordinary.r;
    if (node.r === r) return node;
    changed.add(node.id);
    return { ...node, r };
  });
  const nodes = changed.size > 0 ? nextNodes : current.nodes;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const input = current.bundleLayout;
  const updateExtent = (id: NodeId, point: { x: number; y: number; extent: number }) => {
    const node = changed.has(id) ? byId.get(id) : undefined;
    return node === undefined ? point : { ...point, extent: nodeExtent(node) };
  };
  const bundleLayout =
    input === undefined || changed.size === 0
      ? input
      : {
          ...input,
          edges: input.edges.map((edge) => {
            const source = updateExtent(edge.sourceId, edge.source);
            const target = updateExtent(edge.targetId, edge.target);
            return source === edge.source && target === edge.target
              ? edge
              : { ...edge, source, target };
          }),
        };
  const layout =
    bundled === undefined || bundleLayout === undefined
      ? undefined
      : layoutBundled(bundled, bundleLayout);
  const previousOrdinary = new Map(
    current.edges.filter((edge) => edge.role === undefined).map((edge) => [edge.id, edge]),
  );
  const edges = [...(layout?.lines ?? [])];
  for (const plan of base.edgePlans ?? []) {
    // 車線の幅や位置で切断できるかが変わる。直前の束の結果ではなく、今回の handled に従う。
    if (layout?.handled.has(plan.id) === true) continue;
    const previous = previousOrdinary.get(plan.id);
    if (previous !== undefined && !changed.has(plan.source) && !changed.has(plan.target)) {
      edges.push(previous);
      continue;
    }
    const source = byId.get(plan.source);
    const target = byId.get(plan.target);
    if (source !== undefined && target !== undefined)
      edges.push(drawSceneEdge(plan, source, target));
  }
  const paths = layout?.paths;
  return {
    ...base,
    nodes,
    edges,
    ...(layout === undefined ? {} : { bundle: layout.bundle }),
    ...(bundleLayout === undefined ? {} : { bundleLayout }),
    ...(paths === undefined ? {} : { bundlePaths: paths }),
  };
}

/**
 * シーンの点を deck.gl の Mercator 共通座標に変換する。deck.gl は南を y=0、経度 −180° を x=0 とする。
 *
 * @param p - 地図のシーンの点
 * @param scale - シーンが使うズームの倍率（2 の累乗）
 * @returns deck.gl の平面上の座標。世界の幅は 512 単位
 */
export function toDeckPosition(p: EdgePoint, scale: number): [number, number] {
  return [WORLD_SIZE_AT_ZOOM_0 / 2 + p.x / scale, WORLD_SIZE_AT_ZOOM_0 / 2 - p.y / scale];
}

/**
 * 今の画面に見えるノードを基準にラベルを置く。描画中のズームでも文字とノード半径は px のまま使う。
 *
 * @param scene - 確定したズームでのシーン
 * @param network - ラベルの設定とグラフ
 * @param viewport - 現在のカメラ
 * @param size - 地図の枠（px）
 * @param textWidth - 文字の幅を測る関数
 * @param frame - 再生している時にノードを薄くする印
 * @returns 画面座標で配置したラベル
 */
export function mapLabels(
  scene: MapScene,
  network: MapNetwork,
  viewport: MapViewport,
  size: { readonly width: number; readonly height: number },
  textWidth: (text: string) => number,
  frame: MapPlaybackFrame | null = null,
): readonly SceneLabel[] {
  if (network.labels === 'none' || size.width === 0 || size.height === 0) return [];
  const center = mercator(viewport);
  const centerScale = pixelsPerDegree(viewport.zoom);
  const sceneScale = pixelsPerDegree(scene.zoom);
  const scale = 2 ** (viewport.zoom - scene.zoom);
  const dy = size.height / 2 - center.y * centerScale;
  const visible: SceneNode[] = [];
  for (const n of scene.nodes) {
    if (network.labels === 'selected' && !network.selected.has(n.id)) continue;
    // 背景とノードは 180° でつながる。ラベルは同じ名前が重複しないよう、最も近いコピーに付ける。
    const x = size.width / 2 + wrapLongitude(n.x / sceneScale - viewport.lon) * centerScale;
    const y = n.y * scale + dy;
    // 枠の外のノードのラベルは、画面内のラベルの配置を妨げないよう先に外す。
    const r = n.r;
    if (x + r < 0 || y + r < 0 || x - r > size.width || y - r > size.height) continue;
    visible.push({ ...n, x, y, r });
  }
  const labels = layoutNodeLabels(network.graph, visible, textWidth, {
    labels: 'all',
  }).visible;
  return labels.map((label) =>
    label.nodeId !== null && frame?.fadedNodes.has(label.nodeId) === true
      ? { ...label, faded: true }
      : label,
  );
}
