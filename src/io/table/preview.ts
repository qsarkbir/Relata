/**
 * 読み込みのウィザードの列の対応（下書き）を、表の変換（`importTables`・`importSingleTable`）に渡す
 * （FR-IN-03〜07、FR-IN-06、設計書 D-86）。
 *
 * 【なぜ】以前は `src/views/import/model.ts` にあった。変換を Web Worker で動かす（T4-17）ため、
 * Worker から読める io の層へ移した（Worker は views を import できない。設計書 §4.1）。DOM も React も
 * 使わない純粋な関数なので、Worker の中でも画面の側でも同じ結果になる。ウィザードの画面の部品は、
 * 引き続き `src/views/import/model.ts` から（再 export で）同じ名前を読む。
 */
import type { Dataset, GraphMode, ValueType, CalendarId } from '../../core/model';
import { toColumnRef } from './columns';
import { importTables, type AttributeColumn, type TableMapping } from './dataset';
import { importSingleTable } from './single';
import type { TableWarning, TextTable } from './text';
import type { ColumnCalendar, ColumnRef, ImportSettings, MissingToken } from '../project/types';
import type { LocalizedText } from '../../core/util/localized';

/** 表の構造。 */
export type ImportMode = 'single' | 'pair';
/** 特殊列のキー。表示名は別の翻訳表に置く。 */
export const FIELD_ROLES = [
  'id',
  'label',
  'type',
  'source',
  'target',
  'sourceType',
  'targetType',
  'directed',
  'relation',
  'weight',
  'lat',
  'lon',
  'date',
  'start',
  'end',
  'certainty',
] as const;
type FieldRole = (typeof FIELD_ROLES)[number];
/** 列を使う場所。 */
export type ColumnRole =
  | FieldRole
  | 'ignore'
  | 'attr'
  | 'sourceId'
  | 'targetId'
  | 'sourceAttr'
  | 'targetAttr'
  | 'edgeAttr';
/** 編集中の列。元のセルはこの設定で上書きしない。 */
export interface ColumnDraft {
  readonly role: ColumnRole;
  readonly key: string;
  readonly label: string;
  readonly type: ValueType;
  readonly calendar: CalendarId;
  readonly separator: string;
  /** 属性の値の末尾の ? を「可能性あり」と読む（D-37）。既定は無効。日付の列と属性以外の列では効かない。 */
  readonly possibleSuffix: boolean;
}
/** 編集中の表と読み込み時の情報。 */
export interface ImportDraft {
  readonly table: TextTable;
  readonly columns: readonly ColumnDraft[];
  readonly name: string;
  readonly decodeWarnings?: readonly TableWarning[];
  readonly encoding?: string;
}
/** 画面で表示する統一された警告。 */
export interface WizardWarning {
  readonly table: string;
  readonly row?: number;
  readonly column?: string;
  readonly code: string;
  readonly severity: 'warning' | 'error';
  /** 説明（訳す前の文。画面が今の言語で文にする。設計書 D-85）。`text` の無い古いファイルの問題には無い。 */
  readonly text?: LocalizedText;
  /** 説明の日本語の文。`text` の無い古いファイルの問題だけが持つ（`text` を訳せないときに代わりに出す）。 */
  readonly message?: string;
}
/** 確認画面の結果。現在のプロジェクトにはまだ反映しない。 */
export interface ImportPreview {
  readonly dataset: Dataset | null;
  readonly warnings: readonly WizardWarning[];
  readonly settings: ImportSettings;
}

const ATTRIBUTE_ROLES: readonly ColumnRole[] = ['attr', 'sourceAttr', 'targetAttr', 'edgeAttr'];
/**
 * 「末尾の ? を可能性ありと読む」を選べる列か。役割が属性で、型が日付でないものだけ（選択の有無は見ない）。
 *
 * 【なぜ】画面（選択欄を出すか）と変換・保存が同じ判定を通る。日付の列は、日付の解析が `?` を
 * 自分で扱うので対象にしない（io の仕様）。
 * @param column - 編集中の列
 * @returns 選べるなら true
 */
export function canUsePossibleSuffix(column: ColumnDraft): boolean {
  return ATTRIBUTE_ROLES.includes(column.role) && column.type !== 'date';
}
/**
 * 「末尾の ? を可能性ありと読む」が実際に効く列か（選べて、選んでいる）。
 * @param column - 編集中の列
 * @returns 効くなら true
 */
export function isSuffixActive(column: ColumnDraft): boolean {
  return column.possibleSuffix && canUsePossibleSuffix(column);
}

function attributes(
  draft: ImportDraft,
  role: ColumnRole,
  missingTokens: readonly MissingToken[],
): AttributeColumn[] {
  return draft.columns.flatMap((column, index) =>
    column.role !== role
      ? []
      : [
          {
            column: index,
            key: column.key,
            label: column.label,
            type: column.type,
            calendar: column.calendar,
            missingTokens,
            ...(column.separator === '' ? {} : { separator: column.separator }),
            ...(isSuffixActive(column) ? { possibleSuffix: true } : {}),
          },
        ],
  );
}
function tableMapping(draft: ImportDraft, missingTokens: readonly MissingToken[]): TableMapping {
  const fields: Partial<Record<FieldRole, number>> = {};
  const fieldOptions: Partial<Record<'date' | 'start' | 'end' | 'lat' | 'lon', AttributeColumn>> =
    {};
  for (const [index, column] of draft.columns.entries()) {
    const role = FIELD_ROLES.find((field) => field === column.role);
    if (role === undefined) continue;
    if (fields[role] !== undefined) throw new RangeError('duplicate-role: ' + role);
    fields[role] = index;
    if (role === 'date' || role === 'start' || role === 'end' || role === 'lat' || role === 'lon') {
      fieldOptions[role] = {
        column: index,
        key: column.key,
        label: column.label,
        type: column.type,
        calendar: column.calendar,
        missingTokens,
      };
    }
  }
  return {
    fields,
    fieldOptions,
    missingTokens,
    attributes: attributes(draft, 'attr', missingTokens),
  };
}
function roleIndex(draft: ImportDraft, role: ColumnRole, required: boolean): number | undefined {
  const matches = draft.columns.flatMap((column, index) => (column.role === role ? [index] : []));
  if (matches.length > 1) throw new RangeError('duplicate-role: ' + role);
  if (required && matches.length === 0) throw new RangeError('required-role: ' + role);
  return matches[0];
}
/**
 * 元表を変換し、確定前のデータと全警告を返す。
 * @param mode - 1表または2表
 * @param first - 1表またはノード表
 * @param second - エッジ表
 * @param sourceType - 1表の始点型
 * @param targetType - 1表の終点型
 * @param graphMode - グラフの方向
 * @param missingTokens - 欠損の記号
 * @param title - 題名
 * @returns 確認画面用の結果。エラー行は元表に残り、dataset は null
 */
export function previewImport(
  mode: ImportMode,
  first: ImportDraft,
  second: ImportDraft | null,
  sourceType: string,
  targetType: string,
  graphMode: GraphMode,
  missingTokens: readonly MissingToken[],
  title: string,
): ImportPreview {
  // 【なぜ】列名（列の key）で持つ。2 表では、どちらの表の列かを table で区別する（D-24 補足）。
  //   以前は「表の番号:列の番号:key」の文字列にしていて、同梱サンプルの列名の形と食い違っていた。
  const calendars = [first, ...(second === null ? [] : [second])].flatMap((draft, tableIndex) =>
    draft.columns.flatMap((column): ColumnCalendar[] =>
      column.type === 'date'
        ? [
            {
              column: column.key,
              ...(mode === 'pair' && { table: tableIndex === 0 ? 'node' : 'edge' }),
              calendar: column.calendar,
            },
          ]
        : [],
    ),
  );
  const suffixes = [first, ...(second === null ? [] : [second])].flatMap((draft, tableIndex) =>
    draft.columns.flatMap((column): ColumnRef[] =>
      isSuffixActive(column)
        ? [
            toColumnRef(
              column.key,
              mode === 'pair' ? (tableIndex === 0 ? 'node' : 'edge') : undefined,
            ),
          ]
        : [],
    ),
  );
  const settings: ImportSettings = {
    missingTokens,
    columnCalendars: calendars,
    // 【なぜ】選択が無いときは項目を持たない（既定は無効。空の配列を足さず、保存の形を変えない）。
    ...(suffixes.length > 0 && { possibleSuffixColumns: suffixes }),
    ...(first.encoding === undefined ? {} : { encoding: first.encoding }),
  };
  const decodeWarnings: WizardWarning[] = [first, ...(second === null ? [] : [second])].flatMap(
    (draft, index) =>
      (draft.decodeWarnings ?? []).map((warning) => ({
        ...warning,
        table: mode === 'single' ? 'single' : index === 0 ? 'node' : 'edge',
        severity: 'warning',
      })),
  );
  if (mode === 'pair') {
    if (second === null) throw new RangeError('required-table');
    const result = importTables(
      first.table,
      second.table,
      tableMapping(first, missingTokens),
      tableMapping(second, missingTokens),
      graphMode,
      title,
    );
    return { dataset: result.dataset, warnings: [...decodeWarnings, ...result.warnings], settings };
  }
  const sourceColumn = roleIndex(first, 'source', true);
  const targetColumn = roleIndex(first, 'target', true);
  if (sourceColumn === undefined || targetColumn === undefined)
    throw new RangeError('required-role');
  const sourceId = roleIndex(first, 'sourceId', false);
  const targetId = roleIndex(first, 'targetId', false);
  // 【TS】再利用する2表の設定から、1表で端点を作るため不要なキーを除く。
  const mapping = tableMapping(
    {
      ...first,
      columns: first.columns.map((column) => ({
        ...column,
        role: column.role === 'source' || column.role === 'target' ? 'ignore' : column.role,
      })),
    },
    missingTokens,
  );
  const result = importSingleTable(
    first.table,
    {
      source: {
        column: sourceColumn,
        type: sourceType,
        ...(sourceId === undefined ? {} : { idColumn: sourceId }),
        attributes: attributes(first, 'sourceAttr', missingTokens),
      },
      target: {
        column: targetColumn,
        type: targetType,
        ...(targetId === undefined ? {} : { idColumn: targetId }),
        attributes: attributes(first, 'targetAttr', missingTokens),
      },
      edge: {
        fields: mapping.fields,
        fieldOptions: mapping.fieldOptions,
        missingTokens,
        attributes: attributes(first, 'edgeAttr', missingTokens),
      },
      missingTokens,
    },
    graphMode,
    title,
  );
  return { dataset: result.dataset, warnings: [...decodeWarnings, ...result.warnings], settings };
}

/**
 * 変換の依頼。`previewImport` の引数を 1 つのオブジェクトにまとめたもの（Worker へ送るため）。
 *
 * 【なぜ】Worker との間は structured clone で値を写すので、関数やクラスのインスタンスを含めない
 * （表は文字列の配列、列の設定は素のオブジェクト）。
 */
export interface ImportPreviewRequest {
  /** 1 表か 2 表か。 */
  readonly mode: ImportMode;
  /** 1 表、またはノード表。 */
  readonly first: ImportDraft;
  /** エッジ表（1 表なら null）。 */
  readonly second: ImportDraft | null;
  /** 1 表の始点の型。 */
  readonly sourceType: string;
  /** 1 表の終点の型。 */
  readonly targetType: string;
  /** グラフの向き。 */
  readonly graphMode: GraphMode;
  /** 欠損の記号。 */
  readonly missingTokens: readonly MissingToken[];
  /** プロジェクトの題名。 */
  readonly title: string;
}

/**
 * 変換の依頼を受けて、確認画面の結果を返す（`previewImport` を 1 つの引数で呼ぶ入口）。
 *
 * @param request - 変換の依頼
 * @returns 確認画面用の結果
 * @example
 * ```ts
 * const preview = previewImportRequest({ mode: 'single', first, second: null, sourceType: 'person',
 *   targetType: 'place', graphMode: 'directed', missingTokens: [], title: '書簡' });
 * ```
 */
export function previewImportRequest(request: ImportPreviewRequest): ImportPreview {
  return previewImport(
    request.mode,
    request.first,
    request.second,
    request.sourceType,
    request.targetType,
    request.graphMode,
    request.missingTokens,
    request.title,
  );
}
