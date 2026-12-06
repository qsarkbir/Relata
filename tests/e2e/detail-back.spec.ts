import { expect, test } from './fixtures';
import type { Page } from '@playwright/test';
import { openMainView, openPanelTab, openProject, searchBox, startApp } from './support';

/**
 * 「詳細」の「戻る」で前の対象へ戻る（T4-05、UI 刷新の方針 §6）の E2E。
 *
 * 有向の a → b → c、b → d。d は a と同じ名前（同名異人）なので、「戻る」に ID を添える。
 * すべてのノードに座標を持たせ、地図の「詳細」でも同じ操作を確かめる。
 */
function projectFile() {
  const node = (id: string, label: string, lon: number) => ({
    id,
    type: 'person',
    label,
    attrs: {},
    geo: { kind: 'point', lat: 0, lon },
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
    name: 'detail-back.relata.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        app: 'Relata',
        formatVersion: 4,
        dataset: {
          graphMode: 'directed',
          nodeTypes: [{ id: 'person', label: '人物' }],
          nodes: [
            node('a', 'ابن عسكر', -2),
            node('b', 'Bob', -1),
            node('c', 'Carol', 1),
            node('d', 'ابن عسكر', 2),
          ],
          edges: [edge('ab', 'a', 'b'), edge('bc', 'b', 'c'), edge('bd', 'b', 'd')],
          schema: [],
          meta: { title: 'Detail back' },
        },
        view: { map: { background: 'simple', viewport: { lon: 0, lat: 0, zoom: 5 } } },
      }),
    ),
  };
}

const detail = (page: Page) => page.getByRole('region', { name: '選択したノードの詳細' });
const backButton = (page: Page) => page.locator('#panel-panel-detail .panel-back-row button');

async function searchAndSelect(page: Page, label: string): Promise<void> {
  await searchBox(page).fill(label);
  // 【なぜ】読み込み直後は配置の計算で候補の一覧が描き直され、押す前に要素が入れ替わることがある。
  //   先頭の候補が選ばれた状態（aria-selected）を待ってから Enter で決める。
  await expect(page.locator('.graph-search-results [role="option"]').first()).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await searchBox(page).press('Enter');
  await expect(detail(page).locator('h3')).toContainText(label);
}

/** 詳細の隣接ノードの一覧（入る関係か出る関係）から、名前のボタンを押す。 */
async function pickNeighbor(page: Page, label: string, list: 'in' | 'out' = 'out'): Promise<void> {
  await detail(page)
    .locator('.detail-neighbors ul')
    .nth(list === 'in' ? 0 : 1)
    .getByRole('button', { name: label, exact: true })
    .click();
}

test.describe('FR-UI-02: 「詳細」の「戻る」で前の対象へ（T4-05）', () => {
  test.use({ locale: 'ja-JP' });

  test('FR-UI-02: グラフで隣接ノードを順にたどり、「戻る」で前の対象へ 1 つずつ戻り、最後は元のタブへ戻る', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(page, projectFile());
    await openPanelTab(page, '指標');
    await searchAndSelect(page, 'Bob');
    // まだたどっていないので、「戻る」は直前のタブ（指標）へ。
    await expect(backButton(page)).toHaveText('指標に戻る');

    await pickNeighbor(page, 'Carol');
    await expect(detail(page).locator('h3')).toHaveText('Carol');
    await expect(backButton(page)).toHaveText('Bobに戻る');

    // B → C から B に戻り、D（a と同名）へ移ると、戻る先の B は名前だけ。
    await backButton(page).click();
    await expect(detail(page).locator('h3')).toHaveText('Bob');
    await expect(backButton(page)).toHaveText('指標に戻る');
    await pickNeighbor(page, 'ابن عسكر');
    await expect(detail(page).locator('.detail-meta')).toContainText('d');
    await pickNeighbor(page, 'Bob', 'in');
    // D から B へ移った後は「ابن عسكر（d）に戻る」と、同名異人を ID で見分ける。名前と ID は別々に <bdi> で隔離する。
    await expect(backButton(page)).toHaveText('ابن عسكر（d）に戻る');
    await expect(backButton(page).locator('bdi')).toHaveText(['ابن عسكر', 'd']);

    await backButton(page).click();
    await expect(detail(page).locator('.detail-meta')).toContainText('d');
    await backButton(page).click();
    await expect(detail(page).locator('h3')).toHaveText('Bob');
    // 前の対象が尽きたら、今までどおり直前のタブへ。
    await backButton(page).click();
    await expect(page.getByRole('tab', { name: '指標', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(detail(page)).toBeVisible({ visible: false });
  });

  test('FR-UI-02: 隣接の一覧以外（検索）で選び直すと、前の対象の履歴は消える', async ({ page }) => {
    await startApp(page);
    await openProject(page, projectFile());
    await searchAndSelect(page, 'Bob');
    await pickNeighbor(page, 'Carol');
    await expect(backButton(page)).toHaveText('Bobに戻る');
    await searchAndSelect(page, 'Carol');
    await expect(backButton(page)).toHaveText('絞り込みに戻る');
  });

  test('FR-UI-02: 地図の「詳細」でも隣接ノードを押して移り、「戻る」で前の対象へ戻る', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(page, projectFile());
    await openMainView(page, '地図');
    await searchAndSelect(page, 'Bob');
    await pickNeighbor(page, 'Carol');
    await expect(detail(page).locator('h3')).toHaveText('Carol');
    await expect(backButton(page)).toHaveText('Bobに戻る');
    await backButton(page).click();
    await expect(detail(page).locator('h3')).toHaveText('Bob');
    await expect(backButton(page)).toHaveText('絞り込みに戻る');
  });

  test('FR-UI-02 / FR-GR-06: 前の対象がエゴで見えなくなっていても戻り、「表示されていません」と示す（D-40、PR #72 の C-01）', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(page, projectFile());
    // Bob → a（入る関係）→ Bob（出る関係）とたどる。戻る先は a、その先に Bob。
    await searchAndSelect(page, 'Bob');
    await pickNeighbor(page, 'ابن عسكر', 'in');
    await pickNeighbor(page, 'Bob');
    await expect(backButton(page)).toHaveText('ابن عسكر（a）に戻る');

    // Bob の出る向き 1 段のエゴで a を除く。選択（Bob）は変わらないので、戻る先は残る。
    const ego = page.getByRole('region', { name: 'エゴネットワーク' });
    await ego.getByLabel('段数').selectOption('1');
    await ego.getByLabel('たどる向き').selectOption('out');
    await ego.getByRole('button', { name: 'このノードを中心に抜き出す' }).click();
    await expect(page.locator('.graph-canvas #graph-view-nodes > [data-id="a"]')).toHaveCount(0);
    await expect(backButton(page)).toHaveText('ابن عسكر（a）に戻る');

    // 戻ると a を選び、見えないことを文で示す（絞り込みで選択を消さない既存の扱いと同じ）。
    await backButton(page).click();
    await expect(detail(page).locator('.detail-meta')).toContainText('a');
    await expect(detail(page)).toContainText('表示されていません');
    // さらに戻ると Bob へ。
    await expect(backButton(page)).toHaveText('Bobに戻る');
    await backButton(page).click();
    await expect(detail(page).locator('h3')).toHaveText('Bob');
  });

  test('FR-UI-02: 別のプロジェクトを開くと、前の対象の履歴は消える（PR #72 の C-02）', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(page, projectFile());
    await searchAndSelect(page, 'Bob');
    await pickNeighbor(page, 'Carol');
    await expect(backButton(page)).toHaveText('Bobに戻る');
    // 同じ ID のノードを持つ同じファイルを開き直しても、前の履歴は引き継がない。
    await openProject(page, projectFile());
    // 【なぜ】読み込みの知らせは前の読み込みのものが残っていることがあるので、置き換えで選択が空になる
    //   （詳細が消える）のを待ってから次の操作をする。
    await expect(detail(page)).toBeHidden();
    await searchAndSelect(page, 'Carol');
    await expect(backButton(page)).toHaveText('絞り込みに戻る');
  });
});
