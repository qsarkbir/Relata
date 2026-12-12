/// <reference lib="dom" />
import { readFileSync } from 'node:fs';
import { gregorianToJdn } from '../../src/core/time';
import { expect, test, type Page } from './fixtures';
import { openProject, saveProjectFile, startApp } from './support';

test.use({ locale: 'en-US', viewport: { width: 1280, height: 900 } });

function project({
  at,
  simultaneousPaint = false,
}: { at?: number; simultaneousPaint?: boolean } = {}) {
  const date = (year: number, month = 1, day = 1) => ({
    earliest: gregorianToJdn(year, month, day),
    latest: gregorianToJdn(year, month, day),
    label: String(year),
    certainty: 'certain',
    calendar: 'gregorian',
  });
  // 【なぜ】地図のエッジは「開始の日付の幅」（年代の不確かさ）の間に徐々に現れる（設計書 §9.2、D-56）。
  //   徐々に濃くなる様子を画素で確かめるため、開始を幅のある年代（from〜to のどこか）にする。
  const fuzzy = (from: ReturnType<typeof date>, to: ReturnType<typeof date>) => ({
    ...from,
    latest: to.latest,
    label: `${from.label}–${to.label}`,
    certainty: 'probable',
  });
  const nodes = [
    { id: 'source', lon: -4, lat: 0 },
    { id: 'target', lon: 4, lat: 0 },
    { id: 'south-west', lon: -4, lat: -2 },
    { id: 'south-east', lon: 4, lat: -2 },
  ].map(({ id, lon, lat }) => ({
    id,
    label: id,
    type: 'person',
    attrs: {},
    geo: { kind: 'point', lon, lat },
    ...(id === 'south-west' && simultaneousPaint
      ? { time: { kind: 'span', start: date(1501) } }
      : {}),
  }));
  const edges = [
    {
      id: 'journey',
      source: 'source',
      target: 'target',
      directed: true,
      time: { kind: 'span', start: fuzzy(date(1501), date(1504)), end: date(1504) },
    },
    {
      id: 'context',
      source: 'south-west',
      target: 'south-east',
      directed: false,
      time: {
        kind: 'span',
        start: fuzzy(date(1500), simultaneousPaint ? date(1501, 12, 31) : date(1505)),
        end: simultaneousPaint ? date(1501, 12, 31) : date(1505),
      },
    },
  ].map((e) => ({ ...e, weight: 1, attrs: {} }));
  return {
    name: 'map-time.relata.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        app: 'Relata',
        formatVersion: 3,
        savedAt: '2026-11-28T00:00:00Z',
        dataset: {
          graphMode: 'mixed',
          nodes,
          edges,
          nodeTypes: [{ id: 'person', label: 'Person' }],
          schema: [],
          meta: { title: 'Map time' },
        },
        view: {
          timeline: { target: 'edge', width: 1 },
          ...(at === undefined ? {} : { time: { at, mode: 'window', windowYears: 1 } }),
          map: { background: 'simple', viewport: { lon: 0, lat: 0, zoom: 4 } },
          workspace: { mainView: 'map', tab: 'timeline', open: true, height: 250 },
        },
      }),
    ),
  };
}

/**
 * 描き直しが済むのを待つ。【なぜ】時刻の注記は React が先に書き換え、地図の描き直し（deck.gl の次のフレーム）は少し遅れる。
 * 注記の直後に画素を読むと、古い絵を読んで「変わらない」が成り立ってしまうので、次の rAF を 3 回待つ。
 */
async function settleMap(page: Page) {
  await page.evaluate(async () => {
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
  });
}

async function mapMarks(page: Page, bundled = false) {
  const screenshot = await page.locator('.map-engine').screenshot({ scale: 'css' });
  return page.evaluate(
    async ({ data, bundled }) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext('2d');
      if (ctx === null) throw new Error('No 2D context');
      ctx.drawImage(image, 0, 0);
      image.close();
      const x = Math.round(canvas.width / 2);
      const y = Math.round(canvas.height / 2);
      const pixel = (dx: number, dy: number) =>
        Array.from(ctx.getImageData(x + dx, y + dy, 1, 1).data).slice(0, 3);
      const distance = (a: number[], b: number[]) =>
        a.reduce((n, c, i) => n + Math.abs(c - (b[i] ?? 0)), 0);
      const particles = (dy: number) => {
        const row = ctx.getImageData(x - 75, y + dy, 150, 1).data;
        const locations: number[] = [];
        for (let i = 0; i < row.length; i += 4)
          if (distance([240, 176, 31], [row[i] ?? 0, row[i + 1] ?? 0, row[i + 2] ?? 0]) <= 12)
            locations.push(i / 4 - 75);
        return locations;
      };
      return {
        line: distance(pixel(-40, 0), pixel(-40, -10)),
        contextLine: distance(pixel(-40, 46), pixel(-40, 36)),
        contextNode: distance(pixel(-91, 46), pixel(-121, 46)),
        enlarged: distance(pixel(91, 6), pixel(91, 0)) < 15,
        travel: bundled
          ? Array.from({ length: 46 }, (_, dy) => particles(dy)).flat()
          : particles(0),
        undirected: particles(46),
      };
    },
    { data: screenshot.toString('base64'), bundled },
  );
}

test('FR-MP-03・FR-TM-03: 年表を動かすと地図で関係が現れ、粒子と累積次数が変わる', async ({
  page,
}) => {
  await startApp(page);
  await openProject(page, project());
  await expect(page.locator('#deckgl-overlay')).toBeVisible();
  const slider = page.getByRole('slider', { name: 'Time', exact: true });
  await expect(slider).toHaveAttribute('max', '5');
  const note = page.getByTestId('time-state');
  const state = page.getByTestId('time-state');
  await slider.fill('0');
  await expect(note).toContainText('1500');
  await expect.poll(async () => (await mapMarks(page)).line).toBe(0);
  await expect.poll(async () => (await mapMarks(page)).enlarged).toBe(false);
  await slider.fill('1');
  await expect(note).toContainText('1501');
  await expect(state).toContainText('1501');
  await expect.poll(async () => (await mapMarks(page)).line).toBeGreaterThan(10);
  const early = await mapMarks(page);
  expect(early.travel[0]).toBeLessThan(0);
  expect(early.undirected).toEqual([]);
  expect(early.enlarged).toBe(true);
  await slider.fill('2');
  await expect.poll(async () => (await mapMarks(page)).travel[0]).toBeGreaterThan(0);
  expect((await mapMarks(page)).line).toBeGreaterThan(early.line);
  await page.getByRole('tab', { name: 'Graph', exact: true }).click();
  await expect(page.getByTestId('time-fade-note')).toContainText('1502');
  await page.getByRole('tab', { name: 'Map', exact: true }).click();
  await expect(note).toContainText('1502');

  await page.getByRole('button', { name: 'Display settings', exact: true }).click();
  await page.getByLabel('Show moving particles').uncheck();
  await page.getByLabel('Size nodes by cumulative degree').uncheck();
  await expect.poll(async () => (await mapMarks(page)).travel).toEqual([]);
  await expect.poll(async () => (await mapMarks(page)).enlarged).toBe(false);
  const download = page.waitForEvent('download');
  await saveProjectFile(page);
  const saved: unknown = JSON.parse(readFileSync(await (await download).path(), 'utf8'));
  expect(saved).toMatchObject({
    view: {
      map: { playback: { particles: false, cumulativeDegree: false } },
      time: { mode: 'cumulative' },
    },
  });
});

test('FR-EX-11: 粒子の速さを一定にすると、日付の幅の始まりから決めた時間で着き、保存される', async ({
  page,
}) => {
  await startApp(page);
  await openProject(page, project());
  await expect(page.locator('#deckgl-overlay')).toBeVisible();
  const slider = page.getByRole('slider', { name: 'Time', exact: true });
  const note = page.getByTestId('time-state');
  // 「journey」は 1501〜1504 年。日付の幅なら 1502 年末には中ほどより先（受け手の側）にいる。
  await slider.fill('2');
  await expect(note).toContainText('1502');
  await expect.poll(async () => (await mapMarks(page)).travel[0]).toBeGreaterThan(0);

  await page.getByRole('button', { name: 'Display settings', exact: true }).click();
  const pace = page.getByLabel('Particle speed');
  await expect(pace).toHaveValue('span');
  // 秒数の欄は「一定」のときだけ出す。
  await expect(page.getByLabel('Time to arrive')).toHaveCount(0);
  await pace.selectOption('constant');
  // 既定の 1.5 秒・10 年/秒なら 15 年で着くので、1502 年末はまだ送り手の側にいる。
  await expect.poll(async () => (await mapMarks(page)).travel[0]).toBeLessThan(0);
  const slow = (await mapMarks(page)).travel[0] ?? 0;
  const seconds = page.getByLabel('Time to arrive');
  await expect(seconds).toHaveValue('1.5');
  await seconds.selectOption('0.5');
  // 0.5 秒（5 年）では同じ時刻でもより先に進む。
  await expect
    .poll(async () => (await mapMarks(page)).travel[0] ?? -Infinity)
    .toBeGreaterThan(slow);

  // 1504 年末: 日付の幅（1504 年 1 月 1 日に着く）では消えているが、一定（5 年）ではまだ動いている。
  await slider.fill('4');
  await expect(note).toContainText('1504');
  await expect.poll(async () => (await mapMarks(page)).travel[0]).toBeGreaterThan(0);
  await pace.selectOption('span');
  await expect.poll(async () => (await mapMarks(page)).travel).toEqual([]);
  await pace.selectOption('constant');

  const download = page.waitForEvent('download');
  await saveProjectFile(page);
  const saved: unknown = JSON.parse(readFileSync(await (await download).path(), 'utf8'));
  expect(saved).toMatchObject({
    view: { map: { playback: { particlePace: 'constant', particleSeconds: 0.5 } } },
  });
});

test('FR-MP-03: 半径が変わるコマでも無関係な点と線の濃さが更新される', async ({ page }) => {
  await startApp(page);
  await openProject(page, project({ simultaneousPaint: true }));
  await expect(page.locator('#deckgl-overlay')).toBeVisible();
  const slider = page.getByRole('slider', { name: 'Time', exact: true });
  await slider.fill('0');
  await expect(page.getByTestId('time-state')).toContainText('1500');
  await expect.poll(async () => (await mapMarks(page)).line).toBe(0);
  const before = await mapMarks(page);
  expect(before.enlarged).toBe(false);
  expect(before.contextLine).toBeGreaterThan(0);
  expect(before.contextNode).toBeGreaterThan(0);

  // 北の点だけが大きくなる。南の点と線は形を変えず濃くなる。
  await slider.fill('1');
  await expect.poll(async () => (await mapMarks(page)).enlarged).toBe(true);
  const after = await mapMarks(page);
  expect(after.contextLine).toBeGreaterThan(before.contextLine + 10);
  expect(after.contextNode).toBeGreaterThan(before.contextNode + 10);

  await slider.fill('2');
  await expect(page.getByTestId('time-state')).toContainText('1502');
  await settleMap(page);
  const steady = await mapMarks(page);
  expect(steady.contextLine).toBeCloseTo(after.contextLine, 0);
  expect(steady.contextNode).toBeCloseTo(after.contextNode, 0);
});

test('FR-MP-03: 選択カードは帯状の退出中を表示中とし、地図に戻ったら現在の時刻を読む', async ({
  page,
}) => {
  await startApp(page);
  // 窓の始まりはエッジの終了日より 13 日後。30 日の退出の間は地図でまだ選べる。
  await openProject(page, project({ at: gregorianToJdn(1505, 1, 13) }));
  const map = page.locator('.map-engine');
  await expect.poll(async () => (await mapMarks(page)).line).toBeGreaterThan(10);
  const box = await map.boundingBox();
  if (box === null) throw new Error('No map');
  await map.click({ position: { x: box.width / 2 - 40, y: box.height / 2 } });
  // 地図の詳細（左パネルの「詳細」の、地図の描き場所。D-63）。
  const card = page.locator('[data-slot="detail-map"] .detail-card');
  const outside = 'This selection is outside the current playback time.';
  await expect(card.getByRole('region', { name: 'Selected edges' })).toBeVisible();
  await expect(card).not.toContainText(outside);

  await page.getByRole('tab', { name: 'Graph', exact: true }).click();
  await expect(card).toBeHidden();
  await page.getByRole('button', { name: 'Next step', exact: true }).click();
  await page.getByRole('tab', { name: 'Map', exact: true }).click();
  await expect(card).toContainText(outside);
  await expect.poll(async () => (await mapMarks(page)).line).toBe(0);
  await page.getByRole('button', { name: 'Clear time', exact: true }).click();
  await expect(card).not.toContainText(outside);
});

test('FR-MP-03・FR-VG-14: 時刻で束の帯を変え、粒子が束を通っても Worker は再起動しない', async ({
  page,
}) => {
  const workers: string[] = [];
  page.on('worker', (worker) => {
    if (worker.url().includes('bundling')) workers.push(worker.url());
  });
  await startApp(page);
  await openProject(page, project());
  await page.getByRole('button', { name: 'Display settings', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Bundle edges' }).check();
  await expect(page.getByRole('status').filter({ hasText: /^Bundled 2 edges\.$/u })).toBeVisible();
  const slider = page.getByRole('slider', { name: 'Time', exact: true });
  await slider.fill('0');
  await expect.poll(async () => (await mapMarks(page, true)).travel).toEqual([]);
  await slider.fill('2');
  await expect.poll(async () => (await mapMarks(page, true)).travel.length).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Clear time', exact: true }).click();
  await expect(page.getByTestId('time-state')).toHaveText(/^No time/);
  await expect.poll(async () => (await mapMarks(page, true)).travel).toEqual([]);
  expect(workers).toHaveLength(1);
});
