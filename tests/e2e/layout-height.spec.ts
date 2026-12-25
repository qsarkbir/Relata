/**
 * 画面の高さ（T3-00、D-49 改訂）の E2E: アプリを窓の高さに収め、パネルの中でスクロールする。
 * 図は全面、時間の帯は図の下（畳むと 1 行、広げると年表。中央の 40% まで）。
 *
 * 見本は「サンプルを読み込む」のデータ（public/samples/maghrib.relata.json。219 ノード、年表に年代がある）。座標は使わず、要素の大きさとスクロールの量だけを調べる。
 */
import { expect, test, type Locator, type Page } from './fixtures';
import {
  counts,
  loadedNotice,
  openBand,
  openMissing,
  openPanelTab,
  openTable,
  startApp,
  timeBand,
} from './support';

test.use({ locale: 'ja-JP' });

/** ページ全体の高さ（スクロールできる量を含む）。 */
function pageHeight(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollHeight);
}

/** サンプルを読み込む（統括役の指示の「サンプルを読み込んだ状態」）。 */
async function loadSample(page: Page): Promise<void> {
  await startApp(page);
  await page.getByRole('button', { name: 'サンプル「マグリブの学者とスーフィー」を開く' }).click();
  await expect(counts(page)).toContainText('/ 219');
}

async function openTimeline(page: Page): Promise<void> {
  await openBand(page, '年表');
  await expect(page.locator('.timeline-chart')).toBeVisible();
}

/** 年表タブを開いたときの「見えている」検査。箱の大きさではなく、祖先の overflow で切られた分を除く。 */
test('FR-UI-02: D-49 900 px の窓で、年表の棒グラフは見え、図は 240 px 以上、ページは窓を超えない', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await loadSample(page);
  await openTimeline(page);
  expect(await pageHeight(page)).toBeLessThanOrEqual(900);
  await expect(page.locator('.timeline-chart')).toBeInViewport({ ratio: 0.9 });
  const canvas = await page.locator('[data-main-frame]').boundingBox();
  expect(canvas?.height ?? 0).toBeGreaterThanOrEqual(239.5);
  // 読み込みの知らせは図に重ねて出す（上端の中央）。閉じても図の高さは減らない。
  await loadedNotice(page).getByRole('button', { name: '閉じる' }).click();
  await expect
    .poll(async () => (await page.locator('[data-main-frame]').boundingBox())?.height ?? 0)
    .toBeGreaterThanOrEqual(canvas?.height ?? 0);
  await expect(page.locator('.timeline-chart')).toBeInViewport({ ratio: 0.9 });
});

test('FR-UI-02: D-49 900 px の窓で、棒を指すと区切りの件数が、範囲を選ぶと状態の文が見える', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await loadSample(page);
  await openTimeline(page);
  const plot = page.locator('.timeline-chart .tl-hit');
  const box = await plot.boundingBox();
  if (box === null) throw new Error('plot box');
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2);
  await expect(page.locator('.timeline-hover bdi')).toBeVisible();
  await expect(page.locator('.timeline-hover')).toBeInViewport({ ratio: 0.9 });
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator('.timeline-status')).toContainText(/適用中の範囲|選択中/);
  await expect(page.locator('.timeline-status')).toBeInViewport({ ratio: 0.9 });
});

test('FR-UI-02 / D-48: 900 px の窓のデータ表示で、表は 10 行以上が見える', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await loadSample(page);
  await openTable(page, 'node');
  const visibleRows = await page
    .locator('.data-body:not([hidden]) .table-scroll')
    .evaluate((sc) => {
      const box = sc.getBoundingClientRect();
      const head = sc.querySelector('thead')?.getBoundingClientRect().bottom ?? box.top;
      return Array.from(sc.querySelectorAll('tbody tr')).filter((tr) => {
        const r = tr.getBoundingClientRect();
        return r.top >= head - 1 && r.bottom <= box.bottom + 1;
      }).length;
    });
  expect(visibleRows).toBeGreaterThanOrEqual(10);
  expect(await pageHeight(page)).toBeLessThanOrEqual(900);
});

test('FR-UI-02: D-49 時間の帯は既定で畳まれ、1 行（約 52 px）だけになる', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await loadSample(page);
  await expect(
    timeBand(page).getByRole('button', { name: '年表を広げる', exact: true }),
  ).toBeVisible();
  const box = await timeBand(page).boundingBox();
  expect(box?.height ?? 999).toBeLessThanOrEqual(60);
  // 図は帯の上の全面（帯の分だけ低い）。
  const canvas = await page.locator('[data-main-frame]').boundingBox();
  expect(canvas?.height ?? 0).toBeGreaterThanOrEqual(900 - 60);
});

test('FR-UI-02: D-49 End で広げても中央の列の 40% に丸められ、分割バーの値は段の実際の高さに合う', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 1100 });
  await loadSample(page);
  await openTimeline(page);
  const bar = page.getByRole('separator', { name: '時間の帯の高さ' });
  const limit = async () =>
    page.locator('[data-bottom-column]').evaluate((el) => Math.floor(el.clientHeight * 0.4));
  // 【なぜ】描画が落ち着き、分割バーの上限が測り直されてから押す（測る前に押すと、古い上限で丸まる）。
  await expect
    .poll(async () => Math.abs(Number(await bar.getAttribute('aria-valuemax')) - (await limit())))
    .toBeLessThanOrEqual(3);
  await bar.focus();
  await page.keyboard.press('End');
  // 【なぜ】aria-valuenow は、段の高さが変わったあとに ResizeObserver 経由で（非同期に）更新される。キーを
  // 押してすぐ読むと、広げる前の値（既定の高さ。上限との差 82 px）を読むことがあり、負荷が高いと落ちていた。
  // 値が上限に届くまで待ってから読む。
  await expect
    .poll(async () => Math.abs(Number(await bar.getAttribute('aria-valuenow')) - (await limit())))
    .toBeLessThanOrEqual(3);
  const now = Number(await bar.getAttribute('aria-valuenow'));
  expect(now).toBeLessThan(800);
  // 値は「中央の列の内側の高さ × 0.4」に一致する（図が 240 px を保てる余裕は、この窓では十分にある）。
  expect(Math.abs(now - (await limit()))).toBeLessThanOrEqual(3);
  expect(Number(await bar.getAttribute('aria-valuemax'))).toBeGreaterThanOrEqual(now);
  expect(Number(await bar.getAttribute('aria-valuemin'))).toBeLessThanOrEqual(now);
  const body = await page.locator('.bottom-body:not([hidden])').boundingBox();
  expect(Math.abs((body?.height ?? 0) - now)).toBeLessThanOrEqual(3);
  const canvas = await page.locator('[data-main-frame]').boundingBox();
  expect(canvas?.height ?? 0).toBeGreaterThanOrEqual(239.5);
});

test('FR-UI-02: D-49 600 px の窓でも、ページは窓より高くならない', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await loadSample(page);
  await openTimeline(page);
  expect(await pageHeight(page)).toBeLessThanOrEqual(600);
});

for (const size of [
  { width: 1280, height: 900 },
  { width: 1280, height: 720 },
  { width: 800, height: 900 },
]) {
  test(`FR-TM-01 / D-87: ${String(size.width)}×${String(size.height)} の窓で、帯を最も低くしても年表の凡例が切れない`, async ({
    page,
  }) => {
    // 【なぜ】凡例の欄を残りの高さ（既定で約 15 px）に押し込んでいたので、文字の途中で切れていた
    //   （2026-12-23 の利用者の指摘）。既定の高さと、分割バーで最も低くした高さの両方で確かめる。
    await page.setViewportSize(size);
    await loadSample(page);
    await openTimeline(page);
    const clipped = () =>
      page.locator('.timeline-foot').evaluate((foot) => {
        const view = foot.closest('.timeline-view');
        if (view === null) throw new Error('timeline-view');
        return (
          foot.scrollHeight > foot.clientHeight ||
          view.scrollHeight > view.clientHeight ||
          foot.getBoundingClientRect().bottom > window.innerHeight
        );
      });
    await expect.poll(clipped).toBe(false);
    await page.getByRole('separator', { name: '時間の帯の高さ' }).focus();
    for (let i = 0; i < 6; i += 1) await page.keyboard.press('PageDown');
    await expect.poll(clipped).toBe(false);
  });
}

for (const size of [
  { width: 1280, height: 520 },
  // 横長の低い画面（横に持ったスマートフォン）。操作の行が折り返し、帯の高さをほぼ使い切る（PR #91 のレビュー）。
  { width: 844, height: 390 },
  { width: 740, height: 360 },
]) {
  test(`FR-TM-01 / D-87: ${String(size.width)}×${String(size.height)} の低い窓でも、帯の下端は窓の中にあり、凡例と指標まで送れる`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await loadSample(page);
    await openTimeline(page);
    const band = await timeBand(page).boundingBox();
    expect((band?.y ?? 0) + (band?.height ?? 999)).toBeLessThanOrEqual(size.height + 1);
    // 帯の全体をマウスのホイールで送る（ホイールが中の欄で止まらないことも確かめる）。
    const reveal = async (target: Locator) => {
      const box = await timeBand(page).boundingBox();
      if (box === null) throw new Error('帯の位置が取れません');
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await expect(async () => {
        await page.mouse.wheel(0, 200);
        await expect(target).toBeInViewport({ ratio: 0.99, timeout: 200 });
      }).toPass({ timeout: 5_000 });
    };
    await reveal(page.locator('.timeline-legend'));
    await openBand(page, '時点ごとの指標');
    const body = page.locator('.bottom-body-time-metrics');
    // 段は中身に合わせた高さで（D-90）、中身を押しつぶしていない。
    expect(await body.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    expect((await body.locator('.time-metrics').boundingBox())?.height ?? 0).toBeGreaterThan(60);
    await reveal(body.locator('button, select, input').last());
  });
}

test('FR-UI-02: D-49 左のパネルは、長くなってもパネルの中だけでスクロールする', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await loadSample(page);
  const panel = page.locator('.panel-tabpanel:not([hidden])');
  const sizes = await panel.evaluate((el) => ({ all: el.scrollHeight, shown: el.clientHeight }));
  expect(sizes.all).toBeGreaterThan(sizes.shown);
  await panel.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  expect(await panel.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect(await pageHeight(page)).toBeLessThanOrEqual(600);
});

test('FR-UI-02: D-49 窓が低くても、時間の帯の操作は窓の中に見える', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 420 });
  await loadSample(page);
  const toggle = timeBand(page).getByRole('button', { name: '年表を広げる', exact: true });
  await expect(toggle).toBeInViewport();
  expect(await pageHeight(page)).toBeLessThanOrEqual(420);
});

/**
 * 狭い画面（スマートフォン）で、下からのシートと時間の帯が重ならないこと（2026-12-03 の利用者の指摘）。
 * 以前はシートが帯を覆い、再生や年表の操作が押せなかった。
 */
test('NFR-06: 狭い画面で、下からのシートもお知らせも時間の帯を覆わず、帯の再生と年表を操作できる', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await loadSample(page);
  const sheet = page.locator('#left-panel');
  const band = timeBand(page);
  await expect(band).toBeVisible();
  const sheetBox = await sheet.boundingBox();
  const bandBox = await band.boundingBox();
  if (sheetBox === null || bandBox === null) throw new Error('シートか帯の位置が取れません');
  // 帯の下端は、シートの上端より上にある（重ならない）。
  expect(bandBox.y + bandBox.height).toBeLessThanOrEqual(sheetBox.y + 1);
  // 【なぜ】お知らせ（「読み込みました」や自動保存の警告）が出ているかは、環境と時機で変わる。
  //       CI では出ていて、帯の年表のタブを覆った（2026-12-03）。最悪の場合を必ず試すため、
  //       長いお知らせを 1 つ足しておく（中身は描画に関係しないので、DOM に直接足す）。
  await page.locator('.shell-notices').evaluate((el) => {
    const notice = document.createElement('section');
    notice.className = 'project-notice';
    notice.setAttribute('data-test-notice', '');
    const text = document.createElement('p');
    text.textContent = '試験用のお知らせ。'.repeat(8);
    notice.append(text);
    el.append(notice);
  });
  // 年表を広げられる（シートにもお知らせにも覆われない）。広げた後も帯の再生の行がシートより上にある。
  await openTimeline(page);
  const noticeBox = await page.locator('[data-test-notice]').boundingBox();
  const bandAfter = await band.boundingBox();
  if (noticeBox === null || bandAfter === null) throw new Error('お知らせか帯の位置が取れません');
  expect(noticeBox.y + noticeBox.height).toBeLessThanOrEqual(bandAfter.y + 1);
  const play = band.getByRole('button', { name: /^(再生|一時停止)$/ });
  await expect(play).toBeVisible();
  const playBox = await play.boundingBox();
  if (playBox === null) throw new Error('再生のボタンの位置が取れません');
  expect(playBox.y + playBox.height).toBeLessThanOrEqual(sheetBox.y + 1);
  expect(await pageHeight(page)).toBeLessThanOrEqual(664);
});

for (const size of [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
]) {
  test(`NFR-06 / FR-TB-01: 狭い画面（${String(size.width)}×${String(size.height)}）でも、データ表示のノード表・エッジ表・欠損を押して切り替えられる`, async ({
    page,
  }) => {
    // 【なぜ】以前は小タブが上に浮いた検索の欄の裏に入り、押すと検索の欄に当たった（2026-12-12 のレビュー H-09）。
    //       Playwright の click は、要素の中心が他の要素に覆われていると押せずに失敗する。
    await page.setViewportSize(size);
    await loadSample(page);
    await openTable(page, 'edge');
    await openMissing(page);
    await openTable(page, 'node');
    expect(await pageHeight(page)).toBeLessThanOrEqual(size.height);
  });
}

test('FR-UI-02: 長いタブを下へスクロールすると「先頭へ」が出て、押すと先頭に戻る', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 700 });
  await loadSample(page);
  await openPanelTab(page, '表示');
  const panel = page.getByRole('tabpanel', { name: '表示' });
  const toTop = page.getByRole('button', { name: '先頭へ' });
  await expect(toTop).toHaveCount(0);
  await panel.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(toTop).toBeVisible();
  await toTop.click();
  await expect.poll(() => panel.evaluate((el) => el.scrollTop)).toBe(0);
  await expect(toTop).toHaveCount(0);
  // フォーカスは開いているタブへ移る（消えたボタンに残らない）。
  await expect(page.getByRole('tab', { name: '表示', exact: true })).toBeFocused();
});
