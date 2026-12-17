/** 2 表から Dataset への変換（FR-IN-03、05〜07）。 */
import type {
  AttrValue,
  AttributeDef,
  Dataset,
  GraphEdge,
  GraphMode,
  GraphNode,
  NodeId,
  TimeValue,
  GeoValue,
  FuzzyDate,
  Certainty,
  DataIssue,
  EdgeId,
  Missing,
} from '../../core/model';
import {
  makeAttrs,
  parseCertainty,
  makeNodeIdFromTypeAndKey,
  makeNodeIdFromTypeAndLabel,
  toEdgeId,
  toNodeTypeId,
} from '../../core/model';
import { parseDate } from '../../core/time';
import { compileMissingTokens, matchMissingToken } from '../project/missing';
import type { ColumnOptions } from './columns';
import type { MissingToken } from '../project/types';
import { convertCell, createCellConverter } from './columns';
import type { TableWarning, TextTable } from './text';
import { translateText } from '../../i18n';
import { ioError, ioText } from '../text';
import type { LocalizedText } from '../../core/util/localized';

/** 属性への対応。列番号は 0 起点なので、同名の列も指定できる。 */
export interface AttributeColumn extends ColumnOptions {
  readonly column: number;
  readonly key: string;
  readonly label: string;
}
/**
 * 特殊列への対応。省略した列は存在しないものとして扱う。
 *
 * `certainty`（D-37、FR-DM-06）は「確からしさ」の列。ノード表ではノードの、エッジ表ではエッジの
 * `certainty` になる。受け付ける表記は `parseCertainty` に従う。
 */
export interface TableMapping {
  readonly fields: Readonly<
    Partial<
      Record<
        | 'id'
        | 'label'
        | 'type'
        | 'source'
        | 'target'
        | 'sourceType'
        | 'targetType'
        | 'directed'
        | 'relation'
        | 'weight'
        | 'lat'
        | 'lon'
        | 'date'
        | 'start'
        | 'end'
        | 'certainty',
        number
      >
    >
  >;
  readonly attributes: readonly AttributeColumn[];
  readonly timeOptions?: ColumnOptions;
  /** 特殊列も含む表全体の欠損記号。列の指定があればそちらを優先する。 */
  readonly missingTokens?: readonly MissingToken[];
  /** start/end を異なる暦で読めるよう、特殊列ごとの設定を持つ。 */
  readonly fieldOptions?: Readonly<
    Partial<Record<'date' | 'start' | 'end' | 'lat' | 'lon', ColumnOptions>>
  >;
}
/**
 * 読み込みの問題。
 *
 * `severity` が `error` のものは「その値を持てなかった」「その行を読み込めなかった」「仮のノードを作った」など、
 * データが元の表どおりでないもの。`warning` は知らせるだけのもの。
 * 【なぜ】以前は error が 1 件でもあるとデータを公開しなかった（D-34）。2026-12-16 の利用者の指示で、
 * 読み込んだうえで問題を示すように改めた（D-83）。読み込めた行の問題は `owner`（ノードかエッジ）を持ち、
 * Dataset の `issues` に入る。読み込めなかった行（空のラベルなど）は `owner` を持たず、一覧にだけ出る。
 */
export interface ImportWarning {
  readonly table: 'node' | 'edge';
  readonly row?: number;
  readonly column?: string;
  /** 問題を持つノードかエッジ。その行を読み込めなかったときは持たない。 */
  readonly owner?: IssueOwnerRef;
  readonly code:
    | TableWarning['code']
    | 'invalid-value'
    | 'duplicate-id'
    | 'merged-label'
    | 'unknown-node'
    | 'ambiguous-node'
    | 'invalid-date'
    | 'invalid-certainty'
    | 'invalid-coordinate'
    | 'date-warning'
    | 'directed-ignored';
  readonly severity: 'warning' | 'error';
  /** 説明（訳す前の文。画面が今の言語で文にする。設計書 D-85） */
  readonly text: LocalizedText;
}
// 【TS】判別共用体。entity が 'node' なら id は NodeId、'edge' なら EdgeId。
/** 問題の持ち主（ノードかエッジ）。 */
export type IssueOwnerRef =
  | { readonly entity: 'node'; readonly id: NodeId }
  | { readonly entity: 'edge'; readonly id: EdgeId };
/** 2 表の変換結果。元の表を保持し、失敗した行も修正して再実行できる。 */
export interface TableImportResult {
  readonly dataset: Dataset | null;
  readonly warnings: readonly ImportWarning[];
  readonly tables: { readonly node: TextTable; readonly edge: TextTable };
}

/**
 * 読み込みの問題のうち、持ち主（ノードかエッジ）のあるものを、Dataset に持たせるデータの問題に直す（D-83）。
 *
 * 計算量: O(問題の数)。
 *
 * @param warnings - 読み込みの問題
 * @returns データの問題（持ち主の無いものは含まない）
 */
export function warningsToIssues(
  warnings: readonly (Omit<ImportWarning, 'table' | 'code'> & { readonly code: string })[],
): DataIssue[] {
  const issues: DataIssue[] = [];
  for (const warning of warnings) {
    const owner = warning.owner;
    if (owner === undefined) continue;
    const detail = {
      code: warning.code,
      severity: warning.severity,
      ...(warning.row === undefined ? {} : { row: warning.row }),
      ...(warning.column === undefined ? {} : { column: warning.column }),
      // 【なぜ】日本語の文も残す。text の無い古いファイルと同じ形にし、古い版のアプリでも開けるようにする（D-85）。
      message: translateText('ja', warning.text) ?? warning.text.key,
      text: warning.text,
    };
    // 【なぜ】entity ごとに分けて組み立てる。持ち主をそのまま展開すると、TypeScript が entity と id の
    //   組み合わせ（node なら NodeId）を見失うため。
    issues.push(
      owner.entity === 'node'
        ? { entity: 'node', id: owner.id, ...detail }
        : { entity: 'edge', id: owner.id, ...detail },
    );
  }
  return issues;
}

/**
 * ノード表とエッジ表を、列の対応づけに従って変換する。
 *
 * ID は型ごとの名前空間に入れる。型なしのエッジ参照が複数型に当たる場合は、そのエッジを読み込まない。
 * 問題のある行も黙って省かず、できるだけ読み込んで問題を付ける（D-83）。
 * - エッジがノード表に無い値を参照していれば、その値で仮のノードを作ってつなぐ（ノードとエッジの両方に問題を付ける）。
 * - 読めない値（日付、座標、重み、向き、型の合わない属性）は、その値だけ持たない（属性は欠損「記載なし」にする）。
 * - ノードやエッジにできない行（空のラベル・ID、空または欠損の記号の端点）は読み込まず、一覧で知らせる。
 * dataset が null になるのは、列の対応が不正なとき（例外）だけで、ここでは常に Dataset を返す。
 * 時間計算量は O(セル数 + ノード数 + エッジ数)。
 * @param nodeTable - ノードの表
 * @param edgeTable - エッジの表
 * @param nodeMapping - ノード列の対応
 * @param edgeMapping - エッジ列の対応
 * @param graphMode - グラフの向き
 * @param title - 題名
 * @param options - 内部の呼び出し用。`endpointsChecked` が true なら、エッジの端点の列を欠損の記号と照合しない
 *   （1 表の読み込みが、元の値で照合した後に一時の連番を端点に入れて呼ぶため）。`skipEdgeRows` の行番号の
 *   エッジ表の行は読まない（1 表の読み込みで、端点を作れず既に知らせた行。同じ問題を 2 回出さないため）
 * @returns データ、警告、修正用の元表
 */
export function importTables(
  nodeTable: TextTable,
  edgeTable: TextTable,
  nodeMapping: TableMapping,
  edgeMapping: TableMapping,
  graphMode: GraphMode = 'directed',
  title = '',
  options: {
    readonly endpointsChecked?: boolean;
    readonly skipEdgeRows?: ReadonlySet<number>;
  } = {},
): TableImportResult {
  const warnings: ImportWarning[] = [];
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const types = new Map<string, ReturnType<typeof toNodeTypeId>>();
  const nodeIds = new Set<NodeId>();
  const edgeIds = new Set<string>();
  const references = new Map<string, NodeId[]>();
  const typedReferences = new Map<string, NodeId>();
  const schema: AttributeDef[] = [];
  const tables = { node: nodeTable, edge: edgeTable };

  // 【なぜ】向きの列は、向きが「エッジごとに指定」（mixed）のときだけ読む。「有向」「無向」のときは黙って無視すると、
  //   `directed=false` の行も有向として読み込まれ、気づけない（2026-12-12 のレビュー H-04、利用者の決定）。
  //   列の対応を変えずに済むよう、エラーではなく警告にする（「エッジごとに指定」に変えれば列が効く）。
  const directedColumn = edgeMapping.fields.directed;
  if (directedColumn !== undefined && graphMode !== 'mixed')
    warnings.push({
      table: 'edge',
      ...(edgeTable.headers[directedColumn] === undefined
        ? {}
        : { column: edgeTable.headers[directedColumn] }),
      code: 'directed-ignored',
      severity: 'warning',
      text: ioText('io.issue.directedIgnored', {
        mode: ioText(graphMode === 'directed' ? 'io.mode.directed' : 'io.mode.undirected'),
      }),
    });
  for (const [table, mapping] of [
    [nodeTable, nodeMapping],
    [edgeTable, edgeMapping],
  ] as const) {
    for (const index of [
      ...Object.values(mapping.fields),
      ...mapping.attributes.map((a) => a.column),
    ]) {
      if (!Number.isInteger(index) || index < 0 || index >= table.headers.length)
        throw ioError(RangeError, 'io.error.columnOutOfRange');
    }
    const keys = new Set<string>();
    for (const attr of mapping.attributes) {
      if (attr.key === '' || keys.has(attr.key)) throw ioError(RangeError, 'io.error.attributeKey');
      keys.add(attr.key);
    }
    if (mapping.fields.end !== undefined && mapping.fields.start === undefined)
      throw ioError(RangeError, 'io.error.endWithoutStart');
    if (
      mapping.fields.date !== undefined &&
      (mapping.fields.start !== undefined || mapping.fields.end !== undefined)
    )
      throw ioError(RangeError, 'io.error.dateAndSpan');
    if ((mapping.fields.lat === undefined) !== (mapping.fields.lon === undefined))
      throw ioError(RangeError, 'io.error.latLonPair');
  }
  if (
    nodeMapping.fields.label === undefined ||
    edgeMapping.fields.source === undefined ||
    edgeMapping.fields.target === undefined
  )
    throw ioError(RangeError, 'io.error.requiredColumns');

  /**
   * ノード表に無い値を参照したエッジのために、仮のノードを作る（D-83）。同じ値は 2 回目から使い回す。
   *
   * 型は、端点の型の列があればその値、ノード表の型が 1 つだけならその型、それ以外は `default`。
   * 属性は、すべて欠損（記載なし）で持つ（schema の「当てはまる属性はすべて持つ」を守るため）。
   * @param key - 参照の値（ID 列があれば ID、無ければラベル）
   * @param typeText - 端点の型の列の値。列が無ければ undefined
   * @returns ノードの ID と、今回新しく作ったか
   */
  const placeholders = new Set<NodeId>();
  // 型つきの端点から作られる仮のノードの型（値 → 型の名前の集合）。エッジ表を読む前に表全体から数える。
  const placeholderTypes = new Map<string, Set<string>>();
  // 型なしの端点の型の候補が、他の行と互いに依存して決まらないので読み込まない行（エッジ表の行番号）。
  const undecidableRows = new Set<number>();
  // ノード表の型が 1 つだけなら、その型の名前（エッジ表を読む前に決める）。
  let nodeTableOnlyType: string | undefined;
  const addPlaceholder = (
    key: string,
    typeText: string | undefined,
  ): { readonly id: NodeId; readonly created: boolean } => {
    const text = typeText ?? nodeTableOnlyType ?? 'default';
    const type = toNodeTypeId(text);
    const id =
      nodeMapping.fields.id === undefined
        ? makeNodeIdFromTypeAndLabel(type, key)
        : makeNodeIdFromTypeAndKey(type, key);
    if (nodeIds.has(id)) return { id, created: false };
    types.set(text, type);
    nodeIds.add(id);
    // 【なぜ】仮のノードは、型なしの参照の候補（references）に入れない。入れると、後の行の正しい参照が
    //   ノード表のノードと仮のノードの両方に当たり、「複数の型に一致」として落ちる（PR #86 のレビュー）。
    //   型なしの参照は、ノード表で見つからなかったときだけ placeholderTypes から仮のノードを決める。
    typedReferences.set(JSON.stringify([text, key]), id);
    nodes.push({
      id,
      type,
      label: key,
      attrs: makeAttrs(
        nodeMapping.attributes.map((attr): [string, AttrValue] => [
          attr.key,
          { kind: 'missing', reason: 'unrecorded' },
        ]),
      ),
    });
    return { id, created: true };
  };

  // エッジ表で明示された ID の全体（補う ID が、後の行の明示した ID と重ならないように）。
  const edgeIdColumn = edgeMapping.fields.id;
  const explicitEdgeIds = new Set<string>(
    edgeIdColumn === undefined
      ? []
      : edgeTable.rows.map((row) => (row[edgeIdColumn] ?? '').trim()).filter((id) => id !== ''),
  );

  for (const target of ['node', 'edge'] as const) {
    const table = tables[target];
    // 警告のある行を先に集め、行ごとに全警告を走査する二乗時間を避ける。
    const columnCountRows = new Set(
      table.warnings.filter((w) => w.code === 'column-count').map((w) => w.row),
    );
    const mapping = target === 'node' ? nodeMapping : edgeMapping;
    for (const attr of mapping.attributes)
      schema.push({
        key: attr.key,
        label: attr.label,
        appliesTo: target,
        valueType: attr.type,
        ...(attr.separator === undefined ? {} : { multi: { separator: attr.separator } }),
      });
    // 【なぜ】表の解析の警告（列数、Excel のセル、文字化け）のうち行の分かるものは、その行の処理の中で積む。
    //   読み込めた行なら、そのノードやエッジの問題として表から抜き出せるようにするため。
    const tableWarningsByRow = new Map<number, TableWarning[]>();
    for (const warning of table.warnings) {
      if (warning.row === undefined)
        warnings.push({ table: target, ...warning, severity: 'error' });
      else {
        const list = tableWarningsByRow.get(warning.row) ?? [];
        list.push(warning);
        tableWarningsByRow.set(warning.row, list);
      }
    }
    // 【なぜ】欠損記号は列ごとに準備し、行数に比例した再コンパイルを避ける。
    const attributeConverters = mapping.attributes.map((attr) =>
      createCellConverter({ missingTokens: mapping.missingTokens ?? [], ...attr }),
    );
    // 【なぜ】ラベル・ID・端点の列が欠損記号（「〔欠〕」など）なら、実在の名前として扱わない。
    // 扱うと、不明の人物がすべて「〔欠〕」という 1 つのノードに合流してしまう（1 表の読み込みと同じ扱い）。
    // 空欄はここでは数えない（空欄は、空のラベルや参照先の無いエッジとして、それぞれ別に報告する）。
    let certaintyTokenWarned = false;
    const compiledMissing = compileMissingTokens(mapping.missingTokens ?? []);
    const isMissingToken = (text: string): boolean =>
      text.trim() !== '' && matchMissingToken(text, compiledMissing) !== undefined;
    if (target === 'edge') {
      // 型つきの端点のうち、ノード表に無い値を先に数える（値 → 仮のノードの型）。型なしの端点を、行の順に
      // よらずに解決するため（上の resolve を参照）。
      // 【なぜ】仮のノードの既定の型は、ノード表を読み終えた時点の型だけから決める。エッジ表の途中で
      //   型つきの仮のノードが型を増やしても、同じ型なしの端点が別の仮のノードに分かれないように（PR #86 のレビュー）。
      nodeTableOnlyType = types.size === 1 ? [...types.keys()][0] : undefined;
      // 端点が空欄や欠損の記号なら、その行は読み込まないと決まる。もう片方の端点も候補に数えない
      // （数えると、読み込まない行の型のせいで正常な行が「複数の型に一致」になる。PR #86 のレビュー）。
      // ノード表だけで「複数の型に一致」と決まる型なしの端点の行も、同じ理由で数えない（PR #86 のレビュー）。
      const keyOf = (raw: string): string =>
        nodeMapping.fields.id === undefined ? raw.normalize('NFC') : raw.trim();
      const unusable = (raw: string, typeIndex: number | undefined): boolean =>
        raw.trim() === '' ||
        (options.endpointsChecked !== true && isMissingToken(raw)) ||
        (typeIndex === undefined && (references.get(keyOf(raw))?.length ?? 0) > 1);
      // 行ごとに、型つきの端点のうちノード表に無いもの（仮のノードの候補 [値, 型]）と、
      // ノード表に無い型なしの端点の値（仮のノードの型の数しだいで曖昧になる）を集める。
      interface Candidate {
        readonly row: number;
        readonly typedKeys: readonly (readonly [string, string])[];
        readonly untypedKeys: readonly string[];
      }
      const candidates: Candidate[] = [];
      for (const [index, row] of table.rows.entries()) {
        if (options.skipEdgeRows?.has(index + 2) === true) continue;
        const sourceColumn = mapping.fields.source;
        const targetColumn = mapping.fields.target;
        if (
          sourceColumn === undefined ||
          targetColumn === undefined ||
          unusable(row[sourceColumn] ?? '', mapping.fields.sourceType) ||
          unusable(row[targetColumn] ?? '', mapping.fields.targetType)
        )
          continue;
        const typedKeys: (readonly [string, string])[] = [];
        const untypedKeys: string[] = [];
        for (const [field, typeField] of [
          ['source', 'sourceType'],
          ['target', 'targetType'],
        ] as const) {
          const column = mapping.fields[field];
          if (column === undefined) continue;
          const key = keyOf(row[column] ?? '');
          const typeIndex = mapping.fields[typeField];
          if (typeIndex === undefined) {
            if ((references.get(key)?.length ?? 0) === 0) untypedKeys.push(key);
            continue;
          }
          const typeText = (row[typeIndex] ?? '').trim() || 'default';
          if (!typedReferences.has(JSON.stringify([typeText, key])))
            typedKeys.push([key, typeText]);
        }
        candidates.push({ row: index + 2, typedKeys, untypedKeys });
      }
      // 仮のノードの型を数えてよい行（読み込むと決まった行）を、少しずつ決めていく。
      // 【なぜ】仮のノードどうしで曖昧になって読み込まない行の型を、別のエッジの行き先の判定に使わない
      //   （PR #86 のレビュー）。行の順にはよらない。
      //   1. ノード表に無い型なしの端点を持たない行は、必ず読み込むので、その型を数える（確定の型）。
      //   2. 残りの行は、型なしの端点の値が確定の型で 2 つ以上なら、読み込まないと決まる（除く）。
      //      まだ除いていない行まで含めても型が 1 つ以下なら、読み込むと決まる（その型を確定に足す）。
      //   3. どちらとも決まらない行が残れば、行どうしの依存（型なしの端点の値に、まだ決まらない行が別の型を
      //      足しうる）をたどり、循環に入っている行を読み込まない（互いに依存して型が決まらないため）。
      //      ただし一度に除くのは、他の決まらない行に依存しない（上流の）循環だけ。その型を候補から外して 2 に
      //      戻り、下流の行や循環は、外した後の候補で改めて判定する（PR #86 のレビュー）。
      //   決まらない行が残る限り、依存は必ず循環を含む（どの行も、決まらない別の行に依存するため）。
      // 計算量: 2 は、各行を、参照する値の候補の数が変わるたびに見直すので O(行数 + 端点の数 × 型の数) 程度。
      //   3 は、全体の強連結成分を 1 回求め、成分の中だけを求め直す。成分の中で除く循環が多いときだけ、
      //   その成分の大きさの二乗になる。
      // 循環は Tarjan（1972）「Depth-first search and linear graph algorithms」の強連結成分で探す。O(行数 + 依存の数)。
      const settledTypes = new Map<string, Set<string>>();
      // 除いていない行の型（値 → 型 → 行の数）。行を除くと減らす。
      const possibleTypes = new Map<string, Map<string, number>>();
      const addTypes = (candidate: Candidate, into: Map<string, Set<string>>): void => {
        for (const [key, typeText] of candidate.typedKeys) {
          const set = into.get(key) ?? new Set<string>();
          set.add(typeText);
          into.set(key, set);
        }
      };
      // 読み込まないと決まった行の型を、候補から外す。
      const exclude = (candidate: Candidate): void => {
        for (const [key, typeText] of candidate.typedKeys) {
          const counts = possibleTypes.get(key);
          const count = counts?.get(typeText) ?? 0;
          if (count <= 1) counts?.delete(typeText);
          else counts?.set(typeText, count - 1);
        }
      };
      // まだ決まらない行と、型なしの端点の値 → その値を参照する決まらない行（逆引き）。
      const pending = new Set<Candidate>();
      const dependents = new Map<string, Candidate[]>();
      for (const candidate of candidates) {
        for (const [key, typeText] of candidate.typedKeys) {
          const counts = possibleTypes.get(key) ?? new Map<string, number>();
          counts.set(typeText, (counts.get(typeText) ?? 0) + 1);
          possibleTypes.set(key, counts);
        }
        if (candidate.untypedKeys.length === 0) {
          addTypes(candidate, settledTypes);
          continue;
        }
        pending.add(candidate);
        for (const key of new Set(candidate.untypedKeys)) {
          const list = dependents.get(key) ?? [];
          list.push(candidate);
          dependents.set(key, list);
        }
      }
      // 【なぜ】候補の数が変わった値を参照する行だけを再判定する（作業の待ち行列）。決まらない行全体を
      //   何度も走査すると、循環が長く連鎖する表で行数の二乗の時間がかかる（PR #86 のレビュー）。
      const queue: Candidate[] = [...pending];
      const enqueue = (key: string): void => {
        for (const candidate of dependents.get(key) ?? [])
          if (pending.has(candidate)) queue.push(candidate);
      };
      const settle = (candidate: Candidate): void => {
        pending.delete(candidate);
        for (const [key, typeText] of candidate.typedKeys) {
          const set = settledTypes.get(key) ?? new Set<string>();
          const before = set.size;
          set.add(typeText);
          settledTypes.set(key, set);
          // 【なぜ】判定が見るのは候補が 1 つ以下か 2 つ以上かだけ。それが変わるときだけ見直す。数が変わるたびに
          //   積むと、同じ値を参照する行が何度も積まれ、メモリが尽きる（PR #86 のレビュー）。
          if (before <= 1 && set.size > 1) enqueue(key);
        }
      };
      const drop = (candidate: Candidate): void => {
        pending.delete(candidate);
        for (const [key, typeText] of candidate.typedKeys) {
          const counts = possibleTypes.get(key);
          const before = counts?.size ?? 0;
          exclude({ ...candidate, typedKeys: [[key, typeText]] });
          if (before > 1 && (counts?.size ?? 0) <= 1) enqueue(key);
        }
      };
      // 2. 待ち行列が空になるまで、確定・除外を判定する。各行は、参照する値の候補の数が変わるたびに再判定する。
      const propagate = (): void => {
        for (let candidate = queue.pop(); candidate !== undefined; candidate = queue.pop()) {
          if (!pending.has(candidate)) continue;
          if (candidate.untypedKeys.some((key) => (settledTypes.get(key)?.size ?? 0) > 1))
            drop(candidate);
          else if (candidate.untypedKeys.every((key) => (possibleTypes.get(key)?.size ?? 0) <= 1))
            settle(candidate);
        }
      };
      propagate();
      if (pending.size > 0) {
        // 3. 決まらない行の依存を強連結成分に分け、上流の成分から順に片付ける。
        // 【なぜ】Tarjan の算法は、依存先の成分を先に見つける。成分の中の循環を除いて判定をやり直しても、
        //   上流の成分には影響しないので、成分ごとに 1 回だけ見ればよい。依存が変わるのは成分の中だけなので、
        //   強連結成分は成分の中の行だけで求め直す（PR #86 のレビュー）。
        const components: number[][] = [];
        const all = [...pending];
        cyclicRows(all, settledTypes, components);
        for (const component of components) {
          for (;;) {
            const rows = component
              .map((index) => all[index])
              .filter(
                (candidate): candidate is Candidate =>
                  candidate !== undefined && pending.has(candidate),
              );
            if (rows.length === 0) break;
            const cyclic = cyclicRows(rows, settledTypes);
            // 循環は必ずある（上の説明）。万一見つからなければ、無限に繰り返さないよう打ち切る。
            if (cyclic.length === 0) break;
            for (const index of cyclic) {
              const candidate = rows[index];
              if (candidate === undefined) continue;
              drop(candidate);
              undecidableRows.add(candidate.row);
            }
            propagate();
          }
        }
      }
      for (const [key, set] of settledTypes) placeholderTypes.set(key, set);
    }
    for (const [index, row] of table.rows.entries()) {
      const rowNumber = index + 2;
      // この行の問題が warnings のどこから始まるか。行を読み込めたら、そこから後に持ち主を付ける。
      const rowStart = warnings.length;
      for (const warning of tableWarningsByRow.get(rowNumber) ?? [])
        warnings.push({ table: target, ...warning, severity: 'error' });
      // 表の解析の警告（列数など）は、行を読まないときも残す。
      if (target === 'edge' && options.skipEdgeRows?.has(rowNumber) === true) continue;
      const own = (owner: IssueOwnerRef): void => {
        for (let i = rowStart; i < warnings.length; i += 1) {
          const warning = warnings[i];
          if (warning !== undefined && warning.owner === undefined)
            warnings[i] = { ...warning, owner };
        }
      };
      const warn = (
        code: ImportWarning['code'],
        text: LocalizedText,
        severity: 'error' | 'warning' = 'error',
        column?: string,
      ) => {
        warnings.push({
          table: target,
          row: rowNumber,
          code,
          text,
          severity,
          ...(column === undefined ? {} : { column }),
        });
      };
      const columnName = (field: keyof TableMapping['fields']): string | undefined => {
        const column = mapping.fields[field];
        return column === undefined ? undefined : table.headers[column];
      };
      const cell = (field: keyof TableMapping['fields']): string => {
        const column = mapping.fields[field];
        return column === undefined ? '' : (row[column] ?? '');
      };
      if (row.length !== table.headers.length && !columnCountRows.has(rowNumber))
        warn('column-count', ioText('io.issue.columnCountPadded'));
      const entries: [string, AttrValue][] = [];
      for (const [attributeIndex, attr] of mapping.attributes.entries()) {
        const convert = attributeConverters[attributeIndex];
        if (convert === undefined) throw new RangeError('属性の変換設定がありません。');
        const text = row[attr.column] ?? '';
        const result = convert(text);
        // 【なぜ】型に合わない値は持たず、欠損（記載なし）にする。原文のまま持つと、数値の列に文字列が混じり、
        //   並べ替えや範囲のフィルタが崩れる（D-83）。原文は問題の説明に残す。
        entries.push([
          attr.key,
          result.ok ? result.value : { kind: 'missing', reason: 'unrecorded' },
        ]);
        for (const text of result.warnings)
          warn(
            result.code ?? 'invalid-value',
            text,
            result.ok ? 'warning' : 'error',
            table.headers[attr.column],
          );
      }
      const attrs = makeAttrs(entries);
      const optionsFor = (field: 'date' | 'start' | 'end' | 'lat' | 'lon'): ColumnOptions => ({
        type: field === 'lat' || field === 'lon' ? 'number' : 'date',
        missingTokens: mapping.missingTokens ?? [],
        ...(field === 'lat' || field === 'lon' ? {} : mapping.timeOptions),
        ...mapping.fieldOptions?.[field],
      });
      let time: TimeValue | undefined;
      if (mapping.fields.date !== undefined || mapping.fields.start !== undefined) {
        const readDate = (field: 'date' | 'start' | 'end'): FuzzyDate | Missing | undefined => {
          const options = optionsFor(field);
          const reason = matchMissingToken(cell(field), options.missingTokens ?? []);
          if (reason !== undefined) return { kind: 'missing', reason };
          const parsed = parseDate(
            cell(field),
            options.calendar === undefined ? {} : { calendar: options.calendar },
          );
          if (!parsed.ok) {
            // 【なぜ】読めない日付は持たないので、元の値と列名を説明に残す（保存される問題から元の値を
            //   たどれるように。PR #86 のレビュー）。
            const column = columnName(field);
            warn(
              'invalid-date',
              column === undefined
                ? ioText('io.issue.dateUnreadable', {
                    value: cell(field),
                    reason: parsed.reason.text,
                  })
                : ioText('io.issue.dateUnreadableColumn', {
                    column,
                    value: cell(field),
                    reason: parsed.reason.text,
                  }),
              'error',
              column,
            );
            return undefined;
          }
          for (const warning of parsed.warnings) warn('date-warning', warning.text, 'warning');
          return parsed.value;
        };
        const start = readDate(mapping.fields.date !== undefined ? 'date' : 'start');
        const end =
          mapping.fields.date === undefined && mapping.fields.end !== undefined
            ? readDate('end')
            : undefined;
        // 期間として持てずに捨てる終了の値を、元の値と列名つきで説明に残す。
        const droppedEnd = (why: LocalizedText): void => {
          const column = columnName('end');
          warn(
            'invalid-date',
            column === undefined
              ? ioText('io.issue.endDropped', { why, value: cell('end') })
              : ioText('io.issue.endDroppedColumn', { why, column, value: cell('end') }),
            'error',
            column,
          );
        };
        if (start !== undefined && 'kind' in start) {
          time = start;
          // 終了が欠損の記号でも、空欄でなければ残す（開始の欠損の理由だけが time に入るため。PR #86 のレビュー）。
          if (end !== undefined && cell('end').trim() !== '')
            droppedEnd(ioText('io.why.startMissing'));
        } else if (start === undefined) {
          // 【なぜ】終了が欠損の記号（「□」→ 判読不能など）でも、空欄でなければ記号と列名を残す。
          //   捨てると、終了が判読不能だったことが保存後に分からなくなる（PR #86 のレビュー）。
          if (end !== undefined && cell('end').trim() !== '')
            droppedEnd(ioText('io.why.startUnreadable'));
        } else {
          time = { kind: 'span', start, ...(end === undefined ? {} : { end }) };
          if (end !== undefined && !('kind' in end) && end.latest < start.earliest)
            warn('date-warning', ioText('io.issue.endBeforeStart'), 'warning');
        }
      }
      const timePart = time === undefined ? {} : { time };
      // 確からしさの列（D-37）。空欄と欠損の記号は「指定なし」として持たない。読めない値は警告にして捨てない
      // （行番号と列名つきで利用者に見せる）。原文を持つ場所が無いので、値は持たず警告だけが残る。
      let certainty: Certainty | undefined;
      if (mapping.fields.certainty !== undefined) {
        const text = cell('certainty');
        const parsed = parseCertainty(text);
        if (isMissingToken(text)) {
          // 【なぜ】「?」などを欠損の記号にも登録していると、どちらの意味か決まらない。欠損を優先し、
          // 確からしさとしては読まない。行ごとに出すと数万行で警告があふれるので、表ごとに 1 回だけ知らせる。
          if (parsed.kind === 'ok' && !certaintyTokenWarned) {
            certaintyTokenWarned = true;
            warn(
              'invalid-certainty',
              ioText('io.issue.certaintyIsMissingToken', { value: text.trim() }),
              'warning',
              table.headers[mapping.fields.certainty],
            );
          }
        } else if (parsed.kind === 'ok') certainty = parsed.value;
        else if (parsed.kind === 'invalid')
          warn(
            'invalid-certainty',
            ioText('io.issue.certaintyUnreadable', { value: parsed.text }),
            'warning',
            table.headers[mapping.fields.certainty],
          );
      }
      const certaintyPart = certainty === undefined ? {} : { certainty };
      if (target === 'node') {
        let geo: GeoValue | undefined;
        if (mapping.fields.lat !== undefined || mapping.fields.lon !== undefined) {
          const latText = cell('lat');
          const lonText = cell('lon');
          const latOptions = optionsFor('lat');
          const lonOptions = optionsFor('lon');
          const latMissing = matchMissingToken(latText, latOptions.missingTokens ?? []);
          const lonMissing = matchMissingToken(lonText, lonOptions.missingTokens ?? []);
          if (latMissing !== undefined && lonMissing !== undefined && latMissing === lonMissing)
            geo = { kind: 'missing', reason: latMissing };
          else {
            const latResult = convertCell(latText, { ...latOptions, type: 'number' });
            const lonResult = convertCell(lonText, { ...lonOptions, type: 'number' });
            const lat =
              latResult.value.kind === 'value' && typeof latResult.value.value === 'number'
                ? latResult.value.value
                : NaN;
            const lon =
              lonResult.value.kind === 'value' && typeof lonResult.value.value === 'number'
                ? lonResult.value.value
                : NaN;
            if (
              latText.trim() === '' ||
              lonText.trim() === '' ||
              !Number.isFinite(lat) ||
              !Number.isFinite(lon) ||
              Math.abs(lat) > 90 ||
              Math.abs(lon) > 180
            )
              warn(
                'invalid-coordinate',
                ioText('io.issue.coordinate', { lat: latText, lon: lonText }),
              );
            else geo = { kind: 'point', lat, lon };
          }
        }
        const labelColumn = columnName('label');
        const idColumn = columnName('id');
        const rawLabel = cell('label');
        const missingLabel = isMissingToken(rawLabel);
        const typeText = cell('type').trim() || 'default';
        const type = toNodeTypeId(typeText);
        types.set(typeText, type);
        const key = cell('id').trim();
        const generated = mapping.fields.id === undefined;
        const missingId = !generated && isMissingToken(key);
        const emptyId = !generated && (key === '' || missingId);
        if (missingId)
          warn(
            'invalid-value',
            ioText('io.issue.idIsMissingToken', { value: key }),
            'error',
            idColumn,
          );
        else if (emptyId) warn('invalid-value', ioText('io.issue.idEmpty'), 'error', idColumn);
        let label = rawLabel;
        if (missingLabel || rawLabel.trim() === '') {
          // 【なぜ】ID があればノードは識別できるので、ラベルに ID を入れて読み込む（D-83）。
          //   ID 列が無いとき（ラベルから ID を作るとき）は識別できないので、行を読み込まない。
          //   欠損の記号のラベルを名前にすると、不明の人物が 1 つのノードに合流してしまう（D-34 補足）。
          const what = missingLabel
            ? ioText('io.what.missingToken', { value: rawLabel.trim() })
            : ioText('io.what.empty');
          if (!generated && !emptyId) {
            label = key;
            warn(
              'invalid-value',
              ioText('io.issue.labelUsesId', { what, id: key }),
              'error',
              labelColumn,
            );
          } else {
            warn('invalid-value', ioText('io.issue.labelSkipped', { what }), 'error', labelColumn);
            continue;
          }
        }
        if (emptyId) continue;
        const id = generated
          ? makeNodeIdFromTypeAndLabel(type, label)
          : makeNodeIdFromTypeAndKey(type, key);
        if (nodeIds.has(id)) {
          warn(
            generated ? 'merged-label' : 'duplicate-id',
            generated
              ? ioText('io.issue.mergedLabel', { row: String(rowNumber) })
              : ioText('io.issue.duplicateNodeId', { id: key, row: String(rowNumber) }),
            generated ? 'warning' : 'error',
          );
          // 【なぜ】重複した行は読み込まないが、問題は先に読み込んだ同じ ID のノードに付ける。表で抜き出せるように。
          own({ entity: 'node', id });
          continue;
        }
        nodeIds.add(id);
        const reference = generated ? label.normalize('NFC') : key;
        const matches = references.get(reference) ?? [];
        matches.push(id);
        references.set(reference, matches);
        typedReferences.set(JSON.stringify([typeText, reference]), id);
        own({ entity: 'node', id });
        nodes.push({
          id,
          type,
          label,
          attrs,
          ...timePart,
          ...certaintyPart,
          ...(geo === undefined ? {} : { geo }),
        });
      } else {
        // 端点の呼び名。利用者に見せる文なので、列名ではなく用途の名前（始点・終点）で書く。
        const endName = (field: 'source' | 'target'): LocalizedText =>
          ioText(field === 'source' ? 'io.end.sourceCap' : 'io.end.targetCap');
        // 【TS】`(() => NodeId)` は「呼ぶと NodeId を返す関数」の型。仮のノードは、両端が決まって
        //   エッジを読み込むと分かってから作るので、作る手順を関数として返す。
        // 【なぜ】片側だけ先に作ると、もう片側が空欄などで読み込まない行からも仮のノードが残り、
        //   エッジの無いデータで既存のデータを置き換えてしまう（PR #86 のレビュー）。
        const resolve = (field: 'source' | 'target'): (() => NodeId) | undefined => {
          const column = columnName(field);
          // 【なぜ】1 表の読み込みの一時の連番（"0"、"1"…）を、利用者の欠損の記号（"0" など）と
          //   照合しない。照合すると、正しい行が「欠損」として拒まれる（2026-12-12 のレビュー M-01）。
          if (options.endpointsChecked !== true && isMissingToken(cell(field))) {
            warn(
              'invalid-value',
              ioText('io.issue.endpointIsMissingToken', {
                end: endName(field),
                value: cell(field).trim(),
              }),
              'error',
              column,
            );
            return undefined;
          }
          const key =
            nodeMapping.fields.id === undefined ? cell(field).normalize('NFC') : cell(field).trim();
          // 【なぜ】空の端点からは仮のノードも作れない（名前の無い人物が 1 つに合流する）。読み込まずに知らせる。
          if (key.trim() === '') {
            warn(
              'invalid-value',
              ioText('io.issue.endpointEmpty', { end: endName(field) }),
              'error',
              column,
            );
            return undefined;
          }
          const typeColumn = field === 'source' ? 'sourceType' : 'targetType';
          const typeText = cell(typeColumn).trim() || 'default';
          const typed = typedReferences.get(JSON.stringify([typeText, key]));
          // 型なしの参照は、ノード表の候補を先に見る。無ければ、表全体で型つきの端点から作られる仮のノードの型
          // （先に数えた placeholderTypes）を見る。
          // 【なぜ】行の順で決めないため。型つきの仮のノードが後の行で作られても、型なしの端点の行き先が変わらない
          //   ようにし、複数の型があれば「複数の型に一致」として知らせる（PR #86 のレビュー）。
          const untyped = mapping.fields[typeColumn] === undefined;
          const untypedMatches = references.get(key) ?? [];
          const laterTypes = [...(placeholderTypes.get(key) ?? [])];
          const matches = untyped ? untypedMatches : typed === undefined ? [] : [typed];
          // 候補の数: ノード表に候補があればその数、無ければ型つきの仮のノードの型の数。
          // 【なぜ】型の候補が他の行と互いに依存して決まらない行は、先の集計で読み込まないと決めた。
          //   ここで改めて判定すると、数えなかった型の仮のノードができてしまう（PR #86 のレビュー）。
          if (untyped && untypedMatches.length === 0 && undecidableRows.has(rowNumber)) {
            warn(
              'ambiguous-node',
              ioText('io.issue.endpointTypeUndecidable', { end: endName(field), value: key }),
              'error',
              column,
            );
            return undefined;
          }
          const candidateCount =
            matches.length > 0 ? matches.length : untyped ? laterTypes.length : 0;
          if (candidateCount > 1) {
            warn(
              'ambiguous-node',
              ioText('io.issue.endpointAmbiguous', { end: endName(field), value: key }),
              'error',
              column,
            );
            return undefined;
          }
          const found = matches[0];
          // 【なぜ】前の行で作った仮のノードに当たったエッジにも問題を付ける。参照切れのエッジをすべて抜き出せるように。
          if (found !== undefined && !placeholders.has(found)) return () => found;
          // ノード表に無い値: その値で仮のノードを作ってつなぐ（D-83）。
          // 型なしで、型つきの仮のノードが 1 つの型だけにあるなら、その型の仮のノードにつなぐ。
          return () => {
            const placeholder =
              found === undefined
                ? addPlaceholder(key, untyped ? laterTypes[0] : typeText)
                : { id: found, created: false };
            warn(
              'unknown-node',
              ioText('io.issue.unknownNode', { end: endName(field), value: key }),
              'error',
              column,
            );
            if (placeholder.created) {
              placeholders.add(placeholder.id);
              warnings.push({
                table: 'edge',
                row: rowNumber,
                ...(column === undefined ? {} : { column }),
                code: 'unknown-node',
                severity: 'error',
                text: ioText('io.issue.placeholderNode', {
                  end: ioText(field === 'source' ? 'io.end.source' : 'io.end.target'),
                  value: key,
                  row: String(rowNumber),
                }),
                owner: { entity: 'node', id: placeholder.id },
              });
            }
            return placeholder.id;
          };
        };
        const sourceRef = resolve('source');
        const destinationRef = resolve('target');
        const bothResolved = sourceRef !== undefined && destinationRef !== undefined;
        const source = bothResolved ? sourceRef() : undefined;
        const destination = bothResolved ? destinationRef() : undefined;
        const givenId = mapping.fields.id === undefined ? '' : cell('id').trim();
        let idText = mapping.fields.id === undefined ? `row-${String(rowNumber)}` : givenId;
        if (idText === '' || edgeIds.has(idText)) {
          // 【なぜ】ID が空や重複でも、関係そのものは読み込む。行番号から重ならない ID を作る（D-83）。
          // 【なぜ】後の行が明示した ID も避ける。先に取ると、後の正しい行の ID が変わってしまう（PR #86 のレビュー）。
          let fresh = `row-${String(rowNumber)}`;
          for (let n = 2; edgeIds.has(fresh) || explicitEdgeIds.has(fresh); n += 1)
            fresh = `row-${String(rowNumber)}-${String(n)}`;
          warn(
            'duplicate-id',
            idText === ''
              ? ioText('io.issue.edgeIdEmpty', { id: fresh })
              : ioText('io.issue.edgeIdDuplicate', { given: idText, id: fresh }),
            'error',
            columnName('id'),
          );
          idText = fresh;
        }
        let directed = graphMode !== 'undirected';
        if (graphMode === 'mixed' && mapping.fields.directed !== undefined) {
          const parsed = convertCell(cell('directed'), { type: 'boolean' });
          if (
            !parsed.ok ||
            parsed.value.kind !== 'value' ||
            typeof parsed.value.value !== 'boolean'
          )
            warn(
              'invalid-value',
              ioText('io.issue.directedUnreadable', { value: cell('directed') }),
              'error',
              columnName('directed'),
            );
          else directed = parsed.value.value;
        }
        let weight = 1;
        if (mapping.fields.weight !== undefined && cell('weight').trim() !== '') {
          const parsed = convertCell(cell('weight'), {
            type: 'number',
            missingTokens: mapping.missingTokens ?? [],
          });
          if (
            !parsed.ok ||
            parsed.value.kind !== 'value' ||
            typeof parsed.value.value !== 'number' ||
            parsed.value.value < 0
          )
            warn(
              'invalid-value',
              ioText('io.issue.weightUnreadable', { value: cell('weight') }),
              'error',
              columnName('weight'),
            );
          else weight = parsed.value.value;
        }
        if (source !== undefined && destination !== undefined) {
          edgeIds.add(idText);
          own({ entity: 'edge', id: toEdgeId(idText) });
          edges.push({
            id: toEdgeId(idText),
            source,
            target: destination,
            directed,
            weight,
            attrs,
            ...timePart,
            ...certaintyPart,
            ...(cell('relation') === '' ? {} : { relation: cell('relation') }),
          });
        }
      }
    }
  }
  // 持ち主のある問題を、データの問題として Dataset に持たせる（D-83）。
  const issues = warningsToIssues(warnings);
  return {
    dataset: {
      graphMode,
      nodes,
      edges,
      nodeTypes: [...types].map(([label, id]) => ({ id, label })),
      schema,
      meta: { title },
      ...(issues.length === 0 ? {} : { issues }),
    },
    warnings,
    tables,
  };
}

/**
 * 決まらない行どうしの依存の循環のうち、先に除いてよいもの（他の決まらない行に依存しない循環）の行の位置を返す
 * （D-83、PR #86 のレビュー）。
 *
 * 依存は「行 → 型なしの端点の値 → その値に確定に無い型を足しうる行」で表す。値を共有の頂点にするので、
 * 同じ値を参照する行が多くても、辺の数は各行の端点の数に比例する（行どうしを直接結ぶと行数の二乗になる）。
 * 強連結成分は Tarjan（1972）「Depth-first search and linear graph algorithms」の算法で求める。成分は、
 * それが依存する成分より後に見つかる（逆トポロジカル順）。そこで、見つけた成分が、自分の外の行を含む成分に
 * 依存しているかを順に記録できる。依存していない循環だけを返す。依存している循環は、上流を除いて改めて
 * 確定・除外の判定をした後で採否を決める。
 * 再帰の深さが行数に比例しないよう、明示的なスタックで書く。計算量 O(行数 + 値の数 + 端点の数)。
 *
 * @param pending - まだ決まらない行（型つきの値と型の組、型なしの値）
 * @param settled - 確定した型（値 → 型の集合）
 * @param components - 渡すと、行を含む強連結成分の行の位置を、見つけた順（上流が先）に積む
 * @returns 外の行に依存しない循環に入っている行の、pending での位置
 */
function cyclicRows(
  pending: readonly {
    readonly typedKeys: readonly (readonly [string, string])[];
    readonly untypedKeys: readonly string[];
  }[],
  settled: ReadonlyMap<string, ReadonlySet<string>>,
  components?: number[][],
): number[] {
  // 頂点: 0..行数-1 が行、その後ろが値。
  const keyIndex = new Map<string, number>();
  const vertexOfKey = (key: string): number => {
    let index = keyIndex.get(key);
    if (index === undefined) {
      index = pending.length + keyIndex.size;
      keyIndex.set(key, index);
    }
    return index;
  };
  const successors: number[][] = pending.map((candidate) => [
    ...new Set(candidate.untypedKeys.map(vertexOfKey)),
  ]);
  for (const [row, candidate] of pending.entries())
    for (const [key, typeText] of candidate.typedKeys) {
      const vertex = keyIndex.get(key);
      // 型なしで参照されない値や、確定に有る型は、決まらない行の判定に関わらない。
      if (vertex === undefined || settled.get(key)?.has(typeText) === true) continue;
      const list = successors[vertex] ?? [];
      // 同じ行が同じ値を 2 回出しても 1 本にする（行は順に見るので、最後の要素だけ比べればよい）。
      if (list[list.length - 1] !== row) list.push(row);
      successors[vertex] = list;
    }
  const size = pending.length + keyIndex.size;
  const order = new Array<number>(size).fill(-1);
  const low = new Array<number>(size).fill(0);
  const onStack = new Array<boolean>(size).fill(false);
  // 頂点 → 成分の番号。成分 → 行を含むか・外の行に依存するか。
  const componentOf = new Array<number>(size).fill(-1);
  const hasRow: boolean[] = [];
  const dependsOnRow: boolean[] = [];
  const stack: number[] = [];
  const result: number[] = [];
  let counter = 0;
  for (let root = 0; root < pending.length; root += 1) {
    if (order[root] !== -1) continue;
    // 【なぜ】[頂点, 次に見る後続の位置] を積む。再帰の代わり。
    const work: [number, number][] = [[root, 0]];
    while (work.length > 0) {
      const frame = work[work.length - 1];
      if (frame === undefined) break;
      const [v, i] = frame;
      if (i === 0 && order[v] === -1) {
        order[v] = counter;
        low[v] = counter;
        counter += 1;
        stack.push(v);
        onStack[v] = true;
      }
      const next = successors[v]?.[i];
      if (next !== undefined) {
        frame[1] = i + 1;
        if (order[next] === -1) work.push([next, 0]);
        else if (onStack[next] === true) low[v] = Math.min(low[v] ?? 0, order[next] ?? 0);
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent !== undefined) low[parent[0]] = Math.min(low[parent[0]] ?? 0, low[v] ?? 0);
      if (low[v] !== order[v]) continue;
      // v が強連結成分の根: スタックから成分を取り出す。
      const id = hasRow.length;
      const component: number[] = [];
      for (;;) {
        const w = stack.pop();
        if (w === undefined) break;
        onStack[w] = false;
        componentOf[w] = id;
        component.push(w);
        if (w === v) break;
      }
      const rows = component.filter((w) => w < pending.length);
      // 外の成分は先に見つかっているので、その記録から、外の行に依存するかが分かる。
      const depends = component.some((w) =>
        (successors[w] ?? []).some((u) => {
          const other = componentOf[u] ?? -1;
          return (
            other !== id && other !== -1 && (hasRow[other] === true || dependsOnRow[other] === true)
          );
        }),
      );
      if (rows.length > 0) components?.push(rows);
      hasRow.push(rows.length > 0);
      dependsOnRow.push(depends);
      // 行と値の頂点が交互に並ぶので、行を含む循環は必ず 2 頂点以上になる。
      if (!depends && rows.length > 0 && component.length > 1) result.push(...rows);
    }
  }
  return result;
}
