import Graph from 'graphology';
import { Layer } from '@deck.gl/core';
import { describe, expect, it } from 'vitest';
import type { RelataGraph } from '../core/graph';
import { mercator } from '../core/layout/geo';
import { toNodeId, toNodeTypeId } from '../core/model';
import { buildBundleGraph, bundleEdges, weightsFor } from '../render/bundling';
import { networkLayers } from './networkLayers';
import {
  buildMapScene,
  mapLabels,
  toDeckPosition,
  updateMapGeometry,
  type MapNetwork,
} from './scene';

const a = toNodeId('a');
const b = toNodeId('b');
const c = toNodeId('c');
const arabic = 'ابن عسكر (2026)';

function fixture(): MapNetwork {
  const graph: RelataGraph = new Graph({ type: 'directed', multi: false, allowSelfLoops: true });
  const type = toNodeTypeId('place');
  graph.addNode(a, { label: arabic, type });
  graph.addNode(b, { label: 'B', type });
  graph.addNode(c, { label: 'Unplaced', type });
  const attrs = { weight: 1, count: 1, edgeIds: [], directed: true, missingWeightCount: 0 };
  graph.addEdgeWithKey('ab', a, b, attrs);
  graph.addEdgeWithKey('bc', b, c, attrs);
  const positions = new Map([
    [a, mercator({ lat: 0, lon: -10 })],
    [b, mercator({ lat: 0, lon: 10 })],
  ]);
  return {
    graph,
    positions,
    encoding: {},
    selected: new Set(),
    selectedEdgeKeys: new Set(),
    direction: 'arrow',
    edgeShape: 'line',
    labels: 'all',
  };
}

describe('FR-MP-02: Web メルカトルの地図のシーン', () => {
  it('FR-MP-02・FR-VG-05/07: 直線や弧を選べ、矢じりはズームによらず点の縁で止まる', () => {
    const network = fixture();
    for (const zoom of [3, 8, 20]) {
      const straight = buildMapScene(network, zoom);
      expect(straight.omitted.nodesWithoutPosition).toEqual([c]);
      expect(straight.omitted.edgesWithoutEndpoint).toBe(1);
      expect(straight.edges.map((edge) => edge.id)).toEqual(['ab']);
      const [edge] = straight.edges;
      const target = straight.nodes.find((node) => node.id === b);
      const tip = edge?.head?.[0];
      if (target === undefined || tip === undefined) throw new Error('矢じりか点が無い');
      expect(edge?.path.map((point) => point.type)).toEqual(['M', 'L']);
      expect(target.x - tip.x).toBeCloseTo(target.r + target.strokeWidth / 2, 3);
      const [x, y] = toDeckPosition(target, 2 ** zoom);
      expect(x).toBeCloseTo(256 + (256 * 10) / 180, 10);
      expect(y).toBe(256);
      const arc = buildMapScene({ ...network, edgeShape: 'arc' }, zoom).edges[0];
      expect(arc?.path.map((point) => point.type)).toEqual(['M', 'Q']);
    }
    const taper = buildMapScene({ ...network, direction: 'taper' }, 4).edges[0];
    expect(taper?.ribbon?.length).toBeGreaterThan(3);
    expect(taper?.head).toBeUndefined();
    const gradient = buildMapScene({ ...network, direction: 'gradient' }, 4).edges[0];
    expect(gradient?.gradient?.end.x).toBeGreaterThan(gradient?.gradient?.start.x ?? 0);
  });

  it('FR-MP-02・FR-VG-06: 往復を反対側の弧に分け、片端だけのエッジを描かない', () => {
    const network = fixture();
    const attrs = network.graph.getEdgeAttributes('ab');
    network.graph.addEdgeWithKey('ba', b, a, attrs);
    const [ab, ba] = buildMapScene(network, 3).edges;
    const to = ab?.path[1];
    const from = ba?.path[1];
    if (to?.type !== 'Q' || from?.type !== 'Q') throw new Error('往復の弧が無い');
    expect(to.cy).toBeGreaterThan(0);
    expect(from.cy).toBeLessThan(0);
  });

  it('FR-MP-03・FR-VG-13/14: 投影した束の帯と選択の強調を作り、重ね描きに切り替えられる', () => {
    const network = fixture();
    const edges = [{ id: 'ab', x1: -10, y1: 0, x2: 10, y2: 0, directed: true, weight: 3 }];
    const { paths } = bundleEdges(edges);
    const bundled = { paths, graph: buildBundleGraph(paths, edges), scale: 'sqrt' as const };
    const input = {
      ...network,
      positions: new Map([...network.positions, [c, { x: 50, y: 10 }]]),
      bundled,
      selectedEdgeKeys: new Set(['ab']),
    };
    const bands = buildMapScene(input, 4);
    expect(bands.bundle?.ribbons.map((ribbon) => ribbon.edgeId)).toEqual(['ab']);
    expect(bands.bundle?.widthScale).toMatchObject({ maxWeight: 3, kind: 'sqrt' });
    // 選択は図形に含めない（選択のたびに作り直さない）。強調は networkLayers が重ねる。
    expect(bands.edges.map((edge) => edge.role)).not.toContain('highlight');
    expect(bands.bundlePaths?.get('ab')?.length).toBeGreaterThan(2);
    // 束ねた帯の上の強調線は、選択に応じて networkLayers が重ねる（帯の色は変えない）。
    const highlighted = networkLayers(4)(bands, null, {
      selected: new Set([a]),
      selectedEdgeKeys: new Set(),
    });
    const highlightLayer = highlighted.find(
      (layer) => layer instanceof Layer && layer.id === 'map-selected-bundle-paths',
    );
    if (!(highlightLayer instanceof Layer)) throw new Error('強調線の層が無い');
    expect(highlightLayer.props.data).toMatchObject([
      { pick: { id: 'ab' }, color: [0, 114, 178, 230] },
    ]);
    // FR-MP-03: 濃さ 0（時刻より前）のエッジには、選択中でも強調線と輪郭を出さない。
    const hidden0 = networkLayers(4)(
      bands,
      {
        opacity: new Map([['ab', 0]]),
        fadedNodes: new Set(),
        radii: new Map(),
        particles: new Map(),
      },
      { selected: new Set([a]), selectedEdgeKeys: new Set(['ab']) },
    );
    for (const id of ['map-selected-bundle-paths', 'map-selected-outlines']) {
      const layer = hidden0.find((l) => l instanceof Layer && l.id === id);
      if (!(layer instanceof Layer)) throw new Error(id);
      const rows: unknown = layer.props.data;
      if (!Array.isArray(rows) || rows.length === 0) throw new Error(`${id} の行が無い`);
      const getColor: unknown = Reflect.get(layer.props, 'getColor');
      if (typeof getColor !== 'function') throw new Error('getColor');
      const color: unknown = Reflect.apply(getColor, undefined, [rows[0]]);
      expect(Array.isArray(color) ? color[3] : -1).toBe(0);
    }
    const unrelated = updateMapGeometry(bands, bands, new Map([[c, 12]]), bundled);
    expect(unrelated.bundle?.ribbons[0]).toBe(bands.bundle?.ribbons[0]);
    expect(unrelated.bundlePaths?.get('ab')).toBe(bands.bundlePaths?.get('ab'));
    // 束ねたエッジは通常の線として描かない（c につながる別のエッジだけが、半径の変化で作り直される）。
    expect(unrelated.edges.some((edge) => edge.id === 'ab')).toBe(false);
    const variedShape = {
      ...bands,
      nodes: bands.nodes.map((node) =>
        node.id === a ? { ...node, shape: 'square' as const } : node,
      ),
    };
    const resized = updateMapGeometry(variedShape, variedShape, new Map([[a, 12]]), bundled);
    expect(resized.bundleLayout?.edges[0]?.source.extent).toBeCloseTo(
      12 * Math.sqrt(Math.PI / 2) + 0.5,
    );
    const hidden = updateMapGeometry(bands, bands, undefined, {
      ...bundled,
      weights: weightsFor(bundled.graph, []),
    });
    expect(hidden.nodes).toBe(bands.nodes);
    expect(hidden.bundle?.ribbons).toHaveLength(0);
    expect(hidden.bundle?.widthScale).toEqual(bands.bundle?.widthScale); // 全期間の目盛り
    expect(hidden.bundlePaths?.get('ab')).toEqual(bands.bundlePaths?.get('ab'));
    const overlay = buildMapScene({ ...input, bundled: { ...bundled, style: 'overlay' } }, 7);
    expect(overlay.bundle?.ribbons).toHaveLength(0);
    expect(overlay.edges.map((edge) => edge.role)).toContain('overlay');
  });

  it('FR-MP-03・FR-VG-07: 矢じりは当日の点の縁で止まり、点が重なると中心線になる', () => {
    const network = {
      ...fixture(),
      positions: new Map([
        [a, { x: 0, y: 0 }],
        [b, { x: (15 * 360) / 512, y: 0 }],
        [c, { x: 60, y: 15 }],
      ]),
    };
    const base = buildMapScene(network, 0);
    const smallRadii = new Map([
      [a, 3],
      [b, 3],
    ]);
    const small = updateMapGeometry(base, base, smallRadii, undefined);
    const target = small.nodes.find((node) => node.id === b);
    const tip = small.edges[0]?.head?.[0];
    if (tip === undefined || target === undefined) throw new Error('矢じりか点が無い');
    expect(target.x - tip.x).toBeCloseTo(3.5, 5);
    const crowded = updateMapGeometry(
      base,
      small,
      new Map([
        [a, 10],
        [b, 10],
      ]),
      undefined,
    );
    expect(crowded.edges[0]).toMatchObject({ path: [{ type: 'M' }, { type: 'L' }] });
    expect(crowded.edges[0]?.head).toBeUndefined();
    expect(crowded.edges[0]?.path[1]).toMatchObject({ x: target.x, y: target.y });
    const rewind = updateMapGeometry(base, crowded, smallRadii, undefined);
    expect(rewind.edges[0]?.head?.[0]).toEqual(tip);
    const aGrows = updateMapGeometry(
      base,
      rewind,
      new Map([
        [a, 4],
        [b, 3],
      ]),
      undefined,
    );
    expect(aGrows.edges[0]).not.toBe(rewind.edges[0]);
    expect(aGrows.edges[1]).toBe(rewind.edges[1]);
    expect(updateMapGeometry(base, aGrows, undefined, undefined).edges).toEqual(base.edges);
  });

  it('FR-MP-03: 往復の車線が消えても通常のエッジと粒子の経路が残る', () => {
    const fixtureNetwork = fixture();
    fixtureNetwork.graph.addEdgeWithKey('ba', b, a, fixtureNetwork.graph.getEdgeAttributes('ab'));
    const x = (15 * 360) / 512;
    const positions = new Map([
      [a, { x: 0, y: 0 }],
      [b, { x, y: 0 }],
    ]);
    const candidates = [
      { id: 'ab', x1: 0, y1: 0, x2: x, y2: 0, directed: true, weight: 1 },
      { id: 'ba', x1: x, y1: 0, x2: 0, y2: 0, directed: true, weight: 1 },
    ];
    const paths = candidates.map((edge) => ({
      id: edge.id,
      bundled: true,
      directed: true,
      points: [edge.x1, 0, x / 2, 0, edge.x2, 0],
    }));
    const bundled = { paths, graph: buildBundleGraph(paths, candidates) };
    const network = { ...fixtureNetwork, positions, bundled };
    const base = buildMapScene(network, 0);
    const radii = new Map([
      [a, 10],
      [b, 10],
    ]);
    const both = updateMapGeometry(base, base, radii, bundled);
    expect(both.edges).toEqual([]);
    expect(both.bundlePaths?.get('ab')?.[0]?.y).toBeCloseTo(7.5);
    expect(both.bundlePaths?.get('ba')?.[0]?.y).toBeCloseTo(-7.5);

    const one = updateMapGeometry(base, both, radii, {
      ...bundled,
      weights: weightsFor(bundled.graph, ['ab']),
    });
    expect(one.bundlePaths?.has('ab')).toBe(false);
    expect(one.edges.filter((edge) => edge.id === 'ab')).toMatchObject([
      { path: [{ type: 'M' }, { type: 'L' }] },
    ]);
    const layers = networkLayers(one.zoom)(one, {
      opacity: new Map([['ba', 0]]),
      fadedNodes: new Set(),
      radii,
      particles: new Map([['ab', [0.5]]]),
    });
    const particleLayer = layers.find(
      (layer) => layer instanceof Layer && layer.id === 'map-particles',
    );
    if (!(particleLayer instanceof Layer)) throw new Error('粒子の層が無い');
    expect(particleLayer.props.data).toEqual([[263.5, 256]]);
    const restored = updateMapGeometry(base, one, radii, bundled);
    expect(restored.edges).toEqual([]);
    expect(restored.bundlePaths).toEqual(both.bundlePaths);
  });

  it('NFR-09・FR-TB-02: 選択中の右書きラベルは、画面座標で点の左に置き重なりを解消する', () => {
    const f = fixture();
    const network = { ...f, labels: 'selected' as const, selected: new Set([a]) };
    const scene = buildMapScene(network, 4);
    // 選択の縁取りはシーンに入れない（選択のたびに作り直さないため。描くときに重ねる）。
    expect(scene.nodes.find((n) => n.id === a)?.selected).toBe(false);
    const viewport = { zoom: 4, lat: 0, lon: -10 };
    const size = { width: 500, height: 300 };
    const measure = () => 90;
    const labels = mapLabels(scene, network, viewport, size, measure);
    expect(labels).toMatchObject([{ text: arabic, direction: 'rtl', anchor: 'right' }]);
    expect(labels[0]?.x).toBeLessThan(size.width / 2);
    expect(mapLabels(scene, { ...network, labels: 'none' }, viewport, size, measure)).toEqual([]);
    network.graph.setNodeAttribute(b, 'label', 'دمشق');
    expect(
      mapLabels(scene, { ...network, labels: 'all' }, { ...viewport, zoom: 0 }, size, () => 300),
    ).toHaveLength(1);
  });

  it('FR-MP-04: 中心が 179°、ノードが -179° のとき、ラベルは最も近いコピー（画面の右寄り）に置かれる', () => {
    const f = fixture();
    const network = {
      ...f,
      positions: new Map([
        [a, mercator({ lat: 0, lon: -179 })],
        [b, mercator({ lat: 0, lon: 170 })],
      ]),
    };
    const scene = buildMapScene(network, 3);
    const size = { width: 800, height: 400 };
    const labels = mapLabels(scene, network, { zoom: 3, lat: 0, lon: 179 }, size, () => 40);
    const label = labels.find((l) => l.nodeId === a);
    if (label === undefined) throw new Error('日付変更線の反対側のノードのラベルが無い');
    // 358° 先（枠の遥か左）ではなく、2° 先（枠の中心のすぐ右）。
    expect(label.x).toBeGreaterThan(size.width / 2);
    expect(label.x).toBeLessThan(size.width / 2 + 100);
  });
});
