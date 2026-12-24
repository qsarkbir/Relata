import { test, expect, type Page } from './fixtures';
import { readFileSync } from 'node:fs';
import {
  startApp,
  openProject,
  readAutosave,
  waitForAutosave,
  saveProjectFile,
  saveSvgFile,
  openGraphSettings,
  openGraphSection,
  selectNode,
  openPanelTab,
  openTextSearch,
} from './support';

test.use({ locale: 'ja-JP' });

test('FR-VG-09/11: Workerで表示し検索・選択・向きの強調と拡大・SVG保存を操作できる', async ({
  page,
}) => {
  await startApp(page);
  await openProject(page, 'maghrib.relata.json');
  const nodes = page.locator('.graph-canvas #graph-view-nodes > [data-id]');
  await expect(nodes).toHaveCount(14);
  const figure = page.getByRole('img', { name: 'ネットワーク図' });
  const initial = await figure.getAttribute('data-zoom');
  await page.getByRole('button', { name: '拡大', exact: true }).click();
  await expect(figure).not.toHaveAttribute('data-zoom', initial ?? '');
  await page.getByLabel('ノードを検索', { exact: true }).fill('ابن');
  await expect(page.locator('.graph-search-results [role="option"]').first()).toBeVisible();
  await page.locator('.graph-search-results [role="option"]').first().click();
  await expect(page.getByRole('region', { name: '選択したノードの詳細' })).toBeVisible();
  await page.getByLabel('関係の強調', { exact: true }).selectOption('out');
  await page.getByRole('button', { name: '位置を固定', exact: true }).click();
  await expect(page.getByRole('button', { name: '固定を解除', exact: true })).toBeVisible();
  await openGraphSettings(page);
  await page.getByLabel('ラベル', { exact: true }).selectOption('selected');
  const selectedLabel = await page
    .locator('.graph-canvas #graph-view-labels text')
    .allTextContents();
  expect(selectedLabel.length).toBeGreaterThan(0);
  const download = page.waitForEvent('download');
  await saveSvgFile(page);
  const file = await download;
  const path = await file.path();
  const svg = readFileSync(path, 'utf8');
  expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
  expect(svg).not.toContain('class="selected"');
  for (const label of selectedLabel) expect(svg).toContain(label);
});

/** 復元の前後で比べる、描画に使った値。 */
interface Placement {
  /** svg の viewBox（枠の大きさを丸めた値）。 */
  viewBox: string | null;
  /** svg の data-zoom（保存した viewport の倍率）。 */
  zoom: string | null;
  /** ノードの中心の、svg の座標系での位置（viewport のパンと倍率を適用した後、枠の大きさに依存しない値）。 */
  user: { x: number; y: number };
  /** ノードの中心の、画面上の位置（図の枠の左上から）。 */
  screen: { x: number; y: number };
}

/**
 * ノードの描画位置を、svg の座標系と画面の両方で返す。
 *
 * 【なぜ】復元の正しさは「保存した viewport と配置が戻ったか」で確かめる。それは svg の座標系での位置
 * （`<g>` の translate/scale を適用した値）に現れ、枠の大きさに左右されない。画面上の位置は、
 * 周りの部品の幅や高さが小数のpxだけ変わると、viewBox を整数に丸めた分と合わせて動くため、
 * 補助の確認（半ピクセルの許容）に使う。
 * @param page - ページ
 * @param id - ノードの ID
 * @returns viewBox・倍率・svg 座標での中心・画面での中心
 */
async function placement(page: Page, id: string): Promise<Placement> {
  const result = await page.evaluate((nodeId) => {
    const svg = document.querySelector('.graph-canvas svg');
    const group = svg?.querySelector(':scope > g');
    const node = document.querySelector(`.graph-canvas #graph-view-nodes > [data-id="${nodeId}"]`);
    if (!(svg instanceof SVGSVGElement) || !(group instanceof SVGGElement)) return null;
    if (!(node instanceof SVGGraphicsElement)) return null;
    const bbox = node.getBBox();
    // 【なぜ】getBBox は <g> の内側の座標。親の transform（translate と scale）を掛けて svg の座標にする。
    const m = group.transform.baseVal.consolidate()?.matrix;
    if (m === undefined) return null;
    const cx = bbox.x + bbox.width / 2;
    const cy = bbox.y + bbox.height / 2;
    const rect = node.getBoundingClientRect();
    const frameRect = svg.getBoundingClientRect();
    return {
      viewBox: svg.getAttribute('viewBox'),
      zoom: svg.getAttribute('data-zoom'),
      user: { x: m.a * cx + m.e, y: m.d * cy + m.f },
      screen: {
        x: rect.x + rect.width / 2 - frameRect.x,
        y: rect.y + rect.height / 2 - frameRect.y,
      },
    };
  }, id);
  if (result === null) throw new Error('placement');
  return result;
}

/**
 * 復元後の描画位置が、保存前と一致することを確かめる。
 *
 * - viewBox・data-zoom・svg 座標での位置は、厳密に（1e-6 の誤差まで）一致するはず。
 * - 画面上の位置は 0.5px 未満の差を許す。【なぜ】CI（別のフォント）では、再読み込みの前後で周りの部品の
 *   高さが小数のpx（0.1px 程度）変わることがあり、枠の大きさが小数で変わる。viewBox は枠を整数に
 *   丸めた値なので、svg が縮尺を 0.0002 倍ほど変えて描き、ノードの画面位置が 0.05px ずれる。
 *   復元の失敗（パンや倍率が戻らない）は数px以上のずれになるので、0.5px で見分けられる。
 * @param page - ページ
 * @param before - 保存前の値
 */
async function expectRestored(page: Page, before: Placement): Promise<void> {
  await expect
    .poll(async () => {
      const after = await placement(page, 'p1');
      return {
        zoom: after.zoom === before.zoom,
        userX: Math.abs(after.user.x - before.user.x) < 1e-6,
        userY: Math.abs(after.user.y - before.user.y) < 1e-6,
        screenX: Math.abs(after.screen.x - before.screen.x) < 0.5,
        screenY: Math.abs(after.screen.y - before.screen.y) < 0.5,
      };
    })
    .toEqual({ zoom: true, userX: true, userY: true, screenX: true, screenY: true });
}

test('FR-PJ-01/02 / NFR-08: 配置・固定点・拡大と表示設定をファイルと自動保存から復元する', async ({
  page,
}) => {
  await startApp(page);
  await openProject(page, 'maghrib.relata.json');
  await expect(page.locator('.graph-canvas #graph-view-nodes > [data-id]')).toHaveCount(14);
  await selectNode(page, 'p6');
  await page.getByRole('button', { name: '位置を固定', exact: true }).click();
  await openGraphSettings(page);
  await page.getByLabel('向きの表現').selectOption('gradient');
  await page.getByLabel('ラベル', { exact: true }).selectOption('selected');
  await page.getByRole('button', { name: '拡大', exact: true }).click();
  const zoom = await page.getByRole('img', { name: 'ネットワーク図' }).getAttribute('data-zoom');
  const before = await placement(page, 'p1');
  const download = page.waitForEvent('download');
  await saveProjectFile(page);
  const file = await download;
  const path = await file.path();
  const text = readFileSync(path, 'utf8');
  expect(text).toContain('"fixed":true');
  expect(text).toContain('"graphOptions"');
  await waitForAutosave(page);
  await expect.poll(() => readAutosave(page)).toContain('"direction":"gradient"');
  await page.reload();
  await openGraphSettings(page);
  await expect(page.getByLabel('向きの表現')).toHaveValue('gradient');
  await expect(page.getByRole('img', { name: 'ネットワーク図' })).toHaveAttribute(
    'data-zoom',
    zoom ?? '',
  );
  await expectRestored(page, before);
  await openProject(page, {
    name: 'saved.json',
    mimeType: 'application/json',
    buffer: Buffer.from(text),
  });
  await expect(page.getByLabel('ラベル', { exact: true })).toHaveValue('selected');
  await expect(page.getByRole('img', { name: 'ネットワーク図' })).toHaveAttribute(
    'data-zoom',
    zoom ?? '',
  );
  await expectRestored(page, before);
});

test('FR-VG-11 / NFR-08: ドラッグした位置を固定し、ファイルと再配置で保つ', async ({ page }) => {
  await startApp(page);
  await openProject(page, 'maghrib.relata.json');
  const nodes = page.locator('.graph-canvas #graph-view-nodes > [data-id]');
  await expect(nodes).toHaveCount(14);
  const node = nodes.first();
  const id = await node.getAttribute('data-id');
  if (id === null) throw new Error('node');
  const saveGraph = async () => {
    const download = page.waitForEvent('download');
    await saveProjectFile(page);
    const path = await (await download).path();
    const text = readFileSync(path, 'utf8');
    // 【なぜ】アプリ自身が保存したJSONから、このテストが比較する項目だけを読む。
    const saved = JSON.parse(text) as {
      view: { graph: { positions: { id: string; x: number; y: number; fixed: boolean }[] } };
    };
    const position = saved.view.graph.positions.find((p) => p.id === id);
    if (position === undefined) throw new Error('saved position');
    return { text, position };
  };
  const initial = await saveGraph();
  // 【なぜ】設定欄が増えても、画面外の座標へmouse操作を送らない。
  await node.scrollIntoViewIfNeeded();
  const box = await node.boundingBox();
  if (box === null) throw new Error('box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 35, box.y + box.height / 2 + 20, { steps: 4 });
  await page.mouse.up();
  await selectNode(page, id);
  await expect(page.getByRole('button', { name: '固定を解除', exact: true })).toBeVisible();
  const before = await saveGraph();
  expect(before.position.fixed).toBe(true);
  expect(
    Math.abs(before.position.x - initial.position.x) +
      Math.abs(before.position.y - initial.position.y),
  ).toBeGreaterThan(0);
  await openGraphSettings(page);
  await page.getByRole('button', { name: '再配置する', exact: true }).click();
  await expect(page.locator('.graph-view .view-status[role="status"]')).toContainText(
    'ノードを表示',
  );
  const after = await saveGraph();
  // 【なぜ】画面のスクロール量ではなく、保存されるworld座標と固定フラグを比較する。
  expect(after.position).toEqual(before.position);
  await openProject(page, {
    name: 'dragged.json',
    mimeType: 'application/json',
    buffer: Buffer.from(after.text),
  });
  await expect(page.locator('.task-panel')).toBeHidden();
  await selectNode(page, id);
  await expect(page.getByRole('button', { name: '固定を解除', exact: true })).toBeVisible();
});

test('FR-VG-03/04/08/09: 次数サイズ・属性色・型形・スケールとpxを選び、入出を異色で描いて保存する', async ({
  page,
}) => {
  await startApp(page);
  await openProject(page, 'maghrib.relata.json');
  await expect(page.locator('.graph-canvas #graph-view-nodes > [data-id]')).toHaveCount(14);
  await openGraphSection(page, '見た目');
  await page.getByLabel('ノードサイズの元', { exact: true }).selectOption('metric:degree');
  await page.getByLabel('サイズのスケール', { exact: true }).selectOption('log');
  await page.getByLabel('ノード最小半径', { exact: true }).fill('5');
  await page.getByLabel('ノード最大半径', { exact: true }).fill('20');
  await page.getByLabel('ノード色の元', { exact: true }).selectOption('attr:地名');
  await page.getByLabel('ノード形の元', { exact: true }).selectOption('nodeType');
  await page.getByLabel('線幅のスケール', { exact: true }).selectOption('linear');
  await page.getByLabel('エッジ最小幅', { exact: true }).fill('0.5');
  await page.getByLabel('エッジ最大幅', { exact: true }).fill('5');
  await selectNode(page, 'p6');
  const edges = page.locator('.graph-canvas #graph-view-edges');
  await expect(edges.locator('[stroke="#d55e00"]')).not.toHaveCount(0);
  await expect(edges.locator('[stroke="#0072b2"]')).not.toHaveCount(0);
  await expect(edges.locator('[stroke="#7b3294"]')).not.toHaveCount(0);
  const download = page.waitForEvent('download');
  await saveProjectFile(page);
  const path = await (await download).path();
  const saved = readFileSync(path, 'utf8');
  expect(saved).toContain('"metric":"degree"');
  expect(saved).toContain('"attr":"地名"');
  expect(saved).toContain('"scale":"log"');
  await openProject(page, {
    name: 'appearance.json',
    mimeType: 'application/json',
    buffer: Buffer.from(saved),
  });
  await expect(page.locator('.task-panel')).toBeHidden();
  await expect(page.getByLabel('ノードサイズの元', { exact: true })).toHaveValue('metric:degree');
  await expect(page.getByLabel('ノード最大半径', { exact: true })).toHaveValue('20');
  await page.getByLabel('ノード最小半径', { exact: true }).fill('30');
  await expect(page.getByRole('alert').filter({ hasText: '最小を最大以下' })).toBeVisible();
});

test('FR-VG-11: 再配置の応答待ち中でも固定・解除を失わず、進行表示を残さない', async ({ page }) => {
  // 【なぜ】Worker要求を明示的に保留する。計算速度に依存せず、固定操作との競合を再現する。
  await page.addInitScript(`
    const NativeWorker = window.Worker;
    let hold = false;
    let pending = [];
    window.addEventListener('relata-test-hold-layout', () => { hold = true; });
    window.addEventListener('relata-test-release-layout', () => {
      hold = false;
      const calls = pending;
      pending = [];
      calls.forEach(call => call());
    });
    window.Worker = class extends NativeWorker {
      constructor(...args) {
        super(...args);
        const send = this.postMessage.bind(this);
        this.postMessage = (...message) => {
          if (hold) pending.push(() => send(...message));
          else send(...message);
        };
      }
    };
  `);
  await startApp(page);
  await openProject(page, 'maghrib.relata.json');
  await expect(page.locator('.graph-canvas #graph-view-nodes > [data-id]')).toHaveCount(14);
  await selectNode(page, 'p6');
  for (const fixed of [true, false]) {
    await openGraphSettings(page);
    await page.evaluate(() => window.dispatchEvent(new Event('relata-test-hold-layout')));
    await page.getByRole('button', { name: '再配置する', exact: true }).click();
    await expect(
      page.getByRole('status').filter({ hasText: '配置を計算しています' }),
    ).toBeVisible();
    // 固定の操作は「詳細」にある（D-63）。
    await openPanelTab(page, '詳細');
    await page
      .getByRole('button', {
        name: fixed ? '位置を固定' : '固定を解除',
        exact: true,
      })
      .click();
    await page.evaluate(() => window.dispatchEvent(new Event('relata-test-release-layout')));
    await expect(page.locator('.task-panel')).toBeHidden();
    await expect(
      page.getByRole('button', {
        name: fixed ? '固定を解除' : '位置を固定',
        exact: true,
      }),
    ).toBeVisible();
    const download = page.waitForEvent('download');
    await saveProjectFile(page);
    const path = await (await download).path();
    const saved: unknown = JSON.parse(readFileSync(path, 'utf8'));
    expect(saved).toMatchObject({
      view: {
        graph: {
          positions: expect.arrayContaining([expect.objectContaining({ id: 'p6', fixed })]),
        },
      },
    });
  }
});

test('FR-VG-11: ホイールで拡大してもページはスクロールしない', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await startApp(page);
  await openProject(page, 'maghrib.relata.json');
  const figure = page.getByRole('img', { name: 'ネットワーク図' });
  await expect(page.locator('.graph-canvas #graph-view-nodes > [data-id]')).toHaveCount(14);
  await figure.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  const zoom = await figure.getAttribute('data-zoom');
  const box = await figure.boundingBox();
  if (box === null) throw new Error('figure box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -300);
  await expect(figure).not.toHaveAttribute('data-zoom', zoom ?? '');
  // 【なぜ】React の onWheel は passive なので、以前は拡大と同時にページもスクロールしていた。
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
});

test('FR-VG-11: 窓の高さが変わると図の描画範囲が追従し、表示の設定を開閉できる', async ({
  page,
}) => {
  await startApp(page);
  await openProject(page, 'maghrib.relata.json');
  const figure = page.getByRole('img', { name: 'ネットワーク図' });
  await expect(page.locator('.graph-canvas #graph-view-nodes > [data-id]')).toHaveCount(14);
  // 【なぜ】D-49: 図の高さは窓の高さで決まる（右下のつまみは外した）。窓を高くすると枠が伸び、viewBox が追従する。
  const before = await figure.getAttribute('viewBox');
  await page.setViewportSize({ width: 1280, height: 1300 });
  await expect(figure).not.toHaveAttribute('viewBox', before ?? '');
  const frameHeight = await page.locator('.graph-canvas').evaluate((el) => el.clientHeight);
  await expect(figure).toHaveAttribute(
    'viewBox',
    new RegExp(`^0 0 \\d+ ${String(Math.round(frameHeight))}$`, 'u'),
  );
  // 表示の設定は既定で閉じ、開閉しても図は見えたまま（ツールバーの操作も残る）。
  const toggle = page.getByRole('button', { name: '表示の設定', exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  const drawer = await openGraphSettings(page);
  await toggle.click();
  await expect(drawer).toBeHidden();
  await expect(page.getByRole('button', { name: '全体を表示', exact: true })).toBeVisible();
  await expect(figure).toBeVisible();
});

test('FR-VG-11: 位置の欠けたノードの計算中に固定を切り替えても、操作の後に計算をやり直す', async ({
  page,
}) => {
  // 【なぜ】Worker 要求を保留し、計算中に固定の操作が割り込む状況を、速度に依存せず作る。
  await page.addInitScript(`
    const NativeWorker = window.Worker;
    let hold = false;
    let pending = [];
    window.addEventListener('relata-test-hold-layout', () => { hold = true; });
    window.addEventListener('relata-test-release-layout', () => {
      hold = false;
      const calls = pending;
      pending = [];
      calls.forEach(call => call());
    });
    window.Worker = class extends NativeWorker {
      constructor(...args) {
        super(...args);
        const send = this.postMessage.bind(this);
        this.postMessage = (...message) => {
          if (hold) pending.push(() => send(...message));
          else send(...message);
        };
      }
    };
  `);
  await startApp(page);
  await openProject(page, 'maghrib.relata.json');
  const nodes = page.locator('.graph-canvas #graph-view-nodes > [data-id]');
  await expect(nodes).toHaveCount(14);
  // 準備: 配置を保存し、p1 の位置だけを消したファイルを作る。
  const download = page.waitForEvent('download');
  await saveProjectFile(page);
  const saved = JSON.parse(readFileSync(await (await download).path(), 'utf8')) as {
    view: { graph: { positions: { id: string }[] } };
  };
  saved.view.graph.positions = saved.view.graph.positions.filter((p) => p.id !== 'p1');
  // 操作: 計算を保留した状態で開くと、p1 の位置を求める計算が始まる。
  await page.evaluate(() => window.dispatchEvent(new Event('relata-test-hold-layout')));
  await openProject(page, {
    name: 'partial.relata.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(saved)),
  });
  await expect(nodes).toHaveCount(13);
  await expect(page.getByRole('status').filter({ hasText: '配置を計算しています' })).toBeVisible();
  // 操作: 計算中に p6 の固定を切り替える（計算は中止される）。
  await selectNode(page, 'p6');
  await page.getByRole('button', { name: /^(位置を固定|固定を解除)$/ }).click();
  await page.evaluate(() => window.dispatchEvent(new Event('relata-test-release-layout')));
  // 期待: 操作の後に計算をやり直し、p1 にも位置が付いて 14 個すべてが描かれる。
  await expect(nodes).toHaveCount(14);
  await expect(page.locator('.task-panel')).toBeHidden();
});

test('FR-UI-02 / FR-VG-11 / D-62: 左パネルを畳むと図の見える範囲が広がり（枠は全面のまま）、開き直すと絞り込みの下書きが残る', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await startApp(page);
  await openProject(page, 'maghrib.relata.json');
  const figure = page.getByRole('img', { name: 'ネットワーク図' });
  await expect(page.locator('.graph-canvas #graph-view-nodes > [data-id]')).toHaveCount(14);
  // 期待: 図の枠は窓の全幅（パネルは上に重ねる）。viewBox も枠の実寸に追従する。
  const width = Math.round((await figure.boundingBox())?.width ?? 0);
  expect(width).toBeGreaterThanOrEqual(1279);
  await expect(figure).toHaveAttribute(
    'viewBox',
    new RegExp(`^0 0 (${String(width - 1)}|${String(width)}|${String(width + 1)}) `),
  );
  await openTextSearch(page, 'ノード');
  await page.getByLabel('ノードの検索語', { exact: true }).fill('下書き');
  await page.getByRole('button', { name: 'パネルを畳む', exact: true }).click();
  await expect(page.getByLabel('ノードの検索語', { exact: true })).toBeHidden();
  // 期待: パネルの下に隠れていた部分が見える（パネルの右端より左の図の上の点が、パネルに覆われない）。
  const covered = await page.evaluate(() => {
    const el = document.elementFromPoint(200, 400);
    return el === null ? false : el.closest('.left-panel .panel-body') !== null;
  });
  expect(covered).toBe(false);
  // 操作: 開き直すと、畳む前の入力が残っている（中身を外さずに隠しているため）。
  await page.getByRole('button', { name: 'パネルを開く', exact: true }).click();
  await expect(page.getByLabel('ノードの検索語', { exact: true })).toHaveValue('下書き');
});
