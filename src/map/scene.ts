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

/**
 * 地図のデータと表示設定。座標は `mercator` の単位（経度 1 度 = 1）で、北が上。
 *
 * 項目は 2 種類に分かれる。**形に関わる項目**（graph、positions、encoding、direction、edgeShape、bundled）
 * が変わると図形を作り直す。**軽い項目**（selected、selectedEdgeKeys、labels）は図形を保ち、
 * 色・太さ・ラベルだけを更新する（NFR-03。クリックのたびに数千のエッジを作り直さない）。
 */
export interface MapNetwork {
  /** 絞り込み・集約・射影後のグラフ。 */
  readonly graph: RelataGraph;
  /** 座標のあるノードの位置（メルカトル）。座標のないノードは含めない。 */
  readonly positions: ReadonlyMap<NodeId, EdgePoint>;
  /** 地図の割り当て（`view.map.encoding`）。グラフ図とは別に、地図が自分の色・大きさ・幅の設定を持つ。 */
  readonly encoding: SceneEncoding;
  /** 選択中のノード（軽い項目。縁取りと、関係のエッジの色に使う）。 */
  readonly selected: ReadonlySet<NodeId>;
  /** 選択中のエッジ（グラフのエッジのキー。軽い項目）。 */
  readonly selectedEdgeKeys: ReadonlySet<string>;
  /** 有向エッジの表現。 */
  readonly direction: MapEdgeDirection;
  /** エッジの形（直線か弧）。 */
  readonly edgeShape: MapEdgeShape;
  /** ラベルの表示（軽い項目。ラベル層だけが読む）。 */
  readonly labels: MapLabels;
  /** 束ねたエッジの経路と目盛り。束ねない、または計算中は省略する。 */
  readonly bundled?: SceneBundling;
}

/** 位置は赤道と本初子午線の交点を原点とした、確定したズームでの平面メルカトルの px。 */
// 【TS】`ReturnType<typeof f>` は、関数 f の戻り値の型。`buildSceneNetwork` の結果（ノード・エッジ・束など）を
//       そのまま引き継ぎ、ズームだけを足す。関数の戻り値を変えても、この型が自動で追随する。
export interface MapScene extends ReturnType<typeof buildSceneNetwork> {
  readonly zoom: number;
}

// 【TS】`NonNullable<T>` は T から `undefined` と `null` を除いた型。`shapes` は省略できる項目
//       （`T | undefined`）なので、省略できない Map の型だけを取り出して使う。
// 【なぜ】地図ではすべてのノードを点（円）で描くので、型ごとの形の割り当ては空にする。
const POINT_SHAPES: NonNullable<SceneEncoding['shapes']> = new Map();

function pixelsPerDegree(zoom: number): number {
  return (WORLD_SIZE_AT_ZOOM_0 / 360) * 2 ** zoom;
}

/**
 * 指定のズームでノードの縁までの経路、矢じり、束の幅を作る。パンや枠の大きさで図形は変わらない。
 *
 * 選択（`selected`、`selectedEdgeKeys`）は図形に含めない。選択のたびにこの関数（数千〜数万のエッジの
 * 経路と束の計算）を呼ばないよう、色と太さは `networkLayers` が描くときに重ねる。
 *
 * @param network - グラフと、ズームに依らないメルカトルの座標
 * @param zoom - MapLibre と共通のズーム
 * @returns Web メルカトル上の図形。半径・線幅は px
 */
export function buildMapScene(network: MapNetwork, zoom: number): MapScene {
  const { graph, positions, encoding, direction, edgeShape, bundled } = network;
  // 【なぜ】地図ではすべてのノードを点で描く。色・大きさ・エッジ幅の割り当ては、地図が自分で持つ設定
  //   （`view.map.encoding`）を使う。グラフ図の割り当てとは独立で、同じ仕組み（`graphEncoding`）で作る。
  return {
    ...buildSceneNetwork(
      graph,
      positions,
      { ...encoding, shapes: POINT_SHAPES },
      {
        zoom: pixelsPerDegree(zoom),
        includeSelection: false,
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
 * 手順: (1) ラベルの対象（全部、または選択中だけ）を選ぶ。(2) 確定したズームの座標を、いまのカメラの
 * 画面座標に直す（ズームの差は倍率、経度は最も近いコピーに折り返す）。(3) 枠の外のノードを外す。
 * (4) 残りで、大きいノード順に重なりを避けて置く（`layoutNodeLabels`）。
 * 計算量は O(N + n log n)（N はノード数、n は画面内のノード数）。パンやズームのたびに呼ぶので、
 * 図形は作り直さず、座標の変換だけをやり直す。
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
    // 背景とノードは 180° でつながる（`renderWorldCopies`）。ラベルは同じ名前が重複しないよう、
    // 中心に最も近いコピーに付ける。例: 中心が 179°、ノードが -179° なら、ノードは 358° 先ではなく
    // 2° 右（画面の右寄り）に出す。太平洋をまたぐ歴史上の地名（日付変更線の近く）が、反対側に飛ばない。
    const x = size.width / 2 + wrapLongitude(n.x / sceneScale - viewport.lon) * centerScale;
    const y = n.y * scale + dy;
    // 枠の外のノードのラベルは、画面内のラベルの配置を妨げないよう先に外す。
    const r = n.r;
    if (x + r < 0 || y + r < 0 || x - r > size.width || y - r > size.height) continue;
    visible.push({ ...n, x, y, r });
  }
  // 【なぜ】対象は上で絞ってあるので、配置には 'all' を渡す（'selected' を渡すと選択の集合を二重に見る）。
  const labels = layoutNodeLabels(network.graph, visible, textWidth, {
    labels: 'all',
  }).visible;
  return labels.map((label) =>
    label.nodeId !== null && frame?.fadedNodes.has(label.nodeId) === true
      ? { ...label, faded: true }
      : label,
  );
}
