import { expect, test } from './fixtures';
import { utils, write } from 'xlsx';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  startApp,
  counts,
  openProject,
  confirmDialog,
  confirmReplaceButton,
  openDisclosure,
  loadedNotice,
  type SavedProject,
  saveProjectFile,
  openImportWizard,
  menuButton,
} from './support';

test.use({ locale: 'ja-JP' });
async function begin(page: import('@playwright/test').Page, source: 'file' | 'paste' = 'paste') {
  await startApp(page);
  await openImportWizard(page, source);
  return page.getByRole('dialog', { name: '表データを読み込む', exact: true });
}
test('FR-IN-04 / FR-IN-05: 1表の貼付→列設定→確認→読込を1つの操作で使える', async ({ page }) => {
  const dialog = await begin(page);
  await dialog
    .getByLabel('表データを貼り付け', { exact: true })
    .fill('From,To,born,topic\nA,B,1050,x;y\nA,C,1050,z');
  await dialog.getByRole('button', { name: 'プレビュー', exact: true }).click();
  await openDisclosure(dialog, /^先頭 \d+ 行を表示$/);
  await expect(dialog.getByRole('table', { name: '読み込みプレビュー' })).toContainText('A');
  await dialog.getByRole('button', { name: '列の設定へ', exact: true }).click();
  await dialog.getByLabel('1表 3 born 用途', { exact: true }).selectOption('sourceAttr');
  await dialog.getByLabel('1表 3 born 列の型', { exact: true }).selectOption('date');
  await dialog.getByLabel('1表 3 born 暦', { exact: true }).selectOption('hijri');
  await dialog.getByRole('button', { name: '1表 4 topic の詳細設定', exact: true }).click();
  await dialog.getByLabel('1表 4 topic 複数値の区切り', { exact: true }).fill(';');
  await dialog.getByRole('button', { name: '確認へ', exact: true }).click();
  await expect(dialog).toContainText('ノード 3 件、エッジ 2 件');
  await dialog.getByRole('button', { name: '読み込む', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(counts(page)).toContainText('3 / 3 ノード');
  await expect(counts(page)).toContainText('2 / 2 エッジ');
});
test('FR-IN-03 / FR-IN-06: 2表の参照切れも読み込み、問題を知らせて表で抜き出せる（D-83）', async ({
  page,
}) => {
  await startApp(page);
  await openProject(page, 'maghrib.relata.json');
  await openImportWizard(page, 'paste');
  const dialog = page.getByRole('dialog', { name: '表データを読み込む', exact: true });
  await dialog.getByLabel(/^表の構成/).selectOption('pair');
  const nodes = dialog.getByRole('group', { name: 'ノード表', exact: true });
  const edges = dialog.getByRole('group', { name: 'エッジ表', exact: true });
  await nodes.getByLabel('表データを貼り付け').fill('id,label\n1,A\n2,B');
  await nodes.getByRole('button', { name: 'プレビュー', exact: true }).click();
  await edges.getByLabel('表データを貼り付け').fill('source,target\n1,absent');
  await edges.getByRole('button', { name: 'プレビュー', exact: true }).click();
  await dialog.getByRole('button', { name: '列の設定へ' }).click();
  await dialog.getByRole('button', { name: '確認へ' }).click();
  // 問題があっても読み込める。一覧は畳んであり、開くとレコード番号と理由が出る。
  await expect(dialog).toContainText('ノード 3 件、エッジ 1 件');
  await expect(dialog).toContainText('問題が 2 件あります');
  // 問題は種類ごとにまとめて畳んである（T4-18）。開くとレコード番号が出る。
  for (const head of await dialog.locator('.import-issue-groups summary').all()) await head.click();
  await expect(dialog.getByText('レコード 2').first()).toBeVisible();
  await expect(dialog).toContainText('ノード表に無いノードを参照しています');
  await dialog.getByRole('button', { name: '読み込む', exact: true }).click();
  await confirmReplaceButton(page).click();
  await expect(counts(page)).toContainText('/ 3 ノード');
  // 知らせは左下の設定の要約のすぐ上に、畳んだ 1 行で出る（D-87）。開いて「表で見る」で問題のある行だけの表へ移る。
  const notice = page.getByRole('region', { name: '読み込みの問題', exact: true });
  const noticeBox = await notice.boundingBox();
  const summaryBox = await page.locator('.shell-summary-card:visible').boundingBox();
  if (noticeBox === null || summaryBox === null) throw new Error('知らせか要約の位置が取れません');
  expect(noticeBox.height).toBeLessThanOrEqual(40);
  expect(noticeBox.y + noticeBox.height).toBeLessThanOrEqual(summaryBox.y);
  expect(Math.abs(noticeBox.x - summaryBox.x)).toBeLessThanOrEqual(1);
  await notice.getByRole('button', { name: '読み込みの問題 2 件' }).click();
  await expect(notice).toContainText('問題のあるノード 1 件、エッジ 1 件');
  await notice.getByRole('button', { name: '表で見る' }).click();
  // 表の切り替えの名前に件数が残るので、表へ移ったら知らせは閉じる。
  await expect(notice).toBeHidden();
  const issuesOnly = page.getByLabel('問題のあるノードだけ（1 件）');
  await expect(issuesOnly).toBeChecked();
  const table = page.locator('.table-scroll table');
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(table).toContainText('absent');
  await expect(table).toContainText('ノード表に無いので');
  await issuesOnly.uncheck();
  // 孤立した B は既定で出さないので、絞り込み後のノードは A と absent の 2 件。
  await expect(table.locator('tbody tr')).toHaveCount(2);
});
test('FR-IN-03 / FR-IN-06: 修正した表を読み直し、置換確認の取消と確定を選べる', async ({
  page,
}) => {
  await startApp(page);
  await openProject(page, 'maghrib.relata.json');
  await openImportWizard(page, 'paste');
  const dialog = page.getByRole('dialog', { name: '表データを読み込む', exact: true });
  await dialog.getByLabel(/^表の構成/).selectOption('pair');
  for (const [label, text] of [
    ['ノード表', 'id,label\n1,A\n2,B'],
    ['エッジ表', 'source,target\n1,2'],
  ]) {
    const group = dialog.getByRole('group', { name: label, exact: true });
    await group.getByLabel('表データを貼り付け').fill(text ?? '');
    await group.getByRole('button', { name: 'プレビュー', exact: true }).click();
  }
  await dialog.getByRole('button', { name: '列の設定へ' }).click();
  await dialog.getByRole('button', { name: '確認へ' }).click();
  await dialog.getByRole('button', { name: '読み込む', exact: true }).click();
  await confirmDialog(page).getByRole('button', { name: 'キャンセル', exact: true }).click();
  await expect(dialog).toBeVisible();
  await expect(counts(page)).toContainText('/ 15');
  await dialog.getByRole('button', { name: '読み込む', exact: true }).click();
  await confirmReplaceButton(page).click();
  await expect(dialog).toBeHidden();
  await expect(counts(page)).toContainText('2 / 2 ノード');
});
test('FR-IN-01: Shift_JISを判定し、手動のUTF-8設定とプレビューを切り替えられる', async ({
  page,
}) => {
  const dialog = await begin(page, 'file');
  const bytes = Buffer.from([
    0x46, 0x72, 0x6f, 0x6d, 0x2c, 0x54, 0x6f, 0x0a, 0x82, 0xa0, 0x2c, 0x82, 0xa2,
  ]);
  // 【なぜ】ファイルは選ぶとすぐ読む（T4-18 で「プレビュー」を押す手間をなくした）。
  await dialog
    .getByLabel('1表のファイル', { exact: true })
    .setInputFiles({ name: 'people.csv', mimeType: 'text/csv', buffer: bytes });
  await expect(dialog).toContainText('SHIFT_JIS');
  await openDisclosure(dialog, /^先頭 \d+ 行を表示$/);
  await expect(dialog.getByRole('table')).toContainText('あ');
  await openDisclosure(dialog, '読み込み設定');
  // 設定を変えると、ファイルを読み直す。
  await dialog.getByRole('combobox', { name: '文字コード', exact: true }).selectOption('utf-8');
  await expect(dialog).toContainText('復号できないバイトを置換文字');
  await expect(dialog.getByRole('button', { name: '列の設定へ' })).toBeDisabled();
  await dialog.getByLabel('この文字コードのプレビューを確認し、このまま進む').check();
  await expect(dialog.getByRole('button', { name: '列の設定へ' })).toBeEnabled();
});
test('FR-IN-02: Excelのシートを選んでプレビュー・読み込みができる', async ({ page }) => {
  const book = utils.book_new();
  utils.book_append_sheet(
    book,
    utils.aoa_to_sheet([
      ['From', 'To'],
      ['wrong', 'sheet'],
    ]),
    'First',
  );
  utils.book_append_sheet(
    book,
    utils.aoa_to_sheet([
      ['From', 'To'],
      ['東京', 'محمد'],
    ]),
    'Second',
  );
  const raw: unknown = write(book, { type: 'array', bookType: 'xlsx' });
  if (!(raw instanceof ArrayBuffer)) throw new Error('fixture');
  const dialog = await begin(page, 'file');
  await dialog.getByLabel('1表のファイル', { exact: true }).setInputFiles({
    name: 'people.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(raw),
  });
  await dialog.getByRole('combobox', { name: 'シート', exact: true }).selectOption('Second');
  await openDisclosure(dialog, /^先頭 \d+ 行を表示$/);
  await expect(dialog.getByRole('table')).toContainText('محمد');
  await expect(dialog.getByRole('table')).not.toContainText('wrong');
  await dialog.getByRole('button', { name: '列の設定へ' }).click();
  await dialog.getByRole('button', { name: '確認へ' }).click();
  await dialog.getByRole('button', { name: '読み込む', exact: true }).click();
  await expect(counts(page)).toContainText('2 / 2 ノード');
});
test('FR-IN-07: 欠損の記号を判読不能へ対応づけ、エラーでなく読める', async ({ page }) => {
  const dialog = await begin(page);
  await dialog.getByLabel('表データを貼り付け', { exact: true }).fill('From,To,year\nA,B,□');
  await dialog.getByRole('button', { name: 'プレビュー', exact: true }).click();
  await dialog.getByRole('button', { name: '列の設定へ' }).click();
  await openDisclosure(dialog, '欠損の記号と理由');
  await dialog.getByRole('button', { name: '欠損記号を追加' }).click();
  await dialog.getByLabel('記号', { exact: true }).fill('□');
  await dialog.getByRole('combobox', { name: '理由', exact: true }).selectOption('illegible');
  await dialog.getByLabel('1表 3 year 列の型', { exact: true }).selectOption('date');
  await dialog.getByRole('button', { name: '確認へ' }).click();
  await expect(dialog.getByRole('button', { name: '読み込む', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: '読み込む', exact: true }).click();
  await expect(loadedNotice(page)).toBeVisible();
});
test('FR-UI-01 / NFR-07: 英語のキーボード操作で開いてEscで閉じてもデータを変えない', async ({
  browser,
}) => {
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  await startApp(page);
  // 操作: メニューのボタンへフォーカスし、Enter で開いて、最初の項目（Import table data…）を Enter で選ぶ。
  const button = menuButton(page);
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Import table data…' })).toBeFocused();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Import table data', exact: true });
  await expect(dialog).toBeVisible();
  // 開くと、本文の最初の操作部（入力の方法のタブ「File」）にフォーカスが移る（T4-18）。
  await expect(dialog.getByRole('tab', { name: 'File', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(button).toBeFocused();
  await context.close();
});

test('FR-UI-03 / FR-IN-06: モーダル内で遅い読取を取り消し、後から届いた結果を捨てて再試行できる', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const original = (file: File): Promise<ArrayBuffer> => Blob.prototype.arrayBuffer.call(file);
    let released = false;
    const gate = new Promise<void>((resolve) => {
      window.addEventListener(
        'release-import-read',
        () => {
          released = true;
          resolve();
        },
        { once: true },
      );
    });
    File.prototype.arrayBuffer = async function (this: File): Promise<ArrayBuffer> {
      const bytes = await original(this);
      if (this.name === 'held.csv' && !released) await gate;
      document.documentElement.setAttribute('data-import-read-returned', 'yes');
      return bytes;
    };
  });
  const dialog = await begin(page, 'file');
  await dialog
    .getByLabel('1表のファイル', { exact: true })
    .setInputFiles({ name: 'held.csv', mimeType: 'text/csv', buffer: Buffer.from('From,To\nA,B') });
  await expect(dialog.getByText('1表を読み込み中', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '中止', exact: true }).click();
  await expect(dialog.getByText('読み込みを中止しました', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: '列の設定へ' })).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new Event('release-import-read')));
  await expect(page.locator('html')).toHaveAttribute('data-import-read-returned', 'yes');
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          resolve();
        });
      }),
  );
  await expect(dialog.getByText('先頭 1 行を表示')).toHaveCount(0);
  await dialog.getByRole('button', { name: '再試行', exact: true }).click();
  await expect(dialog.getByRole('button', { name: '列の設定へ' })).toBeEnabled();
});

test('FR-UI-01 / FR-IN-06: 英語の解析失敗を主文で知らせ、修正して読み直せる', async ({
  browser,
}) => {
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  await startApp(page);
  await openImportWizard(page, 'paste');
  const dialog = page.getByRole('dialog', { name: 'Import table data', exact: true });
  await dialog
    .getByRole('textbox', { name: 'Paste table data', exact: true })
    .fill('From,To\n"open');
  await dialog.getByRole('button', { name: 'Preview' }).click();
  await expect(
    dialog.getByRole('alert').filter({ hasText: 'Could not read the pasted table' }),
  ).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Set up columns' })).toBeDisabled();
  await dialog.getByRole('textbox', { name: 'Paste table data', exact: true }).fill('From,To\nA,B');
  await dialog.getByRole('button', { name: 'Preview' }).click();
  await expect(dialog.getByRole('button', { name: 'Set up columns' })).toBeEnabled();
  await context.close();
});

for (const formulaProtection of [false, true]) {
  test(`FR-IN-01 / FR-PJ-01: CSV保護の読戻し${formulaProtection ? 'ON' : 'OFF'}を保存した文字列に反映する`, async ({
    page,
  }) => {
    const dialog = await begin(page);
    // 【なぜ】式候補と元からあるアポストロフィを区別する。OFFで勝手に消さず、ONでも1個だけ戻す。
    await dialog
      .getByRole('textbox', { name: '表データを貼り付け', exact: true })
      .fill("From,To,note\n'=SUM(1),''original,'@note");
    await openDisclosure(dialog, '読み込み設定');
    const protection = dialog.getByRole('checkbox', {
      name: '式の保護を戻して読む',
      exact: true,
    });
    await expect(protection).not.toBeChecked();
    if (formulaProtection) await protection.check();
    await dialog.getByRole('button', { name: 'プレビュー', exact: true }).click();
    await dialog.getByRole('button', { name: '列の設定へ' }).click();
    await dialog.getByRole('button', { name: '確認へ' }).click();
    await dialog.getByRole('button', { name: '読み込む', exact: true }).click();
    await expect(dialog).toBeHidden();
    const downloading = page.waitForEvent('download');
    await saveProjectFile(page);
    const download = await downloading;
    // 【TS】アプリが書き出したJSONを、既存のE2E用保存型で調べる。
    const saved = JSON.parse(readFileSync(await download.path(), 'utf8')) as SavedProject;
    expect(saved.dataset.nodes).toEqual([
      expect.objectContaining({ label: formulaProtection ? '=SUM(1)' : "'=SUM(1)" }),
      expect.objectContaining({ label: formulaProtection ? "'original" : "''original" }),
    ]);
    expect(saved.dataset.edges).toEqual([
      expect.objectContaining({
        attrs: { note: { kind: 'value', value: formulaProtection ? '@note' : "'@note" } },
      }),
    ]);
  });
}
/**
 * 表の読み込みの変換の Worker（T4-17、設計書 D-86）のスクリプトの取得を止めておく。
 *
 * 【なぜ】変換は Web Worker で行い、小さな表ではすぐ終わる。変換中の画面を確かめるには、Worker が
 * 起動しない（スクリプトが届かない）状態を作る。以前は画面の側で同期に変換していたので、描画の待ち
 * （page.clock）で止めていたが、Worker は page.clock では止まらない。
 *
 * @param page - ページ
 * @returns 止めた取得を通す関数と、取得が始まった回数を読む関数
 */
async function holdImportWorker(page: import('@playwright/test').Page): Promise<{
  release: () => void;
  requests: () => number;
}> {
  let requests = 0;
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/importPreview.worker*', async (route) => {
    requests++;
    await released;
    await route.continue();
  });
  return { release, requests: () => requests };
}

test('FR-IN-06 / FR-UI-03: 変換待機中は列・型名・欠損を変更できず、取消は使える', async ({
  page,
}) => {
  const dialog = await begin(page);
  await dialog
    .getByRole('textbox', { name: '表データを貼り付け', exact: true })
    .fill('From,To,note\nA,B,x');
  await dialog.getByRole('button', { name: 'プレビュー', exact: true }).click();
  await dialog.getByRole('button', { name: '列の設定へ' }).click();
  await openDisclosure(dialog, '欠損の記号と理由');
  await dialog.getByRole('button', { name: '欠損記号を追加' }).click();
  // 【なぜ】Worker の起動を止め、古い設定を捕捉している時間帯の入力制限を確かめる。
  const worker = await holdImportWorker(page);
  await dialog.getByRole('button', { name: '確認へ' }).click();
  await expect(dialog.getByRole('status').filter({ hasText: '表を変換しています' })).toBeVisible();
  await expect(dialog.getByLabel('1表 3 note 用途', { exact: true })).toBeDisabled();
  await expect(dialog.getByLabel('1表 3 note 列の型', { exact: true })).toBeDisabled();
  await expect(dialog.getByLabel('記号', { exact: true })).toBeDisabled();
  // 型名入力も含め、列設定領域の全入力が継承したdisabled状態になる。
  for (const input of await dialog.locator('fieldset[disabled] input').all()) {
    await expect(input).toBeDisabled();
  }
  const cancel = dialog.getByRole('button', { name: 'キャンセル', exact: true });
  await expect(cancel).toBeEnabled();
  await cancel.click();
  await expect(dialog).toBeHidden();
  // 閉じた後に Worker が届いても、結果はウィザードに出ない。
  worker.release();
  await openImportWizard(page, 'paste');
  await expect(dialog.getByRole('button', { name: '列の設定へ' })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: '読み込む', exact: true })).toHaveCount(0);
});

test('NFR-03 / FR-IN-06: 変換中も画面が応答し、「中止」で列の設定に戻って変換し直せる（T4-17）', async ({
  page,
}) => {
  const dialog = await begin(page);
  await dialog
    .getByRole('textbox', { name: '表データを貼り付け', exact: true })
    .fill('From,To,note\nA,B,x\nB,C,y');
  await dialog.getByRole('button', { name: 'プレビュー', exact: true }).click();
  await dialog.getByRole('button', { name: '列の設定へ' }).click();
  const worker = await holdImportWorker(page);
  await dialog.getByRole('button', { name: '確認へ' }).click();
  const busy = dialog.getByRole('status').filter({ hasText: '表を変換しています' });
  await expect(busy).toBeVisible();
  // 変換中も画面の側は動く（同期の変換では、ここで画面が止まっていた）。
  expect(
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve))),
  ).toEqual(expect.any(Number));
  await dialog.getByRole('button', { name: '中止', exact: true }).click();
  await expect(busy).toHaveCount(0);
  // 列の設定の画面に戻り、設定は使える。
  await expect(dialog.getByLabel('1表 3 note 用途', { exact: true })).toBeEnabled();
  // 中止は失敗ではないので、エラーの欄には何も出さない。
  await expect(dialog.locator('.rl-callout[data-kind="error"]')).toHaveCount(0);
  worker.release();
  await dialog.getByRole('button', { name: '確認へ' }).click();
  await expect(dialog).toContainText('ノード 3 件、エッジ 2 件');
  // 中止で Worker を止めたので、次の変換で Worker を起動し直した。
  expect(worker.requests()).toBe(2);
  await dialog.getByRole('button', { name: '読み込む', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(counts(page)).toContainText('3 / 3 ノード');
});

/**
 * 列の多い 1 表（列の設定の本文がスクロールする大きさ）を作る。
 *
 * @returns CSV の文字列（From・To と 20 個の属性の列）
 */
function wideTable(): string {
  const extra = Array.from({ length: 20 }, (_, i) => `attr${String(i + 1)}`);
  return [
    ['From', 'To', ...extra].join(','),
    ['A', 'B', ...extra.map(() => 'x')].join(','),
    ['B', 'C', ...extra.map(() => 'y')].join(','),
  ].join('\n');
}

test('NFR-03 / NFR-06: 列の多い表でも、変換中の進行と「中止」がフッターで見える（PR #90 のレビュー）', async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 560 });
  const dialog = await begin(page);
  await dialog.getByRole('textbox', { name: '表データを貼り付け', exact: true }).fill(wideTable());
  await dialog.getByRole('button', { name: 'プレビュー', exact: true }).click();
  await dialog.getByRole('button', { name: '列の設定へ' }).click();
  const worker = await holdImportWorker(page);
  const check = dialog.getByRole('button', { name: '確認へ', exact: true });
  await expect(check).toBeInViewport();
  await check.click();
  // 【なぜ】toBeVisible は画面の外でも通る。見える範囲にあることを確かめる。
  await expect(
    dialog.getByRole('status').filter({ hasText: '表を変換しています' }),
  ).toBeInViewport();
  const stop = dialog.getByRole('button', { name: '中止', exact: true });
  await expect(stop).toBeInViewport();
  // 押した「確認へ」が「中止」に替わる（同じボタンなのでフォーカスが残る）。
  await expect(stop).toBeFocused();
  await stop.click();
  await expect(dialog.getByRole('button', { name: '確認へ', exact: true })).toBeInViewport();
  worker.release();
});

test('FR-UI-01 / FR-IN-06: Worker を読めなかったときは、列の設定ではなく再試行を案内する（PR #90 のレビュー）', async ({
  browser,
}) => {
  const context = await browser.newContext({
    locale: 'en-US',
    viewport: { width: 900, height: 560 },
  });
  const page = await context.newPage();
  await startApp(page);
  await openImportWizard(page, 'paste');
  const dialog = page.getByRole('dialog', { name: 'Import table data', exact: true });
  await dialog.getByRole('textbox', { name: 'Paste table data', exact: true }).fill(wideTable());
  await dialog.getByRole('button', { name: 'Preview', exact: true }).click();
  await dialog.getByRole('button', { name: 'Set up columns' }).click();
  // 最初の 1 回だけ、Worker のスクリプトの取得を失敗させる。
  let failed = false;
  await page.route('**/importPreview.worker*', async (route) => {
    if (failed) {
      await route.continue();
      return;
    }
    failed = true;
    await route.abort();
  });
  await dialog.getByRole('button', { name: 'Review', exact: true }).click();
  const alert = dialog
    .getByRole('alert')
    .filter({ hasText: 'Could not start converting the tables' });
  await expect(alert).toBeInViewport();
  await expect(alert).not.toContainText('Check the column mapping');
  await expect(alert).not.toContainText('undefined');
  await expect(alert).not.toContainText('Worker');
  // 設定を変えずにもう一度押せば読める。
  await dialog.getByRole('button', { name: 'Review', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Import', exact: true })).toBeEnabled();
  await expect(alert).toHaveCount(0);
  await context.close();
});

test('FR-UI-04 / NFR-07: ウィザードの説明はアイコンのダイアログで読み、Esc で説明だけを閉じる', async ({
  page,
}) => {
  await startApp(page);
  await openImportWizard(page, 'paste');
  const wizard = page.getByRole('dialog', { name: '表データを読み込む', exact: true });
  await wizard.getByLabel('表データを貼り付け', { exact: true }).fill('From,To\nA,B');
  await wizard.getByRole('button', { name: 'プレビュー', exact: true }).click();
  await wizard.getByRole('button', { name: '列の設定へ', exact: true }).click();
  // 期待: 説明文は画面に並べず、アイコンから開く。
  await expect(wizard.getByText('完全に一致したときだけ', { exact: false })).toHaveCount(0);
  await wizard.getByRole('button', { name: '説明: 欠損の記号と理由', exact: true }).click();
  const info = page.getByRole('dialog', { name: '欠損の記号と理由', exact: true });
  await expect(info.getByText('完全に一致したときだけ', { exact: false })).toBeVisible();
  // 操作: Esc。説明のダイアログだけが閉じ、ウィザードは開いたまま。
  await page.keyboard.press('Escape');
  await expect(info).toBeHidden();
  await expect(wizard).toBeVisible();
  await expect(
    wizard.getByRole('button', { name: '説明: 欠損の記号と理由', exact: true }),
  ).toBeFocused();
});

test('FR-IN-01: タブや表の構成を往復しても、貼り付けた下書きと読み取った表が残る（PR #87 のレビュー）', async ({
  page,
}) => {
  const dialog = await begin(page);
  // 【なぜ】役割で選ぶ。隠れた欄（別のタブや構成の下書き）は役割の木に入らないので、今の欄だけが当たる。
  const paste = dialog.getByRole('textbox', { name: '表データを貼り付け', exact: true });
  await paste.fill('From,To\nA,B');
  await dialog.getByRole('button', { name: 'プレビュー', exact: true }).click();
  const next = dialog.getByRole('button', { name: '列の設定へ', exact: true });
  await expect(next).toBeEnabled();
  // 操作: タブの上で ← →（ファイルへ移って、貼り付けへ戻る）。
  const pasteTab = dialog.getByRole('tab', { name: '貼り付け', exact: true });
  await pasteTab.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(dialog.getByRole('tab', { name: 'ファイル', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  // ファイルのタブには表が無いので、先へ進めない。
  await expect(next).toBeDisabled();
  await page.keyboard.press('ArrowRight');
  await expect(pasteTab).toHaveAttribute('aria-selected', 'true');
  // 期待: 貼った文字も、読み取った表（先へ進めること）も残る。
  await expect(paste).toHaveValue('From,To\nA,B');
  await expect(next).toBeEnabled();
  // 操作: 他のツールのタブを経て戻る。
  await page.keyboard.press('ArrowRight');
  await expect(dialog.getByRole('tab', { name: '他のツール', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.keyboard.press('ArrowLeft');
  await expect(paste).toHaveValue('From,To\nA,B');
  await expect(next).toBeEnabled();
  // 操作: 表の構成を 2 表にして、1 表へ戻す。
  await dialog.getByLabel(/^表の構成/).selectOption('pair');
  await expect(next).toBeDisabled();
  await dialog.getByLabel(/^表の構成/).selectOption('single');
  await expect(paste).toHaveValue('From,To\nA,B');
  await expect(next).toBeEnabled();
  // 期待: そのまま読み込める。
  await next.click();
  await dialog.getByRole('button', { name: '確認へ', exact: true }).click();
  await expect(dialog).toContainText('ノード 2 件、エッジ 1 件');
});

test('FR-IN-02: 上限を超える Excel は、全体を読む前に断り、再試行しても読まない（PR #87 のレビュー）', async ({
  page,
}) => {
  const dialog = await begin(page, 'file');
  // 【なぜ】本当に 50 MB を作らず、大きさだけを偽る。Blob の全体の読み取り（arrayBuffer）の回数を数える。
  await page.evaluate(() => {
    const counter = window as unknown as { relataReads: number };
    counter.relataReads = 0;
    const size = Object.getOwnPropertyDescriptor(Blob.prototype, 'size');
    Object.defineProperty(File.prototype, 'size', {
      configurable: true,
      get(this: File) {
        return this.name === 'big.xlsx' ? 52_428_801 : (size?.get?.call(this) as number);
      },
    });
    const read = Object.getOwnPropertyDescriptor(Blob.prototype, 'arrayBuffer')?.value as (
      this: Blob,
    ) => Promise<ArrayBuffer>;
    Blob.prototype.arrayBuffer = function (this: Blob) {
      counter.relataReads++;
      return read.call(this);
    };
  });
  await dialog.locator('input[type="file"]').setInputFiles({
    name: 'big.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from('PK'),
  });
  await expect(
    dialog.getByRole('alert').filter({ hasText: 'ファイルが大きすぎます（上限 50 MB）。' }),
  ).toBeVisible();
  await dialog.getByRole('button', { name: '再試行', exact: true }).click();
  await expect(
    dialog.getByRole('alert').filter({ hasText: 'ファイルが大きすぎます（上限 50 MB）。' }),
  ).toBeVisible();
  // 期待: 一度もバッファを作っていない。
  expect(
    await page.evaluate(() => (window as unknown as { relataReads: number }).relataReads),
  ).toBe(0);
  await expect(dialog.getByRole('button', { name: '列の設定へ', exact: true })).toBeDisabled();
});

test('FR-IN-01 / FR-IN-10: 他のツールのファイルを経て表へ戻っても、名前・向き・座標は表の側のまま（PR #87 のレビュー）', async ({
  page,
}) => {
  const dialog = await begin(page);
  await dialog
    .getByRole('textbox', { name: '表データを貼り付け', exact: true })
    .fill('From,To\ns2,p1\np2,s3');
  await dialog.getByRole('button', { name: 'プレビュー', exact: true }).click();
  await dialog.getByRole('button', { name: '列の設定へ', exact: true }).click();
  await dialog.getByLabel('プロジェクト名').fill('CSV-project');
  await dialog.getByLabel('グラフの向き').selectOption('directed');
  await dialog.getByRole('button', { name: '戻る', exact: true }).click();
  // 操作: 他のツールのタブで GEXF（名前・向き・座標を持つ）を選び、貼り付けへ戻る。
  await dialog.getByRole('tab', { name: '他のツール', exact: true }).click();
  await dialog.getByLabel('旧 Palladio（.json）、GEXF、GraphML のファイル').setInputFiles({
    name: 'scholars.gexf',
    mimeType: 'application/xml',
    buffer: readFileSync(
      join(import.meta.dirname, '..', 'fixtures', 'io', 'graphfile', 'scholars.gexf'),
    ),
  });
  await expect(dialog.getByTestId('graphfile-summary')).toBeVisible();
  await dialog.getByRole('tab', { name: '貼り付け', exact: true }).click();
  await dialog.getByRole('button', { name: '列の設定へ', exact: true }).click();
  // 期待: 名前と向きは、貼った表で決めた値に戻る。
  await expect(dialog.getByLabel('プロジェクト名')).toHaveValue('CSV-project');
  await expect(dialog.getByLabel('グラフの向き')).toHaveValue('directed');
  await dialog.getByRole('button', { name: '確認へ', exact: true }).click();
  await dialog.getByRole('button', { name: '読み込む', exact: true }).click();
  await expect(dialog).toBeHidden();
  const downloading = page.waitForEvent('download');
  await saveProjectFile(page);
  const download = await downloading;
  // 【なぜ】アプリが保存した JSON から、このテストが比べる項目だけを読む。
  const saved = JSON.parse(readFileSync(await download.path(), 'utf8')) as {
    dataset: { graphMode: string; meta: { title: string } };
    view: { graph?: { positions: { id: string; x: number; y: number }[] } };
  };
  expect(saved.dataset.meta.title).toBe('CSV-project');
  expect(saved.dataset.graphMode).toBe('directed');
  // 期待: GEXF の座標（s2 は (40, 120)、p1 は (0, -100) など）が、貼った表のノードに当たっていない。
  const fromFile = [
    [40, 120],
    [0, -100],
    [-180, -60],
    [160, -20],
  ];
  for (const position of saved.view.graph?.positions ?? [])
    for (const [x, y] of fromFile)
      expect(
        Math.abs(position.x - (x ?? 0)) < 0.01 &&
          Math.abs(Math.abs(position.y) - Math.abs(y ?? 0)) < 0.01,
      ).toBe(false);
});
