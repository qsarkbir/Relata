/**
 * GEXF の読み取り（FR-IN-10、D-74）。仕様: gexf.net（1.1、1.2、1.3）。
 *
 * 読むもの: ノード（`id`、`label`、属性の値、期間、`viz:position`）、エッジ（端点、向き、`weight`、`label`、
 * 属性の値、期間）、属性の宣言（`title`、`type`、`default`）。
 * 読まないもの（一覧で知らせる）: 入れ子のノード（`pid`、`parents`、ノードの中の `nodes`）、時間で変わる
 * 属性の値（`attvalue` の期間。最初の値だけを読む）、見た目（`viz:color`、`viz:size`、`viz:shape`、`viz:thickness`）。
 * 期間は版ごとの書き方（`start`・`end`、開区間、`timestamp`、`timestamps`・`intervals`、`spells`、1.1 の `slices`）を
 * 読み、複数の期間は最も広い 1 つの期間にまとめる（`readTime`）。
 */
import { declaredType } from './raw';
import type { RawAttr, RawEdge, RawGraph, RawNode, RawTime } from './raw';
import {
  newTimeNotes,
  normalizeTime,
  openBound,
  parseIntervals,
  parseTimestamps,
  unionTimes,
} from './time';
import type { RawSpan, TimeNotes } from './time';
import type { GraphFilePosition, GraphFileSkipped } from './types';
import {
  assertTableSize,
  attr,
  childrenNamed,
  countDescendants,
  firstChild,
  uniqueIds,
} from './xml';
import { ioError } from '../text';

/** 属性の宣言と、既定値。 */
interface Declared {
  readonly list: RawAttr[];
  readonly defaults: Map<string, string>;
}

/**
 * `attributes` の要素から、属性の宣言を読む。
 *
 * @param graph - `graph` の要素
 * @param cls - `node` か `edge`
 * @returns 宣言の一覧と既定値
 */
function readAttributes(graph: Element, cls: 'node' | 'edge'): Declared {
  const list: RawAttr[] = [];
  const defaults = new Map<string, string>();
  for (const block of childrenNamed(graph, 'attributes')) {
    if ((attr(block, 'class') ?? 'node') !== cls) continue;
    for (const a of childrenNamed(block, 'attribute')) {
      const key = attr(a, 'id');
      if (key === undefined) continue;
      const type = declaredType(attr(a, 'type'));
      list.push({ key, name: attr(a, 'title') ?? key, ...(type === undefined ? {} : { type }) });
      const def = firstChild(a, 'default');
      if (def !== undefined) defaults.set(key, def.textContent);
    }
  }
  return { list, defaults };
}

/**
 * 要素の期間を読む。GEXF の版ごとの書き方をすべて 1 つの期間（`RawTime`）にする。
 *
 * - 要素の属性: `start`・`end`（1.1〜）、`startopen`・`endopen`（1.2。開区間）、`timestamp`（1.3。時点）、
 *   `timestamps`・`intervals`（1.3。複数の時点・期間）
 * - 子の要素: `spells` の `spell`（1.2〜）、`slices` の `slice`（1.1）
 *
 * 複数の期間は最も広い 1 つにまとめる（`unionTimes`。果てのない端は保つ）。
 * 始まりの無い期間は Relata のデータモデル（始点が必須。D-18）で表せないので、その要素の期間を読まず数える。
 * 終わりの無い期間は、終わりを欠損として読む（ウィザードが空の終わりを「記載なし」にする）ので数えて知らせる。
 * @param element - ノードかエッジの要素
 * @param numeric - 数値の時刻か
 * @param notes - 数える欄（書き込む）
 * @returns 期間
 */
function readTime(element: Element, numeric: boolean, notes: TimeNotes): RawTime {
  // 1 つの要素の属性に書かれた期間（無ければ空の一覧）。
  const own = (e: Element): RawSpan[] => {
    const value = (name: string, side: 'start' | 'end', open: boolean) => {
      const v = attr(e, name);
      if (v === undefined) return undefined;
      return open ? openBound(v, side, numeric, notes) : normalizeTime(v, numeric);
    };
    const start = value('start', 'start', false) ?? value('startopen', 'start', true);
    const end = value('end', 'end', false) ?? value('endopen', 'end', true);
    const stamp = attr(e, 'timestamp');
    const list: RawSpan[] = [];
    if (start !== undefined || end !== undefined)
      list.push({
        ...(start === undefined ? {} : { start }),
        ...(end === undefined ? {} : { end }),
      });
    else if (stamp !== undefined) {
      const v = normalizeTime(stamp, numeric);
      list.push({ start: v, end: v });
    }
    const intervals = attr(e, 'intervals');
    if (intervals !== undefined) {
      const parsed = parseIntervals(intervals, numeric, notes);
      if (parsed === undefined) notes.unreadable++;
      else list.push(...parsed);
    }
    const stamps = attr(e, 'timestamps');
    if (stamps !== undefined) {
      const parsed = parseTimestamps(stamps, numeric);
      if (parsed === undefined) notes.unreadable++;
      else list.push(...parsed);
    }
    return list;
  };
  const spans = [...own(element)];
  // 【なぜ】1.2 以降の `spells`、1.1 の `slices` は、同じ形（start・end）の子の要素の一覧。
  for (const [block, item] of [
    ['spells', 'spell'],
    ['slices', 'slice'],
  ] as const) {
    const found = firstChild(element, block);
    if (found !== undefined)
      for (const child of childrenNamed(found, item)) spans.push(...own(child));
  }
  const present = spans.filter((s) => s.start !== undefined || s.end !== undefined);
  if (present.length === 0) return {};
  if (present.length > 1) notes.spells++;
  const merged = unionTimes(present, numeric);
  if (merged.start === undefined) {
    notes.openStart++;
    return {};
  }
  if (merged.end === undefined) notes.openEnd++;
  return merged;
}

/**
 * 属性の値（`attvalues`）を読む。時間で変わる値は最初の値だけを使い、数える。
 *
 * @param element - ノードかエッジの要素
 * @param declared - 属性の宣言
 * @param dynamic - 属性の識別子 → 時間で変わる値を持った要素の数（書き込む）
 * @returns 属性の識別子 → 値
 */
function readValues(
  element: Element,
  declared: Declared,
  dynamic: Map<string, number>,
): Map<string, string> {
  const values = new Map<string, string>();
  const block = firstChild(element, 'attvalues');
  const timed = new Set<string>();
  for (const v of block === undefined ? [] : childrenNamed(block, 'attvalue')) {
    // 【なぜ】GEXF 1.1 は `id`、1.2 以降は `for` で属性を指す。
    const key = attr(v, 'for') ?? attr(v, 'id');
    const value = attr(v, 'value');
    if (key === undefined || value === undefined) continue;
    const hasTime = [
      'start',
      'end',
      'startopen',
      'endopen',
      'timestamp',
      'timestamps',
      'intervals',
    ].some((name) => attr(v, name) !== undefined);
    if (hasTime || values.has(key)) timed.add(key);
    if (!values.has(key)) values.set(key, value);
  }
  for (const key of timed) dynamic.set(key, (dynamic.get(key) ?? 0) + 1);
  for (const [key, value] of declared.defaults) if (!values.has(key)) values.set(key, value);
  return values;
}

/**
 * GEXF の根の要素を、共通の中間の形にする。
 *
 * 計算量: 要素の数に比例。
 * @param root - `gexf` の要素
 * @returns 読み取ったグラフ
 * @throws Error - `graph` の要素が無いとき
 */
export function readGexf(root: Element): RawGraph {
  const graph = firstChild(root, 'graph');
  if (graph === undefined) throw ioError(Error, 'io.error.noGraphElement', { format: 'GEXF' });
  const skipped: GraphFileSkipped[] = [];
  const meta = firstChild(root, 'meta');
  const titleElement =
    meta === undefined ? undefined : (firstChild(meta, 'title') ?? firstChild(meta, 'description'));
  const title = titleElement?.textContent.trim() ?? '';
  // 【なぜ】GEXF の既定の向きは無向（仕様の `defaultedgetype` の既定値）。
  const defaultType = attr(graph, 'defaultedgetype') ?? 'undirected';
  // 【なぜ】仕様の `timeformat` の既定は `double`（1.2）。日付は `date` か `dateTime`。
  //   GEXF 1.1 は同じ意味の属性を `timetype`（`date`・`float`）と書く。
  const timeformat = (
    attr(graph, 'timeformat') ??
    attr(graph, 'timetype') ??
    'double'
  ).toLowerCase();
  const numeric = timeformat === 'double' || timeformat === 'integer' || timeformat === 'float';
  const nodeDecl = readAttributes(graph, 'node');
  const edgeDecl = readAttributes(graph, 'edge');
  const dynamic = new Map<string, number>();
  const notes = newTimeNotes();
  let visual = false;
  let nested = 0;
  const positions = new Map<string, GraphFilePosition>();

  const nodes: RawNode[] = [];
  const nodesBlock = firstChild(graph, 'nodes');
  const edgesBlock = firstChild(graph, 'edges');
  const nodeElements = nodesBlock === undefined ? [] : childrenNamed(nodesBlock, 'node');
  const edgeElements = edgesBlock === undefined ? [] : childrenNamed(edgesBlock, 'edge');
  // 値を読む前に、表の大きさを確かめる（既定値は全ノードに展開されるので、宣言の数で数える）。
  assertTableSize('node', nodeElements.length, nodeDecl.list.length + 4);
  assertTableSize('edge', edgeElements.length, edgeDecl.list.length + 8);
  const nodeIds = uniqueIds(
    nodeElements.map((n) => attr(n, 'id')),
    'n',
    false,
  ).ids;
  for (const [index, n] of nodeElements.entries()) {
    const id = nodeIds[index] ?? '';
    // 入れ子のノード（階層のグラフ）は読まない。子のノードの数と、親を指す `pid`・`parents` を数える。
    const inner = firstChild(n, 'nodes');
    if (inner !== undefined) nested += countDescendants(inner, 'node');
    if (attr(n, 'pid') !== undefined || firstChild(n, 'parents') !== undefined) nested++;
    const label = attr(n, 'label');
    const position = firstChild(n, 'position');
    if (position !== undefined) {
      const x = Number(attr(position, 'x'));
      const y = Number(attr(position, 'y'));
      // 【なぜ】GEXF（Gephi）は y 上向き。図は y 下向き（SVG）なので符号を反転する（書き出しの逆）。
      if (Number.isFinite(x) && Number.isFinite(y)) positions.set(id, { x, y: -y });
    }
    if (['color', 'size', 'shape'].some((name) => firstChild(n, name) !== undefined)) visual = true;
    nodes.push({
      id,
      ...(label === undefined ? {} : { label }),
      values: readValues(n, nodeDecl, dynamic),
      ...readTime(n, numeric, notes),
    });
  }

  const edges: RawEdge[] = [];
  let mutual = 0;
  let invalid = 0;
  for (const e of edgeElements) {
    const source = attr(e, 'source');
    const target = attr(e, 'target');
    if (source === undefined || target === undefined || source === '' || target === '') {
      invalid++;
      continue;
    }
    const type = attr(e, 'type') ?? defaultType;
    if (type === 'mutual') mutual++;
    const id = attr(e, 'id');
    const weight = attr(e, 'weight');
    const label = attr(e, 'label');
    if (['color', 'thickness', 'shape'].some((name) => firstChild(e, name) !== undefined))
      visual = true;
    edges.push({
      ...(id === undefined ? {} : { id }),
      source,
      target,
      // 【なぜ】`mutual`（相互）は「両向き」の意味。Relata には両向きの 1 本が無いので、無向として読む。
      directed: type === 'directed',
      ...(weight === undefined ? {} : { weight }),
      ...(label === undefined ? {} : { label }),
      values: readValues(e, edgeDecl, dynamic),
      ...readTime(e, numeric, notes),
    });
  }

  if (nested > 0) skipped.push({ kind: 'nested-graph', count: nested });
  const names = new Map([...nodeDecl.list, ...edgeDecl.list].map((a) => [a.key, a.name]));
  for (const [key, count] of dynamic)
    skipped.push({ kind: 'dynamic-value', name: names.get(key) ?? key, count });
  if (notes.spells > 0) skipped.push({ kind: 'spells', count: notes.spells });
  if (notes.openStart > 0) skipped.push({ kind: 'open-start', count: notes.openStart });
  if (notes.openEnd > 0) skipped.push({ kind: 'open-end', count: notes.openEnd });
  if (notes.openApprox > 0) skipped.push({ kind: 'open-approx', count: notes.openApprox });
  if (notes.unreadable > 0) skipped.push({ kind: 'time-unreadable', count: notes.unreadable });
  if (mutual > 0) skipped.push({ kind: 'mutual', count: mutual });
  if (invalid > 0) skipped.push({ kind: 'invalid-edge', count: invalid });
  if (visual) skipped.push({ kind: 'visual' });
  const hasTime = [...nodes, ...edges].some((x) => x.start !== undefined || x.end !== undefined);
  return {
    title,
    nodeAttrs: nodeDecl.list,
    edgeAttrs: edgeDecl.list,
    nodes,
    edges,
    positions,
    visualAttrKeys: new Set(),
    numericTime: numeric && hasTime,
    skipped,
  };
}
