/**
 * GraphML の読み取り（FR-IN-10、D-74）。仕様: GraphML Primer（graphml.graphdrawing.org）。
 *
 * 読むもの: 最初の `graph` のノード（`id`、`data`）とエッジ（端点、`id`、`directed`、`data`）、
 * 属性の宣言（`key` の `attr.name`、`attr.type`、`default`）。ノードのラベルは、名前が `label` の属性、
 * yFiles の `NodeLabel`、ID の順に探す。座標は、名前が `x`・`y` の属性（Gephi、Relata が書く。y 上向き）、
 * 無ければ yFiles の `Geometry`（y 下向き、左上の角）から取る。
 * 読まないもの（一覧で知らせる）: 2 つ目以降の `graph`、入れ子のグラフ、ハイパーエッジ、port、
 * グラフ全体の `data`、yFiles の見た目。
 */
import { declaredType } from './raw';
import type { RawAttr, RawEdge, RawGraph, RawNode } from './raw';
import type { GraphFilePosition, GraphFileSkipped } from './types';
import { attr, childrenNamed, countDescendants, firstChild } from './xml';

/** `key` の要素の中身。 */
interface Key {
  readonly id: string;
  readonly target: string;
  readonly name?: string;
  readonly type?: string;
  readonly defaultValue?: string;
  /** yFiles の見た目の key（`yfiles.type`） */
  readonly yfiles: boolean;
}

/** 位置と見た目に使う属性の名前（Gephi と Relata の書き出しが使う）。 */
const VISUAL_NAMES = new Set(['x', 'y', 'size', 'r', 'g', 'b']);

/**
 * 要素の `data` を読む。
 *
 * @param element - ノードかエッジの要素
 * @param keys - 読む key の識別子 → 宣言
 * @returns key の識別子 → 値（既定値を含む）
 */
function readData(element: Element, keys: ReadonlyMap<string, Key>): Map<string, string> {
  const values = new Map<string, string>();
  for (const d of childrenNamed(element, 'data')) {
    const key = attr(d, 'key');
    if (key === undefined || !keys.has(key) || values.has(key)) continue;
    values.set(key, d.textContent);
  }
  for (const [id, key] of keys)
    if (!values.has(id) && key.defaultValue !== undefined) values.set(id, key.defaultValue);
  return values;
}

/**
 * GraphML の根の要素を、共通の中間の形にする。
 *
 * 計算量: 要素の数に比例。
 * @param root - `graphml` の要素
 * @returns 読み取ったグラフ
 * @throws Error - `graph` の要素が無いとき
 */
export function readGraphml(root: Element): RawGraph {
  const graphs = childrenNamed(root, 'graph');
  const graph = graphs[0];
  if (graph === undefined) throw new Error('GraphML に graph の要素がありません。');
  const skipped: GraphFileSkipped[] = [];
  if (graphs.length > 1) skipped.push({ kind: 'extra-graph', count: graphs.length - 1 });

  const keys: Key[] = childrenNamed(root, 'key').flatMap((k): Key[] => {
    const id = attr(k, 'id');
    if (id === undefined) return [];
    const name = attr(k, 'attr.name');
    const type = attr(k, 'attr.type');
    const def = firstChild(k, 'default');
    return [
      {
        id,
        target: attr(k, 'for') ?? 'all',
        ...(name === undefined ? {} : { name }),
        ...(type === undefined ? {} : { type }),
        ...(def === undefined ? {} : { defaultValue: def.textContent }),
        yfiles: attr(k, 'yfiles.type') !== undefined,
      },
    ];
  });
  const usable = (target: 'node' | 'edge') =>
    new Map(
      keys
        .filter((k) => !k.yfiles && (k.target === target || k.target === 'all'))
        .map((k) => [k.id, k]),
    );
  const nodeKeys = usable('node');
  const edgeKeys = usable('edge');
  const yfilesNodeKeys = new Set(
    keys.filter((k) => k.yfiles && (k.target === 'node' || k.target === 'all')).map((k) => k.id),
  );
  let visual = keys.some((k) => k.yfiles);

  // ラベルの属性（名前が `label`）は、ラベルとして使い、属性の一覧からは除く。
  const nameIs = (k: Key, name: string) => k.name?.trim().toLowerCase() === name;
  const labelKey = [...nodeKeys.values()].find((k) => nameIs(k, 'label'));
  const xKey = [...nodeKeys.values()].find((k) => nameIs(k, 'x'));
  const yKey = [...nodeKeys.values()].find((k) => nameIs(k, 'y'));
  const toAttrs = (map: ReadonlyMap<string, Key>, exclude?: Key): RawAttr[] =>
    [...map.values()]
      .filter((k) => k !== exclude)
      .map((k) => {
        const type = declaredType(k.type);
        return { key: k.id, name: k.name ?? k.id, ...(type === undefined ? {} : { type }) };
      });

  // グラフ全体の data は、表の行にならないので読まない。
  for (const d of childrenNamed(graph, 'data')) {
    const key = keys.find((k) => k.id === attr(d, 'key'));
    skipped.push({ kind: 'graph-data', name: key?.name ?? attr(d, 'key') ?? '' });
  }

  // 【なぜ】GraphML の `edgedefault` は必須だが、無いファイルもある。仕様の例と多くの読み手に合わせ、有向とみなす。
  const defaultDirected = (attr(graph, 'edgedefault') ?? 'directed') !== 'undirected';
  let nested = 0;
  let ports = 0;
  const positions = new Map<string, GraphFilePosition>();
  const nodes: RawNode[] = [];
  for (const [index, n] of childrenNamed(graph, 'node').entries()) {
    const id = attr(n, 'id') ?? `n${String(index)}`;
    for (const inner of childrenNamed(n, 'graph')) nested += 1 + countDescendants(inner, 'graph');
    ports += childrenNamed(n, 'port').length;
    const values = readData(n, nodeKeys);
    // yFiles の見た目（ラベルと位置）。
    let yLabel: string | undefined;
    let yPosition: GraphFilePosition | undefined;
    for (const d of childrenNamed(n, 'data')) {
      if (!yfilesNodeKeys.has(attr(d, 'key') ?? '')) continue;
      const nodeLabel = d.getElementsByTagNameNS('*', 'NodeLabel')[0];
      if (nodeLabel !== undefined && yLabel === undefined) yLabel = nodeLabel.textContent.trim();
      const geometry = d.getElementsByTagNameNS('*', 'Geometry')[0];
      if (geometry !== undefined) {
        const [x, y, w, h] = ['x', 'y', 'width', 'height'].map((a) =>
          Number(attr(geometry, a) ?? '0'),
        );
        // 【なぜ】yFiles の x、y は左上の角で、y は下向き。中心にして、そのまま使う。
        if ([x, y, w, h].every((v) => v !== undefined && Number.isFinite(v)))
          yPosition = { x: (x ?? 0) + (w ?? 0) / 2, y: (y ?? 0) + (h ?? 0) / 2 };
      }
    }
    const xValue = xKey === undefined ? undefined : values.get(xKey.id);
    const yValue = yKey === undefined ? undefined : values.get(yKey.id);
    if (
      xValue !== undefined &&
      yValue !== undefined &&
      xValue.trim() !== '' &&
      yValue.trim() !== ''
    ) {
      const x = Number(xValue);
      const y = Number(yValue);
      // 【なぜ】属性の `y` は Gephi の向き（上向き）で書かれる（Relata の書き出しも同じ）。符号を反転する。
      if (Number.isFinite(x) && Number.isFinite(y)) positions.set(id, { x, y: -y });
    } else if (yPosition !== undefined) positions.set(id, yPosition);
    const fromKey = labelKey === undefined ? undefined : values.get(labelKey.id);
    const label = fromKey ?? yLabel;
    if (labelKey !== undefined) values.delete(labelKey.id);
    nodes.push({ id, ...(label === undefined ? {} : { label }), values });
  }

  const edges: RawEdge[] = [];
  let invalid = 0;
  for (const e of childrenNamed(graph, 'edge')) {
    for (const inner of childrenNamed(e, 'graph')) nested += 1 + countDescendants(inner, 'graph');
    if (attr(e, 'sourceport') !== undefined || attr(e, 'targetport') !== undefined) ports++;
    const source = attr(e, 'source');
    const target = attr(e, 'target');
    if (source === undefined || target === undefined || source === '' || target === '') {
      invalid++;
      continue;
    }
    const directed = attr(e, 'directed');
    const id = attr(e, 'id');
    edges.push({
      ...(id === undefined ? {} : { id }),
      source,
      target,
      directed: directed === undefined ? defaultDirected : directed === 'true',
      values: readData(e, edgeKeys),
    });
  }
  const hyperedges = childrenNamed(graph, 'hyperedge').length;

  if (nested > 0) skipped.push({ kind: 'nested-graph', count: nested });
  if (hyperedges > 0) skipped.push({ kind: 'hyperedge', count: hyperedges });
  if (ports > 0) skipped.push({ kind: 'port', count: ports });
  if (invalid > 0) skipped.push({ kind: 'invalid-edge', count: invalid });
  // 位置を属性から取ったときは、位置・大きさ・色の属性（x、y、size、r、g、b）を見た目として扱う。
  const visualAttrKeys = new Set<string>();
  if (positions.size > 0 && xKey !== undefined && yKey !== undefined)
    for (const k of nodeKeys.values())
      if (k.name !== undefined && VISUAL_NAMES.has(k.name.trim().toLowerCase()))
        visualAttrKeys.add(k.id);
  if (visualAttrKeys.size > 0) visual = true;
  if (visual) skipped.push({ kind: 'visual' });
  return {
    title: '',
    nodeAttrs: toAttrs(nodeKeys, labelKey),
    edgeAttrs: toAttrs(edgeKeys),
    nodes,
    edges,
    positions,
    visualAttrKeys,
    numericTime: false,
    skipped,
  };
}
