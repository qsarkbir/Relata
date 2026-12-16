/**
 * 地図の書き出し（T3-06b）の E2E。FR-OUT-06、FR-MP-05、NFR-02、NFR-09。D-60。
 *
 * 入口は本物の画面（「書き出し」のダイアログの「地図」の欄）。OpenStreetMap には通信せず、
 * タイルは `fixtures.ts` のスタブ（小さな PNG）に差し替わる。
 */
/// <reference lib="dom" />
import { readFileSync } from 'node:fs';
import { expect, siteHost, solidTilePng, test, type Page } from './fixtures';
import { gregorianToJdn } from '../../src/core/time';
import { chooseExport, exportRunButton, openProject, startApp, waitForMapTiles } from './support';

test.use({ locale: 'ja-JP' });

const arabic = 'ابن عسكر (2026)';
/** `fixtures.ts` が OSM のタイルの代わりに返す色。 */
const OSM_STUB_RGB = [200, 120, 80] as const;

interface Options {
  background: 'osm' | 'simple';
  /** 座標のないノードを 1 つ足す。 */
  unplaced?: boolean;
}

/** 地図のタブを開いた状態で保存した、座標つきのプロジェクト。ラベルは全部出す。 */
function project({ background, unplaced = false }: Options) {
  const nodes = [
    { id: 'west', label: arabic, geo: { kind: 'point', lat: 30, lon: 30 } },
    { id: 'east', label: 'Baghdad', geo: { kind: 'point', lat: 30, lon: 36 } },
    ...(unplaced ? [{ id: 'nowhere', label: 'Nowhere' }] : []),
  ].map((node) => ({ ...node, type: 'place', attrs: {} }));
  return {
    name: 'map-export.relata.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        app: 'Relata',
        formatVersion: 3,
        savedAt: '2026-11-29T00:00:00.000Z',
        dataset: {
          graphMode: 'directed',
          nodeTypes: [{ id: 'place', label: '場所' }],
          nodes,
          edges: [
            { id: 'e1', source: 'west', target: 'east', weight: 3, directed: true, attrs: {} },
            ...(unplaced
              ? [
                  {
                    id: 'e2',
                    source: 'east',
                    target: 'nowhere',
                    weight: 1,
                    directed: true,
                    attrs: {},
                  },
                ]
              : []),
          ],
          schema: [],
          meta: { title: 'Map export' },
        },
        view: {
          workspace: { mainView: 'map', tab: 'table', open: false, height: 250 },
          map: { background, viewport: { lon: 33, lat: 30, zoom: 5 }, labels: 'all' },
        },
      }),
    ),
  };
}

/** 地図の枠（MapLibre の canvas と、ラベルの SVG）が出るまで待つ。 */
async function waitForMap(page: Page): Promise<void> {
  await expect(page.locator('.map-engine canvas')).toHaveCount(2);
  await expect(page.locator('.relata-map-labels text')).toHaveCount(2);
}

/** PNG の幅と高さ（IHDR）。 */
function pngSize(buffer: Buffer): { width: number; height: number } {
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

/** 書き出しのダイアログで、地図のボタンを押してファイルを受け取る。 */
async function saveMap(page: Page, kind: 'SVG' | 'PNG'): Promise<{ name: string; data: Buffer }> {
  const dialog = await chooseExport(page, {
    target: 'map',
    format: kind === 'SVG' ? 'svg' : 'png',
  });
  const downloading = page.waitForEvent('download');
  await exportRunButton(dialog).click();
  const download = await downloading;
  const path = await download.path();
  return { name: download.suggestedFilename(), data: readFileSync(path) };
}

/** PNG の領域の画素を数える（ブラウザで復号する）。 */
async function pixelStats(
  page: Page,
  png: Buffer,
  region: { x: number; y: number; width: number; height: number },
  match: 'dark' | 'stub',
): Promise<number> {
  return page.evaluate(
    async ({ data, area, kind, stub }) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext('2d');
      if (ctx === null) throw new Error('2D の文脈を作れません');
      ctx.drawImage(image, 0, 0);
      const { data: pixels } = ctx.getImageData(area.x, area.y, area.width, area.height);
      let n = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const [r = 0, g = 0, b = 0] = [pixels[i], pixels[i + 1], pixels[i + 2]];
        if (
          kind === 'dark'
            ? r < 100 && g < 100 && b < 100
            : r === stub[0] && g === stub[1] && b === stub[2]
        )
          n++;
      }
      return n;
    },
    { data: png.toString('base64'), area: region, kind: match, stub: OSM_STUB_RGB },
  );
}

test.describe('FR-OUT-06: 地図の書き出し', () => {
  test('FR-OUT-06・NFR-09: ダイアログから地図の SVG を保存でき、右書きのラベルに direction="rtl" が付く', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(page, project({ background: 'simple' }));
    await waitForMap(page);
    const file = await saveMap(page, 'SVG');
    expect(file.name).toMatch(/^Map_export-\d{4}-\d{2}-\d{2}-map\.svg$/u);
    const svg = file.data.toString('utf8');
    expect(svg.startsWith('<?xml')).toBe(true);
    // 簡易背景（海と陸地）、点 2 つ、エッジ 1 本、Natural Earth の出典。
    expect(svg).toContain('id="sea"');
    expect(svg).toMatch(/id="land-0"/u);
    expect(svg.match(/<circle [^>]*data-id=/gu)).toHaveLength(2);
    expect(svg).toContain('Natural Earth');
    const label = /<text[^>]*direction="rtl"[^>]*>([^<]*)<\/text>/u.exec(svg);
    expect(label?.[0]).toContain('unicode-bidi="embed"');
    expect(label?.[1]).toBe(arabic);
  });

  test('FR-OUT-06: 地図の PNG を保存でき、寸法は倍率（1 倍・4 倍）に合う', async ({ page }) => {
    // 【なぜ】地図は全面（D-62）。4 倍が GPU の描ける大きさの上限（環境で 4096 px など）に収まる窓にする。
    await page.setViewportSize({ width: 960, height: 720 });
    await startApp(page);
    await openProject(page, project({ background: 'simple' }));
    await waitForMap(page);
    const dialog = await chooseExport(page, { target: 'map', format: 'png' });
    const frame = await page.locator('.map-engine').boundingBox();
    if (frame === null) throw new Error('地図の枠がありません');
    const sizes: { width: number; height: number }[] = [];
    for (const scale of ['1', '4']) {
      await dialog.getByLabel('PNG の倍率').selectOption(scale);
      const file = await saveMap(page, 'PNG');
      expect(file.name).toMatch(/-map\.png$/u);
      sizes.push(pngSize(file.data));
    }
    const [one, four] = sizes;
    if (one === undefined || four === undefined) throw new Error('寸法がありません');
    // 1 倍は、地図の枠（と凡例の欄）の大きさ。4 倍は縦横とも 4 倍（切り上げの誤差は 4 px 以内）。
    expect(one.width).toBeGreaterThanOrEqual(Math.floor(frame.width));
    expect(one.height).toBeGreaterThanOrEqual(Math.floor(frame.height));
    expect(Math.abs(four.width - one.width * 4)).toBeLessThanOrEqual(4);
    expect(Math.abs(four.height - one.height * 4)).toBeLessThanOrEqual(4);
  });

  test('FR-OUT-06・NFR-02: タイルの背景で書き出しても、タイルの要求は増えず、今のタイルが画像に入る', async ({
    page,
  }) => {
    const tiles: string[] = [];
    const external: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.hostname === 'tile.openstreetmap.org') tiles.push(url.href);
      else if (url.hostname !== siteHost() && url.protocol.startsWith('http'))
        external.push(url.href);
    });
    await startApp(page);
    await openProject(page, project({ background: 'osm' }));
    await waitForMap(page);
    // 画面が頼んだタイルを読み終えてから数える（分かれて届く後の組を、書き出しのせいと誤らない）。
    await waitForMapTiles(page);
    const before = tiles.length;
    expect(before).toBeGreaterThan(0);
    const dialog = await chooseExport(page, { target: 'map', format: 'png' });
    // タイルの背景のときの注意（今のタイルを拡大する。新しく取りに行かない）を示す。
    await expect(dialog.getByText('タイルを新しく取りに行きません')).toBeVisible();
    // 凡例と出典表記を外し、画像を地図の枠だけにする（帰属表示を確かめやすくする）。
    await dialog.getByRole('checkbox', { name: /凡例を含める/u }).uncheck();
    await dialog.getByRole('checkbox', { name: /出典を含める/u }).uncheck();
    await dialog.getByLabel('PNG の倍率').selectOption('4');
    const file = await saveMap(page, 'PNG');
    await page.waitForTimeout(800);
    expect(tiles.length).toBe(before);
    expect(external).toEqual([]);
    const { width, height } = pngSize(file.data);
    // タイルの色（スタブ）が画像の広い範囲に残っている = 今のタイルを拡大して使った。
    const stub = await pixelStats(page, file.data, { x: 0, y: 0, width, height }, 'stub');
    expect(stub).toBeGreaterThan((width * height) / 10);
    // 帰属表示「© OpenStreetMap contributors」が画像の右下に入っている（暗い文字の画素がある）。
    const scale = 4;
    const corner = {
      x: width - 220 * scale,
      y: height - 24 * scale,
      width: 220 * scale,
      height: 24 * scale,
    };
    expect(await pixelStats(page, file.data, corner, 'dark')).toBeGreaterThan(40);
  });

  test('FR-OUT-06: タイルを読み込んでいる途中で書き出しても、読み終えるのを待ち、タイルの欠けない画像になる', async ({
    page,
  }) => {
    // タイルの応答を止めておき、書き出しのボタンを押してから返す（読み込みの途中で書き出す状況を作る）。
    // 【なぜ】以前は押した直後の描画を写したので、届いていないタイルが画像から欠けた。今は MapLibre が
    //   読み終えて静止する（`idle`）のを待ってから写す。
    // 止めている応答の続き。`release` で一度に全部を返し、それより後の要求は止めない。
    const held: (() => void)[] = [];
    let open = false;
    const release = (): void => {
      open = true;
      for (const resume of held.splice(0)) resume();
    };
    const stubTile = solidTilePng(...OSM_STUB_RGB);
    // 【なぜ】ページの route は、fixtures の context の route より先に効く。
    await page.route('https://tile.openstreetmap.org/**', async (route) => {
      if (!open)
        await new Promise<void>((resume) => {
          held.push(resume);
        });
      await route.fulfill({ status: 200, contentType: 'image/png', body: stubTile });
    });
    await startApp(page);
    await openProject(page, project({ background: 'osm' }));
    await waitForMap(page);
    await expect(page.locator('.map-engine')).toHaveAttribute('aria-busy', 'true');
    const dialog = await chooseExport(page, { target: 'map', format: 'png' });
    await dialog.getByRole('checkbox', { name: /凡例を含める/u }).uncheck();
    await dialog.getByRole('checkbox', { name: /出典を含める/u }).uncheck();
    const downloading = page.waitForEvent('download');
    await exportRunButton(dialog).click();
    release();
    const download = await downloading;
    const data = readFileSync(await download.path());
    const { width, height } = pngSize(data);
    // ほぼ全面がタイルの色（点・線・文字・帰属表示の分だけ欠ける）。読み終える前に写すと 0 に近い。
    const stub = await pixelStats(page, data, { x: 0, y: 0, width, height }, 'stub');
    expect(stub).toBeGreaterThan(width * height * 0.9);
  });

  test('FR-OUT-06・NFR-02: タイル背景の PNG の書き出しでは、陸地のデータ（land-50m.geojson）を要求しない', async ({
    page,
  }) => {
    const lands: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/geo/land-50m')) lands.push(request.url());
    });
    await startApp(page);
    await openProject(page, project({ background: 'osm' }));
    await waitForMap(page);
    await page.waitForTimeout(500);
    expect(lands).toEqual([]);
    const file = await saveMap(page, 'PNG');
    expect(pngSize(file.data).width).toBeGreaterThan(100);
    expect(lands).toEqual([]);
    // SVG は簡易背景を描くので、陸地を読む（同じサイトの `public/geo/` だけ）。
    await saveMap(page, 'SVG');
    expect(lands.length).toBeGreaterThan(0);
  });

  test('FR-OUT-06: 簡易背景の PNG にも、帰属表示（Natural Earth）が入る', async ({ page }) => {
    await startApp(page);
    await openProject(page, project({ background: 'simple' }));
    await waitForMap(page);
    const dialog = await chooseExport(page, { target: 'map', format: 'png' });
    await dialog.getByRole('checkbox', { name: /凡例を含める/u }).uncheck();
    await dialog.getByRole('checkbox', { name: /出典を含める/u }).uncheck();
    await dialog.getByLabel('PNG の倍率').selectOption('2');
    const file = await saveMap(page, 'PNG');
    const { width, height } = pngSize(file.data);
    const corner = { x: width - 160 * 2, y: height - 24 * 2, width: 160 * 2, height: 24 * 2 };
    expect(await pixelStats(page, file.data, corner, 'dark')).toBeGreaterThan(20);
  });

  test('FR-OUT-06・FR-MP-05: タイルの背景の SVG にタイルは含まれず、座標のないノードの行と出典が入る', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(page, project({ background: 'osm', unplaced: true }));
    await waitForMap(page);
    const file = await saveMap(page, 'SVG');
    const svg = file.data.toString('utf8');
    expect(svg).not.toContain('OpenStreetMap');
    expect(svg).not.toContain('<image');
    expect(svg).toContain('id="land-0"');
    // 凡例の欄に「地図に載らないノード 1 件（欠損 1）、片端が座標なしのエッジ 1 件」の 1 行と、出典。
    expect(svg).toMatch(/地図に載らないノード 1 件（[^）]*1）、片端が座標なしのエッジ 1 件/u);
    expect(svg).toContain('地図の背景: Natural Earth');
    expect(svg).toContain('画面のタイルは含まれません');
  });
});

/** 再生の時刻で、ノード `late` が 1503 年から現れる地図（時刻 1501 では `late` は薄い）。 */
function timedProject() {
  const date = (year: number) => ({
    earliest: gregorianToJdn(year, 1, 1),
    latest: gregorianToJdn(year, 1, 1),
    label: String(year),
    certainty: 'certain',
    calendar: 'gregorian',
  });
  const nodes = [
    { id: 'early', label: 'Early', lon: 30, lat: 30, time: { kind: 'span', start: date(1501) } },
    { id: 'late', label: 'Late', lon: 36, lat: 30, time: { kind: 'span', start: date(1503) } },
  ].map(({ id, label, lon, lat, time }) => ({
    id,
    label,
    type: 'place',
    attrs: {},
    geo: { kind: 'point', lat, lon },
    time,
  }));
  return {
    name: 'map-export-time.relata.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        app: 'Relata',
        formatVersion: 3,
        savedAt: '2026-11-29T00:00:00.000Z',
        dataset: {
          graphMode: 'directed',
          nodeTypes: [{ id: 'place', label: 'Place' }],
          nodes,
          edges: [
            {
              id: 'e1',
              source: 'early',
              target: 'late',
              weight: 1,
              directed: true,
              attrs: {},
              time: { kind: 'span', start: date(1501), end: date(1504) },
            },
          ],
          schema: [],
          meta: { title: 'Map export time' },
        },
        view: {
          timeline: { target: 'edge', width: 1 },
          workspace: { mainView: 'map', tab: 'timeline', open: true, height: 250 },
          map: { background: 'simple', viewport: { lon: 33, lat: 30, zoom: 5 }, labels: 'all' },
        },
      }),
    ),
  };
}

test.describe('FR-OUT-06: 再生中の地図の書き出し', () => {
  test.use({ locale: 'en-US', viewport: { width: 1280, height: 900 } });

  test('FR-OUT-06・FR-MP-03: 再生中の SVG は、点とラベルが同じコマ（時刻の外は両方とも薄い）で、時刻を進めると両方とも戻る', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(page, timedProject());
    await expect(page.locator('.map-engine canvas')).toHaveCount(2);
    const slider = page.getByRole('slider', { name: 'Time', exact: true });
    const note = page.getByTestId('time-state');
    const exportSvg = async (): Promise<string> => {
      const dialog = await chooseExport(page, { target: 'map', format: 'svg' });
      const downloading = page.waitForEvent('download');
      await dialog.getByRole('button', { name: 'Export as SVG', exact: true }).click();
      const path = await (await downloading).path();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      return readFileSync(path, 'utf8');
    };
    await slider.fill('0');
    await expect(note).toContainText('1501');
    await expect(page.locator('.relata-map-labels text')).toHaveCount(2);
    await expect
      .poll(() =>
        page
          .locator('.relata-map-labels text[data-out-of-time], .relata-map-labels text[opacity]')
          .count(),
      )
      .toBe(1);
    const early = await exportSvg();
    // 時刻の外の `late` は、点もラベルも薄い（同じ写しから作るので、どちらかだけが薄くはならない）。
    expect(early).toMatch(/<circle [^>]*data-id="late"[^>]*data-out-of-time="true"/u);
    expect(early).toMatch(/<text[^>]*data-out-of-time="true"[^>]*>Late<\/text>/u);
    expect(early).not.toMatch(/<circle [^>]*data-id="early"[^>]*data-out-of-time/u);
    await slider.fill('2');
    await expect(note).toContainText('1503');
    await expect.poll(() => page.locator('.relata-map-labels text[opacity]').count()).toBe(0);
    const later = await exportSvg();
    expect(later).not.toContain('data-out-of-time="true"');
  });
});
