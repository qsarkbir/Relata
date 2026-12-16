/**
 * 凡例と出典表記だけの書き出し（T3-06c）の E2E。FR-OUT-09、NFR-02、NFR-09。
 *
 * 入口は本物の画面（「書き出し」のダイアログ）。地図のタイルは `fixtures.ts` のスタブに差し替わる。
 */
/// <reference lib="dom" />
import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from './fixtures';
import { chooseExport, exportRunButton, openProject, startApp, waitForMapTiles } from './support';

test.use({ locale: 'ja-JP' });

/** ボタンを押して、保存されたファイルの名前と中身（文字列）を返す。 */
async function save(page: Page, button: Locator): Promise<{ name: string; text: string }> {
  const pending = page.waitForEvent('download');
  await button.click();
  const file = await pending;
  return { name: file.suggestedFilename(), text: readFileSync(await file.path(), 'utf8') };
}

/** SVG の `<g id="…legend">` の中の文字を、順に取り出す。 */
function legendTexts(svg: string): string[] {
  const start = svg.search(/<g id="[^"]*legend"/u);
  // 凡例の <g> が無ければ、空の一覧で黙って通さず、原因の分かる失敗にする。
  if (start === -1) throw new Error('凡例の <g id="…legend"> がありません');
  const end = svg.indexOf('</g>', start);
  return [...svg.slice(start, end).matchAll(/<text[^>]*>([^<]*)<\/text>/gu)].map((m) => m[1] ?? '');
}

/** ブラウザに SVG を XML として読ませ、壊れていないか確かめる。 */
async function parsesAsXml(page: Page, svg: string): Promise<boolean> {
  return page.evaluate((text) => {
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    return (
      doc.documentElement.nodeName === 'svg' && doc.getElementsByTagName('parsererror').length === 0
    );
  }, svg);
}

const arabic = 'ابن عسكر (2026)';

/** 地図のタブを開いた状態で保存した、座標つきのプロジェクト（型のラベルはアラビア文字）。 */
function mapProject(background: 'osm' | 'simple') {
  return {
    name: 'legend-export.relata.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        app: 'Relata',
        formatVersion: 3,
        savedAt: '2026-11-30T00:00:00.000Z',
        dataset: {
          graphMode: 'directed',
          nodeTypes: [{ id: 'place', label: arabic }],
          nodes: [
            { id: 'west', label: 'Fez', geo: { kind: 'point', lat: 34, lon: -5 } },
            { id: 'east', label: 'Tunis', geo: { kind: 'point', lat: 36.8, lon: 10.2 } },
          ].map((node) => ({ ...node, type: 'place', attrs: {} })),
          edges: [
            { id: 'e1', source: 'west', target: 'east', weight: 2, directed: true, attrs: {} },
          ],
          schema: [],
          meta: { title: 'Legend export' },
        },
        view: {
          workspace: { mainView: 'map', tab: 'table', open: false, height: 250 },
          map: { background, viewport: { lon: 3, lat: 35, zoom: 4 } },
        },
      }),
    ),
  };
}

test.describe('FR-OUT-09: 凡例と出典表記だけの書き出し', () => {
  test('FR-OUT-09: グラフ図の凡例だけの SVG は、図の凡例と同じ文字を <text> で持ち、図の点や線を含まない', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(page, 'maghrib.relata.json');
    const dialog = await chooseExport(page, { target: 'graph', format: 'svg' });
    const figure = await save(page, exportRunButton(dialog));
    await chooseExport(page, { target: 'legend', legendOf: 'graph', format: 'svg' });
    const legend = await save(page, exportRunButton(dialog));
    expect(legend.name).toMatch(/-\d{4}-\d{2}-\d{2}-legend\.svg$/u);
    expect(legend.text.startsWith('<?xml')).toBe(true);
    expect(await parsesAsXml(page, legend.text)).toBe(true);
    // 図の凡例と同じ文字が、同じ順に入る。
    const texts = legendTexts(legend.text);
    expect(texts.length).toBeGreaterThan(3);
    expect(texts).toEqual(legendTexts(figure.text));
    expect(texts).toContain('有向（矢印の先が終点）');
    expect(texts).toContain('Relata で作成');
    // 図の点・線は入らない。
    expect(legend.text).not.toMatch(/data-id=/u);
  });

  test('FR-OUT-09: グラフ図の凡例をテキストでコピーでき、見出しと字下げした項目と出典表記が入る', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await startApp(page);
    await openProject(page, 'maghrib.relata.json');
    const dialog = await chooseExport(page, {
      target: 'legend',
      legendOf: 'graph',
      format: 'text',
    });
    await dialog.getByRole('button', { name: 'テキストでコピー', exact: true }).click();
    await expect(dialog.getByText('凡例をテキストでコピーしました。')).toBeVisible();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(text.startsWith('凡例\n\n')).toBe(true);
    expect(text).toContain('\n  有向（矢印の先が終点）\n');
    expect(text).toMatch(/\n作成日: \d{4}-\d{2}-\d{2}\n/u);
    expect(text.endsWith('Relata で作成\n')).toBe(true);
  });

  test('FR-OUT-09: 凡例も出典表記も外すと、凡例だけの書き出しは押せない', async ({ page }) => {
    await startApp(page);
    await openProject(page, 'maghrib.relata.json');
    const dialog = await chooseExport(page, { target: 'legend', legendOf: 'graph' });
    await dialog.getByLabel('凡例を含める', { exact: false }).uncheck();
    await dialog.getByLabel('出典を含める', { exact: false }).uncheck();
    // 押せない理由は、ボタンの説明（aria-describedby）として読み上げられる。
    for (const format of ['svg', 'text']) {
      await dialog.getByRole('combobox', { name: '形式', exact: true }).selectOption(format);
      const button = exportRunButton(dialog);
      await expect(button).toBeDisabled();
      await expect(button).toHaveAccessibleDescription('凡例も出典表記も選ばれていません。');
    }
    // 出典表記だけでも書き出せる（凡例の題は付かない）。
    await dialog.getByRole('combobox', { name: '形式', exact: true }).selectOption('svg');
    await dialog.getByLabel('出典を含める', { exact: false }).check();
    const credit = await save(page, exportRunButton(dialog));
    const texts = legendTexts(credit.text);
    expect(texts).not.toContain('凡例');
    expect(texts).toContain('Relata で作成');
  });

  test('FR-OUT-09・NFR-09: 地図の凡例だけの SVG は、簡易背景の出典と右書きの型名を持つ', async ({
    page,
  }) => {
    await startApp(page);
    await openProject(page, mapProject('simple'));
    await expect(page.locator('.map-engine canvas')).toHaveCount(2);
    const dialog = await chooseExport(page, { target: 'map', format: 'svg' });
    const figure = await save(page, exportRunButton(dialog));
    await chooseExport(page, { target: 'legend', legendOf: 'map', format: 'svg' });
    const legend = await save(page, exportRunButton(dialog));
    expect(legend.name).toMatch(/-map-legend\.svg$/u);
    expect(await parsesAsXml(page, legend.text)).toBe(true);
    const texts = legendTexts(legend.text);
    // 簡易背景では、図の凡例の欄（出典の行も含めて）と同じ文字が同じ順に入る。
    expect(texts.length).toBeGreaterThan(3);
    expect(texts).toEqual(legendTexts(figure.text));
    expect(texts).toContain('地図の背景: Natural Earth');
    // 凡例だけの書き出しは、画面の背景に合わせる。簡易背景ではタイルの注意書きは要らない。
    expect(texts).not.toContain('画面のタイルは含まれません');
    const rtl = /<text[^>]*direction="rtl"[^>]*>([^<]*)<\/text>/u.exec(legend.text);
    expect(rtl?.[1]).toBe(arabic);
  });

  test('FR-OUT-09・NFR-02: タイルの背景では、地図の凡例のテキストに画面の帰属表示が入り、タイルを新しく取らない', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const tiles: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).hostname === 'tile.openstreetmap.org') tiles.push(request.url());
    });
    await startApp(page);
    await openProject(page, mapProject('osm'));
    await expect(page.locator('.map-engine canvas')).toHaveCount(2);
    // 画面が頼んだタイルを読み終えてから数える（分かれて届く後の組を、書き出しのせいと誤らない）。
    await waitForMapTiles(page);
    const before = tiles.length;
    const dialog = await chooseExport(page, { target: 'legend', legendOf: 'map', format: 'text' });
    await exportRunButton(dialog).click();
    await expect(dialog.getByText('凡例をテキストでコピーしました。')).toBeVisible();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(text).toContain('地図の背景: © OpenStreetMap contributors');
    // 右書きの型名は向きの分離（U+2067 … U+2069）で囲む。
    expect(text).toContain(`  \u2067${arabic}\u2069\n`);
    expect(tiles.length).toBe(before);
  });
});
