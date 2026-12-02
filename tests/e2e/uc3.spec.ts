/**
 * UC-3: 書簡の流れを、地図上で時間とともに表示し、多数の流れを束ねて主な経路を見る。
 * 地図の範囲で絞り込み（filter-audit #11）、書き出し・保存・再読込まで、利用者の操作だけで通す。
 *
 * 対応する要件: FR-IN-03（2 表の読み込み）、FR-IN-05（列の暦）、FR-IN-07（欠損の記号）、
 * FR-MP-01（簡易背景）、FR-MP-02（ノードとエッジ）、FR-MP-03（時間アニメーション）、
 * FR-MP-04（範囲で絞り込む）、FR-MP-05（座標のないノード）、FR-VG-13（束ねる）、
 * FR-OUT-06（地図の SVG）、FR-PJ-01（保存と復元）、NFR-02（外部へ通信しない）。
 *
 * 見本: チュートリアル用の架空の書簡網（`public/samples/letters/`。`npm run sample:generate` で作る）。
 * 人物 38 人（居住地の記録が無い 1 人を含む）と、ヒジュラ暦の日付の書簡 320 通。
 * チュートリアル（docs/tutorial-letters.md）と同じ手順をたどる。
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from './fixtures';
import {
  appliedRegion,
  counts,
  openProject,
  saveProjectFile,
  startApp,
  openBand,
  openTable,
  workArea,
  exportMenuItem,
  closeMenu,
  openExportDialog,
  loadedNotice,
} from './support';
import { importPair } from './uc-support';

test.use({ locale: 'ja-JP', viewport: { width: 1280, height: 900 } });

const read = (name: string): string =>
  readFileSync(new URL(`../../public/samples/letters/${name}`, import.meta.url), 'utf8').trimEnd();
const PERSONS = read('persons.csv');
const LETTERS = read('letters.csv');

// マグリブ西部（フェス、トレムセン、チュニス）の人物。範囲で絞り込んだ後に残る。
const MAGHRIB = ['p01', 'p02', 'p03', 'p04', 'p05', 'p06', 'p07'];
// 差出人と受取人の両方がマグリブ西部にいる書簡の数（絞り込みの既定は「両端が残る関係だけ」）。
const MAGHRIB_LETTERS = LETTERS.split('\n')
  .slice(1)
  .filter((row) => {
    const [, sender, recipient] = row.split(',');
    return MAGHRIB.includes(sender ?? '') && MAGHRIB.includes(recipient ?? '');
  }).length;

const engine = (page: Page) => page.locator('.map-engine');
const mapTab = (page: Page) => page.getByRole('tab', { name: '地図', exact: true });
const drawer = (page: Page) => page.getByRole('complementary', { name: '地図の表示の設定' });

/** 書き出しのダイアログから地図の SVG を保存し、中身を返す。 */
async function exportMapSvg(page: Page): Promise<string> {
  await openExportDialog(page);
  const dialog = page.getByRole('dialog', { name: '書き出し', exact: true });
  const downloading = page.waitForEvent('download');
  await dialog.getByRole('button', { name: '地図の SVG', exact: true }).click();
  const text = readFileSync(await (await downloading).path(), 'utf8');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  return text;
}

/** SVG の中の、地図のエッジ（関係を向きごとにまとめた線）の数。 */
function edgePaths(svg: string): number {
  return svg.match(/<path id="map-edge-/gu)?.length ?? 0;
}

/**
 * SVG の中の、人物の点の位置（地図の枠の左上からの px）。
 * 【なぜ】書き出しの SVG は、画面の地図と同じ表示範囲・同じ大きさで描く（D-60）。点の座標を、
 * 画面の地図でドラッグする位置の計算に使える。
 */
function nodeAt(svg: string, id: string): { x: number; y: number } {
  const m = new RegExp(`<circle cx="([\\d.]+)" cy="([\\d.]+)"[^>]*data-id="[^"]*:${id}"`, 'u').exec(
    svg,
  );
  if (m === null) throw new Error(`点がありません: ${id}`);
  return { x: Number(m[1]), y: Number(m[2]) };
}

test('UC-3 / FR-MP-01〜05 / FR-VG-13 / FR-OUT-06 / FR-PJ-01: 書簡の表を読み込み、地図で時間とともに見て、束ね、範囲で絞り込み、書き出して保存する', async ({
  page,
}) => {
  await startApp(page);
  // 1. 2 表を読み込む。名前の列をラベルに、差出人・受取人を両端に、日付の列をヒジュラ暦に。
  //    「□」は史料の破損で読めない日付（失われた値）。
  await importPair(
    page,
    PERSONS,
    LETTERS,
    { name: { role: 'label' } },
    { sender: { role: 'source' }, recipient: { role: 'target' }, date: { calendar: 'hijri' } },
    [{ symbol: '□', reason: 'lost' }],
  );
  await expect(counts(page)).toContainText('38 / 38 ノード');
  await expect(counts(page)).toContainText('320 / 320 エッジ');

  // 2. 地図に切り替え、外部へ通信しない簡易背景にする。居住地の記録が無い 1 人は地図に載らない。
  await mapTab(page).click();
  await expect(engine(page)).toBeVisible();
  await expect(page.getByText('地図に載らないノード 1 件')).toBeVisible();
  await page.getByRole('button', { name: '表示の設定', exact: true }).click();
  await drawer(page)
    .getByRole('radio', { name: /簡易背景/u })
    .check();
  await page.getByRole('button', { name: '表示の設定', exact: true }).click();
  await expect(drawer(page)).toBeHidden();

  // 3. 年表の対象を書簡（エッジ）にし、時刻を動かす。累積なので、時刻が進むほど関係が増える。
  const bottom = workArea(page);
  await openBand(page, '年表');
  await bottom.getByLabel('対象').selectOption('edge');
  await expect(bottom.getByText('年代なし 10 件')).toBeVisible();
  const slider = page.getByRole('slider', { name: '時刻', exact: true });
  await expect(slider).toBeEnabled();
  const note = page.getByTestId('map-time-note');
  await slider.fill('0');
  await expect(note).toContainText('（累積）');
  const early = await exportMapSvg(page);
  const last = await slider.getAttribute('max');
  await slider.fill(last ?? '0');
  // 【なぜ】本数は表示範囲の外の線を省くので、画面の大きさで少し変わる。最初と最後の差で確かめる。
  const late = edgePaths(await exportMapSvg(page));
  expect(edgePaths(early)).toBeGreaterThan(0);
  expect(late).toBeGreaterThan(edgePaths(early) * 3);

  // 4. 地図で関係を束ねる（向きと重みを保ったまま、近い経路をまとめる）。設定は左パネルの「表示」にある。
  await page.getByRole('button', { name: '表示の設定', exact: true }).click();
  await drawer(page).getByRole('checkbox', { name: '束ねる' }).check();
  await expect(
    page.getByRole('status').filter({ hasText: /^\d+ 本のエッジを束ねました。$/u }),
  ).toBeVisible();
  const bundled = await exportMapSvg(page);

  // 5. Shift ＋ ドラッグでマグリブ西部（チュニスより西）を囲み、「この範囲で絞り込む」。
  //    トリポリ（チュニスの東）は外す。他のビュー（表・グラフ）も同じ条件で絞られる（filter-audit #11）。
  // 【なぜ】囲む範囲は、残したい 7 人の点の位置から決める（窓の大きさや表示範囲が少し変わっても崩れない）。
  //   右端は、チュニスとトリポリの中間（チュニスより東にいるのはトリポリが最も近い）。
  const points = MAGHRIB.map((id) => nodeAt(bundled, id));
  const tripoli = nodeAt(bundled, 'p08');
  const west = Math.min(...points.map((p) => p.x));
  const east = Math.max(...points.map((p) => p.x));
  const top = Math.min(...points.map((p) => p.y));
  const bottomEdge = Math.max(...points.map((p) => p.y));
  expect(tripoli.x).toBeGreaterThan(east);
  // 【なぜ】知らせは地図の上端の中央に重ねて出る（D-62）。囲む操作の前に閉じる。
  await loadedNotice(page).getByRole('button', { name: '閉じる' }).click();
  const box = await engine(page).boundingBox();
  if (box === null) throw new Error('地図の枠がありません');
  await page.mouse.move(box.x + Math.max(2, west - 20), box.y + Math.max(2, top - 20));
  await page.keyboard.down('Shift');
  await page.mouse.down();
  await page.mouse.move(box.x + (east + tripoli.x) / 2, box.y + bottomEdge + 20, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await page.getByRole('button', { name: 'この範囲で絞り込む' }).click();
  await expect(counts(page)).toContainText(`${String(MAGHRIB.length)} / 38 ノード`);
  await expect(counts(page)).toContainText(`${String(MAGHRIB_LETTERS)} / 320 エッジ`);
  // 適用中の一覧で、座標の範囲と、座標が無いので除いた 1 人が読める。
  await expect(appliedRegion(page)).toContainText('欠損で除外: 1 件');
  await openTable(page);
  await expect(bottom.locator('tbody tr[data-id]')).toHaveCount(MAGHRIB.length);
  await page.getByRole('tab', { name: 'グラフ', exact: true }).click();
  await expect(page.locator('#graph-view-nodes [data-id]')).toHaveCount(MAGHRIB.length);
  await mapTab(page).click();

  // 6. 地図を SVG で書き出す。絞り込んだ人物だけが描かれ、簡易背景の出典が入る。
  const figure = await exportMapSvg(page);
  expect(figure.match(/<circle [^>]*id="map-node-/gu)).toHaveLength(MAGHRIB.length);
  expect(figure).toContain('Natural Earth');

  // 7. 保存して開き直すと、絞り込み、地図の背景・束ねる設定、時刻、年表の対象が戻る。
  const time = await note.innerText();
  const downloading = page.waitForEvent('download');
  await saveProjectFile(page);
  const download = await downloading;
  const saved = readFileSync(await download.path());
  expect(JSON.parse(saved.toString('utf8'))).toMatchObject({
    formatVersion: 3,
    view: {
      workspace: { mainView: 'map' },
      map: { background: 'simple' },
      timeline: { target: 'edge' },
      filter: { filters: [{ kind: 'geo' }] },
    },
  });
  await page.reload();
  // 【なぜ】再読み込みの後、自動保存の復元が終わるのを待ってから開く。待たないと、開く操作の確認
  //   （「今のデータを置き換えますか」）の要否を復元の前に判断し、復元の後に出た確認に答えないまま進む
  //   （公開サイトに対して実行したとき、通信が遅く復元が遅れて起きた。T3-08）。
  await expect(await exportMenuItem(page)).toBeEnabled();
  await closeMenu(page);
  await openProject(page, {
    name: download.suggestedFilename(),
    mimeType: 'application/json',
    buffer: saved,
  });
  await expect(counts(page)).toContainText(`${String(MAGHRIB.length)} / 38 ノード`);
  await expect(mapTab(page)).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: '表示の設定', exact: true }).click();
  await expect(drawer(page).getByRole('checkbox', { name: '束ねる' })).toBeChecked();
  // 地図の時刻の注記（再生の時刻）も、保存したときと同じ。
  await expect(note).toHaveText(time);
});
