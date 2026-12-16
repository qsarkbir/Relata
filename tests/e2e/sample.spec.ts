import { expect, test } from './fixtures';
import {
  startApp,
  counts,
  loadedNotice,
  openProject,
  exportMenuItem,
  closeMenu,
  menuItem,
  openImportWizard,
  timeBand,
  openDisclosure,
} from './support';
test.use({ locale: 'ja-JP' });

test('FR-IN-09: 日本語の説明と承認済み英題を表示し1クリックで全サンプルを読む', async ({
  page,
}) => {
  await startApp(page);
  // 説明と英題は「詳細と出典」に畳んである（T4-18）。架空かどうかと規模は畳まずに出す。
  const maghrib = page.getByRole('listitem', { name: 'マグリブの学者とスーフィー' });
  await expect(maghrib).toContainText('219 ノード · 204 エッジ');
  await openDisclosure(maghrib, '詳細と出典');
  await expect(
    page.getByText('Scholars and Sufis of the Maghrib in the Fifteenth and Sixteenth Centuries', {
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'サンプル「マグリブの学者とスーフィー」を開く' }).click();
  await expect(loadedNotice(page)).toContainText('Scholars and Sufis');
  await expect(counts(page)).toContainText('/ 219');
  await expect(counts(page)).toContainText('/ 204');
  await expect(await exportMenuItem(page)).toBeEnabled();
  await closeMenu(page);
  await expect(
    page.getByRole('button', { name: 'サンプル「マグリブの学者とスーフィー」を開く' }),
  ).toHaveCount(0);
});

test('FR-IN-09: 取得失敗を知らせ、再試行で読める', async ({ page }) => {
  await page.route('**/samples/maghrib.relata.json', (route) =>
    route.fulfill({ status: 503, body: '' }),
  );
  await startApp(page);
  const open = page.getByRole('button', {
    name: 'サンプル「マグリブの学者とスーフィー」を開く',
  });
  await open.click();
  const alert = page.getByRole('alert').filter({ hasText: 'サンプルを読み込めませんでした' });
  await expect(alert).toBeVisible();
  await expect(open).toBeEnabled();
  await page.unroute('**/samples/maghrib.relata.json');
  await alert.getByRole('button', { name: '再試行', exact: true }).click();
  await expect(loadedNotice(page)).toContainText('Scholars and Sufis');
});

for (const cancel of [true, false]) {
  test(`FR-IN-09 / FR-UI-03: ${cancel ? '取消後' : '取得中のまま'}に別ファイルを開いても遅いサンプルで置き換えない`, async ({
    page,
  }) => {
    let release: () => void = () => {
      /* ルートが登録された後に置き換える。 */
    };
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let fetched = false;
    let finished = false;
    await page.route('**/samples/maghrib.relata.json', async (route) => {
      fetched = true;
      await held;
      await route.continue().catch(() => undefined);
      finished = true;
    });
    await startApp(page);
    await page
      .getByRole('button', { name: 'サンプル「マグリブの学者とスーフィー」を開く' })
      .click();
    await expect.poll(() => fetched).toBe(true);
    // 【なぜ】中止は、押した行と画面の下の進行表示の両方にある。行の中のほうを押す。
    if (cancel)
      await page
        .getByRole('listitem', { name: 'マグリブの学者とスーフィー' })
        .getByRole('button', { name: /サンプルデータ.*中止/ })
        .click();
    await openProject(page, 'maghrib.relata.json');
    release();
    await expect.poll(() => finished).toBe(true);
    await expect(counts(page)).toContainText('/ 15');
    await expect(loadedNotice(page)).not.toContainText('Scholars and Sufis');
  });
}

test('FR-IN-09 / FR-UI-01: 英語でも承認した説明と読み込み操作が使える', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  await startApp(page);
  const maghrib = page.getByRole('listitem', { name: 'Scholars and Sufis of the Maghrib' });
  await openDisclosure(maghrib, 'Details and source');
  await expect(page.getByText(/This dataset records the social network/)).toBeVisible();
  await page
    .getByRole('button', { name: 'Open sample: Scholars and Sufis of the Maghrib' })
    .click();
  await expect(loadedNotice(page)).toContainText('Scholars and Sufis');
  await context.close();
});

test('FR-IN-09 / UC-3: 架空の書簡網のサンプルを 1 クリックで開け、練習用の CSV も同じサイトから保存できる', async ({
  page,
}) => {
  await startApp(page);
  const card = page.getByRole('listitem', { name: '架空の書簡網' });
  // 架空のデータであることは、畳まずにいつも出す。
  await expect(card.locator('.sample-fictional')).toContainText('架空のデータ');
  await openDisclosure(card, '詳細と練習用 CSV');
  await expect(card).toContainText('A Fictional Correspondence Network');
  await expect(card).toContainText('チュートリアル用の架空のデータです。');
  // CSV はサイトに同梱したファイル（外部への通信ではない）。
  const pending = page.waitForEvent('download');
  await card.getByRole('link', { name: '書簡の表（CSV）' }).click();
  const file = await pending;
  expect(file.suggestedFilename()).toBe('letters.csv');
  await card.getByRole('button', { name: 'サンプル「架空の書簡網」を開く' }).click();
  await expect(loadedNotice(page)).toContainText('A Fictional Correspondence Network');
  await expect(counts(page)).toContainText('/ 38');
  await expect(counts(page)).toContainText('/ 320');
  // FR-TM-01: 人物に日付が無く書簡にだけあるので、年表の対象はエッジになり、最初から再生できる
  //   （2026-12-12 のレビュー M-08）。
  await expect(timeBand(page)).not.toContainText('日付がないため');
  await expect(timeBand(page).getByRole('button', { name: '再生', exact: true })).toBeEnabled();
});

test('FR-IN-09: データが無いときは読み込みのウィザードから、データを開いた後はメニューから見本を開け、置き換えの前に確かめる', async ({
  page,
}) => {
  await startApp(page);
  // 操作: データが無いときは、読み込みのウィザードの案内から見本のダイアログへ。
  await openImportWizard(page);
  await page.getByRole('button', { name: 'サンプルを開く', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'サンプルを開く' })
    .getByRole('button', { name: 'サンプル「マグリブの学者とスーフィー」を開く' })
    .click();
  await expect(counts(page)).toContainText('/ 219');
  // 期待: データを開いた後は、ウィザードに案内を出さない（メニューから開ける。T4-18）。
  await openImportWizard(page);
  await expect(page.getByRole('button', { name: 'サンプルを開く', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  // 操作: メニューから見本のダイアログへ。
  await (await menuItem(page, 'サンプルを開く…')).click();
  const samples = page.getByRole('dialog', { name: 'サンプルを開く' });
  await expect(samples).toBeVisible();
  await samples.getByRole('button', { name: 'サンプル「架空の書簡網」を開く' }).click();
  // 期待: 今のデータを置き換えるかを確かめる。「キャンセル」なら何も変わらない。
  const confirm = page.getByRole('dialog', { name: /置き換え/ });
  await confirm.getByRole('button', { name: 'キャンセル' }).click();
  await expect(counts(page)).toContainText('/ 219');
  await samples.getByRole('button', { name: 'サンプル「架空の書簡網」を開く' }).click();
  await confirm.getByRole('button', { name: '置き換えて開く' }).click();
  await expect(samples).toBeHidden();
  await expect(counts(page)).toContainText('/ 38');
});

test('FR-UI-03 / FR-IN-09: 見本のダイアログの中から読み込むと、ダイアログの中で取り消せ、今のデータは変わらない', async ({
  page,
}) => {
  // 【なぜ】画面の下の進行表示はモーダルのダイアログの裏にあって押せない（2026-12-12 のレビュー M-14）。
  await startApp(page);
  await page.getByRole('button', { name: 'サンプル「マグリブの学者とスーフィー」を開く' }).click();
  await expect(counts(page)).toContainText('/ 219');
  let release: () => void = () => {
    /* ルートが登録された後に置き換える。 */
  };
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let fetched = false;
  await page.route('**/samples/letters.relata.json', async (route) => {
    fetched = true;
    await held;
    await route.continue().catch(() => undefined);
  });
  await (await menuItem(page, 'サンプルを開く…')).click();
  const samples = page.getByRole('dialog', { name: 'サンプルを開く' });
  await samples.getByRole('button', { name: 'サンプル「架空の書簡網」を開く' }).click();
  await page
    .getByRole('dialog', { name: /置き換え/ })
    .getByRole('button', { name: '置き換えて開く' })
    .click();
  await expect.poll(() => fetched).toBe(true);
  await samples.getByRole('button', { name: /サンプルデータ.*中止/ }).click();
  release();
  await expect(samples.getByRole('button', { name: /サンプルデータ.*中止/ })).toHaveCount(0);
  await expect(counts(page)).toContainText('/ 219');
});
