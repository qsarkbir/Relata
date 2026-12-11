// @vitest-environment jsdom
// 【なぜ】GEXF・GraphML の解析にブラウザの DOMParser を使うので、このファイルだけ jsdom の環境で動かす（R-53）。
import { describe, expect, it } from 'vitest';
import { applyFilters, DEFAULT_FILTER_STATE } from '../../core/filter';
import { buildGraph } from '../../core/graph';
import type { Dataset, GraphEdge, GraphNode, TimeValue } from '../../core/model';
import { exportGexf, exportGraphml } from '../../io/export';
import { convertGraphFile } from '../../io/graphfile';
import { importTables } from '../../io/table';
import type { TextTable } from '../../io/table';
import { draftFromHints, previewImport } from './model';
import { positionsForDataset } from './positions';

/**
 * 文字列の表を作る。
 * @param headers - 見出し
 * @param rows - 行
 * @returns 表
 */
const table = (headers: string[], rows: string[][]): TextTable => ({ headers, rows, warnings: [] });

/**
 * ヒジュラ暦の年代を持つ、元のデータセットを作る（印の無い「1050」はヒジュラ暦の列として読む）。
 *
 * 【歴史の事情】印の無い年は、列の暦（ここではヒジュラ暦）で読まないと別の年になる。書き出しの
 * ISO の日付は西暦なので、元の表記と暦が戻らなければ「1050 年」という表記が失われる。
 * @returns データセット
 */
function source(): Dataset {
  const result = importTables(
    table(
      ['id', 'label', 'type', 'from', 'to'],
      [
        ['a', 'ابن خلدون', 'person', '732', '808'],
        ['b', 'Ibn Battuta', 'person', 'c. 703', '770?'],
        ['c', 'Fez', 'place', '', ''],
      ],
    ),
    table(
      ['source', 'target', 'date', 'relation'],
      [
        ['a', 'b', '15 Ramaḍān 750', 'met'],
        ['b', 'c', '725–726', 'visited'],
        ['a', 'c', '', 'visited'],
      ],
    ),
    {
      fields: { id: 0, label: 1, type: 2, start: 3, end: 4 },
      attributes: [],
      fieldOptions: {
        start: { type: 'date', calendar: 'hijri' },
        end: { type: 'date', calendar: 'hijri' },
      },
    },
    {
      fields: { source: 0, target: 1, date: 2, relation: 3 },
      attributes: [],
      fieldOptions: { date: { type: 'date', calendar: 'hijri' } },
    },
    'directed',
    'Maghrib',
  );
  if (result.dataset === null) throw new Error(JSON.stringify(result.warnings));
  return result.dataset;
}

/**
 * 時期を比べやすい形にする（幅、元の表記、確からしさ）。
 * @param t - 時期
 * @returns 比べる値
 */
function timeOf(t: TimeValue | undefined): unknown {
  if (t?.kind !== 'span') return t;
  const date = (d: typeof t.start) => ({
    earliest: d.earliest,
    latest: d.latest,
    label: d.label,
    certainty: d.certainty,
  });
  return {
    start: date(t.start),
    end: t.end === undefined || !('earliest' in t.end) ? t.end : date(t.end),
  };
}

/**
 * 書き出したファイルを読み込みのウィザードと同じ手順で読み直す。
 * @param text - 書き出した GEXF・GraphML
 * @param name - ファイル名
 * @returns 読み直したデータセット
 */
function reimport(text: string, name: string): Dataset {
  const result = convertGraphFile(text, name);
  const preview = previewImport(
    'pair',
    draftFromHints(result.nodes, 'node'),
    draftFromHints(result.edges, 'edge'),
    'person',
    'person',
    result.graphMode,
    [],
    result.title,
  );
  if (preview.dataset === null) throw new Error(JSON.stringify(preview.warnings));
  return preview.dataset;
}

describe('自分で書き出した GraphML・GEXF の読み直し（往復。FR-IN-10、R-52）', () => {
  const original = source();
  const graph = buildGraph(original, applyFilters(original, DEFAULT_FILTER_STATE));
  const byLabel = <T extends GraphNode>(list: readonly T[]) =>
    new Map(list.map((n) => [n.label, n]));
  const edgeKey = (d: Dataset, e: GraphEdge) => {
    const label = (id: string) => d.nodes.find((n) => n.id === id)?.label;
    return `${label(e.source) ?? ''}→${label(e.target) ?? ''}`;
  };

  for (const [format, text] of [
    ['GraphML', exportGraphml(original, graph)],
    ['GEXF', exportGexf(original, graph)],
  ] as const) {
    it(`FR-IN-10 / R-52: ${format} の元の表記（time_label）から、幅・表記・確からしさ・暦の日付を戻す`, () => {
      const back = reimport(text, `maghrib.${format.toLowerCase()}`);
      const before = byLabel(original.nodes);
      expect(back.nodes).toHaveLength(original.nodes.length);
      for (const node of back.nodes) {
        const was = before.get(node.label);
        expect(timeOf(node.time), node.label).toEqual(timeOf(was?.time));
        // 型は型の名前（type_label）から戻る。
        expect(back.nodeTypes.find((t) => t.id === node.type)?.label).toBe(
          original.nodeTypes.find((t) => t.id === was?.type)?.label,
        );
      }
      const edges = new Map(original.edges.map((e) => [edgeKey(original, e), e]));
      expect(back.edges).toHaveLength(original.edges.length);
      for (const edge of back.edges) {
        const was = edges.get(edgeKey(back, edge));
        expect(timeOf(edge.time), edgeKey(back, edge)).toEqual(timeOf(was?.time));
        expect(edge.relation).toBe(was?.relation);
        expect(edge.directed).toBe(true);
      }
      expect(back.meta.title).toBe(format === 'GEXF' ? 'Maghrib' : '');
    });
  }

  it('FR-IN-10 / R-52: 書き出しで表記が失われている（まとめたエッジ）ときは、ISO の日付（西暦の日）で読む', () => {
    // 同じ 2 点の間の 2 本のエッジは、書き出しで 1 本にまとめられ、表記が「;」でつながる。
    const twice = importTables(
      table(
        ['id', 'label'],
        [
          ['a', 'A'],
          ['b', 'B'],
        ],
      ),
      table(
        ['source', 'target', 'date'],
        [
          ['a', 'b', '1650'],
          ['a', 'b', '1652'],
        ],
      ),
      { fields: { id: 0, label: 1 }, attributes: [] },
      { fields: { source: 0, target: 1, date: 2 }, attributes: [] },
    ).dataset;
    if (twice === null) throw new Error('読み込めない');
    const text = exportGraphml(twice, buildGraph(twice, applyFilters(twice, DEFAULT_FILTER_STATE)));
    const result = convertGraphFile(text, 'twice.graphml');
    expect(result.skipped).toContainEqual({ kind: 'time-label', table: 'edge' });
    const back = reimport(text, 'twice.graphml');
    const span = back.edges[0]?.time;
    if (span?.kind !== 'span') throw new Error('期間が無い');
    expect(span.start.label).toBe('1650-01-01');
  });
});

describe('ファイルの座標（R-52）', () => {
  it('FR-IN-10 / R-52: 読み込んだノードに、ファイルの ID で座標を当てる（型ごとの名前空間の ID でも当たる）', () => {
    const text = `<gexf xmlns:viz="http://gexf.net/1.3/viz"><graph>
      <attributes class="node"><attribute id="t" title="type" type="string"/></attributes>
      <nodes>
        <node id="1" label="A"><attvalues><attvalue for="t" value="person"/></attvalues><viz:position x="1" y="2"/></node>
        <node id="2" label="B"><attvalues><attvalue for="t" value="place"/></attvalues></node>
      </nodes><edges><edge source="1" target="2"/></edges></graph></gexf>`;
    const dataset = reimport(text, 'p.gexf');
    const positions = positionsForDataset(dataset, convertGraphFile(text, 'p.gexf').positions);
    const a = dataset.nodes.find((n) => n.label === 'A');
    expect(positions).toEqual([{ id: a?.id, x: 1, y: -2, fixed: false }]);
  });
});

describe('レビューの確認事項（C-02、C-03）', () => {
  it('C-02: 紀元前の日付も、往復で元の表記と同じ幅に戻る（天文学的な年と 1 年ずれない）', () => {
    const d = importTables(
      table(
        ['id', 'label', 'from'],
        [
          ['a', 'Caesar', '44 BC'],
          ['b', 'Brutus', ''],
        ],
      ),
      table(['source', 'target'], [['a', 'b']]),
      { fields: { id: 0, label: 1, start: 2 }, attributes: [] },
      { fields: { source: 0, target: 1 }, attributes: [] },
    ).dataset;
    if (d === null) throw new Error('読み込めない');
    const text = exportGexf(d, buildGraph(d, applyFilters(d, DEFAULT_FILTER_STATE)));
    const back = reimport(text, 'bc.gexf');
    const was = d.nodes.find((n) => n.label === 'Caesar')?.time;
    const now = back.nodes.find((n) => n.label === 'Caesar')?.time;
    expect(timeOf(now)).toEqual(timeOf(was));
    // 表記が戻らないとき（time_label を消したとき）も、ISO の -0043 を紀元前 44 年として読む。
    const bare = reimport(text.replace(/<attvalue for="[^"]+" value="44 BC"\/>/u, ''), 'bc.gexf');
    const span = bare.nodes.find((n) => n.label === 'Caesar')?.time;
    if (span?.kind !== 'span' || was?.kind !== 'span') throw new Error('期間が無い');
    expect([
      span.start.earliest,
      span.end && 'latest' in span.end ? span.end.latest : undefined,
    ]).toEqual([was.start.earliest, was.start.latest]);
  });

  it('C-03: 小数の時刻を属性にした列は、日付ではなく数としてデータセットに入る', () => {
    const back = reimport(
      '<gexf><graph timeformat="double"><nodes><node id="a" label="A" start="1.5" end="2.25"/><node id="b" label="B"/></nodes><edges><edge source="a" target="b"/></edges></graph></gexf>',
      'f.gexf',
    );
    const a = back.nodes.find((n) => n.label === 'A');
    expect(a?.time).toBeUndefined();
    expect(a?.attrs.start).toEqual({ kind: 'value', value: 1.5 });
    expect(a?.attrs.end).toEqual({ kind: 'value', value: 2.25 });
  });
});
