/**
 * スタート画面（FR-PJ-06、D-95）の E2E。ほかの spec では出さない設定にしてある（fixtures.ts）。
 */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  alerts,
  confirmReplaceButton,
  counts,
  expectCounts,
  fixturePath,
  loadedNotice,
  menuItem,
  readAutosave,
  seedAutosave,
  waitForAutosave,
} from './support';

test.use({ locale: 'ja-JP', startDialog: true });

const startDialog = (page: Page) => page.getByRole('dialog', { name: 'Relata', exact: true });
const button = (page: Page, name: string) =>
  startDialog(page).getByRole('button', { name, exact: true });
const emptyScreen = (page: Page) =>
  page.getByRole('heading', { name: 'データがまだ読み込まれていません' });

/** 「プロジェクトを開く」からファイルを選び、自動保存されるまで待つ。 */
async function openFromDialog(page: Page, file: string): Promise<void> {
  const choosing = page.waitForEvent('filechooser');
  await button(page, 'プロジェクトを開く').click();
  await (await choosing).setFiles(fixturePath(file));
  await expect(startDialog(page)).toBeHidden();
  await expect(loadedNotice(page)).toBeVisible();
}

test('FR-PJ-06: 初めて開くと、猫の絵と 3 つの操作が出て、「前回の続き」は理由つきで押せない', async ({
  page,
}) => {
  await page.goto('./');
  await expect(startDialog(page)).toBeVisible();
  await expect(button(page, '前回の続き')).toBeDisabled();
  await expect(startDialog(page)).toContainText('前回の自動保存はありません');
  await expect(button(page, '新規プロジェクト')).toBeFocused();
  await expect(button(page, 'プロジェクトを開く')).toBeEnabled();
  // 期待: 絵が実際に読めている（場所の書き誤りだと、大きさが 0 になる）。
  await expect
    .poll(() =>
      startDialog(page)
        .locator('img')
        .evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBeGreaterThan(0);

  // 操作: 新規。期待: 最初の画面へ。
  await button(page, '新規プロジェクト').click();
  await expect(startDialog(page)).toBeHidden();
  await expect(emptyScreen(page)).toBeVisible();
});

test('FR-PJ-06 / FR-PJ-02: 選ぶまで復元せず、「前回の続き」で前回の作業に戻る。新規を選んでも、保存は次に開くまで残る', async ({
  page,
}) => {
  await page.goto('./');
  await openFromDialog(page, 'maghrib.relata.json');
  await waitForAutosave(page);
  const saved = await readAutosave(page);

  // 操作: 開き直して Esc で閉じる。期待: 復元されず、前回の保存は残る。
  await page.reload();
  await expect(button(page, '前回の続き')).toBeFocused();
  await expect(startDialog(page)).toContainText('前回の自動保存は上書きされます');
  await expect(counts(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(emptyScreen(page)).toBeVisible();
  expect(await readAutosave(page)).toBe(saved);

  // 操作: もう一度開き直し、Enter で「前回の続き」。期待: 前回の作業に戻る。
  await page.reload();
  await expect(button(page, '前回の続き')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(loadedNotice(page)).toContainText('復元しました');
  await expectCounts(page, [14, 15], [17, 17]);
});

test('FR-PJ-06: 「次回から表示しない」にすると、次からはダイアログを出さずに前回の作業を復元し、「Relata について」で表示に戻せる', async ({
  page,
}) => {
  await page.goto('./');
  await startDialog(page).getByRole('checkbox', { name: '次回から表示しない' }).check();
  await openFromDialog(page, 'maghrib.relata.json');
  await waitForAutosave(page);
  await page.reload();
  await expect(loadedNotice(page)).toContainText('復元しました');
  await expect(startDialog(page)).toBeHidden();

  // 操作: 「Relata について」で表示に戻す。期待: 次に開くと、またダイアログが出る。
  await (await menuItem(page, 'Relata について')).click();
  const show = page
    .getByRole('dialog', { name: 'Relata について' })
    .getByRole('checkbox', { name: '起動時にスタート画面を表示する' });
  await expect(show).not.toBeChecked();
  await show.check();
  await page.reload();
  await expect(startDialog(page)).toBeVisible();
  await expect(
    startDialog(page).getByRole('checkbox', { name: '次回から表示しない' }),
  ).not.toBeChecked();
});

test('FR-PJ-06 / FR-IN-08: 壊れた自動保存で「前回の続き」を選ぶと、失敗を知らせて最初の画面に戻る', async ({
  page,
}) => {
  await page.goto('./');
  await expect(startDialog(page)).toBeVisible();
  await seedAutosave(page, '{"app": "Relata", ');
  await page.reload();
  await button(page, '前回の続き').click();
  await expect(alerts(page, '前回の自動保存を復元できませんでした')).toBeVisible();
  await expect(emptyScreen(page)).toBeVisible();
});

test('FR-PJ-06 / FR-PJ-02: 起動時に自動保存を読めなかったら「無い」とは示さず、後で見つかれば、選ぶまで上書きしない', async ({
  page,
}) => {
  await page.goto('./');
  await openFromDialog(page, 'maghrib.relata.json');
  await waitForAutosave(page);
  const saved = await readAutosave(page);

  // 起動時の最初の 1 回だけ、IndexedDB を開けないようにする。
  await page.addInitScript(() => {
    // 【TS】`bind` で、取り出したメソッドの `this` を元の indexedDB に固定する。
    const original = indexedDB.open.bind(indexedDB);
    let first = true;
    IDBFactory.prototype.open = (name: string, version?: number) => {
      if (first) {
        first = false;
        throw new DOMException('busy', 'UnknownError');
      }
      return original(name, version);
    };
  });
  await page.reload();
  await expect(startDialog(page)).toContainText('前回の自動保存を確認できませんでした');
  await expect(button(page, '前回の続き')).toBeDisabled();

  // 操作: 別のデータを開く。期待: 前回の保存が見つかり、選択を求める。
  await openFromDialog(page, 'other.relata.json');
  const notice = alerts(page, '前回の自動保存が残っていた');
  await expect(notice).toBeVisible();
  expect(await readAutosave(page)).toBe(saved);

  // 操作: 前回の自動保存を開く。期待: 確かめてから、前回の作業に戻る。
  await notice.getByRole('button', { name: '前回の自動保存を開く…' }).click();
  await confirmReplaceButton(page).click();
  await expectCounts(page, [14, 15], [17, 17]);
  await expect(notice).toHaveCount(0);
});

test.describe('NFR-06 / FR-UI-01: 狭い画面と英語', () => {
  test.use({ locale: 'en-US', viewport: { width: 320, height: 568 } });

  test('NFR-06 / FR-UI-01: 幅 320px の英語でも横にはみ出さず、すべての操作に届く', async ({
    page,
  }) => {
    await page.goto('./');
    const dialog = startDialog(page);
    await expect(dialog.getByRole('button', { name: 'New project' })).toBeInViewport();
    await dialog.getByRole('checkbox', { name: 'Don’t show this again' }).check();
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await dialog.getByRole('button', { name: 'Open project' }).scrollIntoViewIfNeeded();
    await expect(dialog.getByRole('button', { name: 'Open project' })).toBeInViewport();
  });
});
