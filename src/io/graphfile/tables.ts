/**
 * 読み取ったグラフ（`RawGraph`）を、ウィザードに渡すノードの表とエッジの表にする（FR-IN-10、R-52）。
 *
 * 列の用途は、名前から前もって埋める（利用者はウィザードの次の画面でいつも通り直せる）:
 * - ノード: `id`、`label`、型の候補（`type_label`、`type`、`kind`、`category`、`種類`、`型` の順で最初にあるもの）、
 *   緯度・経度（`lat`・`latitude`・`緯度`、`lon`・`lng`・`longitude`・`経度`）、確からしさ（`certainty`）、期間。
 * - エッジ: `id`（ID を持つエッジがあれば。無いもの・重なるものには重ならない ID を付ける）、始点・終点、向き（混在のときだけ）、
 *   重み（`weight`）、関係名（GEXF の `label`、属性の `relation`・`label`）、確からしさ、期間。
 * - それ以外の属性は「属性」。位置・見た目の属性（GraphML の `x`、`y` など）は「使わない」。
 *
 * Relata で書き出したファイルなら、元の表記（`time_label`）から日付を戻す（restore.ts）。
 */
import type { GraphMode } from '../../core/model';
import type { TextTable } from '../table';
import type { RawAttr, RawGraph } from './raw';
import { restoreTimeLabels } from './restore';
import { isoForParse } from './time';
import { assertTableSize, uniqueIds } from './xml';
import type {
  GraphFileColumnHint,
  GraphFileFormat,
  GraphFileImport,
  GraphFileSkipped,
  GraphFileTable,
} from './types';

/** 組み立て中の 1 列。 */
interface Column {
  readonly header: string;
  hint: GraphFileColumnHint;
  values: readonly string[];
}

/** 型の候補の属性の名前（優先の順）。`type_label` は Relata の書き出しの型の名前（`type` は型の ID）。 */
const TYPE_NAMES = ['type_label', 'type', 'kind', 'category', '種類', '型'];
const LAT_NAMES = new Set(['lat', 'latitude', '緯度']);
const LON_NAMES = new Set(['lon', 'lng', 'long', 'longitude', '経度']);

const norm = (name: string): string => name.trim().toLowerCase();

/**
 * 属性の列を作る。用途は `roleOf` で決める（決まらなければ「属性」）。
 *
 * @param attrs - 属性の宣言
 * @param rows - 行ごとの属性の値
 * @param roleOf - 属性 → 用途の提案。undefined なら「属性」
 * @returns 列の一覧
 */
function attrColumns(
  attrs: readonly RawAttr[],
  rows: readonly { readonly values: ReadonlyMap<string, string> }[],
  roleOf: (a: RawAttr) => GraphFileColumnHint['role'] | undefined,
): Column[] {
  return attrs.map((a) => {
    const role = roleOf(a) ?? 'attr';
    return {
      header: a.name,
      // 【なぜ】宣言の型は「属性」の列にだけ伝える。重みや座標などの用途は、ウィザードが型を決める。
      hint: role === 'attr' && a.type !== undefined ? { role, type: a.type } : { role },
      values: rows.map((r) => r.values.get(a.key) ?? ''),
    };
  });
}

/**
 * 期間の列（始まり・終わり）を作る。どの行にも値が無ければ作らない。
 *
 * @param rows - 行の一覧
 * @param numeric - 数値の時刻か
 * @returns 列の一覧と、知らせること
 */
function timeColumns(
  rows: readonly { readonly start?: string; readonly end?: string }[],
  numeric: boolean,
): { columns: Column[]; skipped: GraphFileSkipped[] } {
  const starts = rows.map((r) => r.start ?? '');
  const ends = rows.map((r) => r.end ?? '');
  const columns: Column[] = [];
  const skipped: GraphFileSkipped[] = [];
  // 【なぜ】数値の時刻は、整数（年として読める）だけなら期間にし、小数があれば属性にする。
  //   小数の時刻（Gephi の抽象的な時刻 1.5 など）を年と読むと、誤った年代になるため。
  const asYear = !numeric || [...starts, ...ends].every((v) => v === '' || /^[+-]?\d+$/u.test(v));
  // 【なぜ】属性にするときは型を数と明示する。見出しの start・end から日付と推定されたまま残さないため。
  const hint = (role: 'start' | 'end'): GraphFileColumnHint =>
    asYear ? { role } : { role: 'attr', type: 'number' };
  if (starts.some((v) => v !== ''))
    columns.push({ header: 'start', hint: hint('start'), values: starts });
  if (ends.some((v) => v !== '')) columns.push({ header: 'end', hint: hint('end'), values: ends });
  if (numeric && columns.length > 0) skipped.push({ kind: 'numeric-time', asYear });
  return { columns, skipped };
}

/**
 * 元の表記（`time_label`）から日付を戻せれば、日付の列を差し替える。
 *
 * 戻せたら、ISO の始まり・終わりと `time_label` の列を「使わない」にし、戻した始点・終点の列を足す。
 * `time_label` の列があるのに戻せなければ、ISO の日付のまま読み、`time_label` は属性に残す（一覧で知らせる）。
 * ISO の日付のまま読むときは、紀元前の日付（天文学的な年 0 以下）を「BC」の表記に直す（`isoForParse`）。
 * @param columns - 列の一覧（書き換える）
 * @param table - ノードの表かエッジの表か
 * @returns 戻した暦と、知らせること
 */
function restoreColumns(
  columns: Column[],
  table: 'node' | 'edge',
): { calendar?: GraphFileImport['restoredTime']['node']; skipped: GraphFileSkipped[] } {
  const start = columns.find((c) => c.hint.role === 'start');
  const end = columns.find((c) => c.hint.role === 'end');
  const label = columns.find((c) => c.header === 'time_label' && c.hint.role === 'attr');
  const restored =
    start === undefined || label === undefined
      ? undefined
      : restoreTimeLabels(label.values, start.values, end?.values ?? start.values.map(() => ''));
  if (restored === undefined || start === undefined || label === undefined) {
    for (const c of [start, end]) if (c !== undefined) c.values = c.values.map(isoForParse);
    return {
      skipped: label !== undefined && start !== undefined ? [{ kind: 'time-label', table }] : [],
    };
  }
  start.hint = { role: 'ignore' };
  if (end !== undefined) end.hint = { role: 'ignore' };
  label.hint = { role: 'ignore' };
  columns.push({
    header: 'time_label (start)',
    hint: { role: 'start', calendar: restored.calendar },
    values: restored.starts,
  });
  if (restored.ends.some((v) => v !== ''))
    columns.push({
      header: 'time_label (end)',
      hint: { role: 'end', calendar: restored.calendar },
      values: restored.ends,
    });
  return { calendar: restored.calendar, skipped: [] };
}

/**
 * 列の一覧を、ウィザードに渡す表にする。
 *
 * @param name - 表の名前
 * @param kind - ノードの表かエッジの表か（大きすぎるときの説明に使う）
 * @param columns - 列の一覧
 * @param count - 行の数
 * @returns 表と提案
 */
function toTable(
  name: string,
  kind: 'node' | 'edge',
  columns: readonly Column[],
  count: number,
): GraphFileTable {
  assertTableSize(kind, count, columns.length);
  const table: TextTable = {
    headers: columns.map((c) => c.header),
    rows: Array.from({ length: count }, (_, i) => columns.map((c) => c.values[i] ?? '')),
    warnings: [],
  };
  return { name, table, hints: columns.map((c) => c.hint) };
}

/**
 * 読み取ったグラフを、ウィザードに渡す 2 つの表にする。
 *
 * 計算量: (ノード数 + エッジ数) × 列の数。時刻を戻すときは、さらに暦の数 × 行の数の日付の解析。
 * @param raw - 読み取ったグラフ
 * @param format - 元の形式
 * @param fileName - ファイル名（表の名前に使う）
 * @returns 変換の結果
 */
export function toGraphFileImport(
  raw: RawGraph,
  format: GraphFileFormat,
  fileName: string,
): GraphFileImport {
  const skipped: GraphFileSkipped[] = [...raw.skipped];
  const restoredTime: {
    node?: GraphFileImport['restoredTime']['node'];
    edge?: GraphFileImport['restoredTime']['edge'];
  } = {};

  // --- ノード ---
  const typeAttr = TYPE_NAMES.map((name) => raw.nodeAttrs.find((a) => norm(a.name) === name)).find(
    (a) => a !== undefined,
  );
  const nodeTime = timeColumns(raw.nodes, raw.numericTime);
  const hasNodeTime = nodeTime.columns.length > 0;
  const nodeColumns: Column[] = [
    { header: 'id', hint: { role: 'id' }, values: raw.nodes.map((n) => n.id) },
    // 【なぜ】ウィザードはノードのラベルの列を必ず求める。ラベルの無いノードは ID をラベルにする。
    { header: 'label', hint: { role: 'label' }, values: raw.nodes.map((n) => n.label ?? n.id) },
    ...attrColumns(raw.nodeAttrs, raw.nodes, (a) => {
      const name = norm(a.name);
      if (raw.visualAttrKeys.has(a.key)) return 'ignore';
      if (a === typeAttr) return 'type';
      // Relata の書き出しの `type` は型の ID。型の名前（`type_label`）を使うときは読まない。
      if (typeAttr !== undefined && norm(typeAttr.name) === 'type_label' && name === 'type')
        return 'ignore';
      if (LAT_NAMES.has(name)) return 'lat';
      if (LON_NAMES.has(name)) return 'lon';
      if (name === 'certainty') return 'certainty';
      // GraphML は期間を属性で持つ（Relata の書き出しの `start`・`end`）。GEXF は要素の属性で持つ。
      if (!hasNodeTime && (name === 'start' || name === 'end')) return name;
      return undefined;
    }),
    ...nodeTime.columns,
  ];
  skipped.push(...nodeTime.skipped);
  const nodeRestore = restoreColumns(nodeColumns, 'node');
  skipped.push(...nodeRestore.skipped);
  if (nodeRestore.calendar !== undefined) restoredTime.node = nodeRestore.calendar;

  // --- エッジ ---
  // 元の ID はできるだけ残し、無いものと重なるものだけに ID を付ける（一覧で知らせる）。
  const hasEdgeIds = raw.edges.some((e) => e.id !== undefined && e.id !== '');
  const edgeIds = uniqueIds(
    raw.edges.map((e) => e.id),
    'e',
  );
  if (hasEdgeIds && edgeIds.renamed > 0) skipped.push({ kind: 'edge-id', count: edgeIds.renamed });
  const directedCount = raw.edges.filter((e) => e.directed).length;
  const graphMode: GraphMode =
    raw.edges.length === 0 || directedCount === raw.edges.length
      ? 'directed'
      : directedCount === 0
        ? 'undirected'
        : 'mixed';
  const hasWeight = raw.edges.some((e) => e.weight !== undefined);
  const hasLabel = raw.edges.some((e) => e.label !== undefined && e.label !== '');
  const edgeTime = timeColumns(raw.edges, raw.numericTime);
  const hasEdgeTime = edgeTime.columns.length > 0;
  // 関係名の属性は 1 つだけ（`relation` を優先）。
  const relationAttr = hasLabel
    ? undefined
    : (raw.edgeAttrs.find((a) => norm(a.name) === 'relation') ??
      raw.edgeAttrs.find((a) => norm(a.name) === 'label'));
  const weightAttr = hasWeight ? undefined : raw.edgeAttrs.find((a) => norm(a.name) === 'weight');
  const edgeColumns: Column[] = [
    ...(hasEdgeIds ? [{ header: 'id', hint: { role: 'id' as const }, values: edgeIds.ids }] : []),
    { header: 'source', hint: { role: 'source' }, values: raw.edges.map((e) => e.source) },
    { header: 'target', hint: { role: 'target' }, values: raw.edges.map((e) => e.target) },
    ...(graphMode === 'mixed'
      ? [
          {
            header: 'directed',
            hint: { role: 'directed' as const },
            values: raw.edges.map((e) => String(e.directed)),
          },
        ]
      : []),
    ...(hasWeight
      ? [
          {
            header: 'weight',
            hint: { role: 'weight' as const },
            values: raw.edges.map((e) => e.weight ?? ''),
          },
        ]
      : []),
    ...(hasLabel
      ? [
          {
            header: 'relation',
            hint: { role: 'relation' as const },
            values: raw.edges.map((e) => e.label ?? ''),
          },
        ]
      : []),
    ...attrColumns(raw.edgeAttrs, raw.edges, (a) => {
      const name = norm(a.name);
      if (a === relationAttr) return 'relation';
      if (a === weightAttr) return 'weight';
      if (name === 'certainty') return 'certainty';
      if (!hasEdgeTime && (name === 'start' || name === 'end')) return name;
      return undefined;
    }),
    ...edgeTime.columns,
  ];
  skipped.push(...edgeTime.skipped);
  const edgeRestore = restoreColumns(edgeColumns, 'edge');
  skipped.push(...edgeRestore.skipped);
  if (edgeRestore.calendar !== undefined) restoredTime.edge = edgeRestore.calendar;

  const base = fileName.replace(/\.(gexf|graphml|xml)$/iu, '');
  return {
    format,
    title: raw.title,
    nodes: toTable(`${base} (nodes)`, 'node', nodeColumns, raw.nodes.length),
    edges: toTable(`${base} (edges)`, 'edge', edgeColumns, raw.edges.length),
    graphMode,
    positions: raw.positions,
    restoredTime,
    skipped,
  };
}
