import { expect, test } from './fixtures';
import { counts, openImportWizard, startApp } from './support';

test.use({ locale: 'ja-JP' });

/**
 * 1 表を貼り付けて、日付の列（3 列目）の暦を選び、変換の結果を確かめる画面まで進める。
 *
 * @param page - ページ
 * @param dates - 2 行分の日付
 * @param calendar - 3 列目に選ぶ暦の値
 * @returns 読み込みのダイアログ
 */
async function convertWith(
  page: import('@playwright/test').Page,
  dates: readonly [string, string],
  calendar: string,
) {
  await startApp(page);
  await openImportWizard(page);
  const dialog = page.getByRole('dialog', { name: '表データの読み込み', exact: true });
  await dialog
    .getByLabel('表の貼り付け', { exact: true })
    .fill(`From,To,date\nA,B,${dates[0]}\nA,C,${dates[1]}`);
  await dialog.getByRole('button', { name: '表を解析してプレビュー', exact: true }).click();
  await dialog.getByRole('button', { name: '列の対応へ', exact: true }).click();
  await dialog.getByLabel('1表 3 date 用途', { exact: true }).selectOption('edgeAttr');
  await dialog.getByLabel('1表 3 date 列の型', { exact: true }).selectOption('date');
  await dialog.getByLabel('1表 3 date 暦', { exact: true }).selectOption(calendar);
  await dialog.getByRole('button', { name: '変換して結果を確認', exact: true }).click();
  await expect(
    dialog.getByRole('button', { name: 'このデータを読み込む', exact: true }),
  ).toBeVisible();
  return dialog;
}

test('FR-TM-07: 暦に「ユリウス暦」を選ぶと、グレゴリオ暦に無い 1700 年 2 月 29 日も読める', async ({
  page,
}) => {
  const dialog = await convertWith(page, ['1700-02-29', '1582-10-04'], 'julian');
  await expect(dialog).toContainText('ノード 3 件、エッジ 2 件を読み込めます。');
  await expect(dialog).not.toContainText('日付を解析できません');
  await dialog.getByRole('button', { name: 'このデータを読み込む', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(counts(page)).toContainText('3 / 3 ノード');
});

test('FR-TM-07: 暦が西暦のままなら、1700 年 2 月 29 日は解析できない日付の警告になる', async ({
  page,
}) => {
  const dialog = await convertWith(page, ['1700-02-29', '1582-10-04'], 'gregorian');
  await expect(dialog).toContainText('日付を解析できません');
  await expect(dialog).toContainText('西暦の 1700 年 2 月に 29 日はありません');
});

test('FR-TM-08: 暦に「太陽ヒジュラ暦」を選ぶと、2 月 31 日（オルディーベヘシュト月）も読める', async ({
  page,
}) => {
  const dialog = await convertWith(page, ['1403-02-31', '1304-01-01'], 'solar-hijri');
  await expect(dialog).toContainText('ノード 3 件、エッジ 2 件を読み込めます。');
  await expect(dialog).not.toContainText('日付を解析できません');
});

test('FR-TM-08: 西暦の列でも、SH の印や月名の付いた日付は太陽ヒジュラ暦で読む', async ({
  page,
}) => {
  const dialog = await convertWith(page, ['1403-02-31 SH', '1 Farvardin 1304'], 'gregorian');
  await expect(dialog).toContainText('ノード 3 件、エッジ 2 件を読み込めます。');
  await expect(dialog).not.toContainText('日付を解析できません');
});

test('FR-TM-08: 暦に「ルーミー暦」を選ぶと、改暦の前日（1332 年シュバト月 15 日）と月名の日付を読める', async ({
  page,
}) => {
  const dialog = await convertWith(page, ['15 Şubat 1332', '1333-03-01'], 'rumi');
  await expect(dialog).toContainText('ノード 3 件、エッジ 2 件を読み込めます。');
  await expect(dialog).not.toContainText('日付を解析できません');
});

test('FR-TM-08: ルーミー暦の列で、改暦で無くなった 1333 年 1 月は理由を示して警告する', async ({
  page,
}) => {
  const dialog = await convertWith(page, ['1333-01-15', '1332-02-15'], 'rumi');
  await expect(dialog).toContainText('日付を解析できません');
  await expect(dialog).toContainText('ルーミー暦の 1333 年に 1 月はありません');
});

test('FR-TM-07 / FR-TM-08: 暦の ⓘ に、ユリウス暦、太陽ヒジュラ暦、ルーミー暦の説明がある', async ({
  page,
}) => {
  await startApp(page);
  await openImportWizard(page);
  const dialog = page.getByRole('dialog', { name: '表データの読み込み', exact: true });
  await dialog.getByLabel('表の貼り付け', { exact: true }).fill('From,To,date\nA,B,1700');
  await dialog.getByRole('button', { name: '表を解析してプレビュー', exact: true }).click();
  await dialog.getByRole('button', { name: '列の対応へ', exact: true }).click();
  const select = dialog.getByLabel('1表 3 date 暦', { exact: true });
  await expect(select.locator('option')).toHaveText([
    '西暦',
    'ヒジュラ暦',
    'ユリウス暦',
    '太陽ヒジュラ暦',
    'ルーミー暦',
  ]);
  await dialog.getByRole('button', { name: '説明: 暦', exact: true }).click();
  const info = page.getByRole('dialog', { name: '暦', exact: true });
  await expect(info).toContainText('O.S.');
  await expect(info).toContainText('Borkowski');
  await expect(info).toContainText('1332 年シュバト月 15 日の翌日を 1333 年マルト月 1 日');
});
