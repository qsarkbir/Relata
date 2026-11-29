/** 地図で実際に Shift ＋ ドラッグし、共有の選択とフィルタを確かめる（FR-MP-04）。 */
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from './fixtures';
import { openProject, saveProjectFile, startApp } from './support';

test.use({ locale: 'en-US' });

function project(acrossDateline: boolean) {
  const node = (id: string, label: string, lon?: number, type = 'place') => ({
    id,
    type,
    label,
    attrs: acrossDateline
      ? lon === undefined
        ? {
            lat: { kind: 'missing', reason: 'unrecorded' },
            lon: { kind: 'missing', reason: 'unrecorded' },
          }
        : { lat: { kind: 'value', value: 0 }, lon: { kind: 'value', value: lon } }
      : {},
    ...(!acrossDateline && lon !== undefined ? { geo: { kind: 'point', lat: 0, lon } } : {}),
  });
  return {
    name: 'map-range.relata.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        app: 'Relata',
        formatVersion: 3,
        savedAt: '2026-11-29T00:00:00.000Z',
        dataset: {
          graphMode: 'undirected',
          meta: { title: 'Map range' },
          nodeTypes: [
            { id: 'place', label: 'Place' },
            ...(acrossDateline ? [{ id: 'via', label: 'Correspondence' }] : []),
          ],
          nodes: [
            node('left', 'Left point', acrossDateline ? 176 : -4),
            node('right', 'Right point', acrossDateline ? -178 : 4),
            node('missing', 'Missing coordinates'),
            ...(acrossDateline
              ? [node('outside', 'Outside range', 155), node('via', 'Intermediary', 150, 'via')]
              : []),
          ],
          edges: acrossDateline
            ? ['left', 'right', 'outside', 'missing'].map((source) => ({
                id: `edge-${source}`,
                source,
                target: 'via',
                directed: false,
                weight: 1,
                attrs: {},
              }))
            : [],
          schema: acrossDateline
            ? [
                { key: 'lat', label: 'Place latitude', appliesTo: 'node', valueType: 'number' },
                { key: 'lon', label: 'Place longitude', appliesTo: 'node', valueType: 'number' },
              ]
            : [],
        },
        view: {
          workspace: { mainView: 'map', tab: 'table', open: true, height: 240 },
          filter: { filters: [], edgeRule: 'both-ends', showIsolated: true },
          map: {
            background: 'simple',
            labels: 'all',
            viewport: { lon: acrossDateline ? 179 : 0, lat: 0, zoom: 4 },
          },
          ...(acrossDateline
            ? {
                geoSource: { kind: 'attrs', lat: 'lat', lon: 'lon' },
                graph: {
                  graphOptions: { projection: { target: 'place', via: 'via', method: 'shared' } },
                },
              }
            : {}),
        },
      }),
    ),
  };
}

const engine = (page: Page) => page.locator('.map-engine');
const label = (page: Page, id: string) => engine(page).locator(`text[data-node-id="${id}"]`);
const row = (page: Page, id: string) => page.locator(`tbody tr[data-id="${id}"]`);
const areaFilter = (page: Page) => page.getByRole('button', { name: 'Filter this area' });
const appliedRegion = (page: Page) => page.getByRole('region', { name: 'Active filters' });

async function center(page: Page): Promise<{ x: number; y: number }> {
  const bounds = await engine(page).boundingBox();
  if (bounds === null) throw new Error('地図の表示枠を取得できません');
  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

async function dragArea(page: Page, left: number, right: number, cancel = false): Promise<void> {
  const { x, y } = await center(page);
  await page.mouse.move(x + left, y - 18);
  await page.keyboard.down('Shift');
  await page.mouse.down();
  await page.mouse.move(x + right, y + 18, { steps: 4 });
  await expect(engine(page).locator('.maplibregl-boxzoom')).toBeVisible();
  if (cancel) await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect(engine(page).locator('.maplibregl-boxzoom')).toHaveCount(0);
}

test('FR-MP-04: ノードを含まない矩形もツールバーの選択解除で消える', async ({ page }) => {
  await startApp(page);
  await openProject(page, project(false));
  await expect(label(page, 'right')).toBeVisible();
  await dragArea(page, -20, 20);
  await expect(areaFilter(page)).toBeVisible();
  const clear = page.getByRole('button', { name: 'Clear selection' });
  await clear.click();
  await expect(areaFilter(page)).toHaveCount(0);
  await expect(clear).toHaveCount(0);
});

test('FR-MP-04 / audit #11: 矩形の選択・適用・Undo/Redo と表・グラフが連動する', async ({
  page,
}) => {
  await startApp(page);
  await openProject(page, project(false));
  await expect(label(page, 'right')).toBeVisible();
  const { x, y } = await center(page);
  await page.mouse.click(x + 91, y);
  await expect(row(page, 'right')).toHaveAttribute('data-selected', 'true');
  await page.getByRole('button', { name: 'Collapse the selection card' }).click();

  await dragArea(page, -120, -60, true);
  await expect(areaFilter(page)).toHaveCount(0);
  await expect(row(page, 'right')).toHaveAttribute('data-selected', 'true');
  const before = await label(page, 'left').boundingBox();
  await dragArea(page, -120, -60);
  await expect(areaFilter(page)).toBeVisible();
  const after = await label(page, 'left').boundingBox();
  if (before === null || after === null) throw new Error('地図のラベルが表示されていません');
  // 選択したノードは縁が太くなり、文字と点の間隔が 1 px 変わる。
  expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(2);
  await expect(row(page, 'left')).toHaveAttribute('data-selected', 'true');
  await expect(row(page, 'right')).toHaveAttribute('data-selected', 'true');
  await expect(row(page, 'missing')).toHaveCount(1);
  const applied = appliedRegion(page);
  await expect(applied).not.toContainText('filtered by area');

  await areaFilter(page).click();
  await expect(row(page, 'left')).toHaveCount(1);
  await expect(row(page, 'right')).toHaveCount(0);
  await expect(row(page, 'missing')).toHaveCount(0);
  await expect(applied).toContainText('Node coordinates');
  await expect(applied).toContainText('excluded because missing: 1');
  await expect(page.getByRole('button', { name: 'Area filter applied' })).toBeDisabled();
  await page.getByRole('tab', { name: 'Graph', exact: true }).click();
  await expect(page.locator('#graph-view-nodes [data-id="left"]')).toHaveCount(1);
  await expect(page.locator('#graph-view-nodes [data-id="right"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(row(page, 'right')).toHaveAttribute('data-selected', 'true');
  await expect(applied).not.toContainText('filtered by area');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(row(page, 'right')).toHaveCount(0);
  await expect(applied).toContainText('filtered by area');

  await page.getByRole('tab', { name: 'Map', exact: true }).click();
  // 一つ前の条件で点が表示されていない側も選び直せる。共有選択は保持する。
  await dragArea(page, 60, 120);
  await areaFilter(page).click();
  await expect(row(page, 'left')).toHaveCount(0);
  await expect(row(page, 'right')).toHaveAttribute('data-selected', 'true');
  await expect(applied.locator('.applied-list > li')).toHaveCount(1);
});

test('FR-MP-04: 日付変更線の両側を囲み、座標属性、射影の仲介と保存に反映する', async ({ page }) => {
  await startApp(page);
  await openProject(page, project(true));
  await expect(label(page, 'left')).toBeVisible();
  await expect(label(page, 'right')).toBeVisible();
  // 日付変更線をまたいだコピーでも、既存のクリックによる選択が働く。
  const { x, y } = await center(page);
  await page.mouse.click(x + 68, y);
  await expect(row(page, 'right')).toHaveAttribute('data-selected', 'true');
  await page.getByRole('button', { name: 'Collapse the selection card' }).click();
  await dragArea(page, -105, 105);
  await expect(row(page, 'left')).toHaveAttribute('data-selected', 'true');
  await expect(row(page, 'right')).toHaveAttribute('data-selected', 'true');

  await areaFilter(page).click();
  const applied = appliedRegion(page);
  await expect(applied).toContainText('crosses 180°');
  await expect(applied).toContainText('Coordinate fields: Place latitude, Place longitude');
  await expect(applied).toContainText('Intermediary types kept: Correspondence');
  await expect(applied).toContainText('excluded because missing: 1');
  await expect(row(page, 'outside')).toHaveCount(0);
  await expect(row(page, 'missing')).toHaveCount(0);
  await expect(row(page, 'via')).toHaveCount(1);
  const pending = page.waitForEvent('download');
  await saveProjectFile(page);
  const path = await (await pending).path();
  const buffer = readFileSync(path);
  expect(buffer.toString()).toContain('"viewport":{"lon":179,"lat":0,"zoom":4}');
  await openProject(page, { ...project(true), buffer });
  await expect(applied).toContainText('crosses 180°');
  await expect(row(page, 'left')).toHaveCount(1);
  await expect(row(page, 'right')).toHaveCount(1);
  await expect(row(page, 'outside')).toHaveCount(0);
  await expect(areaFilter(page)).toHaveCount(0);
});
