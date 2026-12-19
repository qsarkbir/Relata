/** 読み込みウィザードの列対応の下書きを作る（FR-IN-03〜07）。変換そのものは `src/io/table/preview.ts`。 */
import type { CalendarId, ValueType } from '../../core/model';
import { inferColumnType, isPossibleSuffixColumn } from '../../io/table';
import type { TextTable } from '../../io/table';
import type { ColumnRef } from '../../io/project';
import type { PalladioTable } from '../../io/palladio';
import type { ColumnDraft, ColumnRole, ImportDraft } from '../../io/table/preview';

// 【なぜ】列の対応の型と変換は、Web Worker から読めるよう io へ移した（T4-17、設計書 D-86）。画面の部品が
//   今までどおりここから読めるよう、同じ名前で再 export する。
export {
  FIELD_ROLES,
  canUsePossibleSuffix,
  isSuffixActive,
  previewImport,
} from '../../io/table/preview';
export type {
  ColumnDraft,
  ColumnRole,
  ImportDraft,
  ImportMode,
  ImportPreview,
  WizardWarning,
} from '../../io/table/preview';

/** 入力の表の対象。 */
export type TableTarget = 'single' | 'node' | 'edge';
/**
 * 特殊列は用途が型を決める。属性列は利用者の指定をそのまま使う。
 * @param role - 列の用途
 * @param inferred - 推定または指定された型
 * @returns 実際に使う型
 */
export function columnType(role: ColumnRole, inferred: ValueType): ValueType {
  if (role === 'date' || role === 'start' || role === 'end') return 'date';
  if (role === 'weight' || role === 'lat' || role === 'lon') return 'number';
  if (role === 'directed') return 'boolean';
  return role === 'attr' ||
    role === 'sourceAttr' ||
    role === 'targetAttr' ||
    role === 'edgeAttr' ||
    role === 'ignore'
    ? inferred
    : 'string';
}
const nodeRoles: readonly ColumnRole[] = [
  'ignore',
  'attr',
  'id',
  'label',
  'type',
  'lat',
  'lon',
  'start',
  'end',
  'certainty',
];
const edgeRoles: readonly ColumnRole[] = [
  'ignore',
  'attr',
  'id',
  'source',
  'target',
  'sourceType',
  'targetType',
  'directed',
  'relation',
  'weight',
  'date',
  'start',
  'end',
  'certainty',
];
const singleRoles: readonly ColumnRole[] = [
  'ignore',
  'source',
  'target',
  'sourceId',
  'targetId',
  'sourceAttr',
  'targetAttr',
  'edgeAttr',
  'id',
  'directed',
  'relation',
  'weight',
  'date',
  'start',
  'end',
  'certainty',
];
/**
 * 対象の表で使える列の用途を返す。
 * @param target - 表の対象
 * @returns 用途の一覧
 */
export function columnRoles(target: TableTarget): readonly ColumnRole[] {
  return target === 'node' ? nodeRoles : target === 'edge' ? edgeRoles : singleRoles;
}
/**
 * 見出しから既定の列用途と、全セルを検査した型の提案を作る。
 * @param table - 元表
 * @param target - 表の対象
 * @param name - ファイル名または貼り付けの題名
 * @param encoding - 実際に復号した文字コード
 * @returns 編集用の表
 */
export function draftTable(
  table: TextTable,
  target: TableTarget,
  name: string,
  encoding?: string,
): ImportDraft {
  const seen = new Set<string>();
  const columns = table.headers.map((header, index): ColumnDraft => {
    let key = header || 'column-' + String(index + 1);
    while (seen.has(key)) key += ' [' + String(index + 1) + ']';
    seen.add(key);
    const normalized = header.trim().toLowerCase();
    const found = columnRoles(target).find((role) => role.toLowerCase() === normalized);
    const role =
      found ??
      (target === 'single'
        ? normalized === 'from'
          ? 'source'
          : normalized === 'to'
            ? 'target'
            : 'edgeAttr'
        : 'attr');
    return {
      role,
      key,
      label: header || key,
      type: columnType(role, inferColumnType(table.rows.map((row) => row[index] ?? ''))),
      calendar: 'gregorian',
      separator: '',
      possibleSuffix: false,
    };
  });
  return { table, columns, name, ...(encoding === undefined ? {} : { encoding }) };
}

/** 他のツールのファイルから読み取った、1 列の用途の提案（旧 Palladio、GEXF、GraphML）。 */
export interface ColumnHint {
  readonly role?: ColumnRole;
  readonly type?: ValueType;
  readonly separator?: string;
  readonly calendar?: CalendarId;
}
/** 他のツールのファイルから読み取った表と、列ごとの提案。 */
export interface HintedTable {
  readonly name: string;
  readonly table: TextTable;
  readonly hints: readonly ColumnHint[];
}

/**
 * 他のツールのファイルから読み取った表を、編集できる表にする（FR-IN-10、FR-IN-11、D-74、D-75）。
 *
 * まず通常の表と同じく見出しと中身から用途と型を推定し（`draftTable`）、そのあとファイルの
 * 項目の型や結び付けから分かる提案で上書きする。提案の用途がこの表で使えないときは推定のままにする。
 * 旧 Palladio の表（`PalladioTable`）も GEXF・GraphML の表（`GraphFileTable`）も、この形に合う。
 * @param source - 表と列の提案
 * @param target - 表の対象
 * @returns 編集用の表
 */
// 【TS】引数の型は構造で比べる（構造的部分型）。PalladioTable や GraphFileTable は宣言で HintedTable を
//       名乗っていなくても、同じ形の項目を持つのでそのまま渡せる。
export function draftFromHints(source: HintedTable, target: TableTarget): ImportDraft {
  const draft = draftTable(source.table, target, source.name);
  const roles = columnRoles(target);
  return {
    ...draft,
    columns: draft.columns.map((column, index) => {
      const hint = source.hints[index];
      if (hint === undefined) return column;
      const role = hint.role !== undefined && roles.includes(hint.role) ? hint.role : column.role;
      // 【なぜ】用途を変えたのに型の提案が無ければ、中身から推定し直す。見出し（start など）から決まった
      //   用途の型（日付）を、属性に変えた列に残さないため。
      const base =
        hint.type ??
        (role === column.role
          ? column.type
          : inferColumnType(source.table.rows.map((row) => row[index] ?? '')));
      return {
        ...column,
        role,
        type: columnType(role, base),
        separator: hint.separator ?? column.separator,
        calendar: hint.calendar ?? column.calendar,
      };
    }),
  };
}

/**
 * 旧 Palladio の表（`convertPalladioProject` の結果）を、編集できる表にする（FR-IN-11、D-75）。
 * @param source - 旧 Palladio の表と列の提案
 * @param target - 表の対象
 * @returns 編集用の表
 */
export function draftFromPalladio(source: PalladioTable, target: TableTarget): ImportDraft {
  return draftFromHints(source, target);
}

/**
 * 保存した読み込みの設定から、列の「末尾の ? を可能性ありと読む」の選択を再現する。
 *
 * 保存した設定からウィザードを再現する画面ができるまでは、保存と変換の往復をテストで確かめるための入口。
 * 列は key で照合する。利用者が key を書き換えた列と、列名が変わったファイルは再現の対象外
 * （その列は無効になる）。
 * @param draft - 編集中の表
 * @param refs - `ImportSettings.possibleSuffixColumns`
 * @param table - 2 表のときの表の区別。1 表なら省略
 * @returns 選択を反映した表
 */
export function restorePossibleSuffix(
  draft: ImportDraft,
  refs: readonly ColumnRef[] | undefined,
  table?: 'node' | 'edge',
): ImportDraft {
  return {
    ...draft,
    columns: draft.columns.map((column) => ({
      ...column,
      possibleSuffix: isPossibleSuffixColumn(refs, column.key, table),
    })),
  };
}
