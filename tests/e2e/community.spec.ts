import { readFileSync } from 'node:fs';
import { expect, test } from './fixtures';
import {
  openGraphSection,
  openMetricsTab,
  openProject,
  saveProjectFile,
  startApp,
} from './support';

/**
 * 細い橋でつないだ 2 つの三角形（a・b・c と d・e・f）。Louvain 法では三角形ごとに分かれる。
 * モジュラリティは 2 ×（3/7 −（7/14）²）≈ 0.357。
 */
function projectFile(view: Record<string, unknown> = {}) {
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
  return {
    name: 'community.relata.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        app: 'Relata',
        formatVersion: 4,
        dataset: {
          graphMode: 'undirected',
          nodeTypes: [{ id: 'person', label: 'Person' }],
          nodes: ids.map((id) => ({ id, type: 'person', label: id.toUpperCase(), attrs: {} })),
          edges: pairs.map(([source, target], i) => ({
            id: 'e' + String(i),
            source,
            target,
            directed: false,
            weight: 1,
            attrs: {},
          })),
          schema: [],
          meta: { title: 'Community test' },
        },
        view: { filter: { filters: [], edgeRule: 'both-ends', showIsolated: false }, ...view },
      }),
    ),
  };
}

test.describe('FR-MT-06: Louvain 法のコミュニティ', () => {
  test.use({ locale: 'ja-JP' });

  test('FR-MT-06: 指標タブにコミュニティの数とモジュラリティを出し、色に割り当てて凡例に出す', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(page, projectFile());
    await openMetricsTab(page);
    await expect(page.getByTestId('metrics-community-summary')).toHaveText(
      '2 個のコミュニティ（モジュラリティ 0.357）',
    );
    await expect(page.getByTestId('metric-global-communityCount')).toHaveText('2');
    await expect(page.getByTestId('metric-global-modularity')).toHaveText('0.357143');
    await expect(page.getByLabel('解像度', { exact: true })).toHaveValue('1');
    await expect(page.getByLabel('コミュニティの乱数の種', { exact: true })).toHaveValue('1');

    await openGraphSection(page, '見た目');
    await page.getByLabel('ノード色の元', { exact: true }).selectOption('community');
    const legend = page.getByRole('region', { name: '凡例' });
    await expect(legend.getByText('ノードの色（コミュニティ）')).toBeVisible();
    await expect(legend.getByText('コミュニティ 1', { exact: true })).toBeVisible();
    await expect(legend.getByText('コミュニティ 2', { exact: true })).toBeVisible();
    // 2 つの三角形が、Okabe-Ito の 1 番目と 2 番目の色で塗られる（D-23）。
    const nodes = page.locator('.graph-canvas #graph-view-nodes');
    await expect(nodes.locator('[fill="#e69f00"]')).toHaveCount(3);
    await expect(nodes.locator('[fill="#56b4e9"]')).toHaveCount(3);
  });

  test('FR-MT-06: 指標タブを一度も開かずに色をコミュニティにしても塗られ、保存したファイルを開き直しても塗られる', async ({
    page,
  }) => {
    // 【なぜ】指標の計算は指標パネルが始める。パネルは隠しても描いたまま（`hidden`）なので、タブを開かなくても
    // 計算が進むことを確かめる（レビュー C-01）。
    await startApp(page);
    await openProject(page, projectFile());
    await openGraphSection(page, '見た目');
    await page.getByLabel('ノード色の元', { exact: true }).selectOption('community');
    const nodes = page.locator('.graph-canvas #graph-view-nodes');
    await expect(nodes.locator('[fill="#e69f00"]')).toHaveCount(3);
    await expect(nodes.locator('[fill="#56b4e9"]')).toHaveCount(3);
    const download = page.waitForEvent('download');
    await saveProjectFile(page);
    const saved = readFileSync(await (await download).path(), 'utf8');

    await startApp(page);
    await openProject(page, { ...projectFile(), buffer: Buffer.from(saved) });
    await expect(nodes.locator('[fill="#e69f00"]')).toHaveCount(3);
    await expect(nodes.locator('[fill="#56b4e9"]')).toHaveCount(3);
    const legend = page.getByRole('region', { name: '凡例' });
    await expect(legend.getByText('コミュニティ 2', { exact: true })).toBeVisible();
  });

  test('FR-MT-06 / NFR-08: 解像度と種を変えると計算し直し、プロジェクトに保存して開き直すと戻る', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(page, projectFile());
    await openMetricsTab(page);
    await expect(page.getByTestId('metric-global-communityCount')).toHaveText('2');
    // 解像度を大きくすると、細かく分かれる（三角形がさらに分かれる）。
    await page.getByLabel('解像度', { exact: true }).fill('5');
    await expect(page.getByTestId('metric-global-communityCount')).not.toHaveText('2');
    await page.getByRole('button', { name: '別の種で試す' }).click();
    await expect(page.getByLabel('コミュニティの乱数の種', { exact: true })).toHaveValue('2');
    const download = page.waitForEvent('download');
    await saveProjectFile(page);
    const saved = readFileSync(await (await download).path(), 'utf8');
    expect(saved).toContain('"metrics":{"community":{"resolution":5,"seed":2}}');

    await page.getByRole('button', { name: '既定に戻す' }).click();
    await expect(page.getByTestId('metric-global-communityCount')).toHaveText('2');
    await openProject(page, { ...projectFile(), buffer: Buffer.from(saved) });
    await openMetricsTab(page);
    await expect(page.getByLabel('解像度', { exact: true })).toHaveValue('5');
    await expect(page.getByLabel('コミュニティの乱数の種', { exact: true })).toHaveValue('2');
  });
});
