// @vitest-environment jsdom
// 【なぜ】XML の解析にブラウザの DOMParser を使う。Node には無いので、このファイルだけ jsdom の環境で動かす（R-53）。
import { describe, expect, it } from 'vitest';
import {
  GRAPH_FILE_MAX_CELLS,
  convertGraphFile,
  decodeGraphFileBytes,
  isXmlGraphFile,
  restoreTimeLabels,
} from '.';
import type { GraphFileImport, GraphFileTable } from '.';

/**
 * 表を「見出し → 用途」の組の一覧にする（確かめやすくするため）。
 * @param t - 表
 * @returns 見出しと用途の組
 */
const roles = (t: GraphFileTable) => t.table.headers.map((h, i) => [h, t.hints[i]?.role]);
/**
 * 列の値を見出しで取り出す。
 * @param t - 表
 * @param header - 見出し
 * @returns 行ごとの値
 */
const column = (t: GraphFileTable, header: string) => {
  const index = t.table.headers.indexOf(header);
  if (index < 0) throw new Error('列がありません: ' + header);
  return t.table.rows.map((row) => row[index]);
};
const kinds = (r: GraphFileImport) => r.skipped.map((s) => s.kind);

const GEXF = `<?xml version="1.0" encoding="UTF-8"?>
<gexf xmlns="http://gexf.net/1.3" xmlns:viz="http://gexf.net/1.3/viz" version="1.3">
  <meta><creator>Gephi</creator><description>書簡の網</description></meta>
  <graph defaultedgetype="directed" mode="dynamic" timeformat="date">
    <attributes class="node" mode="static">
      <attribute id="0" title="type" type="string"/>
      <attribute id="1" title="born" type="integer"/>
      <attribute id="2" title="city" type="string"><default>Fez</default></attribute>
    </attributes>
    <attributes class="edge" mode="dynamic">
      <attribute id="e0" title="note" type="string"/>
    </attributes>
    <nodes>
      <node id="a" label="ابن خلدون" start="1332-05-27" end="1406-03-17T00:00:00">
        <attvalues><attvalue for="0" value="person"/><attvalue for="1" value="1332"/></attvalues>
        <viz:position x="10" y="20" z="0"/><viz:color r="1" g="2" b="3"/>
      </node>
      <node id="b" label="Tunis">
        <attvalues><attvalue for="0" value="place"/><attvalue for="2" value="Tunis"/></attvalues>
        <spells><spell start="1300-01-01" end="1310-01-01"/><spell start="1320-01-01" end="1330-12-31"/></spells>
        <viz:position x="-5" y="-6"/>
        <nodes><node id="b1" label="inner"/></nodes>
      </node>
    </nodes>
    <edges>
      <edge id="e1" source="a" target="b" weight="2.5" label="visited">
        <attvalues>
          <attvalue for="e0" value="first" start="1350-01-01" end="1360-01-01"/>
          <attvalue for="e0" value="second" start="1360-01-01"/>
        </attvalues>
      </edge>
      <edge id="e2" source="b" target="a" type="mutual"/>
      <edge id="e3" source="a"/>
    </edges>
  </graph>
</gexf>`;

describe('GEXF の読み込み（FR-IN-10）', () => {
  const result = convertGraphFile(GEXF, 'letters.gexf');

  it('FR-IN-10: ノードとエッジを 2 つの表にし、列の用途を前もって埋める', () => {
    expect(result.format).toBe('gexf');
    expect(result.title).toBe('書簡の網');
    expect(roles(result.nodes)).toEqual([
      ['id', 'id'],
      ['label', 'label'],
      ['type', 'type'],
      ['born', 'attr'],
      ['city', 'attr'],
      ['start', 'start'],
      ['end', 'end'],
    ]);
    // 宣言の型（integer）は属性の列に伝える。
    expect(result.nodes.hints[3]?.type).toBe('number');
    expect(column(result.nodes, 'label')).toEqual(['ابن خلدون', 'Tunis']);
    // 既定値（default）は、値の無いノードに入る。
    expect(column(result.nodes, 'city')).toEqual(['Fez', 'Tunis']);
    expect(roles(result.edges)).toEqual([
      ['id', 'id'],
      ['source', 'source'],
      ['target', 'target'],
      ['directed', 'directed'],
      ['weight', 'weight'],
      ['relation', 'relation'],
      ['note', 'attr'],
    ]);
    expect(column(result.edges, 'weight')).toEqual(['2.5', '']);
    // mutual は無向として読む。有向と無向が混在するので、向きの列を足す。
    expect(result.graphMode).toBe('mixed');
    expect(column(result.edges, 'directed')).toEqual(['true', 'false']);
  });

  it('FR-IN-10 / R-52: 期間（dateTime の時刻を落とす、spells は最も広い 1 つの期間に）', () => {
    expect(column(result.nodes, 'start')).toEqual(['1332-05-27', '1300-01-01']);
    expect(column(result.nodes, 'end')).toEqual(['1406-03-17', '1330-12-31']);
  });

  it('FR-IN-10 / R-52: viz:position を座標として読む（y は図の向きに反転）', () => {
    expect(result.positions.get('a')).toEqual({ x: 10, y: -20 });
    expect(result.positions.get('b')).toEqual({ x: -5, y: 6 });
  });

  it('FR-IN-10 / R-52: 入れ子、時間で変わる属性の値、spells、mutual、端点の無いエッジ、見た目を一覧に出す', () => {
    expect(result.skipped).toEqual(
      expect.arrayContaining([
        { kind: 'nested-graph', count: 1 },
        { kind: 'dynamic-value', name: 'note', count: 1 },
        { kind: 'spells', count: 1 },
        { kind: 'mutual', count: 1 },
        { kind: 'invalid-edge', count: 1 },
        { kind: 'visual' },
      ]),
    );
    // 時間で変わる値は最初の値だけを読む。
    expect(column(result.edges, 'note')).toEqual(['first', '']);
  });

  it('FR-IN-10: 数値の時刻は、整数なら年として、小数なら属性として読む', () => {
    const numeric = (a: string, b: string) =>
      convertGraphFile(
        `<gexf><graph timeformat="double"><nodes><node id="x" start="${a}" end="${b}"/></nodes><edges/></graph></gexf>`,
        'n.gexf',
      );
    const years = numeric('1650.0', '1660');
    expect(roles(years.nodes).slice(2)).toEqual([
      ['start', 'start'],
      ['end', 'end'],
    ]);
    expect(column(years.nodes, 'start')).toEqual(['1650']);
    expect(years.skipped).toContainEqual({ kind: 'numeric-time', asYear: true });
    const fractions = numeric('1.5', '2.25');
    expect(roles(fractions.nodes).slice(2)).toEqual([
      ['start', 'attr'],
      ['end', 'attr'],
    ]);
    expect(fractions.skipped).toContainEqual({ kind: 'numeric-time', asYear: false });
  });

  it('FR-IN-10: 既定の向きは無向（GEXF の仕様）。エッジの ID が欠けていれば ID の列を作らない', () => {
    const r = convertGraphFile(
      '<gexf><graph><nodes><node id="1"/><node id="2"/></nodes><edges><edge source="1" target="2"/></edges></graph></gexf>',
      'u.gexf',
    );
    expect(r.graphMode).toBe('undirected');
    expect(roles(r.edges)).toEqual([
      ['source', 'source'],
      ['target', 'target'],
    ]);
    // ラベルの無いノードは ID をラベルにする。
    expect(column(r.nodes, 'label')).toEqual(['1', '2']);
  });
});

const GRAPHML = `<?xml version="1.0" encoding="UTF-8"?>
<graphml xmlns="http://graphml.graphdrawing.org/xmlns" xmlns:y="http://www.yworks.com/xml/graphml">
  <key id="d0" for="node" attr.name="Label" attr.type="string"/>
  <key id="d1" for="node" attr.name="kind" attr.type="string"><default>person</default></key>
  <key id="d2" for="node" attr.name="latitude" attr.type="double"/>
  <key id="d3" for="node" attr.name="longitude" attr.type="double"/>
  <key id="d4" for="edge" attr.name="weight" attr.type="double"/>
  <key id="d5" for="edge" attr.name="relation" attr.type="string"/>
  <key id="d6" for="all" attr.name="note" attr.type="string"/>
  <key id="d7" for="graph" attr.name="source" attr.type="string"/>
  <key id="y1" for="node" yfiles.type="nodegraphics"/>
  <graph id="G" edgedefault="undirected">
    <data key="d7">archive</data>
    <node id="n0"><data key="d0">Ibn Battuta</data><data key="d2">35.7</data><data key="d3">-5.8</data></node>
    <node id="n1"><data key="d1">place</data>
      <data key="y1"><y:ShapeNode><y:Geometry x="10" y="20" width="30" height="40"/><y:NodeLabel>Cairo</y:NodeLabel></y:ShapeNode></data>
      <port name="p"/>
    </node>
    <node id="n2"><graph id="inner" edgedefault="directed"><node id="x"/></graph></node>
    <edge source="n0" target="n1" directed="true"><data key="d4">3</data><data key="d5">travel</data><data key="d6">e</data></edge>
    <edge source="n1" target="n2"/>
    <hyperedge><endpoint node="n0"/><endpoint node="n1"/><endpoint node="n2"/></hyperedge>
  </graph>
  <graph id="G2" edgedefault="directed"/>
</graphml>`;

describe('GraphML の読み込み（FR-IN-10）', () => {
  const result = convertGraphFile(GRAPHML, 'travel.graphml');

  it('FR-IN-10: key の名前から列の用途を埋め、既定値とラベル（属性、yFiles、ID）を読む', () => {
    expect(result.format).toBe('graphml');
    expect(roles(result.nodes)).toEqual([
      ['id', 'id'],
      ['label', 'label'],
      ['kind', 'type'],
      ['latitude', 'lat'],
      ['longitude', 'lon'],
      ['note', 'attr'],
    ]);
    expect(column(result.nodes, 'label')).toEqual(['Ibn Battuta', 'Cairo', 'n2']);
    expect(column(result.nodes, 'kind')).toEqual(['person', 'place', 'person']);
    expect(roles(result.edges)).toEqual([
      ['source', 'source'],
      ['target', 'target'],
      ['directed', 'directed'],
      ['weight', 'weight'],
      ['relation', 'relation'],
      ['note', 'attr'],
    ]);
    expect(result.graphMode).toBe('mixed');
    expect(column(result.edges, 'directed')).toEqual(['true', 'false']);
  });

  it('FR-IN-10 / R-52: yFiles の Geometry の中心を座標にする', () => {
    expect(result.positions.get('n1')).toEqual({ x: 25, y: 40 });
    expect(result.positions.has('n0')).toBe(false);
  });

  it('FR-IN-10 / R-52: 2 つ目のグラフ、入れ子、ハイパーエッジ、port、グラフの属性、見た目を一覧に出す', () => {
    expect(kinds(result)).toEqual(
      expect.arrayContaining([
        'extra-graph',
        'nested-graph',
        'hyperedge',
        'port',
        'graph-data',
        'visual',
      ]),
    );
    expect(result.skipped).toContainEqual({ kind: 'graph-data', name: 'source' });
    expect(result.skipped).toContainEqual({ kind: 'hyperedge', count: 1 });
  });

  it('FR-IN-10: 属性の x・y を座標にし（y は反転）、位置と見た目の属性は「使わない」にする', () => {
    const r = convertGraphFile(
      `<graphml><key id="a" for="node" attr.name="x"/><key id="b" for="node" attr.name="y"/>
       <key id="c" for="node" attr.name="size"/><key id="d" for="node" attr.name="group"/>
       <graph edgedefault="directed"><node id="1"><data key="a">1.5</data><data key="b">2</data><data key="c">4</data><data key="d">g</data></node></graph></graphml>`,
      'xy.graphml',
    );
    expect(r.positions.get('1')).toEqual({ x: 1.5, y: -2 });
    // 位置に使った x・y だけを「使わない」にし、名前を知らせる。size は研究の変数かもしれないので属性に残す（M-03）。
    expect(roles(r.nodes)).toEqual([
      ['id', 'id'],
      ['label', 'label'],
      ['x', 'ignore'],
      ['y', 'ignore'],
      ['size', 'attr'],
      ['group', 'attr'],
    ]);
    expect(r.skipped).toContainEqual({ kind: 'position-attrs', names: ['x', 'y'] });
    expect(r.graphMode).toBe('directed');
  });
});

describe('XML の解析と形式の判定（FR-IN-10、R-53）', () => {
  it('FR-IN-10: 拡張子か先頭の < で XML とみなし、GEXF・GraphML は解析した根の要素で見分ける', () => {
    expect(isXmlGraphFile('a.graphml', '')).toBe(true);
    expect(isXmlGraphFile('a.json', '\uFEFF  <?xml version="1.0"?>')).toBe(true);
    expect(isXmlGraphFile('a.json', '{"files": []}')).toBe(false);
    // コメントの中の要素名や、4 KB を超える前置きに惑わされない（レビュー M-02）。
    const graphml = `<?xml version="1.0"?>\n<!-- Generated from <network> data -->\n<!-- ${'x'.repeat(5000)} -->\n<graphml><graph><node id="a"/></graph></graphml>`;
    expect(convertGraphFile(graphml, 'g.xml').format).toBe('graphml');
  });

  it('R-53: 実体の宣言を含む XML は読まない（XML の外部実体の攻撃を避ける）', () => {
    expect(() =>
      convertGraphFile(
        '<?xml version="1.0"?><!DOCTYPE g [<!ENTITY x SYSTEM "file:///etc/passwd">]><gexf><graph/></gexf>',
        'x.gexf',
      ),
    ).toThrow(/実体の宣言/u);
  });

  it('FR-IN-10: 壊れた XML、GEXF でも GraphML でもない XML、graph の無いファイルは理由つきで断る', () => {
    expect(() => convertGraphFile('<gexf><graph>', 'a.gexf')).toThrow(/XML として読めません/u);
    expect(() => convertGraphFile('<svg/>', 'a.xml')).toThrow(/GEXF でも GraphML でもない/u);
    expect(() => convertGraphFile('<graphml/>', 'a.graphml')).toThrow(/graph の要素/u);
  });
});

describe('元の表記からの日付の復元（R-52）', () => {
  it('R-52: 暦を順に試し、ISO の日付とすべての行で一致した暦で戻す', () => {
    // ヒジュラ暦 1050 年 ＝ 1640-04-23〜1641-04-11（西暦）。印の無い「1050」はヒジュラ暦の列のときだけ一致する。
    const restored = restoreTimeLabels(['1050', ''], ['1640-04-23', ''], ['1641-04-11', '']);
    expect(restored).toEqual({ calendar: 'hijri', starts: ['1050', ''], ends: ['', ''] });
  });

  it('R-52: 始点と終点の表記（ – でつなぐ）を分ける', () => {
    const restored = restoreTimeLabels(['1650 – 1660?'], ['1650-01-01'], ['1660-12-31']);
    expect(restored).toEqual({ calendar: 'gregorian', starts: ['1650'], ends: ['1660?'] });
  });

  it('R-52: 一致しない行、まとめたエッジの表記、表記と日付の有無の食い違いがあれば戻さない', () => {
    expect(restoreTimeLabels(['1650'], ['1651-01-01'], ['1651-12-31'])).toBeUndefined();
    expect(restoreTimeLabels(['1650; 1651'], ['1650-01-01'], ['1651-12-31'])).toBeUndefined();
    expect(restoreTimeLabels([''], ['1650-01-01'], ['1650-12-31'])).toBeUndefined();
    expect(restoreTimeLabels([], [], [])).toBeUndefined();
  });
});

describe('レビューの指摘への対応（FR-IN-10）', () => {
  const gexf = (nodes: string, graphAttrs = 'timeformat="date"', edges = '') =>
    convertGraphFile(
      `<gexf><graph ${graphAttrs}><nodes>${nodes}</nodes><edges>${edges}</edges></graph></gexf>`,
      't.gexf',
    );

  it('H-01: 表に直したときのセルの数が上限を超えるなら、配列を作る前に断る', () => {
    // 1 ノード × 宣言の多い属性（既定値つき）。ファイルは小さいが、行 × 列は上限を超える。
    const rows = 2000;
    const columns = Math.ceil(GRAPH_FILE_MAX_CELLS / rows) + 1;
    const keys = Array.from(
      { length: columns },
      (_, i) =>
        `<key id="k${String(i)}" for="node" attr.name="a${String(i)}"><default>v</default></key>`,
    ).join('');
    const nodes = Array.from({ length: rows }, (_, i) => `<node id="${String(i)}"/>`).join('');
    expect(() =>
      convertGraphFile(`<graphml>${keys}<graph>${nodes}</graph></graphml>`, 'big.graphml'),
    ).toThrow(/ノードの表が大きすぎます/u);
  });

  it('H-02: 端の無い期間をまとめても、元の期間より狭くしない（始まりが無ければ読まずに知らせる）', () => {
    const r = gexf(`
      <node id="a"><spells><spell end="1300-12-31"/><spell start="1350-01-01" end="1400-12-31"/></spells></node>
      <node id="b"><spells><spell start="1300-01-01" end="1310-12-31"/><spell start="1350-01-01"/></spells></node>
      <node id="c" start="1300-01-01" end="1310-12-31"/>`);
    expect(column(r.nodes, 'start')).toEqual(['', '1300-01-01', '1300-01-01']);
    expect(column(r.nodes, 'end')).toEqual(['', '', '1310-12-31']);
    expect(r.skipped).toContainEqual({ kind: 'open-start', count: 1 });
    expect(r.skipped).toContainEqual({ kind: 'open-end', count: 1 });
  });

  it('H-03: GEXF 1.1 の slices・timetype、1.3 の timestamps・intervals を期間として読む', () => {
    const r = gexf(
      `<node id="a"><slices><slice start="1600" end="1610"/><slice start="1620" end="1630"/></slices></node>
       <node id="b" timestamps="[1650, 1660; 1655]"/>
       <node id="c" intervals="[1700, 1710]; [1720, 1730]"/>
       <node id="d" intervals="nonsense"/>`,
      'timetype="float"',
    );
    expect(column(r.nodes, 'start')).toEqual(['1600', '1650', '1700', '']);
    expect(column(r.nodes, 'end')).toEqual(['1630', '1660', '1730', '']);
    expect(r.skipped).toContainEqual({ kind: 'time-unreadable', count: 1 });
    expect(r.skipped).toContainEqual({ kind: 'numeric-time', asYear: true });
  });

  it('H-04: GraphML の directed は xs:boolean（1・0 も）として読み、読めない値は知らせる', () => {
    const r = convertGraphFile(
      `<graphml><graph edgedefault="undirected"><node id="a"/><node id="b"/>
        <edge source="a" target="b" directed="1"/><edge source="b" target="a" directed="0"/>
        <edge source="a" target="a" directed="yes"/></graph></graphml>`,
      'd.graphml',
    );
    expect(column(r.edges, 'directed')).toEqual(['true', 'false', 'false']);
    expect(r.skipped).toContainEqual({ kind: 'invalid-directed', count: 1 });
  });

  it('M-01: 開区間（startopen・endopen）は日単位の閉区間に直す。直せない境界は知らせる', () => {
    const r = gexf(`
      <node id="a" startopen="1500-01-01" endopen="1500-01-10"/>
      <node id="b" startopen="1500-01-01T12:00:00" end="1500-01-10"/>
      <node id="c" intervals="(1500-01-01, 1500-01-10]"/>`);
    expect(column(r.nodes, 'start')).toEqual(['1500-01-02', '1500-01-01', '1500-01-02']);
    expect(column(r.nodes, 'end')).toEqual(['1500-01-09', '1500-01-10', '1500-01-10']);
    expect(r.skipped).toContainEqual({ kind: 'open-approx', count: 1 });
  });

  it('M-04: 一部のエッジに ID が無くても元の ID を残し、無いもの・重なるものにだけ ID を付ける', () => {
    const r = gexf(
      '<node id="a"/><node id="b"/>',
      '',
      '<edge id="e1" source="a" target="b"/><edge source="b" target="a"/><edge id="e1" source="a" target="a"/>',
    );
    expect(column(r.edges, 'id')).toEqual(['e1', 'e2', 'e3']);
    expect(r.skipped).toContainEqual({ kind: 'edge-id', count: 2 });
  });

  it('C-02: 紀元前の ISO 8601 の日付は、BC の表記にしてウィザードに渡す（天文学的な年とずれない）', () => {
    const r = gexf('<node id="a" start="-0044-03-15" end="0000-12-31"/>');
    expect(column(r.nodes, 'start')).toEqual(['0045-03-15 BC']);
    expect(column(r.nodes, 'end')).toEqual(['0001-12-31 BC']);
  });
});

describe('文字コード（FR-IN-10、D-27。2026-12-12 のレビュー H-06）', () => {
  // 「東京」の Shift_JIS のバイト列。
  const sjisTokyo = [0x93, 0x8c, 0x8b, 0x9e];
  const ascii = (text: string): number[] => Array.from(new TextEncoder().encode(text));
  const gexf = (encoding: string, label: number[]): Uint8Array =>
    new Uint8Array([
      ...ascii(
        `<?xml version="1.0" encoding="${encoding}"?><gexf><graph><nodes><node id="a" label="`,
      ),
      ...label,
      ...ascii('"/></nodes></graph></gexf>'),
    ]);

  it('FR-IN-10: 宣言が Shift_JIS なら Shift_JIS で復号し、ラベルが化けない', () => {
    const text = decodeGraphFileBytes(gexf('Shift_JIS', sjisTokyo));
    expect(text).toContain('label="東京"');
    const result = convertGraphFile(text, 'a.gexf');
    expect(result.nodes.table.rows[0]).toContain('東京');
  });

  it('FR-IN-10: 宣言が UTF-8 なのに UTF-8 として読めないバイトがあれば、置換文字にせず断る', () => {
    expect(() => decodeGraphFileBytes(gexf('UTF-8', sjisTokyo))).toThrow(/UTF-8 として読めない/u);
  });

  it('FR-IN-10: 宣言の無いファイルは UTF-8 で読み、UTF-8 の BOM も受ける', () => {
    const body = new TextEncoder().encode('<gexf>القاهرة</gexf>');
    expect(decodeGraphFileBytes(body)).toBe('<gexf>القاهرة</gexf>');
    expect(decodeGraphFileBytes(new Uint8Array([0xef, 0xbb, 0xbf, ...body]))).toContain('القاهرة');
  });

  it('FR-IN-10: 未対応の文字コードの宣言と UTF-16 の BOM は断る', () => {
    expect(() => decodeGraphFileBytes(gexf('windows-1256', ascii('x')))).toThrow(/未対応/u);
    expect(() => decodeGraphFileBytes(new Uint8Array([0xff, 0xfe, 0x3c, 0x00]))).toThrow(/UTF-16/u);
  });
});
