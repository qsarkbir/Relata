/**
 * GEXF の読み取り（FR-IN-10、D-74）。仕様: gexf.net（1.1、1.2、1.3）。
 *
 * 読むもの: ノード（`id`、`label`、属性の値、期間、`viz:position`）、エッジ（端点、向き、`weight`、`label`、
 * 属性の値、期間）、属性の宣言（`title`、`type`、`default`）。
 * 読まないもの（一覧で知らせる）: 入れ子のノード（`pid`、`parents`、ノードの中の `nodes`）、時間で変わる
 * 属性の値（`attvalue` の期間。最初の値だけを読む）、見た目（`viz:color`、`viz:size`、`viz:shape`、`viz:thickness`）。
 * 複数の期間（`spells`）は、最も広い 1 つの期間にまとめる。
 */
import { declaredType } from './raw';
import type { RawAttr, RawEdge, RawGraph, RawNode, RawTime } from './raw';
import { normalizeTime, unionTimes } from './time';
import type { GraphFilePosition, GraphFileSkipped } from './types';
import { attr, childrenNamed, countDescendants, firstChild } from './xml';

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
 * 要素の期間を読む（`start`・`end`、`startopen`・`endopen`、`timestamp`、`spells`）。
 *
 * @param element - ノードかエッジの要素
 * @param numeric - 数値の時刻か
 * @param onSpells - 2 つ以上の期間をまとめたときに呼ぶ
 * @returns 期間
 */
function readTime(element: Element, numeric: boolean, onSpells: () => void): RawTime {
  const own = (e: Element): RawTime => {
    const stamp = attr(e, 'timestamp');
    const start = attr(e, 'start') ?? attr(e, 'startopen') ?? stamp;
    const end = attr(e, 'end') ?? attr(e, 'endopen') ?? stamp;
    return {
      ...(start === undefined ? {} : { start: normalizeTime(start, numeric) }),
      ...(end === undefined ? {} : { end: normalizeTime(end, numeric) }),
    };
  };
  const direct = own(element);
  if (direct.start !== undefined || direct.end !== undefined) return direct;
  const spellsBlock = firstChild(element, 'spells');
  const spells = spellsBlock === undefined ? [] : childrenNamed(spellsBlock, 'spell').map(own);
  if (spells.length > 1) onSpells();
  return unionTimes(spells, numeric);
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
    const hasTime =
      attr(v, 'start') !== undefined ||
      attr(v, 'end') !== undefined ||
      attr(v, 'timestamp') !== undefined ||
      attr(v, 'startopen') !== undefined ||
      attr(v, 'endopen') !== undefined;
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
  if (graph === undefined) throw new Error('GEXF に graph の要素がありません。');
  const skipped: GraphFileSkipped[] = [];
  const meta = firstChild(root, 'meta');
  const titleElement =
    meta === undefined ? undefined : (firstChild(meta, 'title') ?? firstChild(meta, 'description'));
  const title = titleElement?.textContent.trim() ?? '';
  // 【なぜ】GEXF の既定の向きは無向（仕様の `defaultedgetype` の既定値）。
  const defaultType = attr(graph, 'defaultedgetype') ?? 'undirected';
  // 【なぜ】仕様の `timeformat` の既定は `double`（1.2）。日付は `date` か `dateTime`。
  const timeformat = (attr(graph, 'timeformat') ?? 'double').toLowerCase();
  const numeric = timeformat === 'double' || timeformat === 'integer' || timeformat === 'float';
  const nodeDecl = readAttributes(graph, 'node');
  const edgeDecl = readAttributes(graph, 'edge');
  const dynamic = new Map<string, number>();
  let spellCount = 0;
  const onSpells = () => {
    spellCount++;
  };
  let visual = false;
  let nested = 0;
  const positions = new Map<string, GraphFilePosition>();

  const nodes: RawNode[] = [];
  const nodesBlock = firstChild(graph, 'nodes');
  for (const [index, n] of (nodesBlock === undefined
    ? []
    : childrenNamed(nodesBlock, 'node')
  ).entries()) {
    const id = attr(n, 'id') ?? `n${String(index)}`;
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
      ...readTime(n, numeric, onSpells),
    });
  }

  const edges: RawEdge[] = [];
  let mutual = 0;
  let invalid = 0;
  const edgesBlock = firstChild(graph, 'edges');
  for (const e of edgesBlock === undefined ? [] : childrenNamed(edgesBlock, 'edge')) {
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
      ...readTime(e, numeric, onSpells),
    });
  }

  if (nested > 0) skipped.push({ kind: 'nested-graph', count: nested });
  const names = new Map([...nodeDecl.list, ...edgeDecl.list].map((a) => [a.key, a.name]));
  for (const [key, count] of dynamic)
    skipped.push({ kind: 'dynamic-value', name: names.get(key) ?? key, count });
  if (spellCount > 0) skipped.push({ kind: 'spells', count: spellCount });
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
