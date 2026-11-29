import { Layer, type LayersList } from '@deck.gl/core';
import { expect, it } from 'vitest';
import { toNodeId } from '../core/model';
import type { SceneEdge, SceneNode } from '../render/scene/types';
import { networkLayers } from './networkLayers';
import type { MapScene } from './scene';

function layerOf(layers: LayersList, id: string): Layer {
  const layer = layers.find((candidate) => candidate instanceof Layer && candidate.id === id);
  if (!(layer instanceof Layer)) throw new Error(id);
  return layer;
}

const dataOf = (layers: LayersList, id: string): unknown => layerOf(layers, id).props.data;

const omitted = {
  nodesWithoutPosition: [],
  edgesWithoutEndpoint: 0,
  selfLoops: 0,
  widthsUnmatched: false,
};
const a = toNodeId('a');
const b = toNodeId('b');
const c = toNodeId('c');
const d = toNodeId('d');
const e: SceneEdge = {
  id: 'ab',
  source: a,
  target: b,
  path: [
    { type: 'M', x: 0, y: 0 },
    { type: 'L', x: 20, y: 0 },
  ],
  width: 3,
  color: '#999999',
  opacity: 1,
  directed: true,
  dashed: false,
};

it('FR-VG-12: 欠損や選択の色を分離し、MAX 合成の帯と矢じりは同じ RGB にそろえる', () => {
  const ribbon = [
    { x: 0, y: -2 },
    { x: 20, y: 0 },
    { x: 0, y: 2 },
  ];
  const layers = networkLayers(0, { selected: new Set(), selectedEdgeKeys: new Set(['ef']) })(
    {
      zoom: 0,
      nodes: [],
      edges: [
        e,
        { ...e, id: 'cd', ribbon, dashed: true, attrMissing: true },
        { ...e, id: 'ef', role: 'highlight' },
        { ...e, id: 'ef', role: 'missing', dashed: true, opacity: 0.9 },
      ],
      omitted,
      bundle: {
        style: 'bands',
        color: '#4876aa',
        opacity: 0.6,
        ribbons: [
          { edgeId: 'ab', polygon: ribbon, head: ribbon },
          { edgeId: 'ef', polygon: ribbon },
        ],
        widthScale: { kind: 'linear', maxWeight: 2, minWidth: 1, maxWidth: 14 },
      },
    },
    null,
  );
  expect(dataOf(layers, 'map-bundle-bands')).toMatchObject([
    { pick: { id: 'ab' }, color: [72, 118, 170, 153] },
    { pick: { id: 'ab' }, color: [72, 118, 170, 153] },
    { pick: { id: 'ef' }, color: [72, 118, 170, 153] },
  ]);
  expect(dataOf(layers, 'map-edge-paths')).toMatchObject([
    { pick: { id: 'ab' } },
    { pick: { id: 'ef' }, color: [25, 25, 25, 255] },
  ]);
  expect(dataOf(layers, 'map-edge-heads-and-tapers')).toMatchObject([
    { pick: { id: 'cd' }, color: [153, 153, 153, 102] },
  ]);
  expect(dataOf(layers, 'map-edge-missing-paths')).toMatchObject([
    {
      pick: { id: 'cd' },
      path: [
        [256, 258],
        [276, 256],
        [256, 254],
        [256, 258],
      ],
      dash: [9, 4],
    },
    { pick: { id: 'ef' }, color: [153, 153, 153, 230], dash: [4, 3] },
  ]);
});

function dot(id: SceneNode['id'], x: number, y: number): SceneNode {
  return {
    id,
    x,
    y,
    r: 3,
    shape: 'circle',
    fill: '#2266aa',
    stroke: '#333333',
    strokeWidth: 1,
    selected: false,
    dashed: false,
  };
}

it('NFR-05: 半径の更新は変化のあったノードと経路だけを差し替え、矢じりのない層や他の粒子を再利用する', () => {
  const firstNode = dot(a, 0, 0);
  const other: SceneEdge = {
    ...e,
    id: 'cd',
    source: c,
    target: d,
    path: [
      { type: 'M', x: 0, y: 20 },
      { type: 'L', x: 20, y: 20 },
    ],
  };
  const scene: MapScene = {
    zoom: 0,
    nodes: [firstNode, dot(b, 20, 0), dot(c, 0, 20), dot(d, 20, 20)],
    edges: [e, other],
    omitted,
  };
  const frame = {
    opacity: new Map(),
    fadedNodes: new Set<SceneNode['id']>(),
    radii: new Map(),
    particles: new Map([
      ['ab', 0.4],
      ['cd', 0.4],
    ]),
  };
  const draw = networkLayers(0, { selected: new Set(), selectedEdgeKeys: new Set() });
  const previous = draw(scene, frame);
  const path = [
    { type: 'M', x: 7, y: 0 },
    { type: 'L', x: 16, y: 0 },
  ] as const;
  const changed = { ...e, path };
  const grown = {
    ...scene,
    nodes: [{ ...firstNode, r: 7 }, ...scene.nodes.slice(1)],
    edges: [changed, other],
  };
  const next = draw(grown, frame);
  const rowsOf = (layers: LayersList, id: string): unknown[] => {
    const data = dataOf(layers, id);
    if (!Array.isArray(data)) throw new Error(id);
    return data;
  };
  for (const id of ['map-nodes', 'map-edge-paths']) {
    const rows = rowsOf(next, id);
    const old = rowsOf(previous, id);
    expect(rows[0]).not.toBe(old[0]);
    expect(rows[1]).toBe(old[1]);
    expect(layerOf(next, id).props._dataDiff?.(rows, old)).toEqual([{ startRow: 0, endRow: 1 }]);
  }
  expect(rowsOf(next, 'map-particles')[1]).toBe(rowsOf(previous, 'map-particles')[1]);
  expect(layerOf(next, 'map-edge-heads-and-tapers')).toBe(
    layerOf(previous, 'map-edge-heads-and-tapers'),
  );
  expect(layerOf(next, 'map-bundle-bands')).toBe(layerOf(previous, 'map-bundle-bands'));
  // 行数が減る場合は、deck.gl が可変長のバッファを先頭から作り直す。
  const removed = draw({ ...grown, edges: [other] }, frame);
  expect(
    layerOf(removed, 'map-edge-paths').props._dataDiff?.(
      rowsOf(removed, 'map-edge-paths'),
      rowsOf(next, 'map-edge-paths'),
    ),
  ).toBeNull();
});

it('FR-MP-03: 粒子の端点・丸めの超過・長さが 0 の経路', () => {
  const scene: MapScene = {
    zoom: 0,
    nodes: [dot(a, 0, 0), dot(b, 20, 0), dot(c, 0, 20)],
    edges: [e, { ...e, id: 'cc', source: c, target: c, path: [] }],
    omitted,
  };
  const draw = networkLayers(0, { selected: new Set(), selectedEdgeKeys: new Set() });
  const positions = (progress: number) =>
    dataOf(
      draw(scene, {
        opacity: new Map(),
        fadedNodes: new Set(),
        radii: new Map(),
        particles: new Map([
          ['ab', progress],
          ['cc', progress],
        ]),
      }),
      'map-particles',
    );
  expect(positions(-Number.EPSILON)).toEqual([
    [256, 256],
    [256, 236],
  ]);
  expect(positions(1 + Number.EPSILON)).toEqual([
    [276, 256],
    [256, 236],
  ]);
  expect(positions(0.5)).toEqual([
    [266, 256],
    [256, 236],
  ]);
});
