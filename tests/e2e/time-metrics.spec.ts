/**
 * 時点ごとの指標（T3-09）の E2E。FR-MT-07、D-57 補足。
 *
 * 入口は本物の画面（下の段のタブ「時点ごとの指標」）。指標の計算は本物の Worker で行う。
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from './fixtures';
import { gregorianToJdn } from '../../src/core/time';
import { openProject, selectNode, startApp, openBand } from './support';

test.use({ locale: 'ja-JP' });

const year = (y: number) => ({
  earliest: gregorianToJdn(y, 1, 1),
  latest: gregorianToJdn(y, 1, 1),
  label: String(y),
  certainty: 'certain',
  calendar: 'gregorian',
});

/**
 * 人物 4 人。a と b は 1500 年、c は 1515 年、d は 1525 年に現れる（開始だけの期間）。
 * 関係は日付なしで、両端の人物がいる時点に数える（D-57 補足 (2)）。
 */
function project() {
  const nodes = [
    ['a', 1500],
    ['b', 1500],
    ['c', 1515],
    ['d', 1525],
  ].map(([id, y]) => ({
    id,
    label: `人物 ${String(id)}`,
    type: 'person',
    attrs: {},
    time: { kind: 'span', start: year(Number(y)) },
  }));
  const edges = [
    ['ab', 'a', 'b'],
    ['bc', 'b', 'c'],
    ['bd', 'b', 'd'],
  ].map(([id, source, target]) => ({ id, source, target, weight: 1, directed: false, attrs: {} }));
  return {
    name: 'time-metrics.relata.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        app: 'Relata',
        formatVersion: 3,
        savedAt: '2026-11-30T00:00:00.000Z',
        dataset: {
          graphMode: 'undirected',
          nodeTypes: [{ id: 'person', label: '人物' }],
          nodes,
          edges,
          schema: [],
          meta: { title: 'Time metrics' },
        },
        view: {
          workspace: {
            mainView: 'graph',
            tab: 'timeMetrics',
            open: true,
            height: 400,
            timeMetric: 'degree.total',
          },
        },
      }),
    ),
  };
}

function panel(page: Page) {
  return page.getByRole('tabpanel', { name: '時点ごとの指標' });
}

test.describe('FR-MT-07: 時点ごとの指標', () => {
  test('FR-MT-07: 計算すると、選んだノードの値の変化と今の時点の値が出て、その時点にいないノードは値なし', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(page, project());
    const p = panel(page);
    // 保存した指標（次数）が選ばれている。
    await expect(p.getByLabel('指標')).toHaveValue('degree.total');
    await p.getByRole('button', { name: '計算', exact: true }).click();
    await expect(p.getByRole('button', { name: '計算し直す' })).toBeVisible();
    // 小さなグラフなので、不安定の注意が出る。
    await expect(p.getByText(/背景が灰色の時点/u)).toBeVisible();
    await expect(
      p.getByText('グラフでノードを選ぶと、値の変化を折れ線で示します（最大 5 つ）。'),
    ).toBeVisible();

    await selectNode(page, 'b');
    // 選んだノードの折れ線が 1 本。凡例にも名前が出る。
    await expect(p.locator('[data-series]')).toHaveCount(1);
    await expect(p.locator('.time-metrics-legend')).toContainText('人物 b');

    // 最初（1500 年代）の時点を押して再生の時刻を移すと、表にその時点の値が出る。
    // 図の左端（最初の時点）を押すと、その時点へ移る。押す場所は図全体で 1 つ。
    const hit = p.locator('.time-metrics-hit');
    await expect(hit).toHaveCount(1);
    const box = await hit.boundingBox();
    if (box === null) throw new Error('図がありません');
    await hit.click({ position: { x: 2, y: box.height / 2 } });
    const table = p.getByRole('table');
    await expect(table.getByRole('caption')).toContainText('1500');
    // 1500 年代の b の次数は 1（a とだけ）。
    await expect(table.getByRole('row', { name: /人物 b/u })).toContainText('1');
    // d は 1525 年に現れるので、1500 年代には値が無い（0 ではない）。
    await selectNode(page, 'd');
    await expect(table.getByRole('row', { name: /人物 d/u })).toContainText('その時点にいない');
    // キーボードでも「次の時点」で時点を移せる（年表のタブに戻らずに読める）。
    await p.getByRole('button', { name: '次の時点' }).focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await expect(table.getByRole('caption')).toContainText('1520');
    await expect(table.getByRole('row', { name: /人物 d/u })).toContainText('1');
    await expect(p.getByRole('status')).toHaveText('3 時点の計算が終わりました。');
  });

  test('FR-MT-07: CSV は横長（行がノード、列が時点）で、いないノードは空欄', async ({ page }) => {
    await startApp(page);
    await openProject(page, project());
    const p = panel(page);
    await p.getByRole('button', { name: '計算', exact: true }).click();
    await expect(p.getByRole('button', { name: '計算し直す' })).toBeVisible();
    const pending = page.waitForEvent('download');
    await p.getByRole('button', { name: /CSV/u }).click();
    const file = await pending;
    expect(file.suggestedFilename()).toMatch(
      /^Time_metrics-\d{4}-\d{2}-\d{2}-time-degree\.total\.csv$/u,
    );
    const lines = readFileSync(await file.path(), 'utf8')
      .replace(/^\ufeff/u, '')
      .split('\r\n');
    expect(lines[0]).toMatch(/^id,label,1500[^,]*（値が不安定）,1510[^,]*（値が不安定）,1520/u);
    // a: 1500 年代から 1（b と）。d: 1520 年代だけ 1、それより前は空欄。
    expect(lines).toContain('a,人物 a,1,1,1');
    expect(lines).toContain('b,人物 b,1,2,3');
    expect(lines).toContain('d,人物 d,,,1');
  });

  test('FR-MT-07 / FR-UI-02: 開いた直後も窓の大きさを変えても帯の下が大きく空かず、計算すると伸びる（D-90）', async ({
    page,
  }) => {
    // 保存した高さは 400 px。計算の結果は保存しないので、開いた直後は操作の行しか無い。
    await page.setViewportSize({ width: 1280, height: 720 });
    await startApp(page);
    await openProject(page, project());
    const p = panel(page);
    const resizer = page.getByRole('separator', { name: '時間の帯の高さ' });
    /** 最後の操作の下端から、段の下端までの空き。 */
    const blank = () =>
      p.evaluate((el) => {
        const last = el.querySelector('.time-metrics-controls');
        if (last === null) throw new Error('操作の行がありません');
        return el.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom;
      });
    for (const size of [
      { width: 1280, height: 720 },
      { width: 2560, height: 1270 },
      { width: 1024, height: 700 },
    ]) {
      await page.setViewportSize(size);
      await expect(p.getByRole('button', { name: '計算', exact: true })).toBeInViewport();
      await expect.poll(blank).toBeLessThan(60);
    }
    await page.setViewportSize({ width: 1280, height: 1100 });
    // 動かす余地が無い間は、分割バーを出さない。
    await expect(resizer).toHaveCount(0);
    const before = (await p.boundingBox())?.height ?? 0;
    await p.getByRole('button', { name: '計算', exact: true }).click();
    await selectNode(page, 'b');
    await expect(p.getByRole('table')).toBeAttached();
    // 結果が出ると、保存した高さ（400 px）まで伸び、その先は中でスクロールする。
    await expect.poll(async () => Math.round((await p.boundingBox())?.height ?? 0)).toBe(400);
    expect(before).toBeLessThan(200);
    // 分割バーで縮められ、値は段の実際の高さに合う。
    await resizer.focus();
    await page.keyboard.press('ArrowDown');
    await expect(resizer).toHaveAttribute('aria-valuenow', '376');

    // 低くしてから一気に広げても、中身がすべて入る高さまでしか保存しない（年表に切り替えて急に高くならない）。
    for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowDown');
    await expect(resizer).toHaveAttribute('aria-valuenow', '184');
    const grip = await resizer.boundingBox();
    if (grip === null) throw new Error('分割バーがありません');
    const x = grip.x + grip.width / 4;
    await page.mouse.move(x, grip.y + 4);
    await page.mouse.down();
    await page.mouse.move(x, grip.y - 500);
    await page.mouse.up();
    const grown = Math.round((await p.boundingBox())?.height ?? 0);
    expect(grown).toBeGreaterThan(184);
    // 年表の段の高さは「保存した高さ」なので、指標の段で見えていた高さを超えない（年表の下限より高いとき）。
    await openBand(page, '年表');
    const chart = page.getByRole('tabpanel', { name: '年表', exact: true });
    await expect(chart).toHaveAttribute('style', new RegExp(`min\\(${String(grown)}px`));
  });

  test('FR-MT-07: 再生の方式を変えると、結果は古いと知らせる', async ({ page }) => {
    await startApp(page);
    await openProject(page, project());
    const p = panel(page);
    await p.getByRole('button', { name: '計算', exact: true }).click();
    await expect(p.getByRole('button', { name: '計算し直す' })).toBeVisible();
    await openBand(page, '年表');
    await page.getByLabel('表示方式').selectOption('window');
    await openBand(page, '時点ごとの指標');
    await expect(
      p.getByText(/条件（データ、絞り込み、年表、再生の方式、指標）が変わりました/u),
    ).toBeVisible();
    await expect(p.getByRole('button', { name: '計算', exact: true })).toBeEnabled();
  });
});
