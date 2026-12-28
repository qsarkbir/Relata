import { expect, test } from './fixtures';
import { loadedNotice, menuButton, menuItem, startApp } from './support';

// 【なぜ】ブラウザの言語は test.use({ locale }) で明示する。Chromium の既定は en-US で、
//       言語の自動判定（D-16）が入ったので、指定しないと lang が環境しだいになってしまう。

test.describe('アプリの外枠（日本語のブラウザ）', () => {
  test.use({ locale: 'ja-JP' });

  test('NFR-01: 静的にビルドしたアプリが表示される（見出し「Relata」と lang="ja"）', async ({
    page,
  }) => {
    // 操作: ビルド済みのアプリを開く。
    // 【なぜ】相対の './' にする。baseURL が下の階層（/Relata/ など）でも、その外（'/'）を開かずに済む。
    await page.goto('./');

    // 期待: 見出し「Relata」が見える。
    await expect(page.getByRole('heading', { name: 'Relata', level: 1 })).toBeVisible();
    // 期待: ブラウザが ja-JP なので html の lang は ja（読み上げや字形選択のため）。
    await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  });

  test('NFR-01 / D-93: index.html はサイトの置き場所によらず、JS と CSS を相対の場所から読む', async ({
    request,
  }) => {
    // 操作: 配信された index.html を、ブラウザで解釈する前の文字のまま受け取る。
    const html = await (await request.get('./')).text();

    // src と href の値をすべて取り出す。
    const urls = [...html.matchAll(/(?:src|href)="([^"]*)"/gu)].map((match) => match[1]);

    // 期待: どれも './' で始まる。
    // 【なぜ】'/assets/…' や '/Relata/assets/…' だと、独自ドメインの根と GitHub Pages の既定の場所の
    //       どちらかで 404 になり、画面が真っ白になる。
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.filter((url) => !url?.startsWith('./'))).toEqual([]);
  });

  test('NFR-01 / D-94: タブとホーム画面のアイコンが、画像として配信される', async ({
    page,
    request,
  }) => {
    await page.goto('./');

    // index.html に書いたアイコンの場所を、すべて絶対の URL で取り出す。
    // 【TS】引数の型を書いて、集めた要素が link だと伝える。`href` を型の付いた値として読める。
    const iconUrls = await page
      .locator('link[rel="icon"], link[rel="apple-touch-icon"]')
      .evaluateAll((links: HTMLLinkElement[]) => links.map((link) => link.href));
    expect(iconUrls).toHaveLength(3);

    // 期待: どれも画像として返る。
    // 【なぜ】preview のサーバーは、無いファイルにも index.html を 200 で返す。種類まで見ないと、
    //       場所の書き誤りに気づけない。
    for (const iconUrl of iconUrls) {
      const response = await request.get(iconUrl);
      expect(response.ok()).toBe(true);
      expect(response.headers()['content-type']).toMatch(/^image\//u);
    }
  });
});

test.describe('FR-UI-01 / D-16: 言語の自動判定', () => {
  const cases = [
    { locale: 'ja-JP', expected: 'ja' },
    { locale: 'en-US', expected: 'en' },
    // 未対応の言語（アラビア語）は英語に落ちる。
    { locale: 'ar', expected: 'en' },
  ] as const;

  for (const { locale, expected } of cases) {
    test.describe(`ブラウザの言語 ${locale}`, () => {
      test.use({ locale });

      test(`FR-UI-01 / D-16: ${locale} で開くと html の lang が ${expected} になる`, async ({
        page,
      }) => {
        // 操作: 保存された選択のない状態で開く（テストごとに新しい文脈なので空）。
        await page.goto('./');
        // 期待: 判定結果が lang に反映される。
        await expect(page.locator('html')).toHaveAttribute('lang', expected);
      });
    });
  }
});

test.describe('FR-UI-01: 言語の切り替え', () => {
  test.use({ locale: 'ja-JP' });

  test('FR-UI-01: メニューの言語で lang、title、案内文、aria-checked が変わり、再読み込みしても残る', async ({
    page,
  }) => {
    await startApp(page);
    // 初期（日本語）: 案内文とメニューの選択状態。
    await expect(page.getByText('データがまだ読み込まれていません')).toBeVisible();
    await menuButton(page).click();
    // 操作: 「言語」を押すと、右に言語のサブメニューが開く（T4-18）。
    const language = page.getByRole('menuitem', { name: '言語' });
    await expect(language).toHaveAttribute('aria-haspopup', 'menu');
    await language.click();
    await expect(language).toHaveAttribute('aria-expanded', 'true');
    const group = page.getByRole('menu', { name: '言語' });
    await expect(group.getByRole('menuitemradio', { name: '日本語' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(group.getByRole('menuitemradio', { name: 'English' })).toHaveAttribute(
      'aria-checked',
      'false',
    );

    // 操作: English を選ぶ。メニューは閉じ、フォーカスはメニューのボタンへ戻る。
    await group.getByRole('menuitemradio', { name: 'English' }).click();
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(menuButton(page)).toBeFocused();

    // 期待: lang、title、案内文が英語に変わる。
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page).toHaveTitle('Relata');
    await expect(page.getByText('No data has been loaded yet')).toBeVisible();
    await menuButton(page).click();
    await page.getByRole('menuitem', { name: 'Language' }).click();
    const enGroup = page.getByRole('menu', { name: 'Language' });
    await expect(enGroup.getByRole('menuitemradio', { name: 'English' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await page.keyboard.press('Escape');

    // 操作: 再読み込み。ブラウザ側は ja-JP のままなので、残るなら保存された選択が効いている。
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    // 操作: 日本語に戻して、また再読み込み。キーボードで: → で開き、↓↑ で選び、Enter で決める。
    await menuButton(page).click();
    await page.getByRole('menuitem', { name: 'Language' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('menuitemradio', { name: 'English' })).toBeFocused();
    // ← で親のメニューへ戻る（サブメニューは閉じる）。
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('menuitem', { name: 'Language' })).toBeFocused();
    await expect(page.getByRole('menuitemradio')).toHaveCount(0);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowUp');
    await expect(page.getByRole('menuitemradio', { name: '日本語' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  });
});

test.describe('FR-UI-01: 言語の子メニュー（ポインターと画面の大きさ）', () => {
  test.use({ locale: 'ja-JP' });

  test('FR-UI-01: ポインターで開いた子メニューへも → で入れる（PR #87 のレビュー）', async ({
    page,
  }) => {
    await startApp(page);
    await menuButton(page).click();
    const language = page.getByRole('menuitem', { name: '言語' });
    // 操作: 「言語」にフォーカスし、ポインターを載せて子を開く。
    await language.focus();
    await language.hover();
    await expect(language).toHaveAttribute('aria-expanded', 'true');
    await expect(language).toBeFocused();
    // 操作: → ↓。期待: 子の中で動く（親の「キーボード操作」へは行かない）。
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('menuitemradio', { name: '日本語' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitemradio', { name: 'English' })).toBeFocused();
  });

  test('FR-UI-01 / NFR-06: 横長で低い画面でも、言語の子メニューが画面に収まり選べる（PR #87 のレビュー）', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 900, height: 360 });
    await startApp(page);
    await menuButton(page).click();
    const language = page.getByRole('menuitem', { name: '言語' });
    await language.hover();
    await expect(language).toHaveAttribute('aria-expanded', 'true');
    const english = page.getByRole('menuitemradio', { name: 'English' });
    const box = await english.boundingBox();
    // 期待: English が画面の中にある。
    expect(box).not.toBeNull();
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(360);
    await english.click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });
});

test.describe('FR-UI-05: Relata について', () => {
  test.use({ locale: 'en-US' });

  test('FR-UI-05: ダイアログに Palladio、BSD-3-Clause、ライブラリ（react、react-dom、zustand）が出る', async ({
    page,
  }) => {
    await startApp(page);
    // 操作: メニューの「About Relata」を選ぶ。
    await (await menuItem(page, 'About Relata')).click();

    const dialog = page.getByRole('dialog', { name: 'About Relata' });
    await expect(dialog).toBeVisible();
    // 期待: 由来とライセンス。
    await expect(dialog).toContainText('Palladio');
    await expect(dialog).toContainText('BSD-3-Clause');
    // 期待: 不具合の報告・要望の受付へのリンク。
    await expect(dialog.getByRole('link', { name: /^Report a problem/ })).toHaveAttribute(
      'href',
      'https://github.com/qsarkbir/Relata/issues',
    );
    // 期待: ライブラリの表に 3 つ（名前の完全一致。react が react-dom に部分一致しないように）。
    // 表は「ライブラリ・フォント」のタブにある（内容ごとにタブに分けた。2026-12 の利用者の確認）。
    await dialog.getByRole('tab', { name: 'Libraries & fonts' }).click();
    const table = dialog.getByRole('table').first();
    for (const name of ['react', 'react-dom', 'zustand']) {
      await expect(table.getByRole('cell', { name, exact: true })).toBeVisible();
    }
  });

  test('FR-UI-05: タブで内容を分け、閉じるボタンが中身を下まで送らなくても見え、チュートリアルから見本を開ける', async ({
    page,
  }) => {
    await startApp(page);
    await (await menuItem(page, 'About Relata')).click();
    const dialog = page.getByRole('dialog', { name: 'About Relata' });
    for (const name of ['Overview', 'Tutorial', 'Data & network', 'Licence', 'Libraries & fonts'])
      await expect(dialog.getByRole('tab', { name })).toBeVisible();
    // 期待: 長いタブ（ライブラリ）でも、閉じるボタンは画面の中に見えている。
    await dialog.getByRole('tab', { name: 'Libraries & fonts' }).click();
    await expect(dialog.getByRole('button', { name: 'Close' }).first()).toBeInViewport();
    await expect(dialog.getByRole('button', { name: 'Close' }).last()).toBeInViewport();
    // 操作: チュートリアルから見本のダイアログへ。
    await dialog.getByRole('tab', { name: 'Tutorial' }).click();
    await dialog.getByRole('button', { name: 'Open the tutorial sample…' }).click();
    await expect(dialog).toBeHidden();
    const samples = page.getByRole('dialog', { name: 'Open a sample' });
    await samples
      .getByRole('button', { name: 'Open sample: Fictional correspondence network' })
      .click();
    await expect(samples).toBeHidden();
    await expect(loadedNotice(page)).toContainText('A Fictional Correspondence Network');
  });
});

test.describe('NFR-07: キーボード操作', () => {
  test.use({ locale: 'en-US' });

  test('NFR-07: キーボードだけでメニューからダイアログを開け、Esc で閉じ、フォーカスがメニューのボタンに戻る', async ({
    page,
  }) => {
    await startApp(page);
    // 【なぜ】開始位置を明示する。ページにフォーカスが無い状態の最初の Tab は、環境によって取りこぼされうる。
    await page.locator('body').click({ position: { x: 1, y: 1 } });
    // 操作: Tab でメニューのボタンへ（画面の最初の操作部）。
    await page.keyboard.press('Tab');
    await expect(menuButton(page)).toBeFocused();
    // 操作: Enter で開くと、最初の項目へフォーカスが移る。↑ で最後の項目（About）へ。
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitem', { name: 'Import table data…' })).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(page.getByRole('menuitem', { name: 'About Relata' })).toBeFocused();

    // 操作: Enter で開く。
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'About Relata' });
    await expect(dialog).toBeVisible();
    // 期待: フォーカスはダイアログの中に移る。
    await expect(dialog.locator(':focus')).toHaveCount(1);

    // 操作: Esc で閉じる。
    await page.keyboard.press('Escape');
    // 期待: 閉じて、フォーカスはメニューのボタンに戻る。
    await expect(dialog).toBeHidden();
    await expect(menuButton(page)).toBeFocused();
  });

  test('FR-UI-06: メニューの「キーボード操作」で近道の一覧が出る', async ({ page }) => {
    await startApp(page);
    await (await menuItem(page, 'Keyboard shortcuts')).click();
    const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect(dialog).toBeVisible();
    // 期待: 機能ごとの見出しで分かれ、キーはキートップの形（kbd）で出る。Mac 以外の修飾キーは Ctrl。
    for (const name of ['Search and selection', 'View', 'Filters', 'Project'])
      await expect(dialog.getByRole('heading', { name, exact: true })).toBeVisible();
    const save = dialog.locator('.keys-row').filter({ hasText: 'Save project' });
    await expect(save.locator('kbd')).toHaveText(['Ctrl', 'S']);
    const open = dialog.locator('.keys-row').filter({ hasText: 'Open project' });
    await expect(open.locator('kbd')).toHaveText(['Ctrl', 'O']);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
});

test.describe('NFR-06: 狭い画面のメニュー（T4-18）', () => {
  test.use({ locale: 'ja-JP', viewport: { width: 390, height: 760 } });

  test('NFR-06 / FR-UI-01: データが無くてもメニューを押せ、言語は同じメニューの中で切り替え、読み込みの知らせにメニューが隠れない', async ({
    page,
  }) => {
    await startApp(page);
    // 期待: データが無い狭い画面でも、メニュー（≡）を押せる（以前は空の画面の下に隠れて押せなかった）。
    await menuButton(page).click();
    await expect(page.getByRole('menu')).toBeVisible();
    // 操作: 「言語」。狭い画面では右に開かず、同じメニューの中で一覧に切り替わる。
    await page.getByRole('menuitem', { name: '言語' }).click();
    await expect(page.getByRole('menu')).toHaveCount(1);
    await expect(page.getByRole('menuitemradio', { name: '日本語' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    // 操作: 「‹ メニュー」で元の一覧へ戻る。
    await page.getByRole('menuitem', { name: 'メニュー', exact: true }).click();
    await expect(page.getByRole('menuitem', { name: 'Relata について' })).toBeVisible();
    await page.keyboard.press('Escape');
    // 操作: 見本を開く。読み込みの知らせが出ている間も、メニューの項目を押せる。
    await page
      .getByRole('button', { name: 'サンプル「マグリブの学者とスーフィー」を開く' })
      .click();
    await expect(loadedNotice(page)).toBeVisible();
    await (await menuItem(page, /^プロジェクトを保存…/)).click();
    await expect(page.getByRole('dialog', { name: 'プロジェクトを保存' })).toBeVisible();
  });
});
