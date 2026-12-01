/// <reference lib="dom" />
import { expect, test } from '../e2e/fixtures';
import { gregorianToJdn } from '../../src/core/time';
import { isPlainObject } from '../../src/core/model';
import { openProject, readAutosave, startApp } from '../e2e/support';

function project(count: number) {
  const nodes = Array.from({ length: count }, (_, i) => ({
    id: `n${String(i)}`,
    type: 'person',
    label: `Person ${String(i)}`,
    attrs: {},
    geo: { kind: 'point', lon: -14 + (i % 100) * 0.28, lat: 24 + Math.floor(i / 100) * 0.22 },
  }));
  const date = (day: number, label: string) => ({
    earliest: day,
    latest: day,
    calendar: 'gregorian',
    certainty: 'certain',
    label,
  });
  const start = gregorianToJdn(1500, 1, 1);
  const edges = nodes.flatMap((node, i) =>
    [1, 3, 101, 206].map((offset, j) => ({
      id: `e${String(i)}-${String(j)}`,
      source: node.id,
      target: `n${String((i + offset) % count)}`,
      directed: true,
      weight: 1,
      attrs: {},
      time: {
        kind: 'span',
        // 40 年に初日を散らし、測定の途中と終盤にも累積次数を増やす。
        start: date(start + ((i * 13 + j * 29) % 14610), 'Arrival'),
        end: date(gregorianToJdn(1545 + (i % 7), 1, 1), 'End'),
      },
    })),
  );
  return {
    name: 'map-performance.relata.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        app: 'Relata',
        formatVersion: 3,
        savedAt: '2026-11-28T00:00:00Z',
        dataset: {
          graphMode: 'directed',
          nodeTypes: [{ id: 'person', label: 'Person' }],
          nodes,
          edges,
          schema: [],
          meta: { title: 'Map performance' },
        },
        view: {
          timeline: { target: 'edge', width: 1 },
          workspace: { mainView: 'map', tab: 'timeline', open: true, height: 250 },
          graph: {
            layout: 'fixed',
            labels: 'selected',
            positions: nodes.map((n, i) => ({
              id: n.id,
              x: i % 100,
              y: Math.floor(i / 100),
              fixed: true,
            })),
          },
          map: { background: 'simple', labels: 'selected', viewport: { lon: 0, lat: 29, zoom: 3 } },
          time: { speed: 5 },
        },
      }),
    ),
  };
}

// 明示した場合は Windows の実機 GPU で合否を判定する。通常の headless はソフトウェア描画の診断にも使う。
const qualifyGpu = process.env.RELATA_MAP_GPU === '1';
test.use({
  locale: 'en-US',
  viewport: { width: 1280, height: 900 },
  ...(qualifyGpu
    ? {
        channel: 'chromium',
        launchOptions: { args: ['--enable-gpu', '--use-angle=d3d11'] },
      }
    : {}),
});

test('NFR-05: 2,000 ノードの実際の地図 WebGL 描画を再生中に測る', async ({ page }, info) => {
  // 【なぜ】空の requestAnimationFrame の数ではなく、deck の描画命令が実際に出たコマだけを数える。
  await page.addInitScript(() => {
    let draws = 0;
    Object.defineProperty(window, 'relataMapDrawCount', { get: () => draws });
    // eslint-disable-next-line @typescript-eslint/unbound-method -- 描画時の文脈を下で call に渡す
    const builtin = WebGL2RenderingContext.prototype.drawElementsInstanced;
    WebGL2RenderingContext.prototype.drawElementsInstanced = function (
      this: WebGL2RenderingContext,
      mode: number,
      count: number,
      type: number,
      offset: number,
      primcount: number,
    ) {
      if (
        this.canvas instanceof HTMLCanvasElement &&
        this.canvas.id === 'deckgl-overlay' &&
        count > 0 &&
        primcount >= 2000
      )
        draws++;
      builtin.call(this, mode, count, type, offset, primcount);
    };
  });
  await startApp(page);
  await openProject(page, project(2000));
  const canvas = page.locator('#deckgl-overlay');
  await expect(canvas).toBeVisible();
  const drawCount = () =>
    page.evaluate(() => {
      const value: unknown = Object.getOwnPropertyDescriptor(window, 'relataMapDrawCount')?.get?.();
      return typeof value === 'number' ? value : 0;
    });
  await expect.poll(drawCount).toBeGreaterThan(0);
  const cancelMetrics = page.getByRole('button', { name: /Cancel.*metrics/u });
  // 【なぜ】見えた直後に指標の計算が終わると、ボタンが消えて click が時間切れまで待ってしまう（T3-08 で発生）。
  //   止める操作は測定の前の片付けなので、間に合わなければ（計算が終わっていれば）それでよい。
  if (await cancelMetrics.isVisible())
    await cancelMetrics.click({ timeout: 5_000 }).catch(() => undefined);
  const renderer = await canvas.evaluate((el) => {
    if (!(el instanceof HTMLCanvasElement)) return null;
    const gl = el.getContext('webgl2');
    const debug = gl?.getExtension('WEBGL_debug_renderer_info');
    if (debug === undefined || debug === null) return null;
    const name: unknown = gl?.getParameter(debug.UNMASKED_RENDERER_WEBGL);
    return typeof name === 'string' ? name : null;
  });
  const time = page.getByTestId('map-time-note');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(time).toBeVisible();
  const oldTime = await time.innerText();
  const measurement = await page.evaluate(async () => {
    const drawCount = (): number => {
      const value: unknown = Object.getOwnPropertyDescriptor(window, 'relataMapDrawCount')?.get?.();
      return typeof value === 'number' ? value : 0;
    };
    const start = performance.now();
    let last = drawCount();
    let frames = 0;
    let instances = 0;
    while (performance.now() - start < 3500) {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          resolve();
        });
      });
      const count = drawCount();
      if (count > last) frames++;
      instances += count - last;
      last = count;
    }
    const milliseconds = performance.now() - start;
    return { milliseconds, frames, draws: instances, fps: (frames * 1000) / milliseconds };
  });
  await expect(time).not.toHaveText(oldTime);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  expect(measurement.frames).toBeGreaterThan(0);
  await info.attach('map-playback.json', {
    contentType: 'application/json',
    body: JSON.stringify(
      {
        ...measurement,
        nodes: 2000,
        edges: 8000,
        fpsTargetMet: measurement.fps >= 30,
        browser: await page.evaluate(() => navigator.userAgent),
        renderer,
        method:
          'Count animation frames with a nonempty instanced WebGL draw (at least 2,000 instances) on the deck canvas during shared playback. Edge arrivals spread across 40 years, visible arrows, particles and varying cumulative node sizes, no bundling, simple background. Parallel metrics computation cancelled when present.',
      },
      null,
      2,
    ),
  });
  if (qualifyGpu) {
    expect(renderer).toBeTruthy();
    expect(renderer).not.toMatch(/swiftshader|software/iu);
    expect(measurement.fps).toBeGreaterThanOrEqual(30);
  }
});

test('NFR-03: 5,000 ノード、20,000 エッジの地図を操作できる', async ({ page }, info) => {
  await startApp(page);
  await openProject(page, project(5000));
  const map = page.locator('.map-engine');
  await expect(map.locator('#deckgl-overlay')).toBeVisible();
  const viewport = async () => {
    const text = await readAutosave(page);
    const saved: unknown = text === null ? null : JSON.parse(text);
    if (!isPlainObject(saved) || !isPlainObject(saved.view) || !isPlainObject(saved.view.map))
      return null;
    return isPlainObject(saved.view.map.viewport) ? saved.view.map.viewport : null;
  };
  await expect.poll(viewport, { timeout: 60_000 }).toMatchObject({ lon: 0, zoom: 3 });
  const before = await map.screenshot();
  const start = performance.now();
  await page.getByRole('button', { name: 'Zoom the map in', exact: true }).click();
  await expect.poll(async () => (await map.screenshot()).equals(before)).toBe(false);
  const zoomScreenshotChangedMs = performance.now() - start;
  await expect.poll(viewport, { timeout: 30_000 }).toMatchObject({ zoom: 4 });
  const box = await map.boundingBox();
  if (box === null) throw new Error('No map bounds');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 70, box.y + box.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect
    .poll(async () => {
      const lon = (await viewport())?.lon;
      return typeof lon === 'number' ? Math.abs(lon) : 0;
    })
    .toBeGreaterThan(0.1);
  const finalViewport = await viewport();
  expect(finalViewport).toHaveProperty('zoom', 4);
  await info.attach('map-size.json', {
    contentType: 'application/json',
    body: JSON.stringify(
      {
        nodes: 5000,
        edges: 20000,
        zoomScreenshotChangedMs,
        finalViewport,
        browser: await page.evaluate(() => navigator.userAgent),
      },
      null,
      2,
    ),
  });
});
