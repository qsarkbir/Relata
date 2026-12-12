import Graph from 'graphology';
import { describe, expect, it } from 'vitest';
import type { RelataGraph } from '../core/graph';
import { mercator } from '../core/layout/geo';
import { toNodeId, toNodeTypeId } from '../core/model';
import type { Scene } from '../render/scene/types';
import { attributionFor } from './background';
import { buildBundleGraph, bundleEdges } from '../render/bundling';
import { SELECTION_EDGE_COLOR, selectedEdgeWidth } from '../render/scene/selectionStyle';
import { OUTLINE_WIDTH, SELECTED_STROKE_WIDTH } from './networkLayers';
import {
  NATURAL_EARTH_NAME,
  attributionTexts,
  buildMapFigure,
  parseLand,
  withRootSize,
  type MapFigureInput,
} from './exportSvg';
import { buildMapScene, type MapNetwork } from './scene';

const a = toNodeId('a');
const b = toNodeId('b');
const c = toNodeId('c');
const arabic = 'ابن عسكر (2026)';

function fixture(): MapNetwork {
  const graph: RelataGraph = new Graph({ type: 'directed', multi: false, allowSelfLoops: true });
  const type = toNodeTypeId('place');
  graph.addNode(a, { label: arabic, type });
  graph.addNode(b, { label: 'Baghdad', type });
  graph.addNode(c, { label: 'Unplaced', type });
  const attrs = { weight: 1, count: 1, edgeIds: [], directed: true, missingWeightCount: 0 };
  graph.addEdgeWithKey('ab', a, b, attrs);
  graph.addEdgeWithKey('bc', b, c, attrs);
  const positions = new Map([
    [a, mercator({ lat: 33, lon: 40 })],
    [b, mercator({ lat: 33, lon: 46 })],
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

// 1 本の四角い陸地（経度 30〜60、緯度 20〜45）。
const land = parseLand({
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [30, 20],
            [60, 20],
            [60, 45],
            [30, 45],
            [30, 20],
          ],
        ],
      },
    },
  ],
});

// 世界じゅうを覆う陸地（コピーごとに陸地の経路が出ることを確かめる）。
const worldLand = parseLand({
  type: 'FeatureCollection',
  features: [
    {
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-179, -60],
            [179, -60],
            [179, 60],
            [-179, 60],
            [-179, -60],
          ],
        ],
      },
    },
  ],
});

// 文字幅は 1 文字 7 px とする（単体テストでは canvas で測れない）。
const textWidth = (text: string): number => Array.from(text).length * 7;

function input(overrides: Partial<MapFigureInput> = {}): MapFigureInput {
  const network = overrides.network ?? fixture();
  const viewport = overrides.viewport ?? { lon: 43, lat: 33, zoom: 5 };
  return {
    scene: buildMapScene(network, viewport.zoom),
    network,
    viewport,
    size: { width: 800, height: 500 },
    frame: null,
    textWidth,
    background: 'simple',
    screenAttribution: attributionFor({
      background: 'simple',
      customTiles: { url: '', attribution: '' },
    }),
    ...overrides,
  };
}

const count = (text: string, pattern: RegExp): number => (text.match(pattern) ?? []).length;

describe('FR-OUT-06: 地図の SVG の中身', () => {
  it('FR-OUT-06: 海と陸地、載るノードとエッジ、ラベルを描き、座標のないノードは描かない', () => {
    const figure = buildMapFigure(input(), { title: 'Map', land });
    expect(figure.svg).toContain('id="sea"');
    expect(figure.svg).toContain('id="land-0"');
    // 載るのは a と b の 2 ノード（c は座標なし）。矢印のエッジは 1 本（ab）。
    expect(figure.drawn).toEqual({ nodes: 2, edges: 1 });
    expect(count(figure.svg, /<circle [^>]*data-id=/g)).toBe(2);
    expect(figure.svg).toContain('Baghdad');
    expect(figure.svg).not.toContain('Unplaced');
    expect(figure.width).toBe(800);
    expect(figure.height).toBe(500);
  });

  it('FR-OUT-06・NFR-09: 右から左のラベルに direction="rtl" と unicode-bidi を付ける', () => {
    const figure = buildMapFigure(input(), { title: 'Map', land });
    const rtl = /<text[^>]*direction="rtl"[^>]*>([^<]*)<\/text>/.exec(figure.svg);
    expect(rtl?.[0]).toContain('unicode-bidi="embed"');
    expect(rtl?.[1]).toBe(arabic);
  });

  it('FR-OUT-06: 画面と同じ表示範囲（中心のノードは枠の中央付近に、枠の外のノードは省く）', () => {
    // 中心を a（経度 40）に合わせる。b は 6° 東で、ズーム 5 では約 51 px/度 × 6 = 307 px 右。
    const figure = buildMapFigure(input({ viewport: { lon: 40, lat: 33, zoom: 5 } }), {
      title: 'Map',
      land,
    });
    const cx = Number(/<circle cx="([\d.]+)"[^>]*data-id="a"/.exec(figure.svg)?.[1]);
    expect(cx).toBeCloseTo(400, 0);
    // ズーム 9 まで寄ると b（6° 東）は枠の外へ出て、描かれない。
    const zoomed = buildMapFigure(input({ viewport: { lon: 40, lat: 33, zoom: 9 } }), {
      title: 'Map',
      land,
    });
    expect(zoomed.drawn.nodes).toBe(1);
    expect(zoomed.svg).not.toContain('data-id="b"');
  });

  it('FR-OUT-06: 凡例の欄は地図の枠の右に置き、枠と帰属表示に重ならない', () => {
    const figure = buildMapFigure(input(), {
      title: 'Map',
      land,
      legendFor: (scene: Scene) => {
        expect(scene.nodes).toHaveLength(2);
        return { title: 'Legend', items: [{ label: 'Place', fill: '#4477aa' }] };
      },
    });
    expect(figure.frameWidth).toBe(800);
    expect(figure.width).toBeGreaterThan(800);
    expect(figure.svg).toContain('id="legend-legend"');
    expect(figure.svg).toContain('>Place<');
    // 凡例の欄（x ≥ 800 の入れ子の svg）の中に凡例があり、帰属表示は枠の中（x < 800）にある。
    expect(figure.svg).toMatch(/<svg x="800" y="0"[^>]*>[\s\S]*id="legend-legend"/);
    expect(figure.svg).toContain('id="map-attribution"');
    expect(figure.svg.indexOf('id="map-attribution"')).toBeLessThan(
      figure.svg.indexOf('<svg x="800"'),
    );
  });

  it('FR-OUT-06: 凡例の指定にある文字だけの行（座標のないノードの行、出典の行）を、凡例の欄に入れる', () => {
    const figure = buildMapFigure(input(), {
      title: 'Map',
      land,
      legendFor: () => ({
        items: [
          { label: 'Nodes not on the map: 1', fill: '#999999', mark: 'none' },
          { label: `Map background: ${NATURAL_EARTH_NAME}`, fill: '#999999', mark: 'none' },
        ],
      }),
    });
    expect(figure.svg).toContain('Nodes not on the map: 1');
    expect(count(figure.svg, new RegExp(NATURAL_EARTH_NAME, 'g'))).toBeGreaterThanOrEqual(2);
  });

  it('FR-OUT-06: 背景がタイルでも SVG は簡易背景と Natural Earth だけで、PNG 用の層は画面の帰属表示を持つ', () => {
    const osm = attributionFor(
      { background: 'osm', customTiles: { url: '', attribution: '' } },
      { reportMapErrorLabel: 'Report a map error' },
    );
    const figure = buildMapFigure(input({ background: 'osm', screenAttribution: osm }), {
      title: 'Map',
      land,
    });
    expect(figure.svg).toContain('id="land-0"');
    expect(figure.svg).toContain(NATURAL_EARTH_NAME);
    expect(figure.svg).not.toContain('OpenStreetMap');
    // 画像の中ではリンクを押せないので、「地図の誤りを報告」は入れず、著作権の表記だけを入れる。
    expect(attributionTexts(osm)).toEqual(['© OpenStreetMap contributors']);
    expect(figure.overlaySvg).toContain('© OpenStreetMap contributors');
    expect(figure.overlaySvg).not.toContain('Report a map error');
    expect(figure.overlaySvg).not.toContain('id="nodes"');
    expect(figure.backgroundSvg).toContain('id="land-0"');
  });

  it('FR-OUT-06: 利用者のタイルが使えないとき（海だけ）は陸地も帰属表示も入れない', () => {
    const figure = buildMapFigure(input({ background: 'custom-empty', screenAttribution: [] }), {
      title: 'Map',
      land,
    });
    expect(figure.svg).toContain('id="sea"');
    expect(figure.svg).not.toContain('id="land-0"');
    expect(figure.svg).not.toContain('id="map-attribution"');
  });

  it('FR-OUT-06: 帰属表示が 1 行に収まらないときは、部分ごとに行を分ける', () => {
    const figure = buildMapFigure(
      input({
        size: { width: 200, height: 200 },
        background: 'custom',
        screenAttribution: [{ text: 'A long attribution part one' }, { text: 'and part two here' }],
      }),
      { title: 'Map', land },
    );
    // SVG ファイルの帰属表示は Natural Earth。PNG の層は 2 行になる。
    expect(figure.overlaySvg).toContain('A long attribution part one');
    expect(figure.overlaySvg).toContain('and part two here');
    expect(figure.overlaySvg).not.toContain('A long attribution part one | and part two here');
  });

  it('FR-OUT-06: 選択のノードは黒い太い縁取り、再生で薄いノードと消えたエッジは画面と同じ', () => {
    const network = { ...fixture(), selected: new Set([a]) };
    const frame = {
      opacity: new Map([['ab', 0]]),
      fadedNodes: new Set([b]),
      radii: new Map(),
      particles: new Map(),
    };
    const figure = buildMapFigure(input({ network, frame }), { title: 'Map', land });
    expect(figure.svg).toMatch(
      new RegExp(
        `<circle [^>]*stroke="#000000" stroke-width="${String(SELECTED_STROKE_WIDTH)}"[^>]*data-id="a"`,
      ),
    );
    expect(figure.svg).toMatch(/<circle [^>]*data-id="b"[^>]*data-out-of-time="true"/);
    // 濃さ 0 のエッジは画面でも透明（描かれない）ので、図にも入れない。
    expect(figure.drawn.edges).toBe(0);
  });

  it('FR-OUT-06: 再生中の粒子を、エッジの経路の上に描く', () => {
    const frame = {
      opacity: new Map(),
      fadedNodes: new Set<never>(),
      radii: new Map(),
      particles: new Map([['ab', [0.5]]]),
    };
    const figure = buildMapFigure(input({ frame }), { title: 'Map', land });
    expect(figure.svg).toContain('id="particles"');
    expect(count(figure.svg, /<g id="particles"[\s\S]*?<\/g>/g)).toBe(1);
    const particle = /<g id="particles"[^>]*>\s*<circle cx="([\d.]+)" cy="([\d.]+)"/.exec(
      figure.svg,
    );
    const ax = Number(/<circle cx="([\d.]+)"[^>]*data-id="a"/.exec(figure.svg)?.[1]);
    const bx = Number(/<circle cx="([\d.]+)"[^>]*data-id="b"/.exec(figure.svg)?.[1]);
    // 進み具合 0.5 は、2 つのノードのおおよそ中間（矢じりの分だけ手前で止まる）。
    expect(Number(particle?.[1])).toBeGreaterThan(ax);
    expect(Number(particle?.[1])).toBeLessThan(bx);
  });
});

describe('FR-OUT-06: ワールドコピー（低いズームで世界が繰り返して見えるとき）', () => {
  const wide = { width: 1400, height: 500 };

  it('FR-OUT-06: 背景・ノード・エッジを見えるコピーの数だけ繰り返し、ラベルは 1 つだけ付ける', () => {
    // 経度 ±170° の 2 点。中心 0°・ズーム 1 では、各ノードが東西の端に 2 回ずつ見える（-190°、170°、-170°、190°）。
    const network = {
      ...fixture(),
      positions: new Map([
        [a, mercator({ lat: 30, lon: 170 })],
        [b, mercator({ lat: 30, lon: -170 })],
      ]),
    };
    const figure = buildMapFigure(
      input({ network, viewport: { lon: 0, lat: 30, zoom: 1 }, size: wide }),
      { title: 'Map', land: worldLand },
    );
    // ズーム 1 の世界の幅は 1024 px。枠は 1400 px なので、世界は 2 つ以上見える。
    expect(figure.copies).toBeGreaterThanOrEqual(2);
    expect(count(figure.svg, /id="land--?\d+"/g)).toBeGreaterThanOrEqual(2);
    expect(figure.drawn.nodes).toBe(4);
    // エッジも各コピーに描く（束ねない直線。画面の deck.gl も同じコピーに描く）。
    expect(figure.drawn.edges).toBeGreaterThanOrEqual(2);
    // ラベル（中心に最も近いコピーだけ）は、ノードごとに 1 つ。
    expect(count(figure.svg, /<text[^>]*>Baghdad<\/text>/g)).toBe(1);
    expect(
      count(figure.svg, new RegExp(`<text[^>]*>${arabic.replace(/[()]/g, '\\$&')}</text>`, 'g')),
    ).toBe(1);
  });

  it('FR-OUT-06: 1 つの世界が枠に収まらないほど寄れば、コピーは 1 つで繰り返さない', () => {
    const figure = buildMapFigure(input(), { title: 'Map', land });
    expect(figure.copies).toBe(1);
    expect(count(figure.svg, /id="land-/g)).toBe(1);
  });

  it('FR-OUT-06: 日付変更線（180°）を中心にすると、東西の両側のノードがコピーとして両側に出る', () => {
    const network = {
      ...fixture(),
      positions: new Map([
        [a, mercator({ lat: 0, lon: 179 })],
        [b, mercator({ lat: 0, lon: -179 })],
      ]),
    };
    const figure = buildMapFigure(
      input({
        network,
        viewport: { lon: 180, lat: 0, zoom: 4 },
        size: { width: 600, height: 300 },
      }),
      { title: 'Map', land },
    );
    const ax = Number(/<circle cx="([\d.]+)"[^>]*data-id="a"/.exec(figure.svg)?.[1]);
    const bx = Number(/<circle cx="([\d.]+)"[^>]*data-id="b"/.exec(figure.svg)?.[1]);
    // 枠の中心（300 px）は 180°。a（179°）は 1° 西で左、b（-179°）は 1° 東で右に出る（22.8 px/度）。
    expect(ax).toBeCloseTo(300 - 8192 / 360, 0);
    expect(bx).toBeCloseTo(300 + 8192 / 360, 0);
    // 枠に入るのは 2 つだけ（反対側のコピーは枠の外）。
    expect(figure.drawn.nodes).toBe(2);
  });
});

describe('FR-OUT-06: 陸地データの読み込み', () => {
  it('FR-OUT-06: 形の合わない JSON は null、読めた多角形だけを使う', () => {
    expect(parseLand(null)).toBeNull();
    expect(parseLand({ features: 3 })).toBeNull();
    expect(parseLand({ type: 'FeatureCollection', features: [{ geometry: null }] })).toBeNull();
    expect(land?.polygons).toHaveLength(1);
  });
});

describe('FR-OUT-06: 書き出しの図の一貫性と強調', () => {
  const ids = (svg: string): string[] =>
    Array.from(svg.matchAll(/ id="([^"]+)"/g), (m) => m[1] ?? '');

  it('FR-OUT-06: SVG・PNG 用の層・背景の層のどれも、id が重複しない', () => {
    const network = { ...fixture(), selectedEdgeKeys: new Set(['ab']) };
    const figure = buildMapFigure(input({ network }), {
      title: 'Map',
      land,
      legendFor: () => ({ title: 'Legend', items: [{ label: 'Place', fill: '#4477aa' }] }),
    });
    for (const svg of [figure.svg, figure.overlaySvg, figure.backgroundSvg]) {
      const all = ids(svg);
      expect(all.length).toBeGreaterThan(3);
      expect(new Set(all).size).toBe(all.length);
    }
  });

  it('FR-OUT-06: 陸地の頂点とノードは、同じ緯度経度なら同じ図の座標に来る', () => {
    // 陸地の 1 つの頂点を、ノード a（経度 40、緯度 33）と同じ点に置く。
    const pin = parseLand({
      features: [
        {
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [40, 33],
                [41, 33],
                [41, 34],
                [40, 33],
              ],
            ],
          },
        },
      ],
    });
    const figure = buildMapFigure(input({ viewport: { lon: 43, lat: 33, zoom: 5 } }), {
      title: 'Map',
      land: pin,
    });
    const node = /<circle cx="([\d.]+)" cy="([\d.]+)"[^>]*data-id="a"/.exec(figure.svg);
    const vertex = /id="land-0" d="M([\d.]+),([\d.]+)/.exec(figure.svg);
    expect(Number(vertex?.[1])).toBeCloseTo(Number(node?.[1]), 0);
    expect(Number(vertex?.[2])).toBeCloseTo(Number(node?.[2]), 0);
  });

  it('FR-OUT-06: 選んだエッジは色と太さが変わり、矢じりに輪郭線が付く（画面と同じ）', () => {
    const plain = buildMapFigure(input(), { title: 'Map', land });
    const network = { ...fixture(), selectedEdgeKeys: new Set(['ab']) };
    const figure = buildMapFigure(input({ network }), { title: 'Map', land });
    const shaft =
      /<path id="map-edge-0" data-id="ab" d="[^"]*" fill="none" stroke="([^"]+)" stroke-width="([^"]+)"/.exec(
        figure.svg,
      );
    expect(shaft?.[1]).toBe(SELECTION_EDGE_COLOR);
    const before =
      /<path id="map-edge-0" data-id="ab" d="[^"]*" fill="none" stroke="([^"]+)" stroke-width="([^"]+)"/.exec(
        plain.svg,
      );
    expect(Number(shaft?.[2])).toBeCloseTo(selectedEdgeWidth(Number(before?.[2])), 2);
    expect(shaft?.[1]).not.toBe(before?.[1]);
    // 矢じりの輪郭（太さ OUTLINE_WIDTH、選択の色、閉じた経路）。
    const outline = new RegExp(
      `data-id="ab"[^>]*data-bundle-role="highlight"[^>]*d="M[^"]* L[^"]*"[^>]*stroke="${SELECTION_EDGE_COLOR}" stroke-width="${String(OUTLINE_WIDTH)}"`,
    );
    expect(figure.svg).toMatch(outline);
    expect(plain.svg).not.toContain('data-bundle-role="highlight"');
  });

  describe('束ねた帯', () => {
    // 束ねる計算の入力は、ノードと同じ座標（メルカトルの度）で作る。
    const pa = fixture().positions.get(a) ?? { x: 0, y: 0 };
    const pb = fixture().positions.get(b) ?? { x: 0, y: 0 };
    const edges = [{ id: 'ab', x1: pa.x, y1: pa.y, x2: pb.x, y2: pb.y, directed: true, weight: 3 }];
    const { paths } = bundleEdges(edges);
    const bundled = { paths, graph: buildBundleGraph(paths, edges), scale: 'sqrt' as const };
    const bandsNetwork = (selected: boolean): MapNetwork => ({
      ...fixture(),
      bundled,
      selectedEdgeKeys: new Set(selected ? ['ab'] : []),
      selected: new Set(selected ? [a] : []),
    });
    const frameWith = (level: number) => ({
      opacity: new Map([['ab', level]]),
      fadedNodes: new Set<never>(),
      radii: new Map(),
      particles: new Map(),
    });

    it('FR-OUT-06: 選んだ帯には、中心線の強調と輪郭線を重ねる', () => {
      const figure = buildMapFigure(input({ network: bandsNetwork(true) }), {
        title: 'Map',
        land,
      });
      expect(figure.svg).toContain('<g id="map-bundles"');
      expect(figure.svg).toMatch(/data-bundle-role="highlight"[^>]*stroke="#[0-9a-f]{6}"/);
      expect(figure.svg).toContain(`stroke-width="${String(OUTLINE_WIDTH)}"`);
      const plain = buildMapFigure(input({ network: bandsNetwork(false) }), { title: 'Map', land });
      expect(plain.svg).not.toContain('data-bundle-role="highlight"');
    });

    it('FR-OUT-06: 現れていく途中の帯は、濃さを 0.25 刻みの段に分けた層になる（消えた帯は描かない）', () => {
      const group = (level: number): string =>
        buildMapFigure(input({ network: bandsNetwork(false), frame: frameWith(level) }), {
          title: 'Map',
          land,
        }).svg;
      // 0.6 は 0.5 の段（帯の層の不透明度 × 0.5）。段の層は `data-out-of-time` を持つ。
      const half = group(0.6);
      expect(half).toMatch(/<g id="map-bundles-level-50" fill="#[0-9a-f]{6}" opacity="[\d.]+">/);
      expect(half).not.toContain('<g id="map-bundles" ');
      // 0.3 → 0.25 の段、0.1 → 最小の段（0.25）。同じ段の帯は 1 つの層にまとまる。
      expect(group(0.3)).toContain('id="map-bundles-level-25"');
      expect(group(0.1)).toContain('id="map-bundles-level-25"');
      expect(group(1)).toContain('<g id="map-bundles" ');
      // 濃さ 0 の帯は描かない。
      expect(group(0)).not.toContain('map-bundle-0');
    });
  });
});

describe('FR-OUT-06: PNG 用の SVG の大きさ', () => {
  it('FR-OUT-06: root の width と height だけを書き換え、viewBox と入れ子の svg は変えない', () => {
    const figure = buildMapFigure(input(), { title: 'Map', land });
    const big = withRootSize(figure.overlaySvg, 3200, 2000);
    const root = big.slice(0, big.indexOf('>'));
    expect(root).toContain('width="3200"');
    expect(root).toContain('height="2000"');
    expect(root).toContain(`viewBox="0 0 ${String(figure.width)} ${String(figure.height)}"`);
    // 入れ子の svg（地図の枠）は元の大きさのまま。
    expect(big).toContain(`<svg id="map-content" x="0" y="0" width="${String(figure.frameWidth)}"`);
    expect(big.slice(big.indexOf('>'))).toBe(
      figure.overlaySvg.slice(figure.overlaySvg.indexOf('>')),
    );
  });

  it('FR-OUT-06: 濃さ 0.9 の帯は 1 の段（bundles）に入り、段の id は一意（0.25 刻みの段と混ざらない）', () => {
    const pa = fixture().positions.get(a) ?? { x: 0, y: 0 };
    const pb = fixture().positions.get(b) ?? { x: 0, y: 0 };
    const edges = [{ id: 'ab', x1: pa.x, y1: pa.y, x2: pb.x, y2: pb.y, directed: true, weight: 3 }];
    const { paths } = bundleEdges(edges);
    const network: MapNetwork = {
      ...fixture(),
      bundled: { paths, graph: buildBundleGraph(paths, edges), scale: 'sqrt' },
    };
    const frame = {
      opacity: new Map([['ab', 0.9]]),
      fadedNodes: new Set<never>(),
      radii: new Map(),
      particles: new Map(),
    };
    const svg = buildMapFigure(input({ network, frame }), { title: 'Map', land }).svg;
    expect(svg).toContain('<g id="map-bundles" ');
    expect(svg).not.toContain('map-bundles-level');
    const ids = Array.from(svg.matchAll(/ id="([^"]+)"/g), (m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
