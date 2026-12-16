import { readFile } from 'node:fs/promises';
import { expect, test } from './fixtures';
import type { Page } from '@playwright/test';
import {
  appliedRegion,
  conditionChips,
  expectCounts,
  chooseExport,
  exportRunButton,
  openMainView,
  openPanelTab,
  openProject,
  searchBox,
  startApp,
} from './support';

/**
 * エゴネットワーク（FR-GR-06、D-72）の E2E。
 *
 * - 有向: a → b → c → d、e → b、孤立の f（f は既定の「孤立ノードを表示しない」で出ない）。
 * - 2 部: 人物 p1〜p4 と組織 o1〜o3。p1・p2 は o1、p2・p3 は o2、p3・p4 は o3 に属す。
 */
interface FileOptions {
  readonly kind: 'directed' | 'bipartite';
  readonly filters?: readonly unknown[];
  readonly project?: boolean;
}

function projectFile({ kind, filters = [], project = false }: FileOptions) {
  const edge = (id: string, source: string, target: string) => ({
    id,
    source,
    target,
    directed: kind === 'directed',
    weight: 1,
    attrs: {},
  });
  const node = (id: string, type: string, label: string) => ({ id, type, label, attrs: {} });
  const dataset =
    kind === 'directed'
      ? {
          graphMode: 'directed',
          nodeTypes: [{ id: 'person', label: '人物' }],
          nodes: ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => node(id, 'person', id.toUpperCase())),
          edges: [
            edge('ab', 'a', 'b'),
            edge('bc', 'b', 'c'),
            edge('cd', 'c', 'd'),
            edge('eb', 'e', 'b'),
          ],
        }
      : {
          graphMode: 'undirected',
          nodeTypes: [
            { id: 'person', label: '人物' },
            { id: 'org', label: '組織' },
          ],
          nodes: [
            node('p1', 'person', 'ابن عسكر'),
            node('p2', 'person', 'Bob'),
            node('p3', 'person', 'Carol'),
            node('p4', 'person', 'Dan'),
            node('o1', 'org', 'Org One'),
            node('o2', 'org', 'Org Two'),
            node('o3', 'org', 'Org Three'),
          ],
          edges: [
            edge('e1', 'p1', 'o1'),
            edge('e2', 'p2', 'o1'),
            edge('e3', 'p2', 'o2'),
            edge('e4', 'p3', 'o2'),
            edge('e5', 'p3', 'o3'),
            edge('e6', 'p4', 'o3'),
          ],
        };
  return {
    name: `ego-${kind}.relata.json`,
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        app: 'Relata',
        formatVersion: 4,
        dataset: { ...dataset, schema: [], meta: { title: 'Ego test' } },
        view: {
          filter: { filters, edgeRule: 'both-ends', showIsolated: false },
          ...(project
            ? {
                graph: {
                  graphOptions: {
                    weight: 'weight',
                    selfLoops: true,
                    projection: { target: 'person', via: 'org', method: 'shared' },
                  },
                },
              }
            : {}),
        },
      }),
    ),
  };
}

const graphNodes = (page: Page) => page.locator('.graph-canvas #graph-view-nodes > [data-id]');

async function selectNode(page: Page, label: string): Promise<void> {
  await searchBox(page).fill(label);
  await page.locator('.graph-search-results [role="option"]').first().click();
  await expect(page.getByRole('region', { name: '選択したノードの詳細' })).toBeVisible();
}

const egoSection = (page: Page) => page.getByRole('region', { name: 'エゴネットワーク' });

test.describe('FR-GR-06: エゴネットワーク', () => {
  test.use({ locale: 'ja-JP' });

  test('FR-GR-06: 詳細タブから段数と向きを選んで抜き出し、チップ・図・件数・表がそろう。元に戻すで欄も戻る', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(page, projectFile({ kind: 'directed' }));
    await expect(graphNodes(page)).toHaveCount(5);

    await selectNode(page, 'B');
    const ego = egoSection(page);
    await expect(ego).toBeVisible();
    await ego.getByLabel('段数').selectOption('1');
    await ego.getByLabel('たどる向き').selectOption('out');
    await ego.getByRole('button', { name: 'このノードを中心に抜き出す' }).click();

    // B から出る向きに 1 段: B、C。
    await expect(graphNodes(page)).toHaveCount(2);
    await expect(conditionChips(page).getByText('エゴ: B（1 段、出る向き）')).toBeVisible();
    await expectCounts(page, [2, 6], [1, 4]);
    // 同じ条件では押せない（履歴を積まない）。
    await expect(ego.getByRole('button', { name: 'このノードを中心に抜き出し中' })).toBeDisabled();

    // 入る向きに 2 段へ変える: B、A、E（置き換わり、チップは 1 つのまま）。
    await ego.getByLabel('段数').selectOption('2');
    await ego.getByLabel('たどる向き').selectOption('in');
    await ego.getByRole('button', { name: 'このノードを中心に抜き出す' }).click();
    await expect(graphNodes(page)).toHaveCount(3);
    await expect(conditionChips(page).getByText(/^エゴ:/)).toHaveCount(1);
    await expect(conditionChips(page).getByText('エゴ: B（2 段、入る向き）')).toBeVisible();

    // 表もエゴに合わせて絞られる（D-72 の補足）。
    await openMainView(page, 'データ');
    await expect(
      page.getByRole('region', { name: /の表（横にスクロール/ }).locator('tbody tr'),
    ).toHaveCount(3);
    await openMainView(page, 'グラフ');
    // ノード CSV もエゴの範囲だけを書き出す（PR #70 の C-07）。
    const dialog = await chooseExport(page, { target: 'table', csv: 'nodes' });
    const download = page.waitForEvent('download');
    await exportRunButton(dialog).click();
    const csv = (await readFile(await (await download).path())).toString('utf8');
    const ids = csv
      .replace(/^\uFEFF/u, '')
      .trim()
      .split(/\r?\n/u)
      .slice(1)
      .map((line) => line.split(',')[0])
      .sort();
    expect(ids).toEqual(['a', 'b', 'e']);
    await dialog
      .locator('.rl-dialog-foot')
      .getByRole('button', { name: '閉じる', exact: true })
      .click();

    // 元に戻すと、前のエゴ（出る向き 1 段）に戻る。
    await page.getByRole('button', { name: '元に戻す', exact: true }).click();
    await expect(graphNodes(page)).toHaveCount(2);
    // 詳細の欄も、適用中の条件（1 段・出る向き）にそろう（PR #70 の M-01）。
    await expect(ego.getByLabel('段数')).toHaveValue('1');
    await expect(ego.getByLabel('たどる向き')).toHaveValue('out');
    await expect(ego.getByRole('button', { name: 'このノードを中心に抜き出し中' })).toBeDisabled();
    // やり直すと、2 段・入る向きにそろう。
    await page.getByRole('button', { name: 'やり直す', exact: true }).click();
    await expect(ego.getByLabel('段数')).toHaveValue('2');
    await expect(ego.getByLabel('たどる向き')).toHaveValue('in');
    await expect(ego.getByRole('button', { name: 'このノードを中心に抜き出し中' })).toBeDisabled();
    await page.getByRole('button', { name: '元に戻す', exact: true }).click();
    await expect(graphNodes(page)).toHaveCount(2);
    // チップの×で解除すると、全体に戻る。
    await conditionChips(page)
      .getByRole('button', { name: 'エゴ: B（1 段、出る向き） を解除', exact: true })
      .click();
    await expect(graphNodes(page)).toHaveCount(5);
    await expectCounts(page, [5, 6], [4, 4]);
  });

  test('FR-GR-06 / D-72: 射影の後のグラフで段数を数え、向きの欄は出さない。表には根拠の組織も残る', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(page, projectFile({ kind: 'bipartite', project: true }));
    await expect(graphNodes(page)).toHaveCount(4);

    await selectNode(page, 'ابن');
    const ego = egoSection(page);
    await expect(ego.getByLabel('たどる向き')).toHaveCount(0);
    await ego.getByLabel('段数').selectOption('2');
    await ego.getByRole('button', { name: 'このノードを中心に抜き出す' }).click();

    // 射影の後: p1 — p2 — p3 — p4。p1 から 2 段は p1、p2、p3（人物 → 組織 → 人物を 1 段と数える）。
    await expect(graphNodes(page)).toHaveCount(3);
    await expect(page.locator('.graph-canvas #graph-view-nodes > [data-id="p4"]')).toHaveCount(0);
    await expect(conditionChips(page).getByText('エゴ: ابن عسكر（2 段）')).toBeVisible();
    // 表と件数: 人物 3 と、根拠の組織 o1、o2。
    await expectCounts(page, [5, 7], [4, 6]);
  });

  test('FR-GR-06 / D-72: 中心が他のフィルタで消えたら 0 件にし、理由を出す', async ({ page }) => {
    await startApp(page);
    await openProject(
      page,
      projectFile({
        kind: 'directed',
        filters: [
          { id: 'only', kind: 'nodeSet', include: ['a', 'c', 'd'] },
          { id: 'ego', kind: 'ego', center: 'b', depth: 1, direction: 'both' },
        ],
      }),
    );
    await expect(graphNodes(page)).toHaveCount(0);
    const reason =
      'エゴネットワークの中心のノードが、他のフィルタか、「孤立ノードを表示する」がオフのために表示から外れているため、何も表示されません。';
    await expect(page.locator('.view-center-note')).toContainText(reason);
    await openPanelTab(page, '絞り込み');
    await expect(appliedRegion(page)).toContainText(reason);
    await expectCounts(page, [0, 6], [0, 4]);
  });

  test('FR-GR-06: 保存ファイルの別の ID のエゴも欄に映り、詳細タブで押すと 1 つに置き換わる（C-03）', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(
      page,
      projectFile({
        kind: 'directed',
        filters: [
          { id: 'saved-a', kind: 'ego', center: 'a', depth: 2, direction: 'out' },
          { id: 'saved-c', kind: 'ego', center: 'c', depth: 3, direction: 'both' },
        ],
      }),
    );
    await selectNode(page, 'B');
    const ego = egoSection(page);
    // 最初のエゴ（2 段・出る向き）が欄に映る。
    await expect(ego.getByLabel('段数')).toHaveValue('2');
    await expect(ego.getByLabel('たどる向き')).toHaveValue('out');
    await ego.getByLabel('段数').selectOption('1');
    await ego.getByRole('button', { name: 'このノードを中心に抜き出す' }).click();
    await expect(conditionChips(page).getByText(/^エゴ:/)).toHaveCount(1);
    await expect(conditionChips(page).getByText('エゴ: B（1 段、出る向き）')).toBeVisible();
    await expect(graphNodes(page)).toHaveCount(2);
    // 1 回の元に戻すで、保存ファイルの 2 つのエゴに戻る。
    await page.getByRole('button', { name: '元に戻す', exact: true }).click();
    await expect(conditionChips(page).getByText(/^エゴ:/)).toHaveCount(2);
  });
});
