/**
 * 画面の骨格（フェーズ 3.5。D-62、D-63）の E2E: 件数と条件のチップ、左パネルのタブ、「表示」（設定）、
 * 「詳細」（選択中の対象）、検索（移動と絞り込み）、キーボードの近道、凡例、パネルを重ねる方式。
 *
 * 見本は maghrib.relata.json（ノード 15、エッジ 17。既定では孤立の p20 を除いて 14 / 15）。
 */
import { expect, test, type Page } from './fixtures';
import {
  appliedRegion,
  conditionChips,
  counts,
  openGraphSettings,
  openPanelTab,
  openProject,
  searchBox,
  selectNode,
  startApp,
} from './support';

test.use({ locale: 'ja-JP' });

/** 図（SVG）と、その viewport の印。 */
function figure(page: Page) {
  return page.getByRole('img', { name: 'ネットワーク図' });
}
/** 図の中身の位置（translate と scale）。 */
function transform(page: Page) {
  return page.locator('.graph-canvas svg > g').getAttribute('transform');
}

test.describe('日本語の画面', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await startApp(page);
    await openProject(page, 'maghrib.relata.json');
  });

  test('FR-FL-09 / FR-FL-08: 件数の行が絞り込みと一致し、条件ごとのチップの×で解除できる', async ({
    page,
  }) => {
    await expect(counts(page)).toHaveText('14 / 15 ノード · 17 / 17 エッジ');
    // 既定のままなら、チップは出さない。
    await expect(conditionChips(page)).toHaveCount(0);
    await page.getByRole('checkbox', { name: 'タイプ 2' }).check();
    await expect(counts(page)).toHaveText('4 / 15 ノード · 2 / 17 エッジ');
    const chip = conditionChips(page).getByRole('button', { name: /^ノード ノード型: タイプ 2$/ });
    await expect(chip).toBeVisible();
    // ×で解除すると、一覧と件数も同時に戻る（表示用の別の状態を持たない。filter-audit #2、#3）。
    await conditionChips(page)
      .getByRole('button', { name: 'ノード ノード型: タイプ 2 を解除' })
      .click();
    await expect(counts(page)).toHaveText('14 / 15 ノード · 17 / 17 エッジ');
    await expect(appliedRegion(page)).toContainText('適用中のフィルタはありません');
    await expect(page.getByRole('checkbox', { name: 'タイプ 2' })).not.toBeChecked();
  });

  test('FR-FL-08: チップを押すと、畳んだパネルでも開いて一覧へ移る。2 つ以上で「すべて解除」が出る', async ({
    page,
  }) => {
    await page.getByRole('checkbox', { name: 'タイプ 2' }).check();
    await page.getByRole('radio', { name: 'どちらかの端が通過したとき' }).check();
    // 左のパネルを畳んでも、件数とチップは浮いて残る（Design の「パネルを畳んだ状態」）。
    await page.getByRole('button', { name: 'パネルを畳む' }).click();
    await expect(appliedRegion(page)).toBeHidden();
    await expect(counts(page)).toBeVisible();
    const chip = conditionChips(page).getByRole('button', { name: /^ノード ノード型: タイプ 2$/ });
    await expect(chip).toHaveAccessibleDescription('左のパネルの該当箇所を開きます');
    await chip.click();
    await expect(appliedRegion(page)).toBeVisible();
    await expect(appliedRegion(page)).toBeFocused();
    // 規則のチップは規則へ移る。
    await conditionChips(page)
      .getByRole('button', { name: /^エッジを表示する条件: [^を]*$/ })
      .click();
    await expect(page.locator('#filter-rules')).toBeFocused();
    // 「すべて解除」はフィルタを消す（規則は既定の扱いのまま）。
    await conditionChips(page).getByRole('button', { name: 'すべて解除' }).click();
    await expect(counts(page)).toContainText('/ 15 ノード');
    await expect(
      conditionChips(page).getByRole('button', { name: /^ノード ノード型: タイプ 2$/ }),
    ).toHaveCount(0);
  });

  test('FR-VG-11 / D-63: 「表示の設定」は左パネルの「表示」に出て、閉じる・Esc で元のタブへ戻り、viewport と選択は変わらない', async ({
    page,
  }) => {
    const toggle = page.getByRole('button', { name: '表示の設定', exact: true });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await openPanelTab(page, '指標');
    await selectNode(page, 'p6');
    // 選ぶと「詳細」へ移る。
    await expect(page.getByRole('tab', { name: '詳細', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await page.getByRole('button', { name: '拡大', exact: true }).click();
    const zoom = await figure(page).getAttribute('data-zoom');
    const before = await transform(page);
    // 開く: 「表示」のタブに、グラフだけの設定と、構築・共通の設定が出る。
    const drawer = await openGraphSettings(page);
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(drawer).toContainText('ラベル');
    await expect(page.getByRole('region', { name: 'ネットワークの構築' })).toContainText(
      '自己ループ',
    );
    // Esc で閉じ、開く前のタブ（詳細）へ戻り、フォーカスはボタンへ戻る。
    await drawer.getByRole('combobox', { name: 'ラベル', exact: true }).focus();
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(page.getByRole('tab', { name: '詳細', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(toggle).toBeFocused();
    await expect(figure(page)).toHaveAttribute('data-zoom', zoom ?? '');
    expect(await transform(page)).toBe(before);
    await expect(page.getByRole('region', { name: '選択したノードの詳細' })).toBeVisible();
    // 「戻る」は、選ぶ前のタブ（指標）へ。
    await page.getByRole('button', { name: '指標に戻る' }).click();
    await expect(page.getByRole('tab', { name: '指標', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    // 選択を解除すると詳細が消える。
    await page.getByRole('button', { name: '選択を解除' }).click();
    await openPanelTab(page, '詳細');
    await expect(page.getByRole('region', { name: '選択したノードの詳細' })).toHaveCount(0);
  });

  test('D-62 / 方針 Q1: パネルの開閉で図の枠の大きさ、ズーム、位置は変わらない（重ねる方式）', async ({
    page,
  }) => {
    // 【なぜ】最初の配置の計算と全体表示が済んでから測る（済む前に測ると、計算の結果で倍率が変わる）。
    await expect(page.locator('.graph-canvas #graph-view-nodes > [data-id]')).toHaveCount(14);
    await expect(page.getByRole('region', { name: '進行中の処理' })).toBeHidden();
    await page.getByRole('button', { name: '全体を表示' }).click();
    const before = await figure(page).boundingBox();
    const zoom = await figure(page).getAttribute('data-zoom');
    const t = await transform(page);
    await page.getByRole('button', { name: 'パネルを畳む' }).click();
    await expect(page.getByRole('button', { name: 'パネルを開く' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(await figure(page).boundingBox()).toEqual(before);
    await expect(figure(page)).toHaveAttribute('data-zoom', zoom ?? '');
    expect(await transform(page)).toBe(t);
    await page.getByRole('button', { name: 'パネルを開く' }).click();
    await expect(appliedRegion(page)).toBeVisible();
  });

  test('FR-VG-09: 絞り込みで見えなくなっても選択は消えず、詳細に表示されていないと出る', async ({
    page,
  }) => {
    await selectNode(page, 'p6');
    await expect(page.getByRole('button', { name: '位置を固定', exact: true })).toBeVisible();
    // p6 はタイプ 2 ではない。
    await openPanelTab(page, '絞り込み');
    await page.getByRole('checkbox', { name: 'タイプ 2' }).check();
    await openPanelTab(page, '詳細');
    const card = page.getByRole('region', { name: '選択したノードの詳細' });
    await expect(card).toContainText('表示されていません');
    await expect(page.getByRole('button', { name: '位置を固定', exact: true })).toBeHidden();
    // 解除すると、また表示されて操作できる。
    await openPanelTab(page, '絞り込み');
    await page.getByRole('checkbox', { name: 'タイプ 2' }).uncheck();
    await openPanelTab(page, '詳細');
    await expect(page.getByRole('button', { name: '位置を固定', exact: true })).toBeVisible();
  });

  test('FR-VG-11 / FR-UI-08: 該当なしの検索は候補が「絞り込む」だけになり、絞り込みで 0 件の図とは別の文言になる', async ({
    page,
  }) => {
    const input = searchBox(page);
    await input.fill('zzzz-none');
    const list = page.getByRole('listbox');
    await expect(list.getByRole('option')).toHaveCount(1);
    await expect(list.getByRole('option')).toHaveText('「zzzz-none」で絞り込む');
    await expect(
      page.getByRole('status').filter({ hasText: '該当するノードがありません' }),
    ).toHaveCount(1);
    // Esc で候補を閉じ、もう一度 Esc で語を消す。
    await page.keyboard.press('Escape');
    await expect(list).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(input).toHaveValue('');
    // 「絞り込む」を選ぶと、ノードの検索語のフィルタ（ゆるい照合）になり、チップに出る。
    await input.fill('zzzz-none');
    await page.keyboard.press('Enter');
    await expect(conditionChips(page)).toContainText('「zzzz-none」');
    await expect(page.getByText('絞り込みや表示の条件に合うノードがありません')).toBeVisible();
    await expect(counts(page)).toContainText('0 / 15 ノード');
  });

  test('NFR-07 / FR-UI-06: キーボードだけで、/ で検索 → 選択 → 固定ができる', async ({ page }) => {
    // 【なぜ】配置の計算が終わって位置が出るまで、固定の操作は効かない（固定する位置が無い）。
    await expect(page.locator('.graph-canvas #graph-view-nodes > [data-id]')).toHaveCount(14);
    await page.locator('body').click({ position: { x: 900, y: 10 } });
    await page.keyboard.press('/');
    await expect(searchBox(page)).toBeFocused();
    await page.keyboard.type('p6');
    await expect(page.locator('.graph-search-results [role="option"]')).toHaveCount(2);
    await page.keyboard.press('Enter');
    // 選んだ後は、「詳細」の見出しへフォーカスが移る（body に落ちない）。
    await expect(page.locator('.detail-card h3')).toBeFocused();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: '位置を固定', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: '固定を解除', exact: true })).toBeVisible();
    // 検索欄には選んだ名前が出て、×で解除できる（Esc でも解除できる）。
    await expect(page.locator('.shell-search-selection')).toBeVisible();
    await searchBox(page).focus();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('region', { name: '選択したノードの詳細' })).toHaveCount(0);
  });

  test('FR-UI-06: + - 0 で拡大・縮小・全体表示ができ、入力中は効かない', async ({ page }) => {
    await expect(page.locator('.graph-canvas #graph-view-nodes > [data-id]')).toHaveCount(14);
    const start = Number(await figure(page).getAttribute('data-zoom'));
    await figure(page).focus();
    await page.keyboard.press('+');
    await expect
      .poll(async () => Number(await figure(page).getAttribute('data-zoom')))
      .toBeGreaterThan(start);
    await page.keyboard.press('0');
    await expect
      .poll(async () => Number(await figure(page).getAttribute('data-zoom')))
      .toBeCloseTo(start, 3);
    // 入力欄の中では、文字として入る。
    await searchBox(page).focus();
    await page.keyboard.type('+0');
    await expect(searchBox(page)).toHaveValue('+0');
    await expect
      .poll(async () => Number(await figure(page).getAttribute('data-zoom')))
      .toBeCloseTo(start, 3);
  });

  test('FR-UI-07: 画面の凡例に、色・形の意味（ノード型）が出て、畳める', async ({ page }) => {
    const legend = page.getByRole('region', { name: '凡例' });
    await expect(legend).toContainText('ノードの型');
    await expect(legend).toContainText('タイプ 1');
    await legend.getByRole('button', { name: '凡例を畳む' }).click();
    await expect(legend.getByText('タイプ 1')).toBeHidden();
    await legend.getByRole('button', { name: '凡例を開く' }).click();
    await expect(legend.getByText('タイプ 1')).toBeVisible();
  });

  test('FR-FL-08: 既定と違う表示の規則だけがチップに出て、押すと規則へ移り、×で既定に戻る', async ({
    page,
  }) => {
    await expect(conditionChips(page)).toHaveCount(0);
    await page.getByRole('radio', { name: 'どちらかの端が通過したとき' }).check();
    await expect(conditionChips(page)).toContainText('エッジを表示する条件');
    // WCAG 2.5.3: ボタンの名前は見えている文字そのもの。押すと何が起きるかは説明として読む。
    const chip = conditionChips(page).getByRole('button', {
      name: 'エッジを表示する条件: どちらかの端が通過したとき',
      exact: true,
    });
    await expect(chip).toHaveAccessibleDescription(/左のパネルの該当箇所を開きます/);
    await chip.click();
    await expect(page.locator('#filter-rules')).toBeFocused();
    await conditionChips(page)
      .getByRole('button', { name: /^エッジを表示する条件.*を解除$/ })
      .click();
    await expect(page.getByRole('radio', { name: '両端のノードが通過したとき' })).toBeChecked();
  });
});

test.describe('FR-UI-01: 英語の画面', () => {
  test.use({ locale: 'en-US' });

  for (const width of [1280, 1024]) {
    test(`FR-UI-01: 英語の表示で、浮いた操作部と条件のチップがはみ出さない（幅 ${String(width)}）`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await startApp(page);
      await openProject(page, 'maghrib.relata.json');
      await selectNode(page, 'p6');
      await page.getByRole('button', { name: 'Display settings', exact: true }).click();
      const overflow = await page.evaluate(() => {
        const root = document.documentElement;
        const boxes = [
          ...document.querySelectorAll(
            '.panel-chip-list, .shell-summary-card, .shell-view-switch, .shell-zoom, .band-bar',
          ),
        ];
        return {
          pageOverflow: root.scrollWidth - root.clientWidth,
          outside: boxes.map((box) => {
            const b = box.getBoundingClientRect();
            return b.right > window.innerWidth + 1 || b.left < -1;
          }),
        };
      });
      expect(overflow.pageOverflow).toBeLessThanOrEqual(0);
      expect(overflow.outside.every((x) => !x)).toBe(true);
      await expect(counts(page)).toHaveText('14 / 15 nodes · 17 / 17 edges');
    });
  }
});
