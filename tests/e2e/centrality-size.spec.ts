import { readFileSync } from 'node:fs';
import { gregorianToJdn } from '../../src/core/time';
import { expect, test } from './fixtures';
import type { Page } from '@playwright/test';
import {
  facetValue,
  openAttr,
  openBuildPanel,
  openGraphSection,
  openProject,
  openTable,
  saveProjectFile,
  startApp,
} from './support';

/**
 * 細い橋でつないだ 2 つの三角形（a・b・c と d・e・f。橋は c–d）。橋の両端 c と d の媒介中心性が最も大きく、
 * 三角形の外側の a・b・e・f は 0。
 */
function projectFile(graphMode: 'undirected' | 'directed', view: Record<string, unknown> = {}) {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  const pairs: [string, string][] = [
    ['a', 'b'],
    ['b', 'c'],
    ['a', 'c'],
    ['d', 'e'],
    ['e', 'f'],
    ['d', 'f'],
    ['c', 'd'],
  ];
  const directed = graphMode === 'directed';
  return {
    name: 'centrality.relata.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        app: 'Relata',
        formatVersion: 4,
        dataset: {
          graphMode,
          nodeTypes: [{ id: 'person', label: 'Person' }],
          nodes: ids.map((id) => ({
            id,
            type: 'person',
            label: id.toUpperCase(),
            // 左の三角形（a・b・c）と右の三角形（d・e・f）。絞り込みで片方だけにする。
            attrs: { side: { kind: 'value', value: 'abc'.includes(id) ? 'L' : 'R' } },
          })),
          edges: pairs.map(([source, target], i) => ({
            id: 'e' + String(i),
            source,
            target,
            directed,
            weight: 1,
            attrs: {},
          })),
          schema: [{ key: 'side', label: 'side', appliesTo: 'node', valueType: 'category' }],
          meta: { title: 'Centrality test' },
        },
        view: { filter: { filters: [], edgeRule: 'both-ends', showIsolated: false }, ...view },
      }),
    ),
  };
}

/** 図のノードの、画面上の幅（ID → px）。 */
async function nodeWidths(page: Page): Promise<Record<string, number>> {
  return page
    .locator('.graph-canvas #graph-view-nodes > [data-id]')
    .evaluateAll((els) =>
      Object.fromEntries(
        els.map((e) => [e.getAttribute('data-id') ?? '', e.getBoundingClientRect().width]),
      ),
    );
}

test.describe('FR-VG-03 / FR-TB-01: 中心性でノードの大きさを決める（D-81）', () => {
  test.use({ locale: 'ja-JP' });

  test('FR-VG-03: 媒介中心性を大きさに選ぶと、橋の両端が大きくなり、凡例と表にも出る', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(page, projectFile('undirected'));
    await openGraphSection(page, '見た目');
    const size = page.getByLabel('ノードサイズの元', { exact: true });
    // 無向では HITS を出さず、固有ベクトル中心性を出す。
    await expect(size.locator('option', { hasText: '固有ベクトル中心性' })).toHaveCount(1);
    await expect(size.locator('option', { hasText: 'HITS' })).toHaveCount(0);
    await size.selectOption({ label: '媒介中心性' });
    const legend = page.getByRole('region', { name: '凡例' });
    await expect(legend.getByText('ノードの大きさ（媒介中心性）')).toBeVisible();
    await expect(legend.getByText('計算中…')).toHaveCount(0);
    await expect
      .poll(async () => {
        const w = await nodeWidths(page);
        return (w.c ?? 0) > (w.a ?? 0) + 2 && (w.d ?? 0) > (w.f ?? 0) + 2;
      })
      .toBe(true);
    // 既定のスケールは線形で、凡例の丸は値ごとに違う大きさになる（D-08 改訂。以前は上限で切れて同じに見えた）。
    await expect(page.getByLabel('サイズのスケール', { exact: true })).toHaveValue('linear');
    const radii = await legend
      .locator('.shell-legend-item path')
      .evaluateAll((paths) =>
        paths
          .slice(-3)
          .map((el) => (el instanceof SVGGraphicsElement ? el.getBBox().width / 2 : 0)),
      );
    expect(radii[0]).toBeCloseTo(2.5, 1);
    expect(radii[1]).toBeCloseTo(6.25, 1);
    expect(radii[2]).toBeCloseTo(10, 1);
    await page.screenshot({ path: 'test-results/centrality-size-graph.png' });

    // 選んだ中心性の列が、表に自動で出る（2026-12-12 の利用者の決定）。
    await openTable(page);
    const table = page.getByRole('region', { name: /の表（横にスクロール/ });
    const header = table.getByRole('button', { name: /^媒介中心性/ });
    await expect(header).toBeVisible();
    // 列で並べ替えると、橋の両端（c と d）が先頭に来る。
    await header.click();
    await header.click();
    await expect(table.locator('th[aria-sort="descending"]')).toContainText('媒介中心性');
    const firstTwo = await table
      .locator('tbody tr')
      .evaluateAll((rows) => rows.slice(0, 2).map((r) => r.getAttribute('data-id')));
    expect(firstTwo.sort()).toEqual(['c', 'd']);
    await page.screenshot({ path: 'test-results/centrality-size-table.png' });
  });

  test('FR-VG-03: 有向では近接中心性の入・出と HITS のハブ・権威を選べる', async ({ page }) => {
    await startApp(page);
    await openProject(page, projectFile('directed'));
    await openGraphSection(page, '見た目');
    const size = page.getByLabel('ノードサイズの元', { exact: true });
    for (const label of ['近接中心性（入）', '近接中心性（出）', 'HITS（ハブ）', 'HITS（権威）'])
      await expect(size.locator('option', { hasText: label })).toHaveCount(1);
    await expect(size.locator('option', { hasText: '固有ベクトル中心性' })).toHaveCount(0);
    await size.selectOption({ label: 'HITS（権威）' });
    const legend = page.getByRole('region', { name: '凡例' });
    await expect(legend.getByText('ノードの大きさ（HITS（権威））')).toBeVisible();
  });

  test('FR-VG-03 / FR-MT-01: PageRank を大きさに選ぶと、凡例と表に出る（T4-20）', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(page, projectFile('directed'));
    await openGraphSection(page, '見た目');
    const size = page.getByLabel('ノードサイズの元', { exact: true });
    await size.selectOption({ label: 'PageRank' });
    const legend = page.getByRole('region', { name: '凡例' });
    await expect(legend.getByText('ノードの大きさ（PageRank）')).toBeVisible();
    await expect(legend.getByText('計算中…')).toHaveCount(0);
    // 選んだ指標の列が、表に自動で出る（T4-15 と同じ）。
    await openTable(page);
    const table = page.getByRole('region', { name: /の表（横にスクロール/ });
    await expect(table.getByRole('button', { name: /^PageRank/ })).toBeVisible();
  });

  test('FR-VG-03 / FR-MT-03: 絞り込みを変えると中心性を計算し直して大きさが変わり、保存して開き直しても残る', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(page, projectFile('undirected'));
    await openGraphSection(page, '見た目');
    await page
      .getByLabel('ノードサイズの元', { exact: true })
      .selectOption({ label: '媒介中心性' });
    await expect
      .poll(async () => {
        const w = await nodeWidths(page);
        return (w.c ?? 0) > (w.a ?? 0) + 2;
      })
      .toBe(true);
    // 左の三角形だけにすると、橋が消えて c の媒介中心性は 0 になり、a と同じ大きさになる（前の値を使わない）。
    await facetValue(await openAttr(page, 'side'), 'L').check();
    await expect
      .poll(async () => {
        const w = await nodeWidths(page);
        return Object.keys(w).length === 3 && Math.abs((w.c ?? 0) - (w.a ?? 0)) < 0.5;
      })
      .toBe(true);

    const download = page.waitForEvent('download');
    await saveProjectFile(page);
    const saved = readFileSync(await (await download).path(), 'utf8');
    await startApp(page);
    await openProject(page, { ...projectFile('undirected'), buffer: Buffer.from(saved) });
    const legend = page.getByRole('region', { name: '凡例' });
    await expect(legend.getByText('ノードの大きさ（媒介中心性）')).toBeVisible();
    await openGraphSection(page, '見た目');
    await expect(page.getByLabel('ノードサイズの元', { exact: true })).toHaveValue(
      'metric:betweenness.value',
    );
  });

  test('FR-TB-01: 地点でまとめている間に中心性を選んでも、既定の列は固まらず、まとめをやめても足した列が残る', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(page, groupingFile());
    // 地点でまとめてから、大きさに中心性を選ぶ（レビュー M-03）。
    const panel = await openBuildPanel(page);
    await panel.getByLabel('まとめる基準').selectOption({ label: '町' });
    await openGraphSection(page, '見た目');
    await page
      .getByLabel('ノードサイズの元', { exact: true })
      .selectOption({ label: '媒介中心性' });
    await openTable(page);
    const table = page.getByRole('region', { name: /の表（横にスクロール/ });
    // 地点の表（Fès・Marrākush・Tilimsān の 3 行）に、地点ごとの媒介中心性が出る。Fès が橋で最も大きい。
    await expect(table.locator('tbody tr')).toHaveCount(3);
    const header = table.getByRole('button', { name: /^媒介中心性/ });
    await expect(header).toBeVisible();
    await header.click();
    await header.click();
    await expect(table.locator('tbody tr').first()).toContainText('Fès');

    // まとめるのをやめても、元の表の既定の列（町）が出て、足した列も残る。
    const panel2 = await openBuildPanel(page);
    await panel2.getByLabel('まとめる基準').selectOption({ index: 0 });
    await openTable(page);
    await expect(table.locator('tbody tr')).toHaveCount(4);
    await expect(table.getByRole('button', { name: /^町/ })).toBeVisible();
    await expect(table.getByRole('button', { name: /^媒介中心性/ })).toBeVisible();
  });

  test('FR-VG-03 / D-56: 地図でも中心性で大きさを決め、再生中の累積次数のときは凡例と要約を累積次数にする', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(page, mapFile());
    await expect(page.locator('#deckgl-overlay')).toBeVisible();
    const legend = page.getByRole('region', { name: '凡例' });
    await expect(legend.getByText('ノードの大きさ（媒介中心性）')).toBeVisible();
    const slider = page.getByRole('slider', { name: '時刻', exact: true });
    await slider.fill('1');
    await expect(legend.getByText('ノードの大きさ（累積次数）')).toBeVisible();
    await expect(legend.getByText('ノードの大きさ（媒介中心性）')).toHaveCount(0);
    await expect(page.getByText(/大きさ 累積次数/)).toBeVisible();
    // 累積次数を切ると、設定どおり媒介中心性に戻る。
    await page.getByRole('button', { name: '時刻を解除' }).click();
    await expect(legend.getByText('ノードの大きさ（媒介中心性）')).toBeVisible();
  });
});

/** 地点でまとめる見本（grouping.spec.ts と同じ形を小さくしたもの）。 */
function groupingFile() {
  const node = (id: string, city: string, at: [number, number]) => ({
    id,
    type: 'person',
    label: id.toUpperCase(),
    attrs: { city: { kind: 'value', value: city } },
    geo: { kind: 'point', lat: at[0], lon: at[1] },
  });
  const edge = (id: string, source: string, target: string) => ({
    id,
    source,
    target,
    directed: false,
    weight: 1,
    attrs: {},
  });
  return {
    name: 'centrality-grouping.relata.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        app: 'Relata',
        formatVersion: 4,
        dataset: {
          graphMode: 'undirected',
          nodeTypes: [{ id: 'person', label: '人物' }],
          nodes: [
            node('a', 'Fès', [34.03, -5]),
            node('b', 'Fès', [34.03, -5]),
            node('c', 'Marrākush', [31.63, -8]),
            node('d', 'Tilimsān', [34.88, -1.31]),
          ],
          edges: [edge('ab', 'a', 'b'), edge('ac', 'a', 'c'), edge('bd', 'b', 'd')],
          schema: [{ key: 'city', label: '町', appliesTo: 'node', valueType: 'string' }],
          meta: { title: 'Centrality grouping' },
        },
        view: { filter: { filters: [], edgeRule: 'both-ends', showIsolated: false } },
      }),
    ),
  };
}

/** 地図の見本: 3 点の道（a — b — c）。b の媒介中心性が最も大きい。年代つきで、累積次数を確かめる。 */
function mapFile() {
  const date = (year: number) => ({
    earliest: gregorianToJdn(year, 1, 1),
    latest: gregorianToJdn(year, 1, 1),
    label: String(year),
    certainty: 'certain',
    calendar: 'gregorian',
  });
  const nodes = [
    { id: 'a', lon: -4 },
    { id: 'b', lon: 0 },
    { id: 'c', lon: 4 },
  ].map(({ id, lon }) => ({
    id,
    label: id,
    type: 'person',
    attrs: {},
    geo: { kind: 'point', lon, lat: 0 },
  }));
  const edges = [
    { id: 'ab', source: 'a', target: 'b', time: { kind: 'span', start: date(1500) } },
    { id: 'bc', source: 'b', target: 'c', time: { kind: 'span', start: date(1502) } },
  ].map((e) => ({ ...e, directed: false, weight: 1, attrs: {} }));
  return {
    name: 'centrality-map.relata.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        app: 'Relata',
        formatVersion: 4,
        dataset: {
          graphMode: 'undirected',
          nodes,
          edges,
          nodeTypes: [{ id: 'person', label: 'Person' }],
          schema: [],
          meta: { title: 'Centrality map' },
        },
        view: {
          timeline: { target: 'edge', width: 1 },
          map: {
            background: 'simple',
            viewport: { lon: 0, lat: 0, zoom: 4 },
            encoding: {
              nodeSize: {
                source: { kind: 'metric', metric: 'betweenness.value' },
                scale: 'sqrt',
                min: 2.5,
                max: 10,
              },
              nodeColor: { kind: 'nodeType' },
              nodeShape: { kind: 'constant', shape: 'circle' },
              edgeWidth: { source: { kind: 'weight' }, scale: 'sqrt', min: 0.5, max: 2.5 },
            },
          },
          workspace: { mainView: 'map', tab: 'timeline', open: true, height: 250 },
        },
      }),
    ),
  };
}
