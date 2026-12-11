import { readFile } from 'node:fs/promises';
import { expect, test } from './fixtures';
import type { Page } from '@playwright/test';
import {
  conditionChips,
  expectCounts,
  openBuildPanel,
  openMainView,
  openProject,
  openTable,
  saveProjectFile,
  searchBox,
  startApp,
} from './support';

/**
 * 地点でまとめる（FR-EX-09、D-73）の E2E。
 *
 * 書簡の網: 人物 a〜e と、町の属性「町」（表記の揺れ: Fès と fes、Marrākush と Marrakush）と座標。
 * - a → b、b → a（同じ町 Fès の中。まとめても線にせず、地点の詳細に件数を示す。PR #78 の決定）
 * - a → c、b → d（Fès → Marrākush が 2 通）、d → a（Marrākush → Fès が 1 通）
 * - e は町も座標も無い（まとめから除いて件数を示す）。e → a は e と一緒に除かれる。
 */
function projectFile(graphOptions?: unknown) {
  const node = (id: string, label: string, city?: string, at?: [number, number]) => ({
    id,
    type: 'person',
    label,
    attrs: city === undefined ? {} : { city: { kind: 'value', value: city } },
    ...(at === undefined ? {} : { geo: { kind: 'point', lat: at[0], lon: at[1] } }),
  });
  const edge = (id: string, source: string, target: string) => ({
    id,
    source,
    target,
    directed: true,
    weight: 1,
    attrs: {},
  });
  return {
    name: 'grouping.relata.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        app: 'Relata',
        formatVersion: 4,
        dataset: {
          graphMode: 'directed',
          nodeTypes: [{ id: 'person', label: '人物' }],
          nodes: [
            node('a', 'Aḥmad', 'Fès', [34.03, -5]),
            node('b', 'Bakr', 'fes', [34.03, -5]),
            node('c', 'ʿAlī', 'Marrākush', [31.63, -8]),
            node('d', 'Dāwūd', 'Marrakush', [31.63, -8]),
            node('e', 'Ibrāhīm'),
          ],
          edges: [
            edge('ab', 'a', 'b'),
            edge('ba', 'b', 'a'),
            edge('ac', 'a', 'c'),
            edge('bd', 'b', 'd'),
            edge('da', 'd', 'a'),
            edge('ea', 'e', 'a'),
          ],
          schema: [{ key: 'city', label: '町', appliesTo: 'node', valueType: 'string' }],
          meta: { title: 'Grouping test' },
        },
        view: {
          filter: { filters: [], edgeRule: 'both-ends', showIsolated: false },
          ...(graphOptions === undefined ? {} : { graph: { graphOptions } }),
        },
      }),
    ),
  };
}

const graphNodes = (page: Page) => page.locator('.graph-canvas #graph-view-nodes > [data-id]');
const graphEdges = (page: Page) => page.locator('.graph-canvas #graph-view-edges > [data-id]');
const detail = (page: Page) => page.getByRole('region', { name: '選択したノードの詳細' });

async function selectBySearch(page: Page, label: string): Promise<void> {
  await searchBox(page).fill(label);
  await page.locator('.graph-search-results [role="option"]').first().click();
  await expect(detail(page)).toBeVisible();
}

test.describe('FR-EX-09: 地点でまとめる', () => {
  test.use({ locale: 'ja-JP' });

  test('FR-EX-09: 属性でまとめると、地点のノードと地点の間の線になり、除いたノードの数を示す', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(page, projectFile());
    await expect(graphNodes(page)).toHaveCount(5);

    const panel = await openBuildPanel(page);
    await panel.getByLabel('まとめる基準').selectOption({ label: '町' });

    // 地点は Fès と Marrākush の 2 つ。線は Fès → Marrākush、Marrākush → Fès の 2 本。
    // Fès の中の関係（a ⇄ b）は自己ループにせず、件数を示す。
    await expect(graphNodes(page)).toHaveCount(2);
    await expect(graphEdges(page)).toHaveCount(2);
    const summary = panel.getByTestId('grouping-summary');
    await expect(summary).toContainText('2 地点にまとめました（元のノード 4 件）。');
    await expect(summary).toContainText(
      '同じ地点の中の関係 2 件は、線にせず各地点の詳細に示しました',
    );
    await expect(summary).toContainText('地点の無いノード 1 件は、図から除きました。');
    await summary.getByText('除いたノード').click();
    await expect(summary.getByText('Ibrāhīm')).toBeVisible();
    // 絞り込みは元のデータにかかったまま（件数は元のノード・エッジ）。
    await expectCounts(page, [5, 5], [6, 6]);

    // 地点を選ぶと、まとめた元のノードと、隣の地点と根拠の件数が出る。
    await selectBySearch(page, 'Fès');
    const members = detail(page).getByTestId('place-members');
    await expect(members.locator('li')).toHaveCount(2);
    await expect(members).toContainText('Aḥmad');
    await expect(members).toContainText('Bakr');
    const neighbors = detail(page).getByRole('region', { name: '隣接ノードと根拠の件数' });
    // 隣は Marrākush（行きと帰りの 2 本）。Fès の中の関係は、線ではなく地点の詳細に件数を示す。
    await expect(neighbors.getByTestId('evidence-neighbor')).toHaveCount(2);
    await expect(detail(page).getByTestId('place-internal')).toContainText(
      'この地点の中の関係 2 件',
    );

    // 隣の地点への線を選ぶと、元の関係（どの人物の間か）を記録で示す。
    await neighbors
      .getByTestId('evidence-neighbor')
      .filter({ hasText: 'Marrākush' })
      .first()
      .getByRole('button', { name: /このエッジを選ぶ/ })
      .click();
    const edges = detail(page).getByRole('region', { name: '選択中のエッジ' });
    await edges.getByText('元のエッジの記録').first().click();
    await expect(edges).toContainText('Aḥmad');
    await expect(edges).toContainText('ʿAlī');

    // まとめるのをやめると選択は解除され、元のノードに戻る（D-73）。
    await openBuildPanel(page);
    await panel.getByLabel('まとめる基準').selectOption('');
    await expect(graphNodes(page)).toHaveCount(5);
    await expect(detail(page)).toBeHidden();
  });

  test('FR-EX-09 / FR-GR-06: 地点を中心にしたエゴは地点の名前で示し、まとめ方を変えると使えないことを示す（PR #78）', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(page, projectFile());
    const panel = await openBuildPanel(page);
    await panel.getByLabel('まとめる基準').selectOption({ label: '町' });
    await expect(graphNodes(page)).toHaveCount(2);

    await selectBySearch(page, 'Fès');
    await detail(page).getByRole('button', { name: 'このノードを中心に抜き出す' }).click();
    // チップは地点の名前（内部の ID ではない）。データに無いという問題も出さない。
    await expect(conditionChips(page).getByText('エゴ: Fès（1 段）')).toBeVisible();
    await expect(page.getByText('中心のノードがデータにありません')).toHaveCount(0);
    await expect(graphNodes(page)).toHaveCount(2);

    // 基準を座標に変えると、前の地点は今のまとめ方に無い。別の地点にすり替えず、0 件と理由を示す。
    await openBuildPanel(page);
    await panel.getByLabel('まとめる基準').selectOption('geo');
    await expect(graphNodes(page)).toHaveCount(0);
    await expect(page.locator('.view-center-note')).toContainText('違うまとめ方のノード');
  });

  test('FR-EX-09: 座標でまとめ、ノードの表は地点の行になる。保存して開き直しても設定が残る（FR-PJ-01）', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(
      page,
      projectFile({ weight: 'weight', selfLoops: true, groupBy: { kind: 'geo' } }),
    );
    await expect(graphNodes(page)).toHaveCount(2);
    const panel = await openBuildPanel(page);
    await expect(panel.getByLabel('まとめる基準')).toHaveValue('geo');
    await expect(panel.getByTestId('grouping-summary')).toContainText('2 地点にまとめました');

    await openTable(page, 'node');
    await expect(
      page.getByText('地点でまとめているため、ノードの表は地点を示します'),
    ).toBeVisible();
    const rows = page.locator('.table-scroll:visible tbody tr');
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: '34.03, -5' })).toContainText('地点（座標）');

    // 保存した設定に groupBy が入る。
    await openMainView(page, 'グラフ');
    const pending = page.waitForEvent('download');
    await saveProjectFile(page);
    const saved = JSON.parse(await readFile(await (await pending).path(), 'utf8')) as {
      view: { graph: { graphOptions: { groupBy?: unknown } } };
    };
    expect(saved.view.graph.graphOptions.groupBy).toEqual({ kind: 'geo' });
  });

  test('FR-EX-09: 保存されたファイルの属性がデータに無ければ、まとめずに理由を示す', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(
      page,
      projectFile({ weight: 'weight', selfLoops: true, groupBy: { kind: 'attr', attr: 'town' } }),
    );
    await expect(graphNodes(page)).toHaveCount(5);
    const panel = await openBuildPanel(page);
    await expect(panel.getByRole('status').filter({ hasText: '属性「town」' })).toContainText(
      'まとめずに表示しています',
    );
  });
});
