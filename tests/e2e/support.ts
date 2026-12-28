/**
 * E2E テストの共通の部品（プロジェクトファイルの選択、自動保存（IndexedDB）の読み書き、よく使う要素）。
 *
 * 【なぜ】待ちは `waitForTimeout` で書かず、画面や保存先の「状態」を待つ（`expect` と `expect.poll`）。
 * 状態を待てば、遅い環境でも速い環境でも同じ結果になる。
 */
// 【なぜ】tests/ の tsconfig には DOM の型が無い。`page.evaluate` に渡す関数はブラウザの中で動き、
//   `indexedDB` や `document` を使うので、このファイルだけ DOM の型を足す（設定ファイルは変えない）。
/// <reference lib="dom" />
import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { join } from 'node:path';

/** 見本のプロジェクトファイルの置き場（tests/fixtures/e2e/。make-fixtures.ts で作る）。 */
export function fixturePath(name: string): string {
  return join(import.meta.dirname, '..', 'fixtures', 'e2e', name);
}

/** 見本の件数（maghrib.relata.json）。ノード 15、エッジ 17。 */
export const TOTAL = { nodes: 15, edges: 17 } as const;

/**
 * 起動時のダイアログ（FR-PJ-06）を「次回から表示しない」にしておく。
 *
 * 【なぜ】ほとんどのテストは、最初の画面か、復元された画面から始める。ダイアログそのものは
 * start-dialog.spec.ts で確かめる。
 *
 * @param target - ページか、ブラウザの文脈（開く前に呼ぶ）
 */
export async function hideStartDialog(target: Page | BrowserContext): Promise<void> {
  await target.addInitScript(() => {
    // 【なぜ】about:blank などでは localStorage に触れると例外になる。
    try {
      window.localStorage.setItem('relata.startDialog', 'hidden');
    } catch {
      // アプリのページではないので、何もしない。
    }
  });
}

/**
 * アプリを開き、最初の描画が終わる（見出しとヘッダのボタンが出る）まで待つ。
 *
 * 【なぜ】`goto` の完了（load イベント）は、React の最初の描画の完了を保証しない。描画の前にキー操作や
 * クリックをすると、操作が空振りする。「見えるまで待つ」を共通にして、取りこぼしを防ぐ。
 */
export async function startApp(page: Page): Promise<void> {
  await hideStartDialog(page);
  await page.goto('./');
  await expect(page.getByRole('heading', { name: 'Relata', level: 1 })).toBeVisible();
  await expect(page.getByTestId('project-file-input')).toBeAttached();
}

/** 読み込みの結果の知らせ（読み込めた、復元した）。文言ではなく役割と要点（題名を含む語）で選ぶ。 */
export function loadedNotice(page: Page): Locator {
  return page
    .getByRole('status')
    .filter({ hasText: /読み込みました|復元しました|Loaded project|Restored/ });
}

/** 失敗の知らせ（role=alert。入れ物は常にあり、中身だけ変わる。D-33）。文字で絞って使う。 */
export function alerts(page: Page, text?: string | RegExp): Locator {
  const all = page.getByRole('alert');
  return text === undefined ? all : all.filter({ hasText: text });
}

/** 左上のメニューのボタン（≡。方針 §3.1）。 */
export function menuButton(page: Page): Locator {
  return page.getByRole('button', { name: /^(メニュー|Menu)$/ });
}

/**
 * メニューを開き、その中の項目を返す（既に開いていれば、そのまま）。
 *
 * @param page - ページ
 * @param name - 項目の名前
 * @returns メニューの項目
 */
export async function menuItem(page: Page, name: string | RegExp): Promise<Locator> {
  const button = menuButton(page);
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
  const item = page.getByRole('menu').getByRole('menuitem', { name });
  await expect(item).toBeVisible();
  return item;
}

/** メニューを閉じる（Esc。フォーカスはメニューのボタンへ戻る）。 */
export async function closeMenu(page: Page): Promise<void> {
  if ((await menuButton(page).getAttribute('aria-expanded')) === 'true') {
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
  }
}

/** メニューの「プロジェクトを保存…」（データが無くても押せる。自動保存を消すため）。 */
export function saveMenuItem(page: Page): Promise<Locator> {
  return menuItem(page, /^(プロジェクトを保存…|Save project…)/);
}

/** メニューの「書き出す…」（T2-08）。データが無いときは押せない。 */
export function exportMenuItem(page: Page): Promise<Locator> {
  return menuItem(page, /^(書き出す…|Export…)/);
}

/** 左上の検索欄（FR-UI-08。データが無いときは使えない）。 */
export function searchBox(page: Page): Locator {
  return page.getByRole('combobox', { name: /^(ノードを検索|Find a node)$/ });
}

/**
 * 左パネルのタブを開く（D-63。絞り込み｜詳細｜指標｜表示）。
 *
 * @param page - ページ
 * @param name - タブの名前
 */
export async function openPanelTab(
  page: Page,
  name: '絞り込み' | '詳細' | '指標' | '表示' | 'Filter' | 'Details' | 'Metrics' | 'Display',
): Promise<void> {
  const tab = page.getByRole('tablist', { name: /パネルのタブ|Panel tabs/ }).getByRole('tab', {
    name,
    exact: true,
  });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

/**
 * 右上の「グラフ｜地図｜データ」を切り替える（D-48 改訂。アイコンだけのタブ）。
 *
 * @param page - ページ
 * @param name - ビューの名前
 */
export async function openMainView(
  page: Page,
  name: 'グラフ' | '地図' | 'データ' | 'Graph' | 'Map' | 'Data',
): Promise<void> {
  const tab = page.getByRole('tab', { name, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

/**
 * データ表示の表を開く（ノード表かエッジ表）。
 *
 * @param page - ページ
 * @param target - ノード表かエッジ表
 */
export async function openTable(page: Page, target: 'node' | 'edge' = 'node'): Promise<void> {
  await openMainView(page, 'データ');
  const tab = page.getByRole('tab', { name: target === 'node' ? 'ノード表' : 'エッジ表' });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

/** データ表示の「欠損」を開く。 */
export async function openMissing(page: Page): Promise<void> {
  await openMainView(page, 'データ');
  const tab = page.getByRole('tab', { name: '欠損', exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

/** 時間の帯の領域（D-49 改訂）。 */
export function timeBand(page: Page): Locator {
  return page.getByRole('region', { name: /^(時間の帯|Time band)$/ });
}

/**
 * 時間の帯を広げ、中身（年表か時点ごとの指標）を選ぶ。グラフか地図が出ていなければグラフへ移る。
 *
 * @param page - ページ
 * @param name - 中身の名前
 */
export async function openBand(
  page: Page,
  name: '年表' | '時点ごとの指標' | 'Timeline' | 'Metrics over time' = '年表',
): Promise<void> {
  if ((await timeBand(page).count()) === 0) await openMainView(page, 'グラフ');
  const toggle = timeBand(page).getByRole('button', {
    name: /^(年表を広げる|年表を畳む|Expand the timeline|Collapse the timeline)$/,
  });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  const tab = timeBand(page).getByRole('tab', { name, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

/** 時間の帯を畳む（1 行に）。 */
export async function closeBand(page: Page): Promise<void> {
  const toggle = timeBand(page).getByRole('button', {
    name: /^(年表を畳む|Collapse the timeline)$/,
  });
  if ((await toggle.count()) > 0) await toggle.click();
}

/** メニューの「プロジェクトを保存…」で開くダイアログ。 */
export function saveDialog(page: Page): Locator {
  return page.getByRole('dialog', { name: /^(プロジェクトを保存|Save project)$/ });
}

/**
 * 「プロジェクトを保存」のダイアログを開き、「ダウンロード」を押す（FR-PJ-01）。ダウンロードの待ちは呼ぶ側で登録する。
 *
 * @param page - ページ
 */
export async function saveProjectFile(page: Page): Promise<void> {
  await (await saveMenuItem(page)).click();
  await saveDialog(page)
    .getByRole('button', { name: /^(ダウンロード|Download)$/ })
    .click();
  await expect(saveDialog(page)).toBeHidden();
}

/** 書き出しのダイアログで選ぶ対象（T4-18 で「対象 → 形式 → 設定」の順にした）。 */
export type ExportTarget = 'graph' | 'map' | 'network' | 'table' | 'legend';

/** 書き出しの選び方。形式や CSV の内容を省くと、その対象の既定のまま。 */
export interface ExportChoice {
  readonly target: ExportTarget;
  readonly format?: 'svg' | 'png' | 'pdf' | 'graphml' | 'gexf' | 'csv' | 'text';
  readonly csv?: 'nodes' | 'edges' | 'metrics' | 'global';
  readonly legendOf?: 'graph' | 'map';
}

/**
 * 書き出しのダイアログを開き、対象・形式・内容を選ぶ（押すのは呼ぶ側）。
 *
 * @param page - ページ
 * @param choice - 選び方
 * @returns 書き出しのダイアログ
 */
export async function chooseExport(page: Page, choice: ExportChoice): Promise<Locator> {
  const dialog = await openExportDialog(page);
  await dialog
    .getByRole('combobox', { name: /^(対象|What to export)$/ })
    .selectOption(choice.target);
  if (choice.legendOf !== undefined)
    await dialog
      .getByRole('combobox', { name: /^(どの図の凡例|Legend of)/ })
      .selectOption(choice.legendOf);
  if (choice.csv !== undefined)
    await dialog.getByRole('combobox', { name: /^(内容|Contents)$/ }).selectOption(choice.csv);
  if (choice.format !== undefined)
    await dialog.getByRole('combobox', { name: /^(形式|Format)$/ }).selectOption(choice.format);
  return dialog;
}

/**
 * 書き出しのダイアログの実行ボタン（「SVG で書き出す」など、1 つだけ。凡例のテキストは「テキストでコピー」）。
 *
 * @param dialog - 書き出しのダイアログ
 * @returns ボタン
 */
export function exportRunButton(dialog: Locator): Locator {
  return dialog.getByRole('button', {
    name: /^(.+ で書き出す|Export as .+|テキストでコピー|Copy as text)$/,
  });
}

/**
 * 書き出しのダイアログで対象と形式を選び、実行ボタンを押す（FR-OUT-01、03、04）。
 * ダウンロードの待ちは呼ぶ側で登録する。押したあと、ダイアログは開いたまま（続けて別の形式を出せる）。
 *
 * @param page - ページ
 * @param choice - 選び方
 * @returns 書き出しのダイアログ
 */
export async function runExport(page: Page, choice: ExportChoice): Promise<Locator> {
  const dialog = await chooseExport(page, choice);
  await exportRunButton(dialog).click();
  return dialog;
}

/**
 * 書き出しのダイアログで、グラフの図（GraphML・GEXF はグラフのデータ）を選んで書き出す（FR-OUT-01、03、04）。
 *
 * @param page - ページ
 * @param format - 形式
 * @returns 書き出しのダイアログ
 */
export function exportFigureAs(
  page: Page,
  format: 'SVG' | 'PNG' | 'PDF' | 'GraphML' | 'GEXF',
): Promise<Locator> {
  // 【TS】ExportChoice['format'] は、型の中の 1 つの項目の型を取り出す書き方（索引アクセス型）。
  const values = {
    SVG: 'svg',
    PNG: 'png',
    PDF: 'pdf',
    GraphML: 'graphml',
    GEXF: 'gexf',
  } as const satisfies Record<typeof format, ExportChoice['format']>;
  return runExport(page, {
    target: format === 'GraphML' || format === 'GEXF' ? 'network' : 'graph',
    format: values[format],
  });
}

/**
 * 「書き出し」のダイアログを開き、SVG の書き出しを選んで閉じる（FR-OUT-01）。
 * ダウンロードの待ちは呼ぶ側で登録する。
 *
 * @param page - ページ
 */
export async function saveSvgFile(page: Page): Promise<void> {
  const dialog = await exportFigureAs(page, 'SVG');
  // 【なぜ】ダウンロードの開始は押した直後に起きる。閉じる操作は Esc でよい。
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
}

/** 置き換えの確認のダイアログ（D-33）。 */
export function confirmDialog(page: Page): Locator {
  return page.getByRole('dialog', { name: /データを置き換えますか|Replace the current data/ });
}

/**
 * 置き換えの確認で、置き換える側のボタン（「置き換えて開く」「置き換えて読み込む」。T4-18）。
 *
 * @param page - ページ
 * @returns ボタン
 */
export function confirmReplaceButton(page: Page): Locator {
  return confirmDialog(page).getByRole('button', {
    name: /^(置き換えて開く|置き換えて読み込む|Replace and open|Replace and import)$/,
  });
}

/**
 * プロジェクトファイルを選び、読み込みの結果の知らせが出るまで待つ。
 *
 * 【なぜ】データがあるときは、置き換える前の確認のダイアログが出る設計（D-33）。「保存」が押せる（= データがある）
 * なら、ダイアログを待って「開く」を押す。前の読み込みの知らせが残っていても、ダイアログは必ず先に出るので、
 * 古い知らせを新しい結果と取り違えない。
 *
 * @param page - ページ
 * @param file - 見本のファイル名、または名前と中身の組
 * @param expectNotice - 待つ知らせ。省略すると「読み込めた」知らせ
 */
export async function openProject(
  page: Page,
  file: string | { name: string; mimeType: string; buffer: Buffer },
  expectNotice: Locator = loadedNotice(page),
): Promise<void> {
  // 【なぜ】データの有無は、検索欄が使えるかで判断する（データが無いときは使えない）。
  const hasData = await searchBox(page).isEnabled();
  await page
    .getByTestId('project-file-input')
    .setInputFiles(typeof file === 'string' ? fixturePath(file) : file);
  if (hasData) {
    const dialog = confirmDialog(page);
    await expect(dialog).toBeVisible();
    await confirmReplaceButton(page).click();
    await expect(dialog).toBeHidden();
  }
  await expect(expectNotice).toBeVisible();
}

/** 表示中の数の領域（ノード n / m、エッジ n / m）。 */
export function counts(page: Page): Locator {
  return page.getByRole('status', { name: /表示中の数|Items shown/ });
}

/** 件数を確かめる（「ノード 2 / 15」「エッジ 1 / 17」の形。言語は ja）。 */
export async function expectCounts(
  page: Page,
  nodes: [shown: number, total: number],
  edges: [shown: number, total: number],
): Promise<void> {
  await expect(counts(page)).toHaveText(
    `${String(nodes[0])} / ${String(nodes[1])} ノード · ${String(edges[0])} / ${String(edges[1])} エッジ`,
  );
}

/** 適用中のフィルタの一覧の領域。 */
export function appliedRegion(page: Page): Locator {
  // 【なぜ】一覧は左パネルの「絞り込み」のタブにある（D-63）。ほかのタブを開いている間も中身を確かめられる
  //   よう、役割ではなく ID で選ぶ（役割で選ぶと、隠れた要素は除かれる）。
  return page.locator('#applied-filters');
}

/**
 * 属性 1 つの `<details>`（ファセットや範囲の部品）。
 *
 * 【なぜ】`<details>` は名前の無い group になり、役割と名前では選べない。見出しにあたる `<summary>` の
 * 文字で選ぶ。
 */
export function attrBox(page: Page, label: string): Locator {
  return page.locator('details').filter({ has: page.locator('summary', { hasText: label }) });
}

/** 属性の部品を開く（既に開いていれば何もしない）。 */
export async function openAttr(page: Page, label: string): Promise<Locator> {
  const box = attrBox(page, label);
  // 【なぜ】属性の部品は左パネルの「絞り込み」にある（D-63）。ほかのタブなら切り替える。
  const filterTab = page
    .getByRole('tablist', { name: /パネルのタブ|Panel tabs/ })
    .getByRole('tab', { name: /^(絞り込み|Filter)$/ });
  if ((await filterTab.getAttribute('aria-selected')) !== 'true') await filterTab.click();
  // 【なぜ】読み込み直しの直後は、パネルが作り直されて、開いた部品が閉じた新しい部品に置き換わることがある
  //   （公開サイトに対して並列で実行したときに起きた。T3-08）。開いた状態が続くまで、開く操作をやり直す。
  await expect(async () => {
    if ((await box.getAttribute('open')) === null) await box.locator('summary').click();
    await expect(box).toHaveAttribute('open', '', { timeout: 1_000 });
  }).toPass();
  return box;
}

/**
 * 「絞り込み」のノード型の行を開き、型のチェックボックスを返す（条件は 1 行に畳まれている。D-88）。
 *
 * @param page - ページ
 * @param name - 型の名前
 * @returns チェックボックス
 */
export async function nodeTypeCheckbox(page: Page, name: string): Promise<Locator> {
  const box = await openAttr(page, 'ノード型');
  return box.getByRole('checkbox', { name, exact: true });
}

/**
 * 「絞り込み」のテキスト検索の行を開き、検索の欄（role="search"）を返す。
 *
 * @param page - ページ
 * @param target - ノードかエッジ
 * @returns 検索の欄
 */
export async function openTextSearch(page: Page, target: 'ノード' | 'エッジ'): Promise<Locator> {
  const search = page.getByRole('search', { name: `${target}のテキスト検索` });
  const heading = target === 'ノード' ? '#filter-target-node' : '#filter-target-edge';
  const row = page
    .locator(`.filter-target:has(${heading}) details`)
    .filter({ has: page.locator('summary', { hasText: 'テキスト検索' }) });
  if ((await row.getAttribute('open')) === null) await row.locator('summary').click();
  await expect(search).toBeVisible();
  return search;
}

/**
 * 「絞り込み」の時間の行を開いて返す。
 *
 * @param page - ページ
 * @returns 時間の行（details）
 */
export async function openTimeFilter(page: Page): Promise<Locator> {
  const row = page.locator('details#filter-time');
  if ((await row.getAttribute('open')) === null) await row.locator('summary').click();
  await expect(row).toHaveAttribute('open', '');
  return row;
}

/** ファセットの 1 項目（チェックボックス）。名前は「値 他の条件に合う件数…」なので、値の前方一致で選ぶ。 */
export function facetValue(box: Locator, value: string | RegExp): Locator {
  const name =
    typeof value === 'string' ? new RegExp(`^${value.replace(/[()（）]/g, '\\$&')}`) : value;
  return box.getByRole('checkbox', { name });
}

const IDB_READ = (): Promise<string | null> =>
  new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('indexedDB が使えません'));
      return;
    }
    const open = indexedDB.open('relata', 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore('autosave');
    };
    open.onerror = () => {
      reject(new Error('IndexedDB を読めません'));
    };
    open.onsuccess = () => {
      const db = open.result;
      const req = db.transaction('autosave').objectStore('autosave').get('current');
      req.onsuccess = () => {
        db.close();
        resolve(typeof req.result === 'string' ? req.result : null);
      };
      req.onerror = () => {
        db.close();
        reject(new Error('IndexedDB を読めません'));
      };
    };
  });

/** 自動保存（IndexedDB の relata/autosave/current）の文字列。無ければ null。 */
export function readAutosave(page: Page): Promise<string | null> {
  return page.evaluate(IDB_READ);
}

/** 自動保存に、利用者の操作を通さず値を直接書く（壊れた保存の再現用）。 */
export async function seedAutosave(page: Page, value: unknown): Promise<void> {
  await page.evaluate(
    (v) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('relata', 1);
        open.onupgradeneeded = () => {
          open.result.createObjectStore('autosave');
        };
        open.onerror = () => {
          reject(new Error('open failed'));
        };
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('autosave', 'readwrite');
          tx.objectStore('autosave').put(v, 'current');
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            reject(new Error('put failed'));
          };
        };
      }),
    value,
  );
}

/**
 * 自動保存の中身が条件を満たすまで待つ（自動保存は変更の 1 秒後。完了を待つ手段が画面に無いので、保存先を調べる）。
 *
 * 【なぜ】待つ上限は、既定の 5 秒ではなく 15 秒にする。全件を並行に動かすと、地図の最初の描画（GPU が無い環境）で
 *   画面の処理が詰まり、保存が現れるまで 5 秒前後かかることがある（2026-12-24 に計測）。
 *
 * @returns 保存された JSON（解析済み）
 */
export async function waitForAutosave(
  page: Page,
  accept: (saved: SavedProject) => boolean = () => true,
): Promise<SavedProject> {
  let last: SavedProject | undefined;
  await expect
    .poll(
      async () => {
        const text = await readAutosave(page);
        if (text === null) return false;
        last = JSON.parse(text) as SavedProject; // 理由: アプリが書いた JSON。形は下の型で必要な項目だけ宣言する
        return accept(last);
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  if (last === undefined) throw new Error('unreachable');
  return last;
}

/** 保存されたプロジェクトの、テストが読む項目だけの型。 */
export interface SavedProject {
  readonly app: string;
  readonly formatVersion: number;
  readonly dataset: {
    readonly nodes: readonly unknown[];
    readonly edges: readonly unknown[];
    readonly meta: { readonly title: string };
  };
  readonly importSettings: unknown;
  readonly view: {
    readonly filter: {
      readonly filters: readonly { readonly kind: string; readonly attr?: string }[];
      readonly edgeRule: string;
      readonly showIsolated: boolean;
    };
  };
}

/**
 * 時計を止めた状態でアプリを開く（自動保存の 1 秒を、実時間を待たずに進めるため）。
 *
 * 【なぜ】`page.clock` で `setTimeout` を偽物にし、`runFor` で進めた分だけ時間が流れる。「900 ミリ秒では
 * 保存されず、1100 ミリ秒では保存される」を、実行の速さに左右されず確かめられる。
 * 時計は、最初の描画が済んでから止める（止めたままだと、アプリの起動が進まない）。
 */
export async function startAppWithPausedClock(page: Page): Promise<void> {
  const start = new Date('2026-06-01T00:00:00Z');
  await page.clock.install({ time: start });
  await startApp(page);
  await page.clock.pauseAt(new Date('2026-06-01T00:01:00Z'));
}

/**
 * 時計を止めたまま、ファイルの読み込みが終わって「読み込みました」が出るまで、時計を少しずつ進める。
 *
 * 【なぜ】ファイルの中身を読む処理（`Blob.text()`）は、偽の時計と関係なく実時間で終わる。
 *       読み込みの内部の待ち（`setTimeout`）は偽の時計で動くので、中身を読み終える前に
 *       `runFor(100)` を済ませてしまうと、その待ちが進まず、知らせが出ない（負荷が高いときに起きる）。
 *       そこで、知らせが出るまで 50 ミリ秒ずつ進める。進めすぎは 50 ミリ秒以内に収まる。
 *
 * @param page - Playwright のページ
 */
export async function advanceClockUntilLoaded(page: Page): Promise<void> {
  await expect(async () => {
    await page.clock.runFor(50);
    await expect(loadedNotice(page)).toBeVisible({ timeout: 100 });
  }).toPass({ timeout: 10_000 });
}

/**
 * 上部の「書き出し」からダイアログを開き、その dialog を返す（FR-OUT-02）。
 *
 * @param page - ページ
 * @returns CSV 出力のダイアログ
 */
export async function openExportDialog(page: Page): Promise<Locator> {
  const dialog = page.getByRole('dialog', { name: /^(書き出す|Export)$/ });
  // 【なぜ】既に開いていれば、そのまま使う（続けて別の形式を書き出せる）。
  if (!(await dialog.isVisible())) await (await exportMenuItem(page)).click();
  await expect(dialog).toBeVisible();
  return dialog;
}

/** 「書き出し」のダイアログを開く（CSV の操作もここにある。FR-OUT-02）。 */
export const openCsvDialog = openExportDialog;

/**
 * 見えているビュー（グラフか地図）の「表示の設定」を開く（左パネルの「表示」。D-63）。既に開いていれば何もしない。
 *
 * @param page - ページ
 * @returns そのビューの設定の領域
 */
export async function openGraphSettings(page: Page): Promise<Locator> {
  const toggle = page.getByRole('button', { name: /^(表示の設定|Display settings)$/ });
  // 【なぜ】データ表示のときは左下のボタンが無い。「表示」のタブから開く（直前の図の設定が出る）。
  if ((await toggle.count()) === 0) {
    const tab = page
      .getByRole('tablist', { name: /パネルのタブ|Panel tabs/ })
      .getByRole('tab', { name: /^(表示|Display)$/ });
    await tab.click();
  } else if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  const drawer = page.getByRole('complementary', { name: /表示の設定|Display settings/ });
  await expect(drawer).toBeVisible();
  return drawer;
}

/** 旧版の引き出しの節の名前から、新しい「表示」の節の名前へ。 */
const SECTION_NAMES: Readonly<Record<string, string>> = {
  配置: 'レイアウト',
  見た目: 'スタイル',
  ラベルと向き: '表示',
  欠損の表示: '表示',
};

/**
 * 「表示」の節へ移る（節は畳まないので、見える位置まで送るだけ）。
 *
 * @param page - ページ
 * @param title - 節の名前（旧版の名前でもよい）
 */
export async function openGraphSection(page: Page, title: string | RegExp): Promise<void> {
  const drawer = await openGraphSettings(page);
  const name = typeof title === 'string' ? (SECTION_NAMES[title] ?? title) : title;
  const section = drawer.getByRole('region', { name, exact: typeof name === 'string' });
  await section.scrollIntoViewIfNeeded();
  await expect(section).toBeVisible();
}

/**
 * ノードを ID で選ぶ。検索の欄に ID を入れ、結果の一覧から ID が完全に一致する行を押す。
 *
 * 【なぜ】以前の「ノードを選択」の選択肢は、検索と結果の一覧に統合した（T2-11）。
 */
export async function selectNode(page: Page, id: string): Promise<void> {
  await page.getByLabel(/^(ノードを検索|Find a node)$/).fill(id);
  await page
    .locator('.graph-search-results [role="option"]')
    .filter({ has: page.locator('bdi', { hasText: new RegExp(`^${id}$`) }) })
    .click();
}

/** 条件のチップの領域（適用中の条件。FR-FL-08）。 */
export function conditionChips(page: Page): Locator {
  return page.getByRole('region', { name: /適用中の条件|Applied conditions/ });
}

/** 「表示」の「ネットワークの構築」の節。 */
export function buildPanel(page: Page): Locator {
  return page.getByRole('region', { name: /^(ネットワークの構築|Network construction)$/ });
}

/** 「表示」のタブを開き、「ネットワークの構築」の節を返す。 */
export async function openBuildPanel(page: Page): Promise<Locator> {
  await openPanelTab(page, '表示');
  await expect(buildPanel(page)).toBeVisible();
  return buildPanel(page);
}

/**
 * 表データの読み込み（ウィザード）を、メニューの「表データを読み込む…」から開く（FR-IN-02）。
 *
 * @param page - ページ
 */
export async function openImportWizard(
  page: Page,
  source?: 'file' | 'paste' | 'external',
): Promise<void> {
  await (await menuItem(page, /^(表データを読み込む…|Import table data…)$/)).click();
  const dialog = importDialog(page);
  await expect(dialog).toBeVisible();
  if (source !== undefined) await chooseImportSource(dialog, source);
}

/** 読み込みのダイアログ（「表データを読み込む」）。 */
export function importDialog(page: Page): Locator {
  return page.getByRole('dialog', { name: /^(表データを読み込む|Import table data)$/ });
}

/**
 * 読み込みのダイアログで、入力の方法のタブ（ファイル・貼り付け・他のツール）を選ぶ（T4-18）。
 *
 * @param dialog - 読み込みのダイアログ
 * @param source - 方法
 */
export async function chooseImportSource(
  dialog: Locator,
  source: 'file' | 'paste' | 'external',
): Promise<void> {
  const names = {
    file: /^(ファイル|File)$/,
    paste: /^(貼り付け|Paste)$/,
    external: /^(他のツール|Other tools)$/,
  } as const;
  const tab = dialog.getByRole('tab', { name: names[source] });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

/**
 * メニューの「言語」で表示言語を切り替える（FR-UI-01）。メニューは閉じる。
 *
 * @param page - ページ
 * @param name - 言語の名前（その言語の表記）
 */
export async function switchLocale(page: Page, name: '日本語' | 'English'): Promise<void> {
  const button = menuButton(page);
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
  // 【なぜ】言語はサブメニューにある（T4-18）。「言語」を押して開いてから選ぶ。
  await page.getByRole('menuitem', { name: /^(言語|Language)/ }).click();
  await page.getByRole('menuitemradio', { name }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', name === 'English' ? 'en' : 'ja');
}

/** 左パネルの「指標」を開く（言語によらず）。 */
export async function openMetricsTab(page: Page): Promise<void> {
  const tab = page
    .getByRole('tablist', { name: /パネルのタブ|Panel tabs/ })
    .getByRole('tab', { name: /^(指標|Metrics)$/ });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

/**
 * 旧版の「下の段」に当たる領域: データ表示（表・欠損）か、時間の帯（年表・時点ごとの指標）。
 *
 * 【なぜ】データ表示のときは時間の帯を出さず、図のときはデータ表示を隠す。隠れた要素は役割で選ぶときに
 * 除かれるので、見えているほう 1 つだけが選ばれる。
 */
export function workArea(page: Page): Locator {
  return page
    .getByRole('region', { name: /^(データ|Data)$/ })
    .or(page.getByRole('region', { name: /^(時間の帯|Time band)$/ }));
}

/**
 * 件数の行と条件のチップを合わせた領域（旧版の「適用中の条件」の行に当たる）。
 *
 * 【なぜ】旧版の条件の行は、件数・フィルタ・規則・時間・構築を 1 行に並べていた。新しい画面では、件数の行と
 * 条件ごとのチップに分かれた（方針 §3.2）。文字の確認は、この 2 つを合わせた中で行う。
 */
export function conditionsArea(page: Page): Locator {
  return page.locator('.panel-summary');
}

/**
 * 表示する暦を切り替える（「表示」の「共通」。D-45）。終わったら、開いていたタブへ戻す。
 *
 * @param page - ページ
 * @param value - 暦（gregorian、hijri、both）
 */
export async function setCalendar(
  page: Page,
  value: 'gregorian' | 'hijri' | 'both',
): Promise<void> {
  const tabs = page.getByRole('tablist', { name: /パネルのタブ|Panel tabs/ });
  const before = tabs.getByRole('tab', { selected: true });
  const name = (await before.count()) > 0 ? await before.textContent() : null;
  await tabs.getByRole('tab', { name: /^(表示|Display)$/ }).click();
  await page.getByRole('combobox', { name: /^(暦|Calendar)$/ }).selectOption(value);
  if (name !== null) await tabs.getByRole('tab', { name, exact: true }).click();
}

/**
 * 今の表示の暦（「表示」の「共通」の選択）。読んだら、開いていたタブへ戻す。
 *
 * @param page - ページ
 * @returns 暦の値
 */
export async function calendarValue(page: Page): Promise<string> {
  const tabs = page.getByRole('tablist', { name: /パネルのタブ|Panel tabs/ });
  const before = tabs.getByRole('tab', { selected: true });
  const name = (await before.count()) > 0 ? await before.textContent() : null;
  await tabs.getByRole('tab', { name: /^(表示|Display)$/ }).click();
  const value = await page.getByRole('combobox', { name: /^(暦|Calendar)$/ }).inputValue();
  if (name !== null) await tabs.getByRole('tab', { name, exact: true }).click();
  return value;
}

/**
 * 適用中のフィルタのチップの数を確かめる（旧版の条件の行の「フィルタ n」に当たる。FR-FL-08）。
 *
 * @param page - ページ
 * @param n - フィルタの数
 */
export async function expectFilterChips(page: Page, n: number): Promise<void> {
  await expect(page.locator('.panel-chip-list .cond-chip[data-kind="filter"]')).toHaveCount(n);
}

/**
 * 地図が表示中のタイルを読み終えて静止するまで待つ（地図の枠の `aria-busy` が false になる）。
 *
 * 【なぜ】MapLibre は画像の要求を同時に 16 件までしか出さず、残りは前の要求が返ってから出すので、
 * タイルの要求は 2 回以上に分かれて届く（間が 1 秒を超えることもある）。「要求の数がしばらく変わらない」
 * ことで終わりを推し量ると、後の組を取りこぼす。地図の部品が MapLibre の `idle` を `aria-busy` で
 * 外に見せているので、それを待つ。
 *
 * @param page - ページ
 */
export async function waitForMapTiles(page: Page): Promise<void> {
  await expect(page.locator('.map-engine')).toHaveAttribute('aria-busy', 'false');
}

/**
 * 折りたたみ（details）を開く（既に開いていれば何もしない）。T4-18 で、ふだん触らない設定は畳んだ。
 *
 * @param scope - 探す範囲（ダイアログなど）
 * @param summary - 見出し（summary）の文字
 */
export async function openDisclosure(scope: Locator, summary: string | RegExp): Promise<void> {
  // 【なぜ】見えている見出しだけを選ぶ。読み込みのダイアログは、別のタブや表の構成の欄を
  //   （下書きを保つため）隠して残すので、同じ見出しが隠れて並ぶことがある（PR #87 のレビュー）。
  const head = scope.locator('summary').filter({ hasText: summary, visible: true }).first();
  const details = head.locator('xpath=..');
  if ((await details.getAttribute('open')) === null) await head.click();
  await expect(details).toHaveAttribute('open', '');
}
