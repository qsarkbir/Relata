import { expect, test } from './fixtures';
import { readFile } from 'node:fs/promises';
import {
  startApp,
  chooseExport,
  exportRunButton,
  openProject,
  openMetricsTab,
  exportMenuItem,
  closeMenu,
} from './support';
test.use({ locale: 'ja-JP' });

test('FR-OUT-02 / FR-MT-04: 上部の「書き出し」から、ノード・エッジ・指標を別々のUTF8 CSVとして保存できる', async ({
  page,
}) => {
  await startApp(page);
  await expect(await exportMenuItem(page)).toBeDisabled();
  await closeMenu(page);
  await openProject(page, 'maghrib.relata.json');
  // 【なぜ】指標の計算が終わってから開くと、指標の CSV も保存できる。
  await openMetricsTab(page);
  await expect(page.getByTestId('metric-global-nodeCount')).toBeVisible();
  const dialog = await chooseExport(page, { target: 'table', csv: 'metrics' });
  await expect(exportRunButton(dialog)).toBeEnabled();
  await expect(dialog.getByLabel('UTF-8 BOMを付ける')).toBeChecked();
  await expect(dialog.getByLabel('式として解釈されうる文字列を保護する')).toBeChecked();
  for (const [kind, filename, first] of [
    ['nodes', 'nodes.csv', 'id,type,label,'],
    ['edges', 'edges.csv', 'id,source,target,'],
    ['metrics', 'metrics.csv', 'id,label,'],
    ['global', 'global-metrics.csv', 'metric,value,status,'],
  ] as const) {
    await dialog.getByRole('combobox', { name: '内容', exact: true }).selectOption(kind);
    const download = page.waitForEvent('download');
    await exportRunButton(dialog).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(filename);
    const path = await file.path();

    const bytes = await readFile(path);
    expect([...bytes.subarray(0, 3)]).toEqual([239, 187, 191]);
    expect(bytes.toString('utf8').slice(1)).toContain(first);
  }
  await dialog.getByLabel('UTF-8 BOMを付ける').uncheck();
  await dialog.getByRole('combobox', { name: '内容', exact: true }).selectOption('nodes');
  const downloaded = page.waitForEvent('download');
  await exportRunButton(dialog).click();
  const path = await (await downloaded).path();

  expect((await readFile(path)).subarray(0, 3).toString()).toBe('id,');
  await dialog
    .locator('.rl-dialog-foot')
    .getByRole('button', { name: '閉じる', exact: true })
    .click();
  await expect(dialog).toBeHidden();
});

test('FR-MT-04: 新しい計算中や取消後は古い指標CSVを保存させない', async ({ page }) => {
  await startApp(page);
  await openProject(page, 'maghrib.relata.json');
  await openMetricsTab(page);
  await expect(page.getByTestId('metric-global-nodeCount')).toBeVisible();
  await page.route('**/assets/metrics.worker-*.js', (route) => route.abort());
  await page.getByRole('button', { name: '指標を再計算', exact: true }).click();
  const dialog = await chooseExport(page, { target: 'table', csv: 'metrics' });
  await expect(exportRunButton(dialog)).toBeDisabled();
  await dialog.getByRole('combobox', { name: '内容', exact: true }).selectOption('nodes');
  await expect(exportRunButton(dialog)).toBeEnabled();
  await dialog.getByRole('combobox', { name: '内容', exact: true }).selectOption('metrics');
  await expect(
    dialog.getByText('指標の計算が終わると保存できます', { exact: false }),
  ).toBeVisible();
});

test('FR-UI-04: 指標の計算上の注意は、〇に！のアイコンから開くダイアログで詳しく読める', async ({
  page,
}) => {
  await startApp(page);
  await openProject(page, 'maghrib.relata.json');
  await openMetricsTab(page);
  // 要旨だけの行は出さない（どの指標のことか分からないため。2026-12-06 の利用者の決定）。
  // 注意があることはアイコンの件数で示し、全文と影響する指標はアイコンから開くダイアログで読む。
  await expect(page.getByRole('list', { name: '指標の計算上の注意' })).toHaveCount(0);
  const open = page.getByRole('button', { name: /^説明: 指標の意味と計算上の注意（注意/u });
  await expect(open).toBeVisible();
  await open.click();
  const dialog = page.getByRole('dialog', { name: '指標の意味と計算上の注意', exact: true });
  await expect(dialog.getByRole('heading', { name: /向きを無視して計算しました/u })).toBeVisible();
  await expect(dialog.getByText('弱連結成分', { exact: false }).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});
