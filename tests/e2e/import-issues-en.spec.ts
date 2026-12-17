import { expect, test } from './fixtures';
import { counts, importDialog, openImportWizard, startApp } from './support';

// 【なぜ】言語を English にしても、読み込みの問題の説明が日本語のまま出ていた（2026-12-17 の利用者の指摘、
//   T4-19、設計書 D-85）。ウィザードの一覧、知らせ、表の「Issues」の列のどこにも日本語が残らないことを確かめる。
test.use({ locale: 'en-US' });

/** ひらがな・カタカナ・漢字・かぎ括弧（日本語の文の名残）。 */
const JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}「」]/u;

test('FR-UI-01 / FR-IN-06: in English, import issues are described in English in the wizard, the notice and the Issues column', async ({
  page,
}) => {
  await startApp(page);
  await openImportWizard(page, 'paste');
  const dialog = importDialog(page);
  await dialog.getByLabel('Table structure', { exact: true }).selectOption('pair');
  const nodes = dialog.getByRole('group', { name: 'Node table', exact: true });
  const edges = dialog.getByRole('group', { name: 'Edge table', exact: true });
  // 列数の違う行（2 行目）と、ノード表に無い終点（absent）。
  await nodes.getByLabel('Paste table data').fill('id,label\n1,A,extra\n2,B');
  await nodes.getByRole('button', { name: 'Preview', exact: true }).click();
  await edges.getByLabel('Paste table data').fill('source,target\n1,absent');
  await edges.getByRole('button', { name: 'Preview', exact: true }).click();
  await dialog.getByRole('button', { name: 'Set up columns' }).click();
  await dialog.getByRole('button', { name: 'Review' }).click();
  for (const head of await dialog.locator('.import-issue-groups summary').all()) await head.click();
  for (const more of await dialog.locator('.import-warning-list details summary').all())
    await more.click();
  const list = dialog.locator('.import-warning-list');
  await expect(dialog).toContainText(
    'The number of columns differs from the header. The row was kept.',
  );
  await expect(dialog).toContainText('Target "absent" is not in the node table.');
  for (const text of await list.allInnerTexts()) expect(text).not.toMatch(JAPANESE);
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(counts(page)).toContainText('/ 3 nodes');
  const notice = page.getByRole('region', { name: 'Data issues' });
  await notice.getByRole('button', { name: 'Show in table' }).click();
  const table = page.locator('.table-scroll table');
  await expect(table).toContainText('A provisional node created from the target value "absent"');
  await expect(table).toContainText('The number of columns differs from the header.');
  expect(await table.innerText()).not.toMatch(JAPANESE);
});
