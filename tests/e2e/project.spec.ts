/**
 * プロジェクトの保存・読み込み・自動保存（T1-21）の E2E。
 *
 * 見本は tests/fixtures/e2e/（make-fixtures.ts で作る）。maghrib.relata.json はノード 15、エッジ 17、フィルタなし
 * （最初の件数は「ノード 14 / 15、エッジ 17 / 17」。孤立ノードは既定で除く）。
 * maghrib-filtered.relata.json は、地名と年のフィルタ、片端の規則、孤立ノードを表示する設定つき
 * （件数は「ノード 7 / 15、エッジ 6 / 17」）。
 */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { readFileSync } from 'node:fs';
import {
  openDisclosure,
  alerts,
  appliedRegion,
  confirmDialog,
  counts,
  expectCounts,
  facetValue,
  fixturePath,
  loadedNotice,
  openMainView,
  openAttr,
  openProject,
  readAutosave,
  seedAutosave,
  startApp,
  startAppWithPausedClock,
  advanceClockUntilLoaded,
  waitForAutosave,
  type SavedProject,
  saveProjectFile,
  saveDialog,
  saveMenuItem,
  exportMenuItem,
  closeMenu,
  menuButton,
  menuItem,
  nodeTypeCheckbox,
} from './support';

test.use({ locale: 'ja-JP' });

const bad = (name: string) => ({
  name,
  mimeType: 'application/json',
  buffer: readFileSync(fixturePath(name)),
});

test.describe('UC-6 / FR-PJ-01: 保存と読み込みの往復', () => {
  test('UC-6 / FR-PJ-01: 保存したファイルを、新しいブラウザで開くと、件数・フィルタ・規則・孤立ノードの設定が同じ', async ({
    page,
    browser,
    baseURL,
  }) => {
    await startApp(page);
    await openProject(page, 'maghrib-filtered.relata.json');
    // 操作: フィルタを 1 つ足す（ノード型「タイプ 1」）。
    await (await nodeTypeCheckbox(page, 'タイプ 1')).check();
    await expect(appliedRegion(page).getByRole('listitem')).toHaveCount(3);
    const savedCounts = await counts(page).textContent();
    const appliedItems = appliedRegion(page).getByRole('listitem');
    const savedApplied: string[] = [];
    // 【なぜ】Firefoxの検証環境ではallTextContentsの一括取得がページを終了させる。
    // 各行の同じtextContentは個別取得できるため、順に読み、復元後は配列全体を比較する。
    for (let i = 0; i < (await appliedItems.count()); i++) {
      savedApplied.push(await appliedItems.nth(i).evaluate((element) => element.textContent));
    }

    // 操作: 保存を押してダウンロードする。
    const downloading = page.waitForEvent('download');
    await saveProjectFile(page);
    const download = await downloading;
    // 期待: ファイル名は題名（ASCII の英数字と空白）と日付、拡張子 .relata.json。
    expect(download.suggestedFilename()).toMatch(
      /^Maghrib sample-\d{4}-\d{2}-\d{2}\.relata\.json$/,
    );
    const path = await download.path();
    const text = readFileSync(path, 'utf8');
    const file = JSON.parse(text) as SavedProject; // 理由: アプリが書いた JSON
    expect(file.app).toBe('Relata');
    expect(file.view.filter.filters).toHaveLength(3);
    expect(file.view.filter.edgeRule).toBe('either-end');
    expect(file.view.filter.showIsolated).toBe(true);
    // 期待: データと読み込みの設定（暦、欠損の記号）も入っている。
    expect(file.dataset.nodes).toHaveLength(15);
    expect(JSON.stringify(file.importSettings)).toContain('hijri');

    // 操作: 別の（空の）ブラウザ文脈で、そのファイルを開く。自動保存の影響を受けないための分離。
    const context = await browser.newContext({ baseURL: baseURL ?? '', locale: 'ja-JP' });
    try {
      const page2 = await context.newPage();
      await startApp(page2);
      await openProject(page2, {
        name: download.suggestedFilename(),
        mimeType: 'application/json',
        buffer: Buffer.from(text, 'utf8'),
      });
      // 期待: 件数、適用中のフィルタ、規則、孤立ノードの設定が保存時と同じ。
      await expect(counts(page2)).toHaveText(savedCounts ?? '');
      await expect(appliedRegion(page2).getByRole('listitem')).toHaveText(savedApplied);
      await expect(page2.getByRole('radio', { name: 'どちらかの端が通過したとき' })).toBeChecked();
      await expect(page2.getByRole('checkbox', { name: /孤立ノード/ })).toBeChecked();
    } finally {
      await context.close();
    }
  });

  test('FR-PJ-01: 別のデータを開いた後でも、ファイルのフィルタ、規則、孤立ノードの設定が適用される', async ({
    page,
  }) => {
    await startApp(page);
    // 前提: 先に別のデータ（ノード 2、エッジ 1。フィルタなし）を開く。
    await openProject(page, 'other.relata.json');
    await expectCounts(page, [2, 2], [1, 1]);
    // 操作: フィルタつきのファイルを開く（置き換えの確認に「開く」で答える）。
    await openProject(page, 'maghrib-filtered.relata.json');
    // 期待: 前のデータの状態ではなく、ファイルのフィルタが効く。
    await expectCounts(page, [7, 15], [6, 17]);
    await expect(appliedRegion(page).getByRole('listitem')).toHaveCount(2);
    await expect(appliedRegion(page)).toContainText('年: 900〜970');
    await expect(page.getByRole('radio', { name: 'どちらかの端が通過したとき' })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: /孤立ノード/ })).toBeChecked();
  });
});

test.describe('FR-IN-08: 警告と失敗', () => {
  test('FR-IN-08: 警告のあるファイルは読み込め、警告は左下に畳んで出る。開くと一覧があり、1 回押すと消える（D-87）', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(page, 'warnings.relata.json');
    // 期待: 上端の中央の知らせには警告を出さない。左下の札は畳んである。
    await expect(loadedNotice(page)).not.toContainText('futureFeature');
    const report = page.getByRole('region', { name: '読み込みの問題', exact: true });
    await expect(report.getByRole('listitem')).toHaveCount(0);
    // 一覧は、開くまで描かない。札は見えているビューの 1 つだけ。
    await expect(page.locator('.project-warnings')).toHaveCount(0);
    await expect(page.locator('.data-issue-notice')).toHaveCount(1);
    await report.getByRole('button', { name: '読み込みの問題 4 件' }).click();
    // 期待: 警告 4 件（未知の項目 2、存在しない属性、データにない値）が項目ごとに並ぶ。
    await expect(report.getByRole('listitem')).toHaveCount(4);
    await expect(report).toContainText('futureFeature');
    await expect(report).toContainText('view.layoutHint');
    await expect(report).toContainText('unknown-attr');
    await expect(report).toContainText('unknown-category');
    // 期待: 問題のあるフィルタは、適用中の一覧にも「確認が必要な点」として添えられる。
    await expect(appliedRegion(page)).toContainText('この属性はデータにありません。');
    // 操作: 同じファイルを読み直すと、畳んだ状態から始まる。
    await openProject(page, 'warnings.relata.json');
    await expect(report.getByRole('button', { name: '読み込みの問題 4 件' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await expect(page.locator('.project-warnings')).toHaveCount(0);
    // 操作: × を 1 回押すと消える。ビューを替えても戻らない。
    await report.getByRole('button', { name: '読み込みの問題の知らせを消す' }).click();
    await expect(report).toHaveCount(0);
    await openMainView(page, 'データ');
    await expect(report).toHaveCount(0);
  });

  test('FR-IN-08 / D-87: 地図が利用者のタイルの許可待ちでも、許した後も、見える札が 1 つある', async ({
    page,
  }) => {
    await page.route('https://tiles.example.org/**', (route) => route.abort());
    const file = JSON.parse(readFileSync(fixturePath('warnings.relata.json'), 'utf8')) as Record<
      string,
      unknown
    >; // 理由: 自分たちの試験用のファイル。最上位の項目だけを差し替える
    const view = (file.view ?? {}) as Record<string, unknown>;
    await startApp(page);
    await openProject(page, {
      name: 'held.relata.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({
          ...file,
          formatVersion: 4,
          view: {
            ...view,
            workspace: { mainView: 'map' },
            map: {
              background: 'custom',
              customTiles: {
                url: 'https://tiles.example.org/{z}/{x}/{y}.png',
                attribution: 'test',
              },
            },
          },
        }),
      ),
    });
    const gate = page.getByTestId('map-gate');
    await expect(gate).toBeVisible();
    const chip = page.locator('.data-issue-notice');
    await expect(chip).toHaveCount(1);
    await expect(chip).toBeVisible();
    await gate.getByRole('button', { name: '地図を表示する' }).click();
    await expect(page.locator('.map-view')).toBeVisible();
    await expect(chip).toHaveCount(1);
    await expect(chip).toBeVisible();
  });

  const failures = [
    { file: 'not-json.txt', mime: 'text/plain', message: 'JSON として読めません' },
    {
      file: 'wrong-app.relata.json',
      mime: 'application/json',
      message: 'Relata のプロジェクトファイルではありません',
    },
    { file: 'newer-version.relata.json', mime: 'application/json', message: '新しい版（999）' },
    { file: 'broken-dataset.relata.json', mime: 'application/json', message: 'dataset.nodes' },
  ] as const;

  for (const { file, mime, message } of failures) {
    test(`FR-IN-08: ${file} は失敗として role=alert に理由が出て、今のデータとフィルタが残る`, async ({
      page,
    }) => {
      await startApp(page);
      await openProject(page, 'maghrib.relata.json');
      const box = await openAttr(page, '地名');
      await facetValue(box, 'مكناس').check();
      await expectCounts(page, [2, 15], [1, 17]);

      await openProject(
        page,
        { name: file, mimeType: mime, buffer: readFileSync(fixturePath(file)) },
        alerts(page, message),
      );
      // 期待: 失敗の見出しと理由が alert に出る。
      await expect(alerts(page, 'プロジェクトを開けませんでした')).toBeVisible();
      // 期待: 今の作業はそのまま（件数もフィルタも）。
      await expectCounts(page, [2, 15], [1, 17]);
      await expect(appliedRegion(page)).toContainText('地名: مكناس');
    });
  }

  test('FR-IN-08: データがあるときは、置き換えの確認が出る。「キャンセル」が既定で、Esc でもやめられる', async ({
    page,
  }) => {
    await startApp(page);
    // データが無いときは確認が出ない。
    await page.getByTestId('project-file-input').setInputFiles(fixturePath('maghrib.relata.json'));
    await expect(loadedNotice(page)).toBeVisible();
    await expect(confirmDialog(page)).toBeHidden();

    // 操作: データがある状態で別のファイルを選ぶ。
    await page.getByTestId('project-file-input').setInputFiles(fixturePath('other.relata.json'));
    const dialog = confirmDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'キャンセル' })).toBeFocused();
    // 操作: Esc でやめる。
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    // 期待: 今のデータのまま。
    await expectCounts(page, [14, 15], [17, 17]);

    // 操作: もう一度選び、「キャンセル」を押す。
    await page.getByTestId('project-file-input').setInputFiles(fixturePath('other.relata.json'));
    await dialog.getByRole('button', { name: 'キャンセル' }).click();
    await expect(dialog).toBeHidden();
    await expectCounts(page, [14, 15], [17, 17]);
  });
});

test.describe('FR-UI-03: 進行表示', () => {
  test.beforeEach(async ({ page }) => {
    // 【なぜ】ファイルの読み取り（Blob.text）を、テストが合図するまで止める。短いファイルでは進行表示が一瞬で
    //   消えてしまうので、実時間に頼らず「読み込み中」の状態を作る。
    await page.addInitScript(() => {
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      Object.defineProperty(window, '__releaseRead', { value: release });
      // 【TS】メソッドを取り出すと `this` が外れる、という lint を避けるため、プロパティの型で受ける。
      const proto: { text: () => Promise<string> } = Blob.prototype;
      const original = proto.text;
      Blob.prototype.text = async function text(this: Blob) {
        await gate;
        return original.call(this);
      };
    });
  });

  test('FR-UI-03: 読み込み中は進行表示と「中止」が出て、終わると消える', async ({ page }) => {
    await startApp(page);
    await page.getByTestId('project-file-input').setInputFiles(fixturePath('maghrib.relata.json'));
    const panel = page.getByRole('region', { name: '進行中の処理' });
    await expect(
      panel.getByRole('progressbar', { name: 'プロジェクトを読み込み中' }),
    ).toBeVisible();
    await expect(panel.getByRole('button', { name: /中止/ })).toBeVisible();
    await page.evaluate(() => {
      (window as unknown as { __releaseRead: () => void }).__releaseRead(); // 理由: init script が足した合図
    });
    await expect(loadedNotice(page)).toBeVisible();
    await expect(panel).toBeHidden();
  });

  test('FR-UI-03: 中止すると、読み取りが終わっても読み込まれない', async ({ page }) => {
    await startApp(page);
    await page.getByTestId('project-file-input').setInputFiles(fixturePath('maghrib.relata.json'));
    const panel = page.getByRole('region', { name: '進行中の処理' });
    await panel.getByRole('button', { name: /中止/ }).click();
    await expect(panel).toBeHidden();
    await page.evaluate(() => {
      (window as unknown as { __releaseRead: () => void }).__releaseRead();
    });
    // 期待: データは入らず、空の表示のまま（「書き出し…」は押せない）。
    await expect(await exportMenuItem(page)).toBeDisabled();
    await closeMenu(page);
    await expect(
      page.getByRole('heading', { name: 'データがまだ読み込まれていません' }),
    ).toBeVisible();
  });
});

test.describe('FR-PJ-02: 自動保存', () => {
  test('FR-PJ-02: 変更から 1 秒たつまで保存せず、1 秒後に保存する（時計を止めて確かめる）', async ({
    page,
  }) => {
    await startAppWithPausedClock(page);
    await page.getByTestId('project-file-input').setInputFiles(fixturePath('maghrib.relata.json'));
    // 読み込みの内部の待ち（描画の合間）を、読み込みが終わるまで少しずつ進める。
    await advanceClockUntilLoaded(page);
    // 【なぜ】初回のWorker結果も保存対象。配置完了まで待ってから保存の基準を作る。
    await expect(page.locator('.graph-view .view-status[role="status"]')).toContainText(
      'ノードを表示',
    );
    await expect(page.locator('.task-panel')).toBeHidden();
    await page.clock.runFor(1100);
    await waitForAutosave(page);
    const initial = await readAutosave(page);
    // 配置済みノードの絞り込みなら座標更新は起きない。この明示操作から1秒を測る。
    await (await nodeTypeCheckbox(page, 'タイプ 1')).check();
    await page.clock.runFor(900);
    expect(await readAutosave(page)).toBe(initial);
    await page.clock.runFor(200);
    const saved = await waitForAutosave(page, (value) => value.view.filter.filters.length === 1);
    expect(saved.dataset.nodes).toHaveLength(15);
  });

  test('UC-6 / FR-PJ-02: 変更から 1 秒後の再読み込みで、データとフィルタが復元される', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(page, 'maghrib-filtered.relata.json');
    await (await nodeTypeCheckbox(page, 'タイプ 1')).check();
    // 待ち: 最新の状態（フィルタ 3 つ）が保存先に入るまで（保存の完了を知らせる画面が無いので、IndexedDB を調べる）。
    await waitForAutosave(page, (s) => s.view.filter.filters.length === 3);
    const before = await counts(page).textContent();

    await page.reload();
    // 期待: 復元の知らせと、同じ件数、同じ適用中のフィルタ、規則、孤立ノードの設定。
    await expect(
      page
        .getByRole('status')
        .filter({ hasText: '前回の自動保存' })
        .filter({ hasText: '復元しました' }),
    ).toBeVisible();
    await expect(counts(page)).toHaveText(before ?? '');
    await expect(appliedRegion(page).getByRole('listitem')).toHaveCount(3);
    await expect(page.getByRole('radio', { name: 'どちらかの端が通過したとき' })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: /孤立ノード/ })).toBeChecked();
  });

  const broken = [
    { label: 'JSON でない文字列', value: '{"app": "Relata", ' },
    { label: 'Relata でない JSON', value: '{"app": "other"}' },
  ] as const;
  for (const { label, value } of broken) {
    test(`FR-PJ-02: 壊れた自動保存（${label}）でも、失敗が知らされ、アプリは動く`, async ({
      page,
    }) => {
      await startApp(page);
      await seedAutosave(page, value);
      await page.reload();
      // 期待: 復元の失敗が alert に出る。
      await expect(alerts(page, '前回の自動保存を復元できませんでした')).toBeVisible();
      // 期待: アプリは動く。ファイルを開いてフィルタを操作できる。
      await openProject(page, 'maghrib.relata.json');
      const box = await openAttr(page, '地名');
      await facetValue(box, 'مكناس').check();
      await expectCounts(page, [2, 15], [1, 17]);
    });
  }

  test('FR-PJ-02: 「自動保存を削除」で保存先が空になり、再読み込みしても復元されない', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(page, 'maghrib.relata.json');
    await waitForAutosave(page);
    // 操作: 「プロジェクトを保存」のダイアログの「このブラウザの自動保存」を開き、「自動保存を削除…」を押して確かめる。
    await (await saveMenuItem(page)).click();
    await openDisclosure(saveDialog(page), 'このブラウザの自動保存');
    await saveDialog(page).getByRole('button', { name: '自動保存を削除…' }).click();
    const confirm = page.getByRole('dialog', { name: '自動保存を削除しますか？' });
    await expect(confirm.getByRole('button', { name: 'キャンセル' })).toBeFocused();
    await confirm.getByRole('button', { name: '削除する', exact: true }).click();
    await expect(confirm).toBeHidden();
    await expect(
      page.getByRole('status').filter({ hasText: '保存してある分を消しました' }),
    ).toBeVisible();
    await expect.poll(() => readAutosave(page)).toBeNull();

    await page.reload();
    // 期待: 空の状態で始まる（復元の知らせも、データも無い）。
    await expect(
      page.getByRole('heading', { name: 'データがまだ読み込まれていません' }),
    ).toBeVisible();
    await expect(await exportMenuItem(page)).toBeDisabled();
    await closeMenu(page);
    await expect(loadedNotice(page)).toHaveCount(0);
    expect(await readAutosave(page)).toBeNull();
  });

  test('FR-PJ-05: 「新しいプロジェクト」で最初の画面に戻り、再読み込みしても前のデータは戻らない', async ({
    page,
  }) => {
    const empty = page.getByRole('heading', { name: 'データがまだ読み込まれていません' });
    const confirm = page.getByRole('dialog', { name: '新しいプロジェクトを始めますか？' });
    await startApp(page);
    // 期待: 最初の画面では、閉じるものが無いので押せない。
    await expect(await menuItem(page, '新しいプロジェクト…')).toBeDisabled();
    await closeMenu(page);
    await openProject(page, 'maghrib-filtered.relata.json');
    await openMainView(page, '地図');
    await waitForAutosave(page);

    // 操作 1: 確認でやめる。期待: データはそのまま。
    await (await menuItem(page, '新しいプロジェクト…')).click();
    await expect(confirm.getByRole('button', { name: 'キャンセル' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(confirm).toBeHidden();
    await expect(counts(page)).toBeVisible();

    // 操作 2: 閉じて始める。期待: 最初の画面。前の知らせは残らず、自動保存も消える。
    await (await menuItem(page, '新しいプロジェクト…')).click();
    await confirm.getByRole('button', { name: '閉じて始める' }).click();
    await expect(empty).toBeVisible();
    await expect(menuButton(page)).toBeFocused();
    await expect(loadedNotice(page)).toHaveCount(0);
    await expect.poll(() => readAutosave(page)).toBeNull();
    await page.reload();
    await expect(empty).toBeVisible();

    // 期待: 次に開くプロジェクトに、前のフィルタとビューが残らない（確認も出ない）。
    await openProject(page, 'maghrib.relata.json');
    await expectCounts(page, [14, 15], [17, 17]);
    await expect(page.getByRole('img', { name: 'ネットワーク図' })).toBeVisible();
  });

  test('FR-PJ-05 / FR-PJ-02: 別のタブが開いている間は、「新しいプロジェクト」でも自動保存を消さない', async ({
    page,
    context,
  }) => {
    const startNew = async (tab: Page): Promise<void> => {
      await (await menuItem(tab, '新しいプロジェクト…')).click();
      await tab.getByRole('button', { name: '閉じて始める' }).click();
      await expect(
        tab.getByRole('heading', { name: 'データがまだ読み込まれていません' }),
      ).toBeVisible();
    };
    const kept = (tab: Page) => tab.getByRole('status').filter({ hasText: '自動保存は残しました' });
    // タブ A で開いて自動保存し、タブ B がそれを復元する。
    await startApp(page);
    await openProject(page, 'maghrib.relata.json');
    await waitForAutosave(page);
    const other = await context.newPage();
    await startApp(other);
    await expectCounts(other, [14, 15], [17, 17]);

    // 操作: B で閉じる。期待: A を再読み込みしても、作業が戻る。
    await startNew(other);
    await expect(kept(other)).toBeVisible();
    // 操作: B で次のデータを開く。期待: A の保存を上書きせず、自動保存を見合わせていることを知らせる。
    const saved = await readAutosave(page);
    await openProject(other, 'maghrib-filtered.relata.json');
    await expect(alerts(other, 'まだ自動保存していません')).toBeVisible();
    expect(await readAutosave(page)).toBe(saved);
    await page.reload();
    await expectCounts(page, [14, 15], [17, 17]);

    // 操作: B を閉じてから、A で閉じる。期待: タブが 1 つなので消える。
    await other.close();
    await startNew(page);
    await expect.poll(() => readAutosave(page)).toBeNull();
    await expect(kept(page)).toHaveCount(0);
  });

  test('NFR-07: 狭い画面で、お知らせが無いときも、読み上げの入れ物が残る（余白は取らない）', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await startApp(page);
    const notices = page.locator('.shell-notices');
    await expect(notices.getByRole('alert')).toHaveCount(1);
    await expect(notices.getByRole('status')).not.toHaveCount(0);
    expect(await notices.evaluate((el) => el.getBoundingClientRect().height)).toBe(0);
  });

  const unavailable = [
    {
      label: 'indexedDB が無い',
      script: () => Object.defineProperty(window, 'indexedDB', { value: undefined }),
    },
    {
      label: 'open() が例外を投げる（プライベートブラウズ）',
      script: () =>
        Object.defineProperty(window, 'indexedDB', {
          value: {
            open() {
              throw new DOMException('denied', 'SecurityError');
            },
          },
        }),
    },
  ] as const;
  for (const { label, script } of unavailable) {
    test(`FR-PJ-02: 自動保存が使えない環境（${label}）では、知らせが一度だけ出て、作業は続けられる`, async ({
      page,
    }) => {
      await page.addInitScript(script);
      await startAppWithPausedClock(page);
      // 期待: 起動時の復元で使えないと分かり、alert で一度知らされる。
      const notice = alerts(page, '自動保存を使えません');
      await expect(notice).toBeVisible();
      await notice.getByRole('button', { name: '閉じる' }).click();
      await expect(notice).toHaveCount(0);

      // 操作: ファイルを開いてフィルタを変える。保存の試み（1 秒後）が何度か起きる時間だけ進める。
      await page
        .getByTestId('project-file-input')
        .setInputFiles(fixturePath('maghrib.relata.json'));
      await advanceClockUntilLoaded(page);
      const box = await openAttr(page, '地名');
      await facetValue(box, 'مكناس').check();
      await page.clock.runFor(1500);
      await facetValue(box, 'مراكش').check();
      await page.clock.runFor(1500);
      // 期待: 知らせは再び出ない。作業（絞り込み）は続けられている。
      await expect(alerts(page, '自動保存')).toHaveCount(0);
      await expectCounts(page, [4, 15], [3, 17]);
    });
  }
});

test.describe('NFR-07: 保存と開くのキーボード操作', () => {
  test('NFR-07 / FR-UI-06: キーボードでメニューから「保存」のダイアログを使い、Ctrl+S・Ctrl+O でも保存・開くができる', async ({
    page,
  }) => {
    // 【なぜ】ファイル選択の待ちは、最初に登録する。Playwright は、待ちを登録した時点で、ブラウザの
    //   ファイル選択を横取りする設定を入れる。キーを押す直前に登録すると、設定が間に合わず、選択が
    //   Playwright に届かないことがある（アプリ側は input.click() を呼んでいる）。
    const chooserPromise = page.waitForEvent('filechooser');
    chooserPromise.catch(() => undefined);
    await startApp(page);
    await openProject(page, 'maghrib.relata.json');
    await page.locator('body').click({ position: { x: 1, y: 1 } });

    // 操作: Tab でメニューのボタンへ進み、Enter で開いて、↓ で「プロジェクトを保存…」へ（読み込む・サンプル・新しい・開く・保存の順）。
    await page.keyboard.press('Tab');
    await expect(menuButton(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitem', { name: '表データを読み込む…' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem', { name: /^プロジェクトを保存…/ })).toBeFocused();
    // 操作: Enter で保存のダイアログを開く。フォーカスは「ダウンロード」にあり、Enter で保存する。
    await page.keyboard.press('Enter');
    const dialog = saveDialog(page);
    await expect(dialog).toBeVisible();
    const project = dialog.getByRole('button', { name: 'ダウンロード', exact: true });
    await expect(project).toBeFocused();
    const downloading = page.waitForEvent('download');
    await page.keyboard.press('Enter');
    expect((await downloading).suggestedFilename()).toMatch(/\.relata\.json$/);
    // 期待: ダイアログは閉じ、フォーカスはメニューのボタンに戻る。
    await expect(dialog).toBeHidden();
    await expect(menuButton(page)).toBeFocused();

    // 操作: Ctrl+S（FR-UI-06）でもう一度開き、Shift+Tab で「このブラウザの自動保存」まで戻って開き、
    //   Tab で「自動保存を削除…」へ。確かめのダイアログでは Tab で「削除する」へ進んで Enter。
    await page.keyboard.press('Control+s');
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(dialog.locator('summary', { hasText: 'このブラウザの自動保存' })).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: '自動保存を削除…' })).toBeFocused();
    await page.keyboard.press('Enter');
    const confirmClear = page.getByRole('dialog', { name: '自動保存を削除しますか？' });
    await expect(confirmClear.getByRole('button', { name: 'キャンセル' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(confirmClear.getByRole('button', { name: '削除する' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('status').filter({ hasText: '保存してある分を消しました' }),
    ).toBeVisible();

    // 操作: Ctrl+O（FR-UI-06）でファイル選択を開く。
    await menuButton(page).focus();
    await page.keyboard.press('Control+o');
    const chooser = await chooserPromise;
    await chooser.setFiles(fixturePath('other.relata.json'));
    // 期待: 確認のダイアログが出て、既定のフォーカスは「キャンセル」。Tab で「置き換えて開く」へ進み Enter で置き換える。
    const confirm = confirmDialog(page);
    await expect(confirm.getByRole('button', { name: 'キャンセル' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(confirm.getByRole('button', { name: '置き換えて開く' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expectCounts(page, [2, 2], [1, 1]);
  });
});

test.describe('FR-UI-01: 英語の画面', () => {
  test.use({ locale: 'en-US' });

  test('FR-IN-08 / FR-UI-01: 英語でも、ボタン、知らせ、確認、失敗の文言が出る', async ({
    page,
  }) => {
    await startApp(page);
    // メニューの項目（保存・開く）が英語で出る。
    for (const name of ['Save project…', 'Open project…'])
      await expect(await menuItem(page, name)).toBeVisible();
    // 「Delete autosave…」は「Save project」のダイアログの中（畳んだ欄）にある。
    await (await menuItem(page, 'Save project…')).click();
    const save = page.getByRole('dialog', { name: 'Save project', exact: true });
    await openDisclosure(save, 'Autosave in this browser');
    await expect(save.getByRole('button', { name: 'Delete autosave…', exact: true })).toBeVisible();
    await expect(save.getByRole('button', { name: 'Download', exact: true })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(save).toBeHidden();
    await openProject(page, 'maghrib.relata.json');
    await expect(counts(page)).toHaveText('14 / 15 nodes · 17 / 17 edges');
    // 操作: 壊れたファイルを開く。確認は英語の「Open」で答える。
    await openProject(
      page,
      bad('wrong-app.relata.json'),
      alerts(page, 'Not a Relata project file'),
    );
    await expect(alerts(page, 'Could not open the project')).toBeVisible();
    await expect(counts(page)).toHaveText('14 / 15 nodes · 17 / 17 edges');
  });
});
