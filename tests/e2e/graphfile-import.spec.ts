import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, siteHost, test } from './fixtures';
import { counts, openImportWizard, startApp } from './support';

test.use({ locale: 'ja-JP' });

/**
 * 試験用の合成のファイル（`tests/fixtures/io/graphfile/`）を読む。
 * @param name - ファイル名
 * @param mimeType - ファイルの種類
 * @returns ファイルの選択に渡す値
 */
const fixture = (name: string, mimeType: string) => ({
  name,
  mimeType,
  buffer: readFileSync(join(import.meta.dirname, '..', 'fixtures', 'io', 'graphfile', name)),
});

/**
 * グラフ図のノードの中心（画面の座標）。ID の末尾（ファイルのノードの ID）で探す。
 * @param page - ページ
 * @param fileId - ファイルのノードの ID
 * @returns 中心の座標
 */
async function center(page: Page, fileId: string): Promise<{ x: number; y: number }> {
  const box = await page
    .locator(`.graph-canvas #graph-view-nodes > [data-id$=":${fileId}"]`)
    .boundingBox();
  if (box === null) throw new Error('ノードが見えません: ' + fileId);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test('FR-IN-10 / NFR-02: GEXF をウィザードで読み込み、座標を最初の配置に使う（外部通信なし）', async ({
  page,
}) => {
  const hosts = new Set<string>();
  page.on('request', (request) => {
    hosts.add(new URL(request.url()).hostname);
  });
  await startApp(page);
  await openImportWizard(page, 'external');
  const dialog = page.getByRole('dialog', { name: '表データを読み込む', exact: true });
  await dialog
    .getByLabel('旧 Palladio（.json）、GEXF、GraphML のファイル')
    .setInputFiles(fixture('scholars.gexf', 'application/xml'));
  const summary = dialog.getByTestId('graphfile-summary');
  await expect(summary).toContainText('GEXF のノード 5 件とエッジ 5 件を読み取りました');
  await expect(summary.getByLabel(/ファイルの座標をグラフ図の最初の配置に使う/u)).toBeChecked();
  await summary.getByText('読み込まないもの・読み替えたもの（2 件）').click();
  await expect(summary).toContainText('複数の期間（1 件）。最も広い 1 つの期間にまとめます');
  await expect(summary).toContainText('図の見た目（色、大きさ、形、線の太さ）');
  await page.screenshot({ path: 'test-results/graphfile-files.png' });
  await dialog.getByRole('button', { name: '列の設定へ', exact: true }).click();
  // プロジェクト名と向きは、列の設定の段階にある（T4-18）。
  await expect(dialog.getByLabel('プロジェクト名')).toHaveValue('学者の往来（合成）');
  // 有向と無向が混在するので、向きは「混在」になる。
  await expect(dialog.getByLabel('グラフの向き')).toHaveValue('mixed');
  // 型の列（type）と期間（start、end）は、前もって用途が埋まっている。
  await expect(dialog.getByLabel('ノード表 3 type 用途', { exact: true })).toHaveValue('type');
  await expect(dialog.getByLabel('ノード表 6 start 用途', { exact: true })).toHaveValue('start');
  await expect(dialog.getByLabel('エッジ表 5 weight 用途', { exact: true })).toHaveValue('weight');
  await page.screenshot({ path: 'test-results/graphfile-columns.png' });
  await dialog.getByRole('button', { name: '確認へ', exact: true }).click();
  await expect(dialog).toContainText('ノード 5 件、エッジ 5 件');
  await dialog.getByRole('button', { name: '読み込む', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(counts(page)).toContainText('5 / 5 ノード');
  await expect(counts(page)).toContainText('5 / 5 エッジ');
  // R-52: ファイルの座標（Gephi は y 上向き）が、図の配置として当たる。
  await expect(page.locator('.graph-canvas #graph-view-nodes > [data-id]')).toHaveCount(5);
  const battuta = await center(page, 's2'); // (40, 120)
  const fes = await center(page, 'p1'); // (0, -100)
  const cairo = await center(page, 'p2'); // (-180, -60)
  const lisan = await center(page, 's3'); // (160, -20)
  expect(battuta.y).toBeLessThan(fes.y);
  expect(cairo.x).toBeLessThan(lisan.x);
  await page.screenshot({ path: 'test-results/graphfile-graph.png' });
  expect([...hosts].filter((host) => host !== siteHost())).toEqual([]);
});

test('FR-IN-10: GraphML をウィザードで読み込める（既定値、yFiles のラベル、無向）', async ({
  page,
}) => {
  await startApp(page);
  await openImportWizard(page, 'external');
  const dialog = page.getByRole('dialog', { name: '表データを読み込む', exact: true });
  await dialog
    .getByLabel('旧 Palladio（.json）、GEXF、GraphML のファイル')
    .setInputFiles(fixture('scholars.graphml', 'application/xml'));
  const summary = dialog.getByTestId('graphfile-summary');
  await expect(summary).toContainText('GraphML のノード 3 件とエッジ 3 件を読み取りました');
  await summary.getByText(/読み込まないもの・読み替えたもの/u).click();
  await expect(summary).toContainText('グラフ全体の属性「note」');
  await dialog.getByRole('button', { name: '列の設定へ', exact: true }).click();
  await expect(dialog.getByLabel('プロジェクト名')).toHaveValue('scholars');
  await expect(dialog.getByLabel('グラフの向き')).toHaveValue('undirected');
  await dialog.getByRole('button', { name: '確認へ', exact: true }).click();
  await expect(dialog).toContainText('ノード 3 件、エッジ 3 件');
  await expect(dialog).toContainText('警告はありません');
  await dialog.getByRole('button', { name: '読み込む', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(counts(page)).toContainText('3 / 3 ノード');
});

test('FR-IN-10 / R-53: 壊れたファイルは、理由を示して読まない', async ({ page }) => {
  await startApp(page);
  await openImportWizard(page, 'external');
  const dialog = page.getByRole('dialog', { name: '表データを読み込む', exact: true });
  await dialog.getByLabel('旧 Palladio（.json）、GEXF、GraphML のファイル').setInputFiles({
    name: 'broken.gexf',
    mimeType: 'application/xml',
    buffer: Buffer.from('<gexf><graph><nodes>'),
  });
  const alert = dialog
    .getByRole('alert')
    .filter({ hasText: 'GEXF・GraphML のファイルとして読めませんでした。' });
  await expect(alert).toBeVisible();
  await alert.getByText('元の解析メッセージ').click();
  await expect(alert).toContainText('XML として読めませんでした');
  await expect(dialog.getByTestId('graphfile-summary')).toHaveCount(0);
});
