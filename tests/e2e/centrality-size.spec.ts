import { expect, test } from './fixtures';
import type { Page } from '@playwright/test';
import { openGraphSection, openProject, openTable, startApp } from './support';

/**
 * 細い橋でつないだ 2 つの三角形（a・b・c と d・e・f。橋は c–d）。橋の両端 c と d の媒介中心性が最も大きく、
 * 三角形の外側の a・b・e・f は 0。
 */
function projectFile(graphMode: 'undirected' | 'directed') {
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
          nodes: ids.map((id) => ({ id, type: 'person', label: id.toUpperCase(), attrs: {} })),
          edges: pairs.map(([source, target], i) => ({
            id: 'e' + String(i),
            source,
            target,
            directed,
            weight: 1,
            attrs: {},
          })),
          schema: [],
          meta: { title: 'Centrality test' },
        },
        view: { filter: { filters: [], edgeRule: 'both-ends', showIsolated: false } },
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
});
