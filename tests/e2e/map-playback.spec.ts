/// <reference lib="dom" />
import { readFileSync } from 'node:fs';
import { gregorianToJdn } from '../../src/core/time';
import { expect, test, type Page } from './fixtures';
import { openProject, saveProjectFile, startApp } from './support';

test.use({ locale: 'en-US', viewport: { width: 1280, height: 900 } });

function project() {
  const date = (year: number) => ({
    earliest: gregorianToJdn(year, 1, 1),
    latest: gregorianToJdn(year, 1, 1),
    label: String(year),
    certainty: 'certain',
    calendar: 'gregorian',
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
  }));
  const edges = [
    {
      id: 'journey',
      source: 'source',
      target: 'target',
      directed: true,
      time: { kind: 'span', start: date(1501), end: date(1504) },
    },
    {
      id: 'context',
      source: 'south-west',
      target: 'south-east',
      directed: false,
      time: { kind: 'span', start: date(1500), end: date(1505) },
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
          map: { background: 'simple', viewport: { lon: 0, lat: 0, zoom: 4 } },
          workspace: { mainView: 'map', tab: 'timeline', open: true, height: 250 },
        },
      }),
    ),
  };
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
      const particles = (dy: number) => {
        const row = ctx.getImageData(x - 75, y + dy, 150, 1).data;
        const locations: number[] = [];
        for (let i = 0; i < row.length; i += 4)
          if (row[i] === 240 && row[i + 1] === 176 && row[i + 2] === 31) locations.push(i / 4 - 75);
        return locations;
      };
      const distance = (a: number[], b: number[]) =>
        a.reduce((n, c, i) => n + Math.abs(c - (b[i] ?? 0)), 0);
      return {
        line: distance(pixel(-40, 0), pixel(-40, -10)),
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
  const note = page.getByTestId('map-time-note');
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
  await page
    .locator('#map-settings-drawer summary')
    .filter({ hasText: /^During playback$/u })
    .click();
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

test('FR-MP-03・FR-VG-14: 時刻で束の帯を変え、粒子が束を通っても Worker は再起動しない', async ({
  page,
}) => {
  const workers: string[] = [];
  page.on('worker', (worker) => {
    if (worker.url().includes('bundling')) workers.push(worker.url());
  });
  await startApp(page);
  await openProject(page, project());
  await page.getByRole('checkbox', { name: 'Bundle edges' }).check();
  await expect(page.getByRole('status').filter({ hasText: /^Bundled 2 edges\.$/u })).toBeVisible();
  const slider = page.getByRole('slider', { name: 'Time', exact: true });
  await slider.fill('0');
  await expect.poll(async () => (await mapMarks(page, true)).travel).toEqual([]);
  await slider.fill('2');
  await expect.poll(async () => (await mapMarks(page, true)).travel.length).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Clear time', exact: true }).click();
  await expect(page.getByTestId('map-time-note')).toHaveCount(0);
  await expect.poll(async () => (await mapMarks(page, true)).travel).toEqual([]);
  expect(workers).toHaveLength(1);
});
