import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, siteHost, test } from './fixtures';
import { counts, openImportWizard, startApp } from './support';

test.use({ locale: 'ja-JP' });

/** 利用者が旧 Palladio で作ったファイル（D-28）。 */
const PALLADIO = {
  name: 'maghrib-20231106.json',
  mimeType: 'application/json',
  buffer: readFileSync(
    join(import.meta.dirname, '..', 'fixtures', 'io', 'palladio', 'maghrib-20231106.json'),
  ),
};

test('FR-IN-11 / NFR-02: 旧 Palladio のファイルを読み込みのウィザードで 2 表として読み込める（外部通信なし）', async ({
  page,
}) => {
  const hosts = new Set<string>();
  page.on('request', (request) => {
    hosts.add(new URL(request.url()).hostname);
  });
  await startApp(page);
  await openImportWizard(page, 'external');
  const dialog = page.getByRole('dialog', { name: '表データを読み込む', exact: true });
  await dialog.getByLabel('旧 Palladio（.json）、GEXF、GraphML のファイル').setInputFiles(PALLADIO);
  const summary = dialog.getByTestId('palladio-summary');
  await expect(summary).toContainText('ノード表「Persons」とエッジ表「Relations」');
  // D-75: 画面の設定は変換せず、一覧に出す。
  await summary.getByText('読み込まないもの（5 件）').click();
  await expect(summary).toContainText('画面の設定: 地図（mapView）');
  await expect(dialog.getByRole('group', { name: 'ノード表', exact: true })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/palladio-files.png' });
  await dialog.getByRole('button', { name: '列の設定へ', exact: true }).click();
  await expect(dialog).toContainText('旧 Palladio のファイルには暦の記録がありません');
  // 年はヒジュラ暦（利用者の確認）。旧 Palladio には暦が無いので、ここで選ぶ。
  await dialog.getByLabel('ノード表 4 Year 暦', { exact: true }).selectOption('hijri');
  await dialog.getByLabel('ノード表 4 Year 暦', { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/palladio-columns.png' });
  await dialog.getByRole('button', { name: '確認へ', exact: true }).click();
  await expect(dialog).toContainText('ノード 219 件、エッジ 204 件');
  await expect(dialog).toContainText('警告はありません');
  await dialog.getByRole('button', { name: '読み込む', exact: true }).click();
  await expect(dialog).toBeHidden();
  // 人物 219 人をすべて読む（関係の無い 70 人は、既定の「孤立したノードを隠す」で図からは隠れる）。
  await expect(counts(page)).toContainText('/ 219 ノード');
  await expect(counts(page)).toContainText('204 / 204 エッジ');
  // 旧 Palladio のファイルに URL の表や地図のタイルの指定があっても、外へは取りに行かない。
  expect([...hosts].filter((host) => host !== siteHost())).toEqual([]);
});

test('FR-IN-11: 「開く」で旧 Palladio のファイルを選ぶと、ウィザードへ案内する', async ({
  page,
}) => {
  await startApp(page);
  await page.getByTestId('project-file-input').setInputFiles(PALLADIO);
  const status = page
    .getByRole('status')
    .filter({ hasText: '旧 Palladio のプロジェクトファイルです' });
  await expect(status).toBeVisible();
  await page.screenshot({ path: 'test-results/palladio-open-notice.png' });
  await status.getByRole('button', { name: 'ウィザードで読み込む' }).click();
  const dialog = page.getByRole('dialog', { name: '表データを読み込む', exact: true });
  await expect(dialog.getByTestId('palladio-summary')).toContainText('エッジ表「Relations」');
  await dialog.getByRole('button', { name: '列の設定へ', exact: true }).click();
  await expect(dialog.getByLabel('プロジェクト名')).toHaveValue('maghrib-20231106');
});
