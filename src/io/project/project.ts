import {
  parseGeoSource,
  parseMetricsView,
  parseGraphView,
  parseMapViewDetailed,
  parseRemovedParams,
  parseTableView,
  parseTimeline,
  parseTimeSettings,
  parseWorkspace,
  type DisplaySettings,
  type MapViewSettings,
  type ProjectWarning,
} from '../../core/project';
import { DEFAULT_CALENDAR_DISPLAY, isCalendarDisplay } from '../../core/time';
import { checkTileUrl, stripTileKeys } from '../../core/geo';
/**
 * プロジェクトファイルの保存と読み込み（FR-PJ-01、FR-IN-08、D-24、設計書 §11.3）。
 *
 * 読み込みの手順: JSON の解析 → `app` の確認 → 版の移行 → 各部の parse → 不変条件の検査（警告）。
 */
import { checkFilterState, DEFAULT_FILTER_STATE, parseFilterState } from '../../core/filter';
import {
  CALENDAR_IDS,
  checkDataset,
  isMissingReason,
  isPlainObject,
  parseDataset,
  type ParseResult,
} from '../../core/model';
import { compileMissingTokens } from './missing';
import {
  CURRENT_FORMAT_VERSION,
  DEFAULT_IMPORT_SETTINGS,
  type ColumnCalendar,
  type ColumnRef,
  type ImportSettings,
  type MissingToken,
  type ProjectFile,
  type ProjectParts,
  PROJECT_VIEW_KEYS,
} from './types';

export type { ProjectWarning } from '../../core/project';
/** 読み込みの失敗の種類。 */
export type ProjectFailureKind =
  | 'not-json' // JSON として解析できない
  | 'not-relata' // Relata のファイルではない（app が違う、版が無い）
  | 'newer-version' // このアプリより新しい版。読まない
  | 'missing-migration' // 古い版だが、移行の関数が無い
  | 'migration-failed' // 移行の関数が例外を投げた
  | 'broken'; // 壊れた箇所がある（path に経路）

/** 読み込みの結果。例外は投げない。 */
export type ParseProjectResult =
  | { readonly ok: true; readonly value: ProjectFile; readonly warnings: readonly ProjectWarning[] }
  | {
      readonly ok: false;
      readonly kind: ProjectFailureKind;
      readonly path: string;
      readonly reason: string;
      /** `newer-version` のとき、ファイルの版。 */
      readonly fileVersion?: number;
    };

// 【TS】`Readonly<Record<number, F>>` は「数のキーで関数を引く、書き換え不可の辞書」。
//       `noUncheckedIndexedAccess` により `migrations[v]` の型は `F | undefined` になるので、
//       使う前に undefined を確かめる必要がある（無い版の移行を呼んでしまう事故を型で防ぐ）。
/** 版の移行。キー n の関数は「版 n のファイル」を「版 n+1 のファイル」に変換する。 */
export type Migrations = Readonly<Record<number, (old: unknown) => unknown>>;

// 最上位の既知のキー（これ以外は落として警告にする）。
const TOP_KEYS: readonly string[] = [
  'app',
  'formatVersion',
  'savedAt',
  'dataset',
  'importSettings',
  'view',
];

/**
 * 版 1 → 2 の移行（D-36、FR-PJ-03）。時間フィルタに `source: { kind: 'span' }` を補う。
 *
 * 版 1 の時間フィルタは「要素の `time`」で絞っていた。版 2 の `source: span` は同じ意味なので、
 * 補えば絞り込みの結果は変わらない。それ以外は変えない。
 *
 * 【なぜ】`unknown` を受け、期待した形のときだけ手を入れる。壊れた形（`filters` が配列でない、
 * 要素がオブジェクトでないなど）は、そのまま返して後段の parse に失敗させる（ここで落とすと原因が隠れる）。
 *
 * @param old - 版 1 のファイル（`parseProject` が、オブジェクトであることは確かめてある）
 * @returns 版 2 のファイル
 */
export function migrateV1ToV2(old: unknown): unknown {
  // 【なぜ】オブジェクトでない入力は、例外にせずそのまま返す（後段の検査が「移行の結果が不正」と拒む）。
  if (!isPlainObject(old)) return old;
  const next: Record<string, unknown> = { ...old, formatVersion: 2 };
  const view = get(old, 'view');
  if (!isPlainObject(view)) return next;
  const filter = get(view, 'filter');
  if (!isPlainObject(filter)) return next;
  const filters = get(filter, 'filters');
  if (!Array.isArray(filters)) return next;
  const fixed: unknown[] = filters.map((f: unknown) =>
    isPlainObject(f) && get(f, 'kind') === 'time' && !Object.hasOwn(f, 'source')
      ? { ...f, source: { kind: 'span' } }
      : f,
  );
  next.view = { ...view, filter: { ...filter, filters: fixed } };
  return next;
}

/**
 * 版 2 → 3 の移行（D-59、FR-PJ-03）。中身は変えず、`formatVersion` だけを上げる。
 *
 * 版 3 は `geo` のフィルタの種類を足した版で、版 2 のファイルはその種類を含まない。
 * `view.geoSource`、`view.map`、`view.workspace.mainView`、`view.graph.bundling` は任意の項目なので、
 * 無ければ既定で補われる（D-24）。そのため、変換するものは無い。
 *
 * @param old - 版 2 のファイル（`parseProject` が、オブジェクトであることは確かめてある）
 * @returns 版 3 のファイル
 */
export function migrateV2ToV3(old: unknown): unknown {
  // 【なぜ】オブジェクトでない入力は、例外にせずそのまま返す（後段の検査が「移行の結果が不正」と拒む）。
  if (!isPlainObject(old)) return old;
  return { ...old, formatVersion: 3 };
}

/**
 * 版 3 → 4 の移行（D-67、FR-PJ-03）。中身は変えず、`formatVersion` だけを上げる。
 *
 * 版 4 は、暦の列挙（`CalendarId`）に `julian`、`solar-hijri`、`rumi` を、フィルタの種類に `ego` を足した版で、
 * 版 3 のファイルはどれも含まない。列挙と判別共用体に要素を足しただけなので、既存の値の意味は変わらず、
 * 変換するものは無い（版 2 → 3 と同じ形）。
 *
 * 【なぜ】中身が同じでも版を上げる。v0.3 のアプリが版 4 のファイル（新しい暦やエゴを含みうる）を開くと、
 * 知らない値で壊れたファイルと判定されるため、「新しい版」として断らせる（D-24）。
 *
 * @param old - 版 3 のファイル（`parseProject` が、オブジェクトであることは確かめてある）
 * @returns 版 4 のファイル
 */
export function migrateV3ToV4(old: unknown): unknown {
  // 【なぜ】オブジェクトでない入力は、例外にせずそのまま返す（後段の検査が「移行の結果が不正」と拒む）。
  if (!isPlainObject(old)) return old;
  return { ...old, formatVersion: 4 };
}

/** 版の移行の一覧。キー n は「版 n → n+1」。版が上がるたびに足す。 */
export const MIGRATIONS: Migrations = { 1: migrateV1ToV2, 2: migrateV2ToV3, 3: migrateV3ToV4 };

/** 保存の結果。JSON 文字列と、保存の前に除いたタイルの URL の鍵らしい項目名。 */
export interface SerializedProject {
  readonly text: string;
  /**
   * `view.map.customTiles.url` のクエリから除いた項目名（無ければ空）。画面で「鍵は保存していません。
   * 開いたときに入れ直してください」と示すのに使う（D-52、NFR-02）。
   */
  readonly strippedKeys: readonly string[];
  /**
   * 使えない URL（`https:` でない、雛形が無い、資格情報を含むなど）だったので、保存で空にしたか。
   * 【なぜ】`user:pass@` のような資格情報は、鍵の項目名では見分けられないため、URL ごと残さない（D-52）。
   */
  readonly tileUrlDropped: boolean;
}

/**
 * プロジェクトを JSON 文字列にし、保存の前に除いた鍵の項目名も返す。
 *
 * 【なぜ】タイルの URL の鍵（`key`、`access_token` など）は、共有したファイルから漏れないよう、
 * ファイルにも自動保存にも残さない（D-52、NFR-02）。除いたことを利用者に示せるよう、項目名を返す。
 *
 * @param parts - 保存する中身
 * @param savedAt - 保存日時（ISO 8601）。呼ぶ側が渡す（`Date` を使わず、関数を純粋に保つため）
 * @returns JSON 文字列と、除いた項目名
 */
export function serializeProjectWithReport(
  parts: ProjectParts,
  savedAt: string,
): SerializedProject {
  // 入力の `parts` は書き換えず、鍵を除いた地図の設定を新しく作る。
  let map = parts.view.map;
  let strippedKeys: readonly string[] = [];
  let tileUrlDropped = false;
  if (map !== undefined) {
    const tiles = map.customTiles;
    const stripped = stripTileKeys(tiles.url);
    strippedKeys = stripped.removed;
    // 【なぜ】鍵を除いた後も、保存してよい URL か検査する（https、雛形、資格情報なし）。通らなければ空にする。
    //   空の URL は「まだ入力していない」状態なので、そのまま保存する。
    const checked = stripped.url === '' || checkTileUrl(stripped.url).ok;
    tileUrlDropped = !checked;
    const url = checked ? stripped.url : '';
    // 除いた項目名だけを残す（値は残さない。読み込みと同じ上限 20 件・100 字をかける）。
    //   今回除いたものがあればそれに置き換える。無ければ、読み込んだ一覧をそのまま残す（URL を編集したら
    //   消すのは画面の役目）。URL が空なら保存しない。
    const removedParams =
      url === ''
        ? undefined
        : parseRemovedParams(stripped.removed.length > 0 ? stripped.removed : tiles.removedParams);
    // 【なぜ】前の `removedParams` は引き継がず、上で決めた値だけを入れる。
    const tilesRest = { url: tiles.url, attribution: tiles.attribution };
    map = {
      ...map,
      customTiles: { ...tilesRest, url, ...(removedParams === undefined ? {} : { removedParams }) },
    };
  }
  const file: ProjectFile = {
    app: 'Relata',
    formatVersion: CURRENT_FORMAT_VERSION,
    savedAt,
    dataset: parts.dataset,
    importSettings: parts.importSettings,
    // 【なぜ】`view` は項目を 1 つずつ書く（`parts.view` をそのまま入れない）。呼ぶ側のオブジェクトに
    //   余計な項目があっても、ファイルの形が変わらないようにするため。
    //   `ProjectView` に項目を足したら、ここにも足すこと（往復テストが PROJECT_VIEW_KEYS で検出する）。
    view: {
      filter: parts.view.filter,
      ...(parts.view.graph === undefined ? {} : { graph: parts.view.graph }),
      ...(parts.view.table === undefined ? {} : { table: parts.view.table }),
      ...(parts.view.workspace === undefined ? {} : { workspace: parts.view.workspace }),
      ...(parts.view.display === undefined ? {} : { display: parts.view.display }),
      ...(parts.view.timeline === undefined ? {} : { timeline: parts.view.timeline }),
      ...(parts.view.time === undefined ? {} : { time: parts.view.time }),
      ...(parts.view.geoSource === undefined ? {} : { geoSource: parts.view.geoSource }),
      ...(map === undefined ? {} : { map }),
      ...(parts.view.metrics === undefined ? {} : { metrics: parts.view.metrics }),
    },
  };
  return { text: JSON.stringify(file), strippedKeys, tileUrlDropped };
}

/**
 * プロジェクトを JSON 文字列にする。タイルの URL の鍵は除く（D-52）。除いた項目名が要るときは
 * `serializeProjectWithReport` を使う。
 *
 * @param parts - 保存する中身
 * @param savedAt - 保存日時（ISO 8601）。呼ぶ側が渡す（`Date` を使わず、関数を純粋に保つため）
 * @returns JSON 文字列
 */
export function serializeProject(parts: ProjectParts, savedAt: string): string {
  return serializeProjectWithReport(parts, savedAt).text;
}

// 自分自身の項目だけを読む（継承した項目は読まない）。
// 【TS】`Object.hasOwn(o, key)` は、自分自身の項目かを調べる（`in` と違い、継承した項目は含まない）。
//       JSON の中の `constructor` などを、項目として誤って読まないため。
//
function get(o: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(o, key) ? o[key] : undefined;
}

function fail(path: string, reason: string): { ok: false; path: string; reason: string } {
  return { ok: false, path, reason };
}

/**
 * 外から来た値を ImportSettings に組み立て直す。
 *
 * @param x - 検査する値。undefined なら既定値
 * @returns 成功なら ImportSettings、失敗なら壊れた箇所
 */
export function parseImportSettings(x: unknown): ParseResult<ImportSettings> {
  if (x === undefined) return { ok: true, value: DEFAULT_IMPORT_SETTINGS };
  if (!isPlainObject(x)) return fail('importSettings', 'オブジェクトが必要です');

  const tokens: MissingToken[] = [];
  const tokensRaw = get(x, 'missingTokens');
  if (tokensRaw !== undefined) {
    if (!Array.isArray(tokensRaw)) return fail('importSettings.missingTokens', '配列が必要です');
    for (const [i, t] of tokensRaw.entries()) {
      const p = `importSettings.missingTokens[${String(i)}]`;
      if (!isPlainObject(t)) return fail(p, 'オブジェクトが必要です');
      const token = get(t, 'token');
      if (typeof token !== 'string') return fail(`${p}.token`, '文字列が必要です');
      const reason = get(t, 'reason');
      if (!isMissingReason(reason)) return fail(`${p}.reason`, '欠損の理由が必要です');
      tokens.push({ token, reason });
    }
  }

  // 【なぜ】空白や書式文字だけの記号、整えると同じになる記号の重複は、壊れたファイルとする（D-24）。
  //   対応が曖昧になり、同じ文字がどの理由になるか決まらないため。
  const compiled = compileMissingTokens(tokens);
  const problem = compiled.problems[0];
  if (problem !== undefined)
    return fail(
      `importSettings.missingTokens[${String(problem.index)}].token`,
      problem.kind === 'empty'
        ? '空白や見えない文字だけの記号は使えません'
        : '整えると同じになる記号が重複しています',
    );

  const calendars: ColumnCalendar[] = [];
  const calRaw = get(x, 'columnCalendars');
  if (calRaw !== undefined) {
    if (!Array.isArray(calRaw)) return fail('importSettings.columnCalendars', '配列が必要です');
    for (const [i, c] of calRaw.entries()) {
      const p = `importSettings.columnCalendars[${String(i)}]`;
      if (!isPlainObject(c)) return fail(p, 'オブジェクトが必要です');
      const column = get(c, 'column');
      if (typeof column !== 'string') return fail(`${p}.column`, '文字列が必要です');
      const calendar = get(c, 'calendar');
      // 【TS】`find` で一覧の中の値と突き合わせ、型を CalendarId に絞る（as を使わない）。
      const cal = CALENDAR_IDS.find((id) => id === calendar);
      if (cal === undefined) return fail(`${p}.calendar`, '暦の ID が必要です');
      const table = get(c, 'table');
      if (table !== undefined && table !== 'node' && table !== 'edge')
        return fail(`${p}.table`, "'node' か 'edge' が必要です");
      calendars.push({ column, ...(table !== undefined && { table }), calendar: cal });
    }
  }

  const suffixes: ColumnRef[] = [];
  const sufRaw = get(x, 'possibleSuffixColumns');
  if (sufRaw !== undefined) {
    if (!Array.isArray(sufRaw))
      return fail('importSettings.possibleSuffixColumns', '配列が必要です');
    for (const [i, c] of sufRaw.entries()) {
      const p = `importSettings.possibleSuffixColumns[${String(i)}]`;
      if (!isPlainObject(c)) return fail(p, 'オブジェクトが必要です');
      const column = get(c, 'column');
      if (typeof column !== 'string') return fail(`${p}.column`, '文字列が必要です');
      const table = get(c, 'table');
      if (table !== undefined && table !== 'node' && table !== 'edge')
        return fail(`${p}.table`, "'node' か 'edge' が必要です");
      suffixes.push({ column, ...(table !== undefined && { table }) });
    }
  }

  const encoding = get(x, 'encoding');
  if (encoding !== undefined && typeof encoding !== 'string')
    return fail('importSettings.encoding', '文字列が必要です');

  return {
    ok: true,
    value: {
      missingTokens: tokens,
      // 【TS】`...(条件 && { … })` は条件つきのスプレッド。条件が false なら `...false` で何も足されず、
      //       `encoding: undefined` という項目を作らずに済む（任意の項目は「無い」状態を保つ）。
      ...(encoding !== undefined && { encoding }),
      columnCalendars: calendars,
      // 【なぜ】無ければ持たない（既定は無効。空の配列を勝手に足さず、往復で形が変わらないようにする）。
      ...(sufRaw !== undefined && { possibleSuffixColumns: suffixes }),
    },
  };
}

// 読み込みの失敗の結果を作る。
//
function failure(
  kind: ProjectFailureKind,
  path: string,
  reason: string,
  fileVersion?: number,
): ParseProjectResult {
  return { ok: false, kind, path, reason, ...(fileVersion !== undefined && { fileVersion }) };
}

// 既知のキー以外を、警告にする（`prefix` は経路の前につける）。
// 【なぜ】`Object.keys` は自分自身の項目だけを返すので、JSON の中の `__proto__` も拾える。
//   落とした項目を黙って捨てず、利用者に見せる（設計書 §12）。
//
function unknownFields(
  o: Record<string, unknown>,
  known: readonly string[],
  prefix: string,
): ProjectWarning[] {
  return Object.keys(o)
    .filter((k) => !known.includes(k))
    .map((k): ProjectWarning => ({
      source: 'project',
      issue: { kind: 'unknown-field', path: `${prefix}${k}` },
    }));
}

/**
 * プロジェクトの JSON 文字列を読み込む。例外は投げない。
 *
 * 任意の項目（importSettings、view、view.filter、savedAt）が無ければ既定値で補う
 * （`savedAt` だけは補わず、結果にも持たない）。落とした未知の項目（最上位と `view`）と、
 * `checkDataset`、`checkFilterState` の問題は、警告として返す。
 *
 * @param text - JSON 文字列
 * @param migrations - 版の移行（テストで差し込める。既定は本番の `MIGRATIONS`）
 * @param currentVersion - 現在の版（テストで差し込める。既定は `CURRENT_FORMAT_VERSION`）
 * @returns 成功なら値と警告、失敗なら種類と理由
 */
export function parseProject(
  text: string,
  migrations: Migrations = MIGRATIONS,
  currentVersion: number = CURRENT_FORMAT_VERSION,
): ParseProjectResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    // 【TS】`catch (e)` の `e` は `unknown`（何が投げられるか分からない）。`instanceof Error` で絞ってから
    //       `message` を読む。
    return failure('not-json', '', e instanceof Error ? e.message : 'JSON として解析できません');
  }
  if (!isPlainObject(raw) || get(raw, 'app') !== 'Relata')
    return failure('not-relata', 'app', 'Relata のファイルではありません');

  // 【なぜ】app が Relata なのに版が不正なら、Relata のファイルが壊れている（別のアプリのファイルではない）。
  const version = get(raw, 'formatVersion');
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0)
    return failure('broken', 'formatVersion', '版は 0 以上の整数が必要です');
  // 【なぜ】新しい版は、読み取り方が分からないので、読まずに断る（古いアプリが壊れた値を作らないため）。
  if (version > currentVersion)
    return failure(
      'newer-version',
      'formatVersion',
      `このファイルは新しい版（${String(version)}）です。アプリを更新してください`,
      version,
    );

  // 版の移行: n → n+1 を現在の版になるまで順に当てる。
  let data: unknown = raw;
  for (let v = version; v < currentVersion; v++) {
    const fn = Object.hasOwn(migrations, v) ? migrations[v] : undefined;
    if (fn === undefined)
      return failure(
        'missing-migration',
        'formatVersion',
        `版 ${String(v)} から ${String(v + 1)} への移行がありません`,
        version,
      );
    try {
      data = fn(data);
    } catch (e) {
      return failure(
        'migration-failed',
        'formatVersion',
        e instanceof Error ? e.message : '移行に失敗しました',
        version,
      );
    }
    // 【なぜ】移行の関数の出力を信用しない。版を上げ忘れると、同じ移行が二重に当たったり、
    //   後の parse が古い形を読んだりするため。
    if (!isPlainObject(data) || get(data, 'formatVersion') !== v + 1)
      return failure(
        'migration-failed',
        'formatVersion',
        `版 ${String(v)} からの移行の結果が、版 ${String(v + 1)} のオブジェクトになっていません`,
        version,
      );
  }
  if (!isPlainObject(data)) return failure('broken', '', 'オブジェクトが必要です');

  const dataset = parseDataset(get(data, 'dataset'));
  if (!dataset.ok)
    return failure(
      'broken',
      dataset.path === '' ? 'dataset' : `dataset.${dataset.path}`,
      dataset.reason,
    );

  const settings = parseImportSettings(get(data, 'importSettings'));
  if (!settings.ok) return failure('broken', settings.path, settings.reason);

  const viewRaw = get(data, 'view');
  if (viewRaw !== undefined && !isPlainObject(viewRaw))
    return failure('broken', 'view', 'オブジェクトが必要です');
  const filterRaw = viewRaw === undefined ? undefined : get(viewRaw, 'filter');
  let filter = DEFAULT_FILTER_STATE;
  if (filterRaw !== undefined) {
    const f = parseFilterState(filterRaw);
    if (!f.ok)
      return failure('broken', f.path === '' ? 'view.filter' : `view.filter.${f.path}`, f.reason);
    filter = f.value;
  }

  const graphRaw = viewRaw === undefined ? undefined : get(viewRaw, 'graph');
  const graphParsed = graphRaw === undefined ? undefined : parseGraphView(graphRaw);
  if (graphParsed !== undefined && !graphParsed.ok)
    return failure(
      'broken',
      'view.graph' + (graphParsed.path === '' ? '' : '.' + graphParsed.path),
      graphParsed.reason,
    );
  const parsedGraph = graphParsed?.ok === true ? graphParsed.value : undefined;
  // 【なぜ】Dataset に無いノードの位置は、落として警告にする（D-24「問題は警告として返す」）。
  // 位置は見た目の設定なので、これを理由に自動保存を含むファイル全体を拒むと、データまで失う。
  const positionWarnings: ProjectWarning[] = [];
  let graph = parsedGraph;
  if (parsedGraph !== undefined) {
    const nodeIds = new Set(dataset.value.nodes.map((n) => n.id));
    parsedGraph.positions.forEach((p, i) => {
      if (!nodeIds.has(p.id))
        positionWarnings.push({
          source: 'project',
          issue: { kind: 'unknown-node-position', path: `view.graph.positions[${String(i)}].id` },
        });
    });
    // 【なぜ】schema に無い属性の指定も同じく、落として警告にする（ノードとエッジは別に見る）。
    const keysOf = (target: 'node' | 'edge') =>
      new Set(dataset.value.schema.filter((d) => d.appliesTo === target).map((d) => d.key));
    const nodeKeys = keysOf('node');
    const edgeKeys = keysOf('edge');
    const md = parsedGraph.missingDisplay;
    md.nodeAttrs.forEach((k, i) => {
      if (!nodeKeys.has(k))
        positionWarnings.push({
          source: 'project',
          issue: {
            kind: 'unknown-attribute',
            path: `view.graph.missingDisplay.nodeAttrs[${String(i)}]`,
          },
        });
    });
    md.edgeAttrs.forEach((k, i) => {
      if (!edgeKeys.has(k))
        positionWarnings.push({
          source: 'project',
          issue: {
            kind: 'unknown-attribute',
            path: `view.graph.missingDisplay.edgeAttrs[${String(i)}]`,
          },
        });
    });
    if (positionWarnings.length > 0)
      graph = {
        ...parsedGraph,
        positions: parsedGraph.positions.filter((p) => nodeIds.has(p.id)),
        missingDisplay: {
          nodeAttrs: md.nodeAttrs.filter((k) => nodeKeys.has(k)),
          edgeAttrs: md.edgeAttrs.filter((k) => edgeKeys.has(k)),
        },
      };
  }
  // 壊れた bundling は、parseGraphView が落とす（図ごとは拒まない）。落としたことを警告にする（D-24）。
  if (
    isPlainObject(graphRaw) &&
    get(graphRaw, 'bundling') !== undefined &&
    graph?.bundling === undefined
  )
    positionWarnings.push({
      source: 'project',
      issue: { kind: 'unknown-field', path: 'view.graph.bundling' },
    });
  // 表ビューと下の段（D-44）。任意の項目で、読めない中身は既定で補う（parseTableView、parseWorkspace）。
  // 【なぜ】graph と違い、オブジェクトでない値（`null` など）も失敗にしない。表示の好みの 1 つのために、
  //   データを含むファイル全体を開けなくしない。落としたことは警告で返す。
  const viewWarnings: ProjectWarning[] = [];
  const optionalView = <T>(
    key: 'table' | 'workspace' | 'timeline' | 'time' | 'geoSource' | 'metrics',
    parse: (x: unknown) => ParseResult<T>,
  ) => {
    const raw = viewRaw === undefined ? undefined : get(viewRaw, key);
    if (raw === undefined) return undefined;
    const parsed = parse(raw);
    if (parsed.ok) return parsed.value;
    viewWarnings.push({
      source: 'project',
      issue: { kind: 'unknown-field', path: `view.${key}` },
    });
    return undefined;
  };
  const table = optionalView('table', parseTableView);
  const workspace = optionalView('workspace', parseWorkspace);
  const timeline = optionalView('timeline', parseTimeline);
  const time = optionalView('time', parseTimeSettings);
  const geoSource = optionalView('geoSource', parseGeoSource);
  const metrics = optionalView('metrics', parseMetricsView);
  // 地図の設定は、既定に戻した項目も警告にする（D-24。例: 使えないタイルの URL を空にした）。
  const mapRaw = viewRaw === undefined ? undefined : get(viewRaw, 'map');
  let map: MapViewSettings | undefined;
  if (mapRaw !== undefined) {
    const parsedMap = parseMapViewDetailed(mapRaw);
    if (parsedMap.ok) {
      map = parsedMap.value.value;
      for (const path of parsedMap.value.reset)
        viewWarnings.push({
          source: 'project',
          issue: { kind: 'unknown-field', path: `view.map.${path}` },
        });
    } else {
      viewWarnings.push({ source: 'project', issue: { kind: 'unknown-field', path: 'view.map' } });
    }
  }
  // 表示設定（R-24）。無ければ持たない（読む側が既定の西暦にする）。
  const displayRaw = viewRaw === undefined ? undefined : get(viewRaw, 'display');
  let display: DisplaySettings | undefined;
  if (displayRaw !== undefined) {
    if (!isPlainObject(displayRaw))
      return failure('broken', 'view.display', 'オブジェクトが必要です');
    const calendar = get(displayRaw, 'calendar');
    if (calendar !== undefined && !isCalendarDisplay(calendar))
      return failure(
        'broken',
        'view.display.calendar',
        'gregorian、hijri、both のいずれかが必要です',
      );
    display = { calendar: calendar ?? DEFAULT_CALENDAR_DISPLAY };
  }
  const savedAt = get(data, 'savedAt');
  if (savedAt !== undefined && typeof savedAt !== 'string')
    return failure('broken', 'savedAt', '文字列が必要です');

  const datasetIssues = checkDataset(dataset.value);
  // 【なぜ】ID の重複は開かない（2026-12-12 のレビュー H-03、利用者の決定）。以前は警告にして先に出た
  //   ものを使った（D-22）が、表は両方の行を、エッジ表の名前は後の行を出すなど、ビューによって別の
  //   データを示した。Relata が書いたファイルでは起きず、手で編集したファイルでだけ起きる。
  const duplicate = datasetIssues.find(
    (issue) =>
      issue.code === 'duplicate-node-id' ||
      issue.code === 'duplicate-edge-id' ||
      issue.code === 'duplicate-node-type-id',
  );
  if (duplicate !== undefined && 'owner' in duplicate) {
    const where =
      duplicate.code === 'duplicate-node-id'
        ? 'dataset.nodes'
        : duplicate.code === 'duplicate-edge-id'
          ? 'dataset.edges'
          : 'dataset.nodeTypes';
    return failure(
      'broken',
      where,
      `ID「${String(duplicate.owner.id)}」が重複しています。ID は 1 つずつにしてください`,
    );
  }

  const warnings: ProjectWarning[] = [
    ...unknownFields(data, TOP_KEYS, ''),
    ...(viewRaw === undefined ? [] : unknownFields(viewRaw, PROJECT_VIEW_KEYS, 'view.')),
    // 【TS】`.map((issue): ProjectWarning => …)` の `: ProjectWarning` は、アロー関数の戻り値の型の注釈。
    //       書かないと `source: 'dataset'` が `string` に広がり、判別共用体に代入できなくなる。
    ...(isPlainObject(graphRaw)
      ? unknownFields(
          graphRaw,
          [
            'graphOptions',
            'encoding',
            'layout',
            'seed',
            'positions',
            'columnOrder',
            'geoAttrs',
            'bundling',
            'labels',
            'largeLabelCount',
            'direction',
            'viewport',
            'missingDisplay',
          ],
          'view.graph.',
        )
      : []),
    ...(isPlainObject(displayRaw) ? unknownFields(displayRaw, ['calendar'], 'view.display.') : []),
    ...positionWarnings,
    ...viewWarnings,
    ...datasetIssues.map((issue): ProjectWarning => ({ source: 'dataset', issue })),
    ...checkFilterState(dataset.value, filter).map((issue): ProjectWarning => ({
      source: 'filter',
      issue,
    })),
  ];

  return {
    ok: true,
    value: {
      app: 'Relata',
      formatVersion: currentVersion,
      ...(savedAt !== undefined && { savedAt }),
      dataset: dataset.value,
      importSettings: settings.value,
      view: {
        filter,
        ...(graph === undefined ? {} : { graph }),
        ...(table === undefined ? {} : { table }),
        ...(workspace === undefined ? {} : { workspace }),
        ...(display === undefined ? {} : { display }),
        ...(timeline === undefined ? {} : { timeline }),
        ...(time === undefined ? {} : { time }),
        ...(geoSource === undefined ? {} : { geoSource }),
        ...(map === undefined ? {} : { map }),
        ...(metrics === undefined ? {} : { metrics }),
      },
    },
    warnings,
  };
}
