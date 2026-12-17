/** Palladio 式 1 表を Dataset にする（FR-IN-04、要件 §6.3）。 */
import type {
  AttrValue,
  AttributeDef,
  Dataset,
  GraphNode,
  GraphMode,
  NodeId,
  NodeTypeId,
} from '../../core/model';
import {
  makeAttrs,
  makeNodeIdFromTypeAndKey,
  makeNodeIdFromTypeAndLabel,
  toNodeTypeId,
  parseNodeId,
} from '../../core/model';
import type { MissingToken } from '../project/types';
import { compileMissingTokens, matchMissingToken } from '../project/missing';
import { convertCell } from './columns';
import {
  importTables,
  warningsToIssues,
  type AttributeColumn,
  type ImportWarning,
  type TableMapping,
} from './dataset';
import type { TextTable } from './text';
import { ioError, ioText, type IoText } from '../text';
import type { LocalizedText } from '../../core/util/localized';

/** 始点または終点のラベル・型・任意の ID と属性列の指定。 */
export interface SingleTableEndpoint {
  readonly column: number;
  readonly idColumn?: number;
  readonly type: string;
  readonly typeLabel?: string;
  readonly attributes: readonly AttributeColumn[];
}
/** エッジの特殊列。source/target は端点から作るため利用者は指定しない。 */
// 【TS】Pick<T,K> は既存の型から必要なキーだけ、Omit<T,K> は不要なキー以外を取り出す。
export interface SingleTableEdge extends Omit<TableMapping, 'fields'> {
  readonly fields: Pick<
    TableMapping['fields'],
    'id' | 'directed' | 'relation' | 'weight' | 'date' | 'start' | 'end' | 'certainty'
  >;
}
/** 1 表の対応。残余列の利用先を明示し、型は各属性列で指定する。 */
export interface SingleTableMapping {
  readonly source: SingleTableEndpoint;
  readonly target: SingleTableEndpoint;
  readonly edge?: SingleTableEdge;
  readonly missingTokens?: readonly MissingToken[];
}
/** 1 表の問題。生成した一時表の行番号ではなく、入力のレコード番号を返す。 */
export interface SingleTableWarning extends Omit<ImportWarning, 'table' | 'code'> {
  readonly table: 'single';
  readonly code: ImportWarning['code'] | 'attribute-conflict' | 'label-conflict' | 'generated-ids';
}
/** 変換結果。問題がある場合も元表は保持し、修正して再試行できる。 */
export interface SingleTableResult {
  readonly dataset: Dataset | null;
  readonly warnings: readonly SingleTableWarning[];
  readonly table: TextTable;
}

interface PendingNode {
  readonly id: NodeId;
  readonly type: NodeTypeId;
  readonly label: string;
  readonly attrs: Map<string, AttrValue>;
}

/**
 * Palladio 式の 1 表からノード・エッジ・属性を作る。
 *
 * 手順: (1) 型と列の対応を検査する。(2) 各行の両端を ID または NFC ラベルでまとめる。
 * (3) 属性を変換し、既存ノードとの競合を警告する。(4) T1-06 の変換でエッジを読み、
 * 一時参照を元の NodeId に戻す。Map の照合は平均 O(1)、全体は O(セル数＋出力属性数)。
 * 【歴史の事情】同名異人を区別するため ID 列を指定できる。照合キーによる綴りの統一はしない。
 * @param table - 解析済みの元表
 * @param mapping - 両端とエッジの列の対応
 * @param graphMode - グラフの向き
 * @param title - 題名
 * @returns Dataset、警告、元表。error があれば dataset は null
 */
export function importSingleTable(
  table: TextTable,
  mapping: SingleTableMapping,
  graphMode: GraphMode = 'directed',
  title = '',
): SingleTableResult {
  const warnings: SingleTableWarning[] = [];
  const pending = new Map<NodeId, PendingNode>();
  const types = new Map<NodeTypeId, string>();
  const schemaByType = new Map<NodeTypeId, Map<string, AttributeDef>>();
  const attributeOwners = new Map<string, NodeTypeId>();
  const globalMissing = mapping.missingTokens ?? [];
  const endpoints = [mapping.source, mapping.target];
  const columnCountRows = new Set(
    table.warnings
      .filter((warning) => warning.code === 'column-count')
      .map((warning) => warning.row),
  );
  const checkColumn = (column: number): void => {
    if (!Number.isInteger(column) || column < 0 || column >= table.headers.length)
      throw ioError(RangeError, 'io.error.columnOutOfRange');
  };
  // 【なぜ】空表・属性なしでも、指定された各範囲の欠損設定を検査する。
  // convertCell 自体も欠損判定より先に設定を検査するが、未使用列では呼ばれないため。
  const missingSettings = [
    globalMissing,
    mapping.edge?.missingTokens,
    mapping.edge?.timeOptions?.missingTokens,
    // 【TS】as constで既知の列名を保持し、任意プロパティはundefinedも受け付ける。
    ...(['date', 'start', 'end', 'lat', 'lon'] as const).map(
      (field) => mapping.edge?.fieldOptions?.[field]?.missingTokens,
    ),
  ];
  for (const tokens of missingSettings)
    if (tokens !== undefined && compileMissingTokens(tokens).problems.length > 0)
      throw ioError(RangeError, 'io.error.missingTokens');
  for (const column of Object.values(mapping.edge?.fields ?? {})) checkColumn(column);
  for (const attr of mapping.edge?.attributes ?? []) {
    checkColumn(attr.column);
    convertCell('', { missingTokens: mapping.edge?.missingTokens ?? globalMissing, ...attr });
  }
  for (const endpoint of endpoints) {
    checkColumn(endpoint.column);
    if (endpoint.idColumn !== undefined) checkColumn(endpoint.idColumn);
    const typeText = endpoint.type.trim();
    if (typeText === '') throw ioError(RangeError, 'io.error.nodeTypeEmpty');
    const type = toNodeTypeId(typeText);
    const typeLabel = endpoint.typeLabel ?? typeText;
    if (types.has(type) && types.get(type) !== typeLabel)
      throw ioError(RangeError, 'io.error.nodeTypeNameMismatch');
    types.set(type, typeLabel);
    const definitions = schemaByType.get(type) ?? new Map<string, AttributeDef>();
    const keys = new Set<string>();
    for (const attr of endpoint.attributes) {
      checkColumn(attr.column);
      if (attr.key === '' || keys.has(attr.key)) throw ioError(RangeError, 'io.error.attributeKey');
      keys.add(attr.key);
      // 【なぜ】Dataset の属性キーは appliesTo ごとに一意。同じキーを異型の nodeType 定義に分けられない。
      const owner = attributeOwners.get(attr.key);
      if (owner !== undefined && owner !== type)
        throw ioError(RangeError, 'io.error.attributeKeyPerType', { key: attr.key });
      attributeOwners.set(attr.key, type);
      // 空表でも欠損記号と区切りの誤りを見逃さない。
      convertCell('', { missingTokens: globalMissing, ...attr });
      const definition: AttributeDef = {
        key: attr.key,
        label: attr.label,
        appliesTo: 'node',
        nodeType: type,
        valueType: attr.type,
        ...(attr.separator === undefined ? {} : { multi: { separator: attr.separator } }),
      };
      const existing = definitions.get(attr.key);
      if (existing !== undefined && JSON.stringify(existing) !== JSON.stringify(definition))
        throw ioError(RangeError, 'io.error.attributeDefMismatch');
      definitions.set(attr.key, definition);
    }
    schemaByType.set(type, definitions);
  }
  /**
   * 端点の ID とラベルを調べ、端点を作れない理由と、ラベルの問題を返す（D-83）。
   *
   * @param endpoint - 調べる端点（始点か終点）
   * @param row - 元表の行
   * @returns 作れない理由と列番号の組（作れるなら undefined）、ラベルの問題、ID の原文
   */
  const checkEndpoint = (
    endpoint: SingleTableEndpoint,
    row: readonly string[],
  ): {
    readonly unusable: [IoText, number] | undefined;
    readonly labelProblem: IoText | undefined;
    readonly rawId: string | undefined;
  } => {
    const label = row[endpoint.column] ?? '';
    const rawId = endpoint.idColumn === undefined ? undefined : (row[endpoint.idColumn] ?? '');
    const end = ioText(endpoint === mapping.source ? 'io.end.source' : 'io.end.target');
    // 【なぜ】端点を作れない行（ラベル・ID が空か欠損の記号）は、エッジを読み込まずに知らせる（D-34 の未決を
    //   2026-12-16 の利用者の指示「読み込んだうえで問題を示す」に合わせて決めた。D-83）。空のラベルのノードを
    //   作ると、名前の分からない人物がすべて 1 つに合流してしまう。
    // 【なぜ】空欄は欠損の記号の照合でも「記載なし」に当たるので、空かどうかを先に見る。
    const labelProblem =
      label.trim() === ''
        ? ioText('io.problem.labelEmpty', { end })
        : matchMissingToken(label, globalMissing) !== undefined
          ? ioText('io.problem.labelMissing', { end, value: label.trim() })
          : undefined;
    const idProblem =
      rawId === undefined
        ? undefined
        : rawId.trim() === ''
          ? ioText('io.problem.idEmpty', { end })
          : matchMissingToken(rawId, globalMissing) !== undefined
            ? ioText('io.problem.idMissing', { end, value: rawId.trim() })
            : undefined;
    // 【TS】`[IoText, number] | undefined` は「理由と列番号の組、または無し」。組（タプル）は位置で意味が決まる配列の型。
    //   ID 列があればノードは ID で識別できるので、ラベルの問題だけなら読み込む（ラベルに ID を入れる。2 表と同じ）。
    const unusable: [IoText, number] | undefined =
      idProblem !== undefined
        ? [idProblem, endpoint.idColumn ?? endpoint.column]
        : rawId === undefined && labelProblem !== undefined
          ? [labelProblem, endpoint.column]
          : undefined;
    return { unusable, labelProblem, rawId };
  };
  const addEndpoint = (
    endpoint: SingleTableEndpoint,
    row: readonly string[],
    record: number,
    otherUnusable: boolean,
  ): NodeId | undefined => {
    let label = row[endpoint.column] ?? '';
    const warn = (
      code: SingleTableWarning['code'],
      text: LocalizedText,
      column: number,
      severity: 'warning' | 'error' = 'warning',
    ): void => {
      warnings.push({
        table: 'single',
        row: record,
        column: table.headers[column],
        code,
        severity,
        text,
        // 【なぜ】ノードが決まった後の問題（属性の競合など）は、そのノードの問題として表から抜き出せるようにする（D-83）。
        ...(current.id === undefined ? {} : { owner: { entity: 'node' as const, id: current.id } }),
      });
    };
    // ノードが決まったら、その ID を入れる（決まる前の問題は持ち主を持たない）。
    const current: { id?: NodeId } = {};
    // 【なぜ】IDやラベルが不正でも、その行の属性の問題を隠さず、一度に修正できるよう集める。
    const values = endpoint.attributes.map((attr) => {
      const result = convertCell(row[attr.column] ?? '', { missingTokens: globalMissing, ...attr });
      // 型に合わない値は、この行の問題として知らせ、属性の統合には渡さない（undefined）。
      // 【なぜ】欠損にして渡すと、先に登録された欠損が、後の行の正しい値を「競合」として捨ててしまう
      //   （PR #86 のレビュー）。すべての行で読めなければ、ノードを組み立てるときに欠損（記載なし）で補う。
      const value: AttrValue | undefined = result.ok ? result.value : undefined;
      return { attr, value, result };
    });
    const type = toNodeTypeId(endpoint.type.trim());
    const { unusable, labelProblem, rawId } = checkEndpoint(endpoint, row);
    // 【なぜ】反対側の端点を作れない行は、こちら側のノードも登録しない。読み込まない行だけから
    //   ノードができ、エッジの無いデータで既存のデータを置き換えてしまうのを防ぐ（PR #86 のレビュー）。
    //   属性の問題は、行を直すときのために知らせる。
    if (unusable !== undefined || otherUnusable) {
      for (const { attr, result } of values)
        for (const text of result.warnings)
          warn(result.code ?? 'invalid-value', text, attr.column, result.ok ? 'warning' : 'error');
      if (unusable !== undefined)
        warn(
          'invalid-value',
          ioText('io.issue.edgeSkipped', { problem: unusable[0] }),
          unusable[1],
          'error',
        );
      return undefined;
    }
    const id =
      rawId === undefined
        ? makeNodeIdFromTypeAndLabel(type, label)
        : makeNodeIdFromTypeAndKey(type, rawId.trim());
    current.id = id;
    if (labelProblem !== undefined && rawId !== undefined) {
      warn(
        'invalid-value',
        ioText('io.issue.idAsLabel', { problem: labelProblem, id: rawId.trim() }),
        endpoint.column,
        'error',
      );
      label = rawId.trim();
    }
    for (const { attr, result } of values)
      for (const text of result.warnings)
        warn(result.code ?? 'invalid-value', text, attr.column, result.ok ? 'warning' : 'error');
    let node = pending.get(id);
    if (node === undefined) {
      node = { id, type, label, attrs: new Map() };
      pending.set(id, node);
    } else if (node.label.normalize('NFC') !== label.normalize('NFC'))
      warn('label-conflict', ioText('io.issue.labelConflict'), endpoint.column);
    for (const { attr, value } of values) {
      if (value === undefined) continue;
      const existing = node.attrs.get(attr.key);
      // 欠損理由・複数値の順序も原文情報として比較する。後の有効値で欠損を自動補完しない。
      if (existing !== undefined && JSON.stringify(existing) !== JSON.stringify(value))
        warn('attribute-conflict', ioText('io.issue.attributeConflict'), attr.column);
      else if (existing === undefined) node.attrs.set(attr.key, value);
    }
    return id;
  };
  const edgeRows: string[][] = [];
  // 端点を作れずエッジを読み込まない行（上で知らせ済み）。
  const skippedRows = new Set<number>();
  for (const [index, row] of table.rows.entries()) {
    const sourceUnusable = checkEndpoint(mapping.source, row).unusable !== undefined;
    const targetUnusable = checkEndpoint(mapping.target, row).unusable !== undefined;
    const source = addEndpoint(mapping.source, row, index + 2, targetUnusable);
    const target = addEndpoint(mapping.target, row, index + 2, sourceUnusable);
    if (source === undefined || target === undefined) skippedRows.add(index + 2);
    // 【なぜ】不正な列数を一時表の列のずれで隠さない。元表の警告はそのまま戻す。
    const original = Array.from({ length: table.headers.length }, (_, i) => row[i] ?? '');
    edgeRows.push([...original, source ?? '', target ?? '']);
    if (row.length !== table.headers.length && !columnCountRows.has(index + 2))
      warnings.push({
        table: 'single',
        row: index + 2,
        code: 'column-count',
        severity: 'error',
        text: ioText('io.issue.columnCountSingle'),
      });
  }
  if (table.rows.length > 0 && endpoints.some((endpoint) => endpoint.idColumn === undefined))
    warnings.push({
      table: 'single',
      code: 'generated-ids',
      severity: 'warning',
      text: ioText('io.issue.generatedIds'),
    });
  const nodes: GraphNode[] = [...pending.values()].map((node) => {
    const entries: [string, AttrValue][] = [...(schemaByType.get(node.type)?.keys() ?? [])].map(
      (key) => [key, node.attrs.get(key) ?? { kind: 'missing', reason: 'unrecorded' }],
    );
    return { id: node.id, type: node.type, label: node.label, attrs: makeAttrs(entries) };
  });
  // 一時表には連番のキーを使う。ラベル由来 ID の末尾空白を、2 表 API の ID trim で失わないため。
  const temporaryKeys = new Map<string, string>(
    nodes.map((node, index) => [node.id, String(index)]),
  );
  const temporaryNodes: TextTable = {
    headers: ['id', 'label'],
    rows: nodes.map((node, index) => [String(index), node.label]),
    warnings: [],
  };
  const temporaryEdges: TextTable = {
    headers: [...table.headers, '__source', '__target'],
    rows: edgeRows.map((row) => [
      ...row.slice(0, table.headers.length),
      temporaryKeys.get(row[table.headers.length] ?? '') ?? '',
      temporaryKeys.get(row[table.headers.length + 1] ?? '') ?? '',
    ]),
    warnings: table.warnings,
  };
  const edgeMapping: TableMapping = {
    missingTokens: globalMissing,
    ...(mapping.edge ?? { attributes: [], fields: {} }),
    fields: {
      ...mapping.edge?.fields,
      source: table.headers.length,
      target: table.headers.length + 1,
    },
  };
  const converted = importTables(
    temporaryNodes,
    temporaryEdges,
    { fields: { id: 0, label: 1 }, attributes: [] },
    edgeMapping,
    graphMode,
    title,
    // 端点の欠損の記号は、上で元の値（ラベルか ID）に対して照合済み。
    { endpointsChecked: true, skipEdgeRows: skippedRows },
  );
  for (const warning of converted.warnings) warnings.push({ ...warning, table: 'single' });
  if (converted.dataset === null) return { dataset: null, warnings, table };
  // 【なぜ】2表APIの出力ノード順には依存しない。一時IDのキーを公開parserで読み戻す。
  // node.id は "0" そのものではなく、型の名前空間が付いたcanonical IDなのでNumberには渡さない。
  const originalIds = new Map(nodes.map((node, index) => [String(index), node.id]));
  const restoreId = (temporaryId: NodeId): NodeId | undefined => {
    const parsed = parseNodeId(temporaryId);
    return parsed?.source === 'key' ? originalIds.get(parsed.text) : undefined;
  };
  // 持ち主のある問題（端点のノード、エッジ）を、データの問題として持たせる（D-83）。
  const issues = warningsToIssues(warnings);
  const edges = converted.dataset.edges.map((edge) => {
    const source = restoreId(edge.source);
    const target = restoreId(edge.target);
    if (source === undefined || target === undefined)
      throw new Error('内部のノード参照を復元できません。');
    return { ...edge, source, target };
  });
  return {
    dataset: {
      ...converted.dataset,
      nodeTypes: [...types].map(([id, label]) => ({ id, label })),
      nodes,
      edges,
      schema: [...schemaByType.values()]
        .flatMap((definitions) => [...definitions.values()])
        .concat(converted.dataset.schema),
      ...(issues.length === 0 ? {} : { issues }),
    },
    warnings,
    table,
  };
}
