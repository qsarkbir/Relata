import { useEffect, useMemo, useRef, useState } from 'react';
import { useGeoSource, useGraphOptions, useNetwork, useNetworkDataset } from './useNetwork';
import type { MouseEvent } from 'react';
import { assertNever } from '../core/util/assertNever';
import { DEFAULT_TABLE_VIEW } from '../core/project';
import type { TableTarget, TableTargetSettings } from '../core/project';
import {
  TABLE_PAGE_SIZE,
  firstSelectedIndex,
  getPlaceTableResult,
  getVisibleResult,
  getTableColumns,
  getTableRows,
  issueRowCount,
  isEdgeItem,
  isRowSelected,
  pageCount,
  selectFilterState,
  selectRow,
  selectionStore,
  toggledColumns,
  visibleColumns,
  workspaceStore,
} from '../state';
import type { CellItem, TableCell, TableColumn, TableItem } from '../state';
import type { MessageKey } from '../i18n';
import {
  useData,
  useDescribe,
  useFilter,
  useSelection,
  useT,
  useUi,
  useWorkspaceView,
} from './hooks';

/** 訳す前の文を今の言語の文にする関数（`useDescribe` の返す関数）。 */
type Describe = ReturnType<typeof useDescribe>;
import { getNumberFormat } from './intl';
import { StatusMessage } from './ui/StatusMessage';
import { Icon } from './ui/icons';
import { metricTableColumns } from './data/metricColumns';
import { useCurrentMetrics } from './metrics/useCurrentMetrics';
import { shellStore } from './shell/shellStore';
import './workspace.css';

/** 足す列が無いとき（同じ配列を使い回す）。 */
const NO_COLUMNS: readonly TableColumn[] = [];
const EMPTY_ROWS: readonly TableItem[] = [];

/** 欠損の理由の表示に使う辞書のキー（フィルタの欄と同じ文言）。 */
// 【TS】`as const satisfies Record<…>`: `as const` で値をリテラルのまま保ち、`satisfies` で「辞書のキーとして
//       正しいか」だけを検査する（型は広げない）。理由の種類を足して書き忘れると、型エラーになる。
const MISSING_KEYS = {
  unrecorded: 'filter.missing.unrecorded',
  lost: 'filter.missing.lost',
  illegible: 'filter.missing.illegible',
  'not-applicable': 'filter.missing.not-applicable',
} as const satisfies Record<string, MessageKey>;

const CERTAINTY_KEYS = {
  certain: 'filter.certainty.certain',
  probable: 'filter.certainty.probable',
  possible: 'filter.certainty.possible',
} as const satisfies Record<string, MessageKey>;

// 【なぜ】数は桁区切りなしで出す。「1,050」と区切ると、ヒジュラ暦の年（1050）などが読みにくくなる。
const plainNumbers = new Map<string, Intl.NumberFormat>();
function plainNumber(locale: string, value: number): string {
  let f = plainNumbers.get(locale);
  if (f === undefined) {
    f = new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: 20 });
    plainNumbers.set(locale, f);
  }
  return f.format(value);
}

// 【なぜ】指標の列は、有効桁数に丸めて出す（`0.6000000000000001` の末尾の誤差を見せない。D-81）。丸めるのは
//   表示だけで、セルの値は丸めない（PR #83 のレビュー C-02）。整数は丸めない（大きな次数の桁を落とさない）。
const roundedNumbers = new Map<string, Intl.NumberFormat>();
function roundedNumber(locale: string, value: number, digits: number): string {
  if (Number.isInteger(value)) return plainNumber(locale, value);
  const id = `${locale}:${String(digits)}`;
  let f = roundedNumbers.get(id);
  if (f === undefined) {
    f = new Intl.NumberFormat(locale, { useGrouping: false, maximumSignificantDigits: digits });
    roundedNumbers.set(id, f);
  }
  return f.format(value);
}

/**
 * セルの値 1 つを、画面に出す文字列にする。表示と title（省略時の全体）で同じ整形を使う。
 * @param item - セルの値
 * @param locale - 数の書式に使う言語
 * @param t - 翻訳の関数
 * @param describe - 訳す前の文を今の言語の文にする関数（読み込みの問題の説明。D-85）
 * @returns 文字列
 */
function itemText(
  item: CellItem,
  locale: string,
  t: (key: MessageKey) => string,
  describe: Describe,
): string {
  switch (item.kind) {
    case 'text':
    case 'date':
      return item.text;
    case 'localized':
      return describe(item.text, item.fallback);
    case 'number':
      return item.significantDigits === undefined
        ? plainNumber(locale, item.value)
        : roundedNumber(locale, item.value, item.significantDigits);
    case 'boolean':
      return t(item.value ? 'table.bool.true' : 'table.bool.false');
    default:
      return assertNever(item, 'CellItem');
  }
}

/**
 * 表の 1 つのセルを描く。
 *
 * 利用者の値は `<bdi>` で隔離する（アラビア文字などの右から左の文字が、周りの文字の向きに
 * 巻き込まれて並びが崩れないため。NFR-09）。欠損は、理由を文字で出す（色だけで伝えない）。
 * @param props - セルと言語
 * @param props.cell - 表のセル
 * @param props.locale - 数の書式に使う言語
 * @returns セルの中身
 */
function CellView({ cell, locale }: { cell: TableCell; locale: string }) {
  const t = useT();
  const describe = useDescribe();
  if (cell.kind === 'missing') {
    if (cell.reason === null) {
      // 属性が無い行は「欠損」ではなく「当てはまらない」。区別して示す（D-18、D-19）。
      return (
        <span className="table-na" title={t('table.cell.notApplicable')}>
          —
        </span>
      );
    }
    const text = t(MISSING_KEYS[cell.reason]);
    return (
      <span className="table-missing" title={text}>
        {text}
      </span>
    );
  }
  const texts = cell.items.map((item) => itemText(item, locale, t, describe));
  return (
    <>
      {cell.items.map((item, i) => (
        // 【なぜ】key は位置。同じ値が複数値に重なりうる（値そのものは一意でない）。
        <span key={i}>
          {i > 0 && <span className="table-sep">; </span>}
          <bdi title={texts.join('; ')}>{texts[i]}</bdi>
          {item.kind === 'date' && item.certainty !== undefined && item.certainty !== 'certain' && (
            <> ({t(CERTAINTY_KEYS[item.certainty])})</>
          )}
        </span>
      ))}
      {cell.certainty !== undefined && cell.certainty !== 'certain' && (
        <> ({t(CERTAINTY_KEYS[cell.certainty])})</>
      )}
    </>
  );
}

/**
 * セルの title（長い値を省略したときに全体を見せる）。表示と同じ整形を使う。
 * @param cell - 表のセル
 * @param locale - 数の書式に使う言語
 * @param t - 翻訳の関数
 * @param describe - 訳す前の文を今の言語の文にする関数
 * @returns 値を `; ` でつないだ文字列。欠損は空
 */
function cellTitle(
  cell: TableCell,
  locale: string,
  t: (key: MessageKey) => string,
  describe: Describe,
): string {
  if (cell.kind === 'missing') return '';
  return cell.items.map((i) => itemText(i, locale, t, describe)).join('; ');
}

/**
 * 行の名前（選ぶボタンの名前に使う）。エッジは「始点 → 終点」。
 * @param row - 表の行
 * @param columns - 列の一覧（端のノードのラベルを引く）
 * @param locale - 数の書式に使う言語
 * @param t - 翻訳の関数
 * @param describe - 訳す前の文を今の言語の文にする関数
 * @returns 名前
 */
function rowName(
  row: TableItem,
  columns: readonly TableColumn[],
  locale: string,
  t: (key: MessageKey) => string,
  describe: Describe,
): string {
  if (!isEdgeItem(row)) return row.label;
  const text = (key: string): string => {
    const cell = columns.find((c) => c.key === key)?.cell(row);
    return cell === undefined ? '' : cellTitle(cell, locale, t, describe);
  };
  return `${text('sourceLabel')} → ${text('targetLabel')}`;
}

/**
 * 表の設定から「問題のある行だけ」（D-83）の項目を除く。
 *
 * @param settings - ノード表かエッジ表の設定
 * @returns `issuesOnly` を持たない設定（保存の形を、切り替えを使う前と同じにする）
 */
function withoutIssuesOnly(settings: TableTargetSettings): TableTargetSettings {
  // 【なぜ】項目を 1 つずつ写す。`issuesOnly: false` を残すと、保存の形が切り替えを使う前と変わるため。
  return {
    sort: settings.sort,
    columns: settings.columns,
    ...(settings.extraColumns === undefined ? {} : { extraColumns: settings.extraColumns }),
  };
}

/**
 * 表ビュー（FR-TB-01、FR-TB-02）。絞り込み後のノード表またはエッジ表を出す。
 *
 * 行と列は state の `getTableRows`、`getTableColumns` が作る（この部品は整形と操作だけ）。
 * 並べ替えと列の選択は workspaceStore（保存する）、ページは部品の中（保存しない）、
 * 選択は selectionStore だけが持つ（表に別の選択を作らない）。
 * 表は射影の前の元のデータを出す（D-39）。
 *
 * @param props - 置き場所
 * @param props.embedded - データ表示の中に置くなら true（ノード・エッジの切り替えは上の小タブに任せる）
 * @returns 表ビューの要素
 */
export function TableView({ embedded = false }: { readonly embedded?: boolean }) {
  const t = useT();
  const describe = useDescribe();
  const locale = useUi((s) => s.locale);
  const nf = getNumberFormat(locale);
  const dataset = useData((s) => s.dataset);
  const filters = useFilter(selectFilterState);
  const graphOptions = useGraphOptions();
  const geoSource = useGeoSource();
  const table = useWorkspaceView((s) => s.table);
  const selectedNodes = useSelection((s) => s.nodes);
  const selectedEdges = useSelection((s) => s.edges);
  const [page, setPage] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const [scrollTick, setScrollTick] = useState(0);

  const target = table.target;
  const settings = table[target];
  const patchTable = (change: Partial<typeof table>) => {
    workspaceStore.getState().patchTable(change);
  };
  const patchTarget = (change: Partial<typeof settings>) => {
    const next = { ...settings, ...change };
    patchTable(target === 'node' ? { node: next } : { edge: next });
  };
  // 設定を丸ごと置き換える（「足した列」`extraColumns` を消すときに使う。マージでは項目を消せないため）。
  const replaceTarget = (next: typeof settings) => {
    patchTable(target === 'node' ? { node: next } : { edge: next });
  };

  const visible =
    dataset === null ? null : getVisibleResult(dataset, filters, graphOptions, geoSource);
  // 【なぜ】地点でまとめているときは、ノードの表を地点の行にする（指標の列が地点ごとの値になるため。D-73）。
  //   エッジの表は元のエッジのまま（まとめたエッジは元のエッジを根拠に持つ）。
  const network = useNetwork();
  const nodeData = useNetworkDataset(network);
  const placeRows = target === 'node' && network?.grouping.kind === 'applied';
  const tableData = placeRows ? nodeData : dataset;
  const result = visible !== null && placeRows ? getPlaceTableResult(network, visible) : visible;
  // 【なぜ】ノードの表には、ノードごとの指標を列として足す（方針 §3.6、決定 Q2）。
  const metrics = useCurrentMetrics().result;
  const metricCols = useMemo(
    () => (target === 'node' && metrics !== null ? metricTableColumns(metrics) : NO_COLUMNS),
    [target, metrics],
  );
  const columns = useMemo(
    () =>
      tableData === null ? NO_COLUMNS : [...getTableColumns(tableData, target), ...metricCols],
    [tableData, target, metricCols],
  );
  const shown = visibleColumns(columns, settings.columns, settings.extraColumns);
  // 【なぜ】行の配列は同じ入力なら同じものを使う。下の「行の集合が変わったら先頭ページへ」の比較が、
  //   指標の列で並べたとき（state 側で使い回さない）にも、描画のたびに空振りしないようにする。
  const sort = settings.sort;
  // 読み込み時の問題（D-83）のある行の数。地点でまとめた表には元のノードの問題を出さない（行が地点なので）。
  const issueCount = tableData === null || placeRows ? 0 : issueRowCount(tableData, target);
  const issuesOnly = settings.issuesOnly === true && issueCount > 0;
  const rows = useMemo(
    () =>
      tableData === null || result === null
        ? EMPTY_ROWS
        : getTableRows(tableData, result, target, sort, locale, metricCols, issuesOnly),
    [tableData, result, target, sort, locale, metricCols, issuesOnly],
  );
  const pages = pageCount(rows.length);
  const current = Math.min(page, pages - 1);
  const selection = { nodes: selectedNodes, edges: selectedEdges };
  const isSelected = (row: TableItem) => isRowSelected(selection, row);

  // 【なぜ】行の集合（絞り込み、並べ替え、データ、対象の切り替え）が変わったら先頭ページへ戻す。
  //   前の集合のページ番号が、新しい集合の範囲外や別の場所を指すのを避ける。描画の途中で state を
  //   更新する書き方は、前の値との比較で変化を検知する React の標準の形（GraphView と同じ）。
  const [seenRows, setSeenRows] = useState(rows);
  if (seenRows !== rows) {
    setSeenRows(rows);
    setPage(0);
  }

  // 【なぜ】図など表の外で選択が変わり、選択した行が今のページに 1 つも無いときだけ、そのページへ移る。
  //   表の中の操作（行のクリック）で選択が変わったときは移らない（3 ページ目で追加選択しても、
  //   ページが勝手に変わらないように、ref で区別する）。
  const internalSelection = useRef(false);
  const latest = useRef({ rows, current });
  useEffect(() => {
    latest.current = { rows, current };
  });
  useEffect(() => {
    if (internalSelection.current) {
      internalSelection.current = false;
      return;
    }
    const state = selectionStore.getState();
    const { rows: all, current: now } = latest.current;
    const pick = (row: TableItem) => isRowSelected(state, row);
    const onPage = all.slice(now * TABLE_PAGE_SIZE, (now + 1) * TABLE_PAGE_SIZE).some(pick);
    const index = firstSelectedIndex(all, pick);
    if (onPage || index < 0) return;
    setPage(Math.floor(index / TABLE_PAGE_SIZE));
    setScrollTick((n) => n + 1);
  }, [selectedNodes, selectedEdges]);

  // 選んだ行が見える位置まで表をスクロールする（「選択した行へ移る」の後）。
  useEffect(() => {
    if (scrollTick === 0) return;
    scroller.current
      ?.querySelector('tr[data-selected="true"]')
      ?.scrollIntoView({ block: 'nearest' });
  }, [scrollTick]);

  if (dataset === null || tableData === null || result === null) {
    return (
      <div className="table-view">
        <StatusMessage state={{ kind: 'empty', message: t('table.empty.noData') }} />
      </div>
    );
  }

  const total = target === 'node' ? tableData.nodes.length : tableData.edges.length;
  const kindLabel = t(target === 'node' ? 'table.target.node' : 'table.target.edge');
  const chosenKeys = new Set(shown.map((c) => c.key));
  const headerText = (c: TableColumn): string =>
    c.header.kind === 'message' ? t(c.header.key) : c.header.title;

  const cycleSort = (key: string) => {
    // 昇順 → 降順 → 並べ替えなし の順に切り替える。
    const next =
      sort?.column !== key
        ? { column: key, direction: 'asc' as const }
        : sort.direction === 'asc'
          ? { column: key, direction: 'desc' as const }
          : null;
    patchTarget({ sort: next });
    setPage(0);
  };
  const toggleColumn = (key: string, on: boolean) => {
    // 列の順は、データの列の順に保つ（選ぶだけで並べ替えない）。列を明示の一覧にしたので、「足した列」は消す。
    replaceTarget({
      sort: settings.sort,
      columns: toggledColumns(columns, chosenKeys, settings, key, on),
    });
  };
  const switchTarget = (next: TableTarget) => {
    if (next === target) return;
    patchTable({ target: next });
    setPage(0);
  };
  /**
   * 「図で表示」: その行を選び、直前の図（グラフか地図）へ戻って、その対象へ移る（方針 §7）。
   * ズームと配置は離れる前のまま（描いたまま隠していたため）。
   *
   * @param row - 行
   */
  const showInFigure = (row: TableItem) => {
    internalSelection.current = true;
    workspaceStore.getState().patchWorkspace({ mainView: shellStore.getState().lastFigure });
    // 【TS】`'source' in row` で、行がエッジ（GraphEdge）かノード（GraphNode）かを絞り込む。
    if ('source' in row) selectionStore.getState().select({ edges: [row.id] });
    else {
      selectionStore.getState().select({ nodes: [row.id] });
      shellStore.getState().send({ kind: 'focus', id: row.id });
    }
  };
  const onRowClick = (row: TableItem, e: MouseEvent) => {
    internalSelection.current = true;
    selectRow(selectionStore, row, e.ctrlKey || e.metaKey || e.shiftKey);
  };
  const selectedIndex = firstSelectedIndex(rows, isSelected);
  const from = rows.length === 0 ? 0 : current * TABLE_PAGE_SIZE + 1;
  const to = Math.min(rows.length, (current + 1) * TABLE_PAGE_SIZE);
  const pageRows = rows.slice(current * TABLE_PAGE_SIZE, (current + 1) * TABLE_PAGE_SIZE);

  let body;
  if (total === 0) {
    body = (
      <StatusMessage
        state={{
          kind: 'empty',
          message: t(target === 'node' ? 'table.empty.noNodes' : 'table.empty.noEdges'),
        }}
      />
    );
  } else if (rows.length === 0) {
    // 【なぜ】データが無い（empty）と、絞り込みで 0 件（no-results）は別の事情なので、文言を分ける。
    body = (
      <StatusMessage
        state={{
          kind: 'no-results',
          message: t(target === 'node' ? 'table.noResults.node' : 'table.noResults.edge'),
          hint: t('table.noResults.hint'),
        }}
      />
    );
  } else if (shown.length === 0) {
    body = <StatusMessage state={{ kind: 'empty', message: t('table.noColumns') }} />;
  } else {
    body = (
      <div
        className="table-scroll"
        ref={scroller}
        role="region"
        tabIndex={0}
        aria-label={t('table.scroll', { kind: kindLabel })}
      >
        <table>
          <thead>
            <tr>
              <th scope="col">
                <span className="visually-hidden">{t('table.col.select')}</span>
              </th>
              {shown.map((c) => {
                const active = sort?.column === c.key ? sort.direction : null;
                const name = headerText(c);
                return (
                  <th
                    key={c.key}
                    scope="col"
                    data-numeric={c.numeric}
                    aria-sort={
                      active === null ? undefined : active === 'asc' ? 'ascending' : 'descending'
                    }
                  >
                    <button
                      type="button"
                      className="table-sort"
                      title={t('table.sort', { column: name })}
                      onClick={() => {
                        cycleSort(c.key);
                      }}
                    >
                      <bdi>{name}</bdi>
                      {/* 並べ替えの向きは記号で示す（色だけに頼らない） */}
                      <span aria-hidden="true">
                        {active === 'asc' ? '▲' : active === 'desc' ? '▼' : ''}
                      </span>
                      {active !== null && (
                        <span className="visually-hidden">
                          {t(active === 'asc' ? 'table.sort.asc' : 'table.sort.desc')}
                        </span>
                      )}
                    </button>
                  </th>
                );
              })}
              {embedded && (
                <th scope="col">
                  <span className="visually-hidden">{t('table.col.show')}</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {pageRows.map((row) => {
              const selected = isSelected(row);
              const name = rowName(row, columns, locale, t, describe);
              return (
                <tr
                  key={row.id}
                  data-id={row.id}
                  data-selected={selected}
                  onClick={(e) => {
                    onRowClick(row, e);
                  }}
                >
                  <td>
                    <button
                      type="button"
                      className="table-select"
                      aria-pressed={selected}
                      aria-label={t('table.select', { label: name })}
                      title={t('table.select', { label: name })}
                      onClick={(e) => {
                        // 行の onClick と二重に動かさない。
                        e.stopPropagation();
                        onRowClick(row, e);
                      }}
                    >
                      <span aria-hidden="true">{selected ? '✓' : ''}</span>
                    </button>
                  </td>
                  {shown.map((c) => {
                    const cell = c.cell(row);
                    return (
                      <td
                        key={c.key}
                        data-numeric={c.numeric}
                        title={cellTitle(cell, locale, t, describe) || undefined}
                      >
                        <CellView cell={cell} locale={locale} />
                      </td>
                    );
                  })}
                  {embedded && (
                    <td className="table-show">
                      <button
                        type="button"
                        className="rl-link"
                        aria-label={t('table.showInFigure', { label: name })}
                        onClick={(e) => {
                          e.stopPropagation();
                          showInFigure(row);
                        }}
                      >
                        <Icon name="locate" />
                        {t('table.showInFigureShort')}
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="table-view">
      <div className="table-toolbar">
        {/* 【なぜ】データ表示の中では、ノード・エッジの切り替えは上の小タブにある（二重に置かない）。 */}
        <div className="table-target" role="group" aria-label={t('table.target')} hidden={embedded}>
          {(['node', 'edge'] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={target === k}
              onClick={() => {
                switchTarget(k);
              }}
            >
              {t(k === 'node' ? 'table.target.node' : 'table.target.edge')}
            </button>
          ))}
        </div>
        <details className="table-columns">
          <summary>
            {t('table.columns.summary', {
              shown: nf.format(shown.length),
              total: nf.format(columns.length),
            })}
          </summary>
          <div className="table-columns-menu" role="group" aria-label={t('table.columns.label')}>
            {columns.map((c) => (
              <label key={c.key}>
                <input
                  type="checkbox"
                  // 【なぜ】名前を「列名 を表示」にする。図の設定の「ラベル」など、同じ名前の別の欄と、
                  //   名前で取り違えないため（見える文字を含むので、音声操作でも呼べる）。
                  aria-label={t('table.columns.show', { column: headerText(c) })}
                  checked={chosenKeys.has(c.key)}
                  onChange={(e) => {
                    toggleColumn(c.key, e.target.checked);
                  }}
                />
                <bdi>{headerText(c)}</bdi>
              </label>
            ))}
            <button
              type="button"
              onClick={() => {
                // 既定に戻すときは、足した列（D-81 の補足）も消す。
                replaceTarget({ sort: settings.sort, columns: DEFAULT_TABLE_VIEW[target].columns });
              }}
            >
              {t('table.columns.reset')}
            </button>
          </div>
        </details>
        {issueCount > 0 && (
          // 【なぜ】問題のある行の抜き出しは、表の中だけの見せ方（D-83）。図や件数は変えない。
          <label className="table-issues-only">
            <input
              type="checkbox"
              checked={issuesOnly}
              onChange={(e) => {
                // 外すときは項目ごと消す（保存の形を、切り替えを使う前と同じにする）。
                replaceTarget(
                  e.target.checked
                    ? { ...settings, issuesOnly: true }
                    : withoutIssuesOnly(settings),
                );
                setPage(0);
              }}
            />
            {t(target === 'node' ? 'table.issuesOnly.node' : 'table.issuesOnly.edge', {
              count: nf.format(issueCount),
            })}
          </label>
        )}
        <button
          type="button"
          disabled={selectedIndex < 0}
          title={selectedIndex < 0 ? t('table.goSelected.none') : undefined}
          onClick={() => {
            setPage(Math.floor(selectedIndex / TABLE_PAGE_SIZE));
            setScrollTick((n) => n + 1);
          }}
        >
          {t('table.goSelected')}
        </button>
        <span className="table-count">
          {t('table.range', {
            from: nf.format(from),
            to: nf.format(to),
            total: nf.format(rows.length),
          })}
          {rows.length !== total && <> · {t('table.ofAll', { total: nf.format(total) })}</>}
        </span>
      </div>
      {placeRows && <p className="table-note">{t('table.placeNote')}</p>}
      {body}
      {rows.length > TABLE_PAGE_SIZE && (
        <nav className="table-pager" aria-label={t('table.pager')}>
          <button
            type="button"
            disabled={current === 0}
            onClick={() => {
              setPage(current - 1);
            }}
          >
            {t('table.page.prev')}
          </button>
          <span role="status">
            {t('table.page', { page: nf.format(current + 1), pages: nf.format(pages) })}
          </span>
          <button
            type="button"
            disabled={current >= pages - 1}
            onClick={() => {
              setPage(current + 1);
            }}
          >
            {t('table.page.next')}
          </button>
        </nav>
      )}
    </div>
  );
}
