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
} from './support';
test.use({ locale: 'ja-JP' });

test('FR-IN-09: 日本語の説明と承認済み英題を表示し1クリックで全サンプルを読む', async ({
  page,
}) => {
  await startApp(page);
  await expect(
    page.getByText('Scholars and Sufis of the Maghrib in the Fifteenth and Sixteenth Centuries', {
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'サンプル「マグリブの学者とスーフィー」を読み込む' })
    .click();
  await expect(loadedNotice(page)).toContainText('Scholars and Sufis');
  await expect(counts(page)).toContainText('/ 219');
  await expect(counts(page)).toContainText('/ 204');
  await expect(await exportMenuItem(page)).toBeEnabled();
  await closeMenu(page);
  await expect(
    page.getByRole('button', { name: 'サンプル「マグリブの学者とスーフィー」を読み込む' }),
  ).toHaveCount(0);
});

test('FR-IN-09: 取得失敗を知らせ、再試行で読める', async ({ page }) => {
  await page.route('**/samples/maghrib.relata.json', (route) =>
    route.fulfill({ status: 503, body: '' }),
  );
  await startApp(page);
  const open = page.getByRole('button', {
    name: 'サンプル「マグリブの学者とスーフィー」を読み込む',
  });
  await open.click();
  await expect(page.getByRole('alert').filter({ hasText: 'もう一度' })).toBeVisible();
  await expect(open).toBeEnabled();
  await page.unroute('**/samples/maghrib.relata.json');
  await open.click();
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
      .getByRole('button', { name: 'サンプル「マグリブの学者とスーフィー」を読み込む' })
      .click();
    await expect.poll(() => fetched).toBe(true);
    if (cancel) await page.getByRole('button', { name: /サンプルデータ.*取り消す/ }).click();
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
  await expect(page.getByText(/This dataset records the social network/)).toBeVisible();
  await page
    .getByRole('button', { name: 'Load sample: Scholars and Sufis of the Maghrib' })
    .click();
  await expect(loadedNotice(page)).toContainText('Scholars and Sufis');
  await context.close();
});

test('FR-IN-09 / UC-3: 架空の書簡網のサンプルを 1 クリックで開け、練習用の CSV も同じサイトから保存できる', async ({
  page,
}) => {
  await startApp(page);
  const card = page.getByRole('article', { name: '架空の書簡網（チュートリアル用）' });
  await expect(card).toContainText('A Fictional Correspondence Network');
  await expect(card).toContainText('チュートリアル用の架空のデータです。');
  // CSV はサイトに同梱したファイル（外部への通信ではない）。
  const pending = page.waitForEvent('download');
  await card.getByRole('link', { name: '書簡の表（CSV）' }).click();
  const file = await pending;
  expect(file.suggestedFilename()).toBe('letters.csv');
  await card
    .getByRole('button', { name: 'サンプル「架空の書簡網（チュートリアル用）」を読み込む' })
    .click();
  await expect(loadedNotice(page)).toContainText('A Fictional Correspondence Network');
  await expect(counts(page)).toContainText('/ 38');
  await expect(counts(page)).toContainText('/ 320');
  // FR-TM-01: 人物に日付が無く書簡にだけあるので、年表の対象はエッジになり、最初から再生できる
  //   （2026-12-12 のレビュー M-08）。
  await expect(timeBand(page)).not.toContainText('日付がないため');
  await expect(timeBand(page).getByRole('button', { name: '再生', exact: true })).toBeEnabled();
});

test('FR-IN-09: データを開いた後も、メニューと読み込みのウィザードから見本を開け、置き換えの前に確かめる', async ({
  page,
}) => {
  await startApp(page);
  await page
    .getByRole('button', { name: 'サンプル「マグリブの学者とスーフィー」を読み込む' })
    .click();
  await expect(counts(page)).toContainText('/ 219');
  // 操作: 読み込みのウィザードの案内から、見本のダイアログへ。
  await openImportWizard(page);
  await page.getByRole('button', { name: 'サンプルを開く…' }).click();
  const samples = page.getByRole('dialog', { name: 'サンプルを開く' });
  await expect(samples).toBeVisible();
  await samples
    .getByRole('button', { name: 'サンプル「架空の書簡網（チュートリアル用）」を読み込む' })
    .click();
  // 期待: 今のデータを置き換えるかを確かめる。「やめる」なら何も変わらない。
  const confirm = page.getByRole('dialog', { name: /置き換え/ });
  await confirm.getByRole('button', { name: 'やめる' }).click();
  await expect(counts(page)).toContainText('/ 219');
  await samples
    .getByRole('button', { name: 'サンプル「架空の書簡網（チュートリアル用）」を読み込む' })
    .click();
  await confirm.getByRole('button', { name: '開く' }).click();
  await expect(samples).toBeHidden();
  await expect(counts(page)).toContainText('/ 38');
  // 操作: メニューからも開ける。
  await (await menuItem(page, 'サンプルを開く…')).click();
  await expect(samples).toBeVisible();
});

test('FR-UI-03 / FR-IN-09: 見本のダイアログの中から読み込むと、ダイアログの中で取り消せ、今のデータは変わらない', async ({
  page,
}) => {
  // 【なぜ】画面の下の進行表示はモーダルのダイアログの裏にあって押せない（2026-12-12 のレビュー M-14）。
  await startApp(page);
  await page
    .getByRole('button', { name: 'サンプル「マグリブの学者とスーフィー」を読み込む' })
    .click();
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
  await samples
    .getByRole('button', { name: 'サンプル「架空の書簡網（チュートリアル用）」を読み込む' })
    .click();
  await page
    .getByRole('dialog', { name: /置き換え/ })
    .getByRole('button', { name: '開く' })
    .click();
  await expect.poll(() => fetched).toBe(true);
  await samples.getByRole('button', { name: /サンプルデータ.*取り消す/ }).click();
  release();
  await expect(samples.getByRole('button', { name: /サンプルデータ.*取り消す/ })).toHaveCount(0);
  await expect(counts(page)).toContainText('/ 219');
});
