/**
 * 表ビューと下の段の保存可能な設定（FR-TB-01、FR-UI-02、D-44）。
 *
 * ページ番号は保存しない（一時的な表示の位置であり、データが変われば意味を失うため。D-44）。
 */
import type { ParseResult } from '../model';
import { isPlainObject } from '../model';

/** 表の対象。ノード表かエッジ表か。 */
export type TableTarget = 'node' | 'edge';

/** 並べ替えの向き。 */
export type SortDirection = 'asc' | 'desc';

/** 並べ替えの指定。 */
export interface TableSort {
  /**
   * 列のキー。組み込みの列は `id`、`label` など、データの属性は `attr:` を前に付けたキー。
   * 【なぜ】属性名は利用者の列名なので、組み込みの列名（`id` など）と衝突しない接頭辞を付ける。
   */
  readonly column: string;
  readonly direction: SortDirection;
}

/** ノード表またはエッジ表 1 つ分の設定。 */
export interface TableTargetSettings {
  /** 並べ替え。null なら並べ替えない（データの順）。 */
  readonly sort: TableSort | null;
  /**
   * 表示する列のキーを、表示する順に並べたもの。null なら既定（データから決まる）。
   * 【なぜ】null と空配列を区別する。null は「利用者はまだ選んでいない」、空配列は「すべて外した」。
   */
  readonly columns: readonly string[] | null;
  /**
   * `columns` が null（既定の列）のときに、既定に足して出す列のキー（D-81 の補足）。
   *
   * 【なぜ】大きさに選んだ中心性の列を表に足すとき、既定の列を明示の一覧に置き換えると、その時点のデータで
   * 決めた既定の列（値のある属性など）が固まってしまう（地点でまとめた表と元の表で既定の列が違う。PR #83 の
   * レビュー M-03）。「既定の列＋足した列」のまま持てば、表のデータが変わっても既定の列はそのデータで決まる。
   * 任意の項目なので、ファイルの版は上げない（古い版は無視して既定の列だけを出す。D-24）。
   */
  readonly extraColumns?: readonly string[];
  /**
   * 読み込み時の問題（D-83）を持つ行だけを出すか。無ければ出さない（すべての行）。
   * 【なぜ】並べ替えと同じ「表の見せ方」の設定として持ち、フィルタ（FilterState）には入れない。図や件数を変えず、
   * 表の中で問題のある行を抜き出すだけのため。任意の項目なので、ファイルの版は上げない（D-24）。
   */
  readonly issuesOnly?: boolean;
}

/** 表ビューの設定。 */
export interface TableViewSettings {
  readonly target: TableTarget;
  readonly node: TableTargetSettings;
  readonly edge: TableTargetSettings;
}

// 【TS】`as const` は配列を読み取り専用の「リテラルの組」にする。`(typeof X)[number]` はその要素の型
//       （ここでは `'timeline' | 'table' | 'missing' | 'timeMetrics'`）。
/**
 * 旧版（フェーズ 3 まで）の下の段のタブの一覧（年表、表、欠損、時点ごとの指標）。読み込みの読み替えにだけ使う。
 * 値を足しても、古い版のアプリは知らないタブを既定に戻して開けるので、ファイルの版は上げない（D-24）。
 */
export const WORKSPACE_TABS = ['timeline', 'table', 'missing', 'timeMetrics'] as const;

/** 旧版の下の段のタブの ID。 */
export type WorkspaceTab = (typeof WORKSPACE_TABS)[number];

/**
 * 時間の帯（D-49 改訂）を広げたときの中身。年表か時点ごとの指標。
 * 【なぜ】保存の項目名は旧版と同じ `tab` のまま。旧版のアプリも `timeline`／`timeMetrics` を読めるため。
 */
export const BAND_TABS = ['timeline', 'timeMetrics'] as const satisfies readonly WorkspaceTab[];
/** 時間の帯の中身の ID。 */
export type BandTab = (typeof BAND_TABS)[number];

/** データ表示（D-48 改訂）の小タブ。表（ノード・エッジは `view.table.target`）か欠損。 */
export const DATA_TABS = ['table', 'missing'] as const satisfies readonly WorkspaceTab[];
/** データ表示の小タブの ID。 */
export type DataTab = (typeof DATA_TABS)[number];

/** 中央の主な領域のビュー。グラフ・地図・データ（D-48 改訂、D-59）。 */
export type MainView = 'graph' | 'map' | 'data';
/**
 * 主なビューの一覧。
 * 【なぜ】`'data'` は任意の値の追加。古い版の Relata は知らない値を `'graph'` として読むので、版は上げない。
 */
export const MAIN_VIEWS = ['graph', 'map', 'data'] as const satisfies readonly MainView[];

/** 時間の帯を広げたときの高さの下限と上限（CSS ピクセル）。 */
export const WORKSPACE_HEIGHT_MIN = 120;
export const WORKSPACE_HEIGHT_MAX = 800;

/** 画面の配置の設定: 中央に出すビュー、時間の帯（中身、広げているか、高さ）、データ表示の小タブ。 */
export interface WorkspaceSettings {
  /**
   * 中央の主な領域に出すビュー（D-48）。無いファイルでは `'graph'`。
   * 【なぜ】時間の帯と同じ「画面の配置」の設定なので、workspace に置く（D-59）。
   */
  readonly mainView: MainView;
  /** 時間の帯を広げたときの中身（年表か時点ごとの指標）。 */
  readonly tab: BandTab;
  /** 時間の帯を広げているか（畳んでいれば 1 行）。 */
  readonly open: boolean;
  /** 広げた帯の中身の高さ（CSS ピクセル）。 */
  readonly height: number;
  /**
   * データ表示の小タブ（D-44 補足）。無いファイルでは `'table'`。
   * 【なぜ】任意の項目の追加なので版を上げない。旧版のファイルの `tab: 'table' | 'missing'` はここへ読み替える。
   */
  readonly dataTab: DataTab;
  /**
   * 時点ごとの指標で選んだ指標の列（FR-MT-07。例: `betweenness.value`）。無ければ画面の既定。
   * 【なぜ】時間の帯の中の選択なので、workspace に置く（D-57 補足）。列の ID が今のグラフで使えるかは
   * 画面が確かめる（有向・無向で列が違うため）。
   */
  readonly timeMetric?: string;
}

const EMPTY_TARGET: TableTargetSettings = { sort: null, columns: null };

/** 未設定のときの表ビューの設定。 */
export const DEFAULT_TABLE_VIEW: TableViewSettings = {
  target: 'node',
  node: EMPTY_TARGET,
  edge: EMPTY_TARGET,
};

/** 未設定のときの配置。グラフを出し、時間の帯は畳んでおく（図を広く使う）。 */
export const DEFAULT_WORKSPACE: WorkspaceSettings = {
  mainView: 'graph',
  tab: 'timeline',
  open: false,
  height: 290,
  dataTab: 'table',
};

/**
 * 時間の帯の高さを許す範囲に収める。
 *
 * @param height - 高さ
 * @returns 下限と上限の間の整数
 */
export function clampWorkspaceHeight(height: number): number {
  return Math.min(WORKSPACE_HEIGHT_MAX, Math.max(WORKSPACE_HEIGHT_MIN, Math.round(height)));
}

// 【TS】`unknown` は「何が入っているか分からない値」。型ガード（`typeof`、`isPlainObject`）で絞ってから使う。
function parseTarget(x: unknown): TableTargetSettings {
  if (!isPlainObject(x)) return EMPTY_TARGET;
  const get = (k: string): unknown => (Object.hasOwn(x, k) ? x[k] : undefined);
  const s = get('sort');
  let sort: TableSort | null = null;
  if (
    isPlainObject(s) &&
    typeof s.column === 'string' &&
    s.column !== '' &&
    s.column.length <= 1000 &&
    (s.direction === 'asc' || s.direction === 'desc')
  )
    sort = { column: s.column, direction: s.direction };
  const columns = parseKeys(get('columns'));
  const extra = parseKeys(get('extraColumns'));
  // 【なぜ】足した列は、既定の列（columns が null）のときだけ意味を持つ。空なら書かない。
  const base: TableTargetSettings =
    columns === null && extra !== null && extra.length > 0
      ? { sort, columns, extraColumns: extra }
      : { sort, columns };
  // 「問題のある行だけ」は true のときだけ書く（往復で同じ形に戻すため）。
  return get('issuesOnly') === true ? { ...base, issuesOnly: true } : base;
}

// 列のキーの一覧を読む。配列でなければ null。
function parseKeys(c: unknown): string[] | null {
  if (!Array.isArray(c)) return null;
  const seen = new Set<string>();
  for (const key of c) {
    // 【なぜ】壊れた要素だけ捨てる。列の選択 1 つのために、プロジェクト全体を開けなくしない。
    if (typeof key === 'string' && key !== '' && key.length <= 1000 && !seen.has(key)) {
      seen.add(key);
      if (seen.size >= 10000) break;
    }
  }
  return [...seen];
}

/**
 * JSON から表ビューの設定を組み立てる。
 *
 * 【なぜ】項目の欠け・壊れは既定で補う（任意の項目。D-24、D-44）。オブジェクトでないときだけ失敗にする。
 *
 * @param x - 任意の入力
 * @returns 設定、または壊れた箇所
 */
export function parseTableView(x: unknown): ParseResult<TableViewSettings> {
  if (!isPlainObject(x)) return { ok: false, path: '', reason: '表の設定が不正です' };
  const get = (k: string): unknown => (Object.hasOwn(x, k) ? x[k] : undefined);
  const target = get('target') === 'edge' ? 'edge' : 'node';
  return {
    ok: true,
    value: { target, node: parseTarget(get('node')), edge: parseTarget(get('edge')) },
  };
}

/**
 * JSON から配置の設定を組み立てる。無い項目と、読めない項目は既定で補う。
 *
 * 旧版（フェーズ 3 まで）のファイルの読み替え（D-44 補足）: 下の段のタブが `table`／`missing` だったものは、
 * データ表示の小タブ（`dataTab`）に移し、帯は年表で畳む。中央のビューは保存されたまま（図を出したまま）に
 * して、開いたときに図が隠れないようにする。
 *
 * @param x - 任意の入力
 * @returns 設定、または壊れた箇所
 */
export function parseWorkspace(x: unknown): ParseResult<WorkspaceSettings> {
  if (!isPlainObject(x)) return { ok: false, path: '', reason: '下の段の設定が不正です' };
  const get = (k: string): unknown => (Object.hasOwn(x, k) ? x[k] : undefined);
  const rawTab = WORKSPACE_TABS.find((t) => t === get('tab'));
  const band = BAND_TABS.find((t) => t === rawTab);
  const oldData = DATA_TABS.find((t) => t === rawTab);
  const dataTab =
    DATA_TABS.find((t) => t === get('dataTab')) ?? oldData ?? DEFAULT_WORKSPACE.dataTab;
  const open = get('open');
  const height = get('height');
  const timeMetric = get('timeMetric');
  return {
    ok: true,
    value: {
      mainView: MAIN_VIEWS.find((v) => v === get('mainView')) ?? DEFAULT_WORKSPACE.mainView,
      tab: band ?? DEFAULT_WORKSPACE.tab,
      // 【なぜ】旧版で表・欠損を開いていたときの「開いている」は下の段のことで、年表のことではない。帯は畳む。
      open: oldData === undefined && typeof open === 'boolean' ? open : DEFAULT_WORKSPACE.open,
      height:
        typeof height === 'number' && Number.isFinite(height)
          ? clampWorkspaceHeight(height)
          : DEFAULT_WORKSPACE.height,
      dataTab,
      ...(isTimeMetricColumn(timeMetric) ? { timeMetric } : {}),
    },
  };
}

/**
 * 時点ごとの指標の列の ID の形（`指標.列`、英字だけ）かを調べる。
 *
 * 【なぜ】ファイルから読む値なので、形の崩れたもの・長すぎるものは捨てる（既定に戻す）。
 *
 * @param x - 任意の値
 * @returns 形が正しければ true
 */
export function isTimeMetricColumn(x: unknown): x is string {
  return typeof x === 'string' && x.length <= 64 && /^[A-Za-z]+\.[A-Za-z]+$/u.test(x);
}
