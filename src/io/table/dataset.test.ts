import { describe, expect, it } from 'vitest';
import { getAttr, parseDataset } from '../../core/model';
import { importTables } from './dataset';
import type { TableMapping } from './dataset';
import { parseTextTable } from './text';
import { translateText } from '../../i18n';
import type { LocalizedText } from '../../core/util/localized';

/**
 * 訳す前の文を日本語の文にする（説明の文の中身を確かめるテスト用。D-85）。
 *
 * @param text - 訳す前の文
 * @returns 日本語の文（無ければ空）
 */
function ja(text: LocalizedText | undefined): string {
  return text === undefined ? '' : (translateText('ja', text) ?? '');
}

const nodeMapping: TableMapping = { fields: { id: 0, label: 1, type: 2 }, attributes: [] };
const edgeMapping: TableMapping = { fields: { source: 0, target: 1 }, attributes: [] };
const nodes = parseTextTable('id,label,type\n1,محمد,person\n2,東京,place');

it('FR-IN-05 / FR-IN-07: 特殊列ごとの暦と座標の欠損理由を保持する', () => {
  const result = importTables(
    parseTextTable('name,start,end,lat,lon\nA,1050,1650,□,□'),
    parseTextTable('source,target\nA,A'),
    {
      fields: { label: 0, start: 1, end: 2, lat: 3, lon: 4 },
      attributes: [],
      missingTokens: [{ token: '□', reason: 'illegible' }],
      fieldOptions: {
        start: { type: 'date', calendar: 'hijri' },
        end: { type: 'date', calendar: 'gregorian' },
      },
    },
    edgeMapping,
  );
  expect(result.warnings).toEqual([]);
  expect(result.dataset?.nodes[0]).toMatchObject({
    time: { start: { calendar: 'hijri' }, end: { calendar: 'gregorian' } },
    geo: { kind: 'missing', reason: 'illegible' },
  });
  expect(parseDataset(result.dataset).ok).toBe(true);
});

it('FR-IN-06: 片側だけの座標欠損と異なる欠損理由は位置を持たずに読み、列数警告を重複させない', () => {
  for (const coords of ['□,0', '□,〔欠〕']) {
    const result = importTables(
      parseTextTable(`name,lat,lon\nA,${coords}`),
      parseTextTable('source,target\nA,A'),
      {
        fields: { label: 0, lat: 1, lon: 2 },
        attributes: [],
        missingTokens: [
          { token: '□', reason: 'illegible' },
          { token: '〔欠〕', reason: 'lost' },
        ],
      },
      edgeMapping,
    );
    // D-83: 読み込んだうえで、位置を持たないノードに問題を付ける。
    expect(result.dataset?.nodes[0]?.geo).toBeUndefined();
    expect(result.warnings[0]?.code).toBe('invalid-coordinate');
    expect(result.dataset?.issues).toMatchObject([
      { entity: 'node', code: 'invalid-coordinate', severity: 'error', row: 2 },
    ]);
  }
  const result = importTables(
    parseTextTable('name\nA,extra'),
    parseTextTable('source,target'),
    { fields: { label: 0 }, attributes: [] },
    edgeMapping,
  );
  expect(result.warnings.filter((w) => w.code === 'column-count')).toHaveLength(1);
});

describe('FR-IN-03: 2 表を Dataset にする', () => {
  it('名前空間つき ID で結び、自己ループ・多重エッジを保つ', () => {
    const result = importTables(
      nodes,
      parseTextTable('source,target\n1,2\n1,2\n1,1'),
      nodeMapping,
      edgeMapping,
    );
    expect(result.warnings).toEqual([]);
    expect(result.dataset?.edges).toHaveLength(3);
    expect(result.dataset?.nodes[0]?.label).toBe('محمد');
    expect(result.dataset?.edges[0]?.source).toBe(result.dataset?.nodes[0]?.id);
    expect(result.dataset?.edges[2]?.target).toBe(result.dataset?.nodes[0]?.id);
    expect(parseDataset(result.dataset).ok).toBe(true);
  });
  it('同じ ID でも型が違えば別人。参照の型がない場合は曖昧さを報告する', () => {
    const table = parseTextTable('id,label,type\n1,A,person\n1,B,place');
    const edges = parseTextTable('source,target,sType,tType\n1,1,person,place');
    expect(
      importTables(table, edges, nodeMapping, edgeMapping).warnings.some(
        (w) => w.code === 'ambiguous-node',
      ),
    ).toBe(true);
    const result = importTables(table, edges, nodeMapping, {
      fields: { source: 0, target: 1, sourceType: 2, targetType: 3 },
      attributes: [],
    });
    expect(result.dataset?.nodes).toHaveLength(2);
    expect(result.dataset?.edges[0]?.source).not.toBe(result.dataset?.edges[0]?.target);
  });
  it('ID 列がない場合は NFC だけで合流し、同名異人への注意を出す', () => {
    const table = parseTextTable('name\né\né\nأحمد\nاحمد');
    const result = importTables(
      table,
      parseTextTable('source,target\né,أحمد'),
      { fields: { label: 0 }, attributes: [] },
      edgeMapping,
    );
    expect(result.dataset?.nodes).toHaveLength(3);
    expect(result.warnings).toMatchObject([{ code: 'merged-label', row: 3, severity: 'warning' }]);
  });
});

describe('FR-IN-05 / FR-IN-06 / FR-IN-07: 値と警告', () => {
  it('FR-IN-06: 向きが「エッジごと」でないのに向きの列があれば、無視することを警告する（レビュー H-04）', () => {
    const edges = parseTextTable('source,target,directed\n1,2,false');
    const mapping = { fields: { source: 0, target: 1, directed: 2 }, attributes: [] };
    for (const mode of ['directed', 'undirected'] as const) {
      const result = importTables(nodes, edges, nodeMapping, mapping, mode);
      expect(result.dataset).not.toBeNull();
      expect(result.warnings).toMatchObject([
        { code: 'directed-ignored', severity: 'warning', column: 'directed', table: 'edge' },
      ]);
    }
    expect(importTables(nodes, edges, nodeMapping, mapping, 'mixed').warnings).toEqual([]);
  });
  it('型、複数値、欠損、暦、座標、混在方向と重みを保つ', () => {
    const table = parseTextTable(
      'id,label,type,lat,lon,start,end,note\n1,A,p,35,139,1050,〔欠〕,□\n2,B,p,,,,,x',
    );
    const result = importTables(
      table,
      parseTextTable('source,target,weight,directed\n1,2,0,false'),
      {
        fields: { ...nodeMapping.fields, lat: 3, lon: 4, start: 5, end: 6 },
        timeOptions: {
          type: 'date',
          calendar: 'hijri',
          missingTokens: [{ token: '〔欠〕', reason: 'lost' }],
        },
        attributes: [
          {
            column: 7,
            key: '__proto__',
            label: 'note',
            type: 'string',
            missingTokens: [{ token: '□', reason: 'illegible' }],
          },
        ],
      },
      { fields: { source: 0, target: 1, weight: 2, directed: 3 }, attributes: [] },
      'mixed',
    );
    expect(result.warnings).toEqual([]);
    expect(result.dataset?.edges[0]).toMatchObject({ weight: 0, directed: false });
    expect(result.dataset?.nodes[0]).toMatchObject({
      geo: { kind: 'point', lat: 35, lon: 139 },
      time: { start: { calendar: 'hijri' }, end: { kind: 'missing', reason: 'lost' } },
    });
    const attrs = result.dataset?.nodes[0]?.attrs;
    expect(attrs && getAttr(attrs, '__proto__')).toEqual({ kind: 'missing', reason: 'illegible' });
    expect(parseDataset(result.dataset).ok).toBe(true);
  });
  it('FR-IN-06: 不正な行を黙って捨てず、読み込んだうえで元表とすべての問題を返す', () => {
    const nodeTable = parseTextTable(
      'id,label,type,lat,lon,start\n1,A,p,999,0,not-date\n1,B,p,0,0,1650',
    );
    const edgeTable = parseTextTable('source,target,weight\n1,absent,-1');
    const result = importTables(
      nodeTable,
      edgeTable,
      { fields: { ...nodeMapping.fields, lat: 3, lon: 4, start: 5 }, attributes: [] },
      { fields: { ...edgeMapping.fields, weight: 2 }, attributes: [] },
    );
    // D-83: 読み込める行は読み込み、問題をノードとエッジに付ける。
    expect(result.dataset?.nodes.map((n) => n.label)).toEqual(['A', 'absent']);
    expect(result.dataset?.edges).toHaveLength(1);
    expect(result.dataset?.edges[0]?.weight).toBe(1);
    expect(result.tables).toEqual({ node: nodeTable, edge: edgeTable });
    expect(parseDataset(result.dataset).ok).toBe(true);
    expect(result.warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining([
        'invalid-date',
        'invalid-coordinate',
        'duplicate-id',
        'unknown-node',
        'invalid-value',
      ]),
    );
    expect(result.warnings.every((w) => w.row !== undefined)).toBe(true);
  });
  it('FR-IN-06: 空 ID、型に合わない属性、列数の違い、重複エッジを報告する', () => {
    const result = importTables(
      parseTextTable('id,label,type\n,A,p\n2,B,p'),
      parseTextTable('source,target,id\n2,2,e\n2,2,e\n2'),
      nodeMapping,
      {
        fields: { ...edgeMapping.fields, id: 2 },
        attributes: [{ column: 0, key: 'bad', label: 'bad', type: 'boolean' }],
      },
    );
    expect(result.warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining(['invalid-value', 'column-count', 'duplicate-id']),
    );
    // 空 ID のノードは読まない。重複したエッジ ID には重ならない ID を付けて読む。
    expect(result.dataset?.nodes.map((n) => n.label)).toEqual(['B']);
    expect(result.dataset?.edges.map((e) => e.id)).toEqual(['e', 'row-3']);
    // 型に合わない属性（真偽値の列の「2」）は欠損（記載なし）として持つ。
    expect(getAttr(result.dataset?.edges[0]?.attrs ?? {}, 'bad')).toEqual({
      kind: 'missing',
      reason: 'unrecorded',
    });
  });
  it('列の対応が不正な場合は明示的に拒否する', () => {
    expect(() =>
      importTables(
        nodes,
        parseTextTable('source,target'),
        { fields: { label: 99 }, attributes: [] },
        edgeMapping,
      ),
    ).toThrow(RangeError);
    expect(() =>
      importTables(
        nodes,
        parseTextTable('source,target'),
        { fields: {}, attributes: [] },
        edgeMapping,
      ),
    ).toThrow(RangeError);
  });
});

it('FR-IN-03: 空の参照型はノードと同じ default 型を参照する', () => {
  const result = importTables(
    parseTextTable('id,label,type\n1,A,\n2,B,person'),
    parseTextTable('source,target,st,tt\n1,2,,person'),
    nodeMapping,
    { fields: { source: 0, target: 1, sourceType: 2, targetType: 3 }, attributes: [] },
  );
  expect(result.warnings).toEqual([]);
  expect(result.dataset?.edges[0]?.source).toBe(result.dataset?.nodes[0]?.id);
});
it('FR-IN-06: ラベルとIDが空でも同じ行の属性・日付・座標の問題を収集する', () => {
  const result = importTables(
    parseTextTable('id,label,n,date,lat,lon\n,,bad,bad,999,0'),
    parseTextTable('source,target'),
    {
      fields: { id: 0, label: 1, date: 3, lat: 4, lon: 5 },
      attributes: [{ column: 2, key: 'n', label: 'n', type: 'number' }],
    },
    edgeMapping,
  );
  // ラベルも ID も空なので、ノードにはならない（問題は一覧にだけ出て、持ち主を持たない）。
  expect(result.dataset?.nodes).toEqual([]);
  expect(result.warnings.map((w) => w.code)).toEqual(
    expect.arrayContaining(['invalid-value', 'invalid-date', 'invalid-coordinate']),
  );
  expect(result.warnings.filter((w) => w.code === 'invalid-value')).toHaveLength(3);
  expect(result.warnings.every((w) => w.owner === undefined)).toBe(true);
});
it('FR-IN-05: 異なる暦の期間をJDNで比較して逆転を警告する', () => {
  const result = importTables(
    parseTextTable('name,start,end\nA,1650,1050'),
    parseTextTable('source,target'),
    {
      fields: { label: 0, start: 1, end: 2 },
      attributes: [],
      fieldOptions: {
        start: { type: 'date', calendar: 'gregorian' },
        end: { type: 'date', calendar: 'hijri' },
      },
    },
    edgeMapping,
  );
  expect(result.dataset).not.toBeNull();
  expect(result.warnings).toMatchObject([{ code: 'date-warning', severity: 'warning' }]);
});
it('FR-IN-02 / FR-IN-06: Excelセルの警告は、その行のノードの問題として読み込む', () => {
  // 【TS】as const で警告コードの文字列リテラルを保つ。
  const table = {
    ...nodes,
    warnings: [{ code: 'excel-cell', row: 2, text: { key: 'io.issue.excelFormula' } }],
  } as const;
  const result = importTables(table, parseTextTable('source,target'), nodeMapping, edgeMapping);
  expect(result.tables.node).toBe(table);
  expect(result.warnings).toMatchObject([{ code: 'excel-cell', severity: 'error', row: 2 }]);
  expect(result.dataset?.issues).toMatchObject([
    { entity: 'node', id: result.dataset?.nodes[0]?.id, code: 'excel-cell' },
  ]);
});
it('FR-IN-06: 重みは空欄だけを1に補い、欠損記号を数値として扱わない', () => {
  for (const weight of ['', '□']) {
    const result = importTables(
      nodes,
      parseTextTable(`source,target,weight\n1,2,${weight}`),
      nodeMapping,
      {
        fields: { ...edgeMapping.fields, weight: 2 },
        attributes: [],
        missingTokens: [{ token: '□', reason: 'lost' }],
      },
    );
    expect(result.dataset?.edges[0]?.weight).toBe(1);
    // 欠損の記号は数値として読まず、問題として知らせる（重みは 1 として読み込む。D-83）。
    expect(result.warnings.length).toBe(weight === '' ? 0 : 1);
  }
});

it('FR-IN-07: 数値形式の欠損記号も重みの欠損として検出する', () => {
  const result = importTables(nodes, parseTextTable('source,target,weight\n1,2,0'), nodeMapping, {
    fields: { ...edgeMapping.fields, weight: 2 },
    attributes: [],
    missingTokens: [{ token: '0', reason: 'lost' }],
  });
  expect(result.dataset?.edges[0]?.weight).toBe(1);
  expect(result.warnings).toMatchObject([{ code: 'invalid-value', severity: 'error' }]);
});

describe('FR-IN-07: 2表のラベル・ID・端点の列の欠損記号', () => {
  const lost = [{ token: '〔欠〕', reason: 'lost' as const }];
  it('FR-IN-07: ラベルが欠損記号のノードを実在の名前にせず、行ごとに問題にして読まない', () => {
    // 【なぜ】ID 列が無いとラベルから ID を作る。欠損記号を名前とみなすと、不明の人物が 1 つに合流する。
    const result = importTables(
      parseTextTable('label,type\n〔欠〕,person\n〔欠〕,person\nA,person'),
      parseTextTable('source,target\nA,A'),
      { fields: { label: 0, type: 1 }, attributes: [], missingTokens: lost },
      { ...edgeMapping, missingTokens: lost },
    );
    expect(result.dataset?.nodes.map((n) => n.label)).toEqual(['A']);
    const labelErrors = result.warnings.filter((w) => ja(w.text).startsWith('ラベルが欠損の記号'));
    expect(labelErrors.map((w) => [w.table, w.row, w.severity])).toEqual([
      ['node', 2, 'error'],
      ['node', 3, 'error'],
    ]);
    expect(result.warnings.some((w) => w.code === 'merged-label')).toBe(false);
  });
  it('FR-IN-07: 指定した ID 列の値が欠損記号なら、その行を読まずに問題にする', () => {
    const result = importTables(
      parseTextTable('id,label,type\n〔欠〕,A,person\n2,B,person'),
      parseTextTable('source,target\n2,2'),
      { ...nodeMapping, missingTokens: lost },
      edgeMapping,
    );
    expect(result.dataset?.nodes.map((n) => n.label)).toEqual(['B']);
    expect(result.warnings).toContainEqual(
      expect.objectContaining({ table: 'node', row: 2, code: 'invalid-value' }),
    );
    expect(result.warnings.map((w) => ja(w.text))).toContain(
      'ID 列の値「〔欠〕」が欠損の記号なので、この行は読み込みません。',
    );
  });
  it('FR-IN-07: 端点が欠損記号なら、参照先が無いではなく欠損として報告する', () => {
    const result = importTables(nodes, parseTextTable('source,target\n1,〔欠〕'), nodeMapping, {
      ...edgeMapping,
      missingTokens: lost,
    });
    expect(result.dataset?.edges).toEqual([]);
    expect(result.warnings).toEqual([
      expect.objectContaining({
        table: 'edge',
        row: 2,
        code: 'invalid-value',
        severity: 'error',
      }),
    ]);
    expect(ja(result.warnings[0]?.text)).toBe(
      '終点の値「〔欠〕」が欠損の記号なので、このエッジは読み込みません。',
    );
  });
  it('FR-IN-07: 欠損記号を指定していなければ、これまでどおり名前として読む', () => {
    const result = importTables(
      parseTextTable('label,type\n〔欠〕,person'),
      parseTextTable('source,target\n〔欠〕,〔欠〕'),
      { fields: { label: 0, type: 1 }, attributes: [] },
      edgeMapping,
    );
    expect(result.dataset?.nodes.map((n) => n.label)).toEqual(['〔欠〕']);
  });
});

describe('FR-DM-06: 確からしさの列', () => {
  const edges = (rows: string): ReturnType<typeof parseTextTable> =>
    parseTextTable('source,target,c\n' + rows);
  it('FR-DM-06: ノード表の列は GraphNode.certainty、エッジ表の列は GraphEdge.certainty になる', () => {
    const result = importTables(
      parseTextTable('id,label,c\n1,محمد,おそらく\n2,東京,\n3,大阪,Certain'),
      edges('1,2,??\n2,3,'),
      { fields: { id: 0, label: 1, certainty: 2 }, attributes: [] },
      { fields: { source: 0, target: 1, certainty: 2 }, attributes: [] },
    );
    expect(result.warnings).toEqual([]);
    const d = result.dataset;
    expect(d?.nodes.map((n) => n.certainty)).toEqual(['probable', undefined, 'certain']);
    // 空欄は持たない（キー自体が無い）
    expect(d?.nodes[1] && 'certainty' in d.nodes[1]).toBe(false);
    expect(d?.edges.map((e) => e.certainty)).toEqual(['possible', undefined]);
    expect(d?.edges[1] && 'certainty' in d.edges[1]).toBe(false);
    expect(parseDataset(d).ok).toBe(true);
  });
  it('FR-DM-06: 欠損の記号に当たる値は持たず、警告も出さない', () => {
    const result = importTables(
      parseTextTable('id,label,c\n1,A,〔欠〕'),
      edges(''),
      {
        fields: { id: 0, label: 1, certainty: 2 },
        attributes: [],
        missingTokens: [{ token: '〔欠〕', reason: 'lost' }],
      },
      edgeMapping,
    );
    expect(result.warnings).toEqual([]);
    expect(result.dataset?.nodes[0]).not.toHaveProperty('certainty');
  });
  it('FR-DM-06: 読めない値は、行番号と列名つきの警告にする（黙って捨てない）', () => {
    const result = importTables(
      parseTextTable('id,label,c\n1,A,たぶん\n2,B,確実'),
      edges('1,2,maybe'),
      { fields: { id: 0, label: 1, certainty: 2 }, attributes: [] },
      { fields: { source: 0, target: 1, certainty: 2 }, attributes: [] },
    );
    const w = result.warnings.filter((x) => x.code === 'invalid-certainty');
    expect(w.map((x) => [x.table, x.row, x.column, x.severity])).toEqual([
      ['node', 2, 'c', 'warning'],
      ['edge', 2, 'c', 'warning'],
    ]);
    expect(w[0]?.text.params?.value).toBe('たぶん');
    // 警告だけなので Dataset は作られ、読めた行は残る
    expect(result.dataset?.nodes.map((n) => n.certainty)).toEqual([undefined, 'certain']);
    expect(result.dataset?.edges[0]).not.toHaveProperty('certainty');
  });
  it('FR-DM-06: 列ごとの選択: 有効な列の値だけ、末尾の ? を外して可能性ありにする', () => {
    const result = importTables(
      parseTextTable('id,label,city,town\n1,A,Basra?,Kufa?'),
      edges(''),
      {
        fields: { id: 0, label: 1 },
        attributes: [
          { column: 2, key: 'city', label: 'city', type: 'string', possibleSuffix: true },
          { column: 3, key: 'town', label: 'town', type: 'string' },
        ],
      },
      edgeMapping,
    );
    expect(result.warnings).toEqual([]);
    const attrs = result.dataset?.nodes[0]?.attrs;
    expect(attrs && getAttr(attrs, 'city')).toEqual({
      kind: 'value',
      value: 'Basra',
      certainty: 'possible',
    });
    expect(attrs && getAttr(attrs, 'town')).toEqual({ kind: 'value', value: 'Kufa?' });
    expect(parseDataset(result.dataset).ok).toBe(true);
  });
  it('FR-DM-06: 確からしさの値が欠損の記号にも当たるときは、表ごとに 1 回だけ警告し、値は持たない', () => {
    const result = importTables(
      parseTextTable('id,label,c\n1,A,?\n2,B,?\n3,C,??'),
      edges('1,2,?\n2,3,?'),
      {
        fields: { id: 0, label: 1, certainty: 2 },
        attributes: [],
        missingTokens: [{ token: '?', reason: 'unrecorded' }],
      },
      {
        fields: { source: 0, target: 1, certainty: 2 },
        attributes: [],
        missingTokens: [{ token: '?', reason: 'unrecorded' }],
      },
    );
    const w = result.warnings.filter((x) => x.code === 'invalid-certainty');
    expect(w.map((x) => [x.table, x.row])).toEqual([
      ['node', 2],
      ['edge', 2],
    ]);
    expect(ja(w[0]?.text)).toContain('欠損の記号');
    expect(result.dataset?.nodes.map((n) => n.certainty)).toEqual([
      undefined,
      undefined,
      'possible',
    ]);
    expect(result.dataset?.edges.map((e) => e.certainty)).toEqual([undefined, undefined]);
  });
});

describe('D-83: 参照切れのエッジを読み込んだうえで問題にする', () => {
  it('FR-IN-06: ノード表に無い値は仮のノードを作ってつなぎ、ノードとエッジに問題を付ける', () => {
    // Programming Historian の見本（ノード表に無い「Gestapo」を 2 回参照する）を縮めたもの。
    const result = importTables(
      parseTextTable('Person,Gender\nRita,2\nLeo,1'),
      parseTextTable('Giver,Recipient\nLeo,Rita\nGestapo,Rita\nGestapo,Leo'),
      {
        fields: { label: 0 },
        attributes: [{ column: 1, key: 'gender', label: 'Gender', type: 'number' }],
      },
      edgeMapping,
    );
    const dataset = result.dataset;
    expect(dataset?.nodes.map((n) => n.label)).toEqual(['Rita', 'Leo', 'Gestapo']);
    expect(dataset?.edges).toHaveLength(3);
    const gestapo = dataset?.nodes[2];
    // 仮のノードは、ノード表の唯一の型を持ち、属性は欠損（記載なし）。
    expect(gestapo?.type).toBe(dataset?.nodes[0]?.type);
    expect(getAttr(gestapo?.attrs ?? {}, 'gender')).toEqual({
      kind: 'missing',
      reason: 'unrecorded',
    });
    // 問題: 仮のノードに 1 件、参照したエッジ 2 本に 1 件ずつ。
    const issues = dataset?.issues ?? [];
    expect(issues.filter((i) => i.entity === 'node').map((i) => i.id)).toEqual([gestapo?.id]);
    expect(issues.filter((i) => i.entity === 'edge').map((i) => i.id)).toEqual(['row-3', 'row-4']);
    expect(issues.every((i) => i.code === 'unknown-node' && i.column === 'Giver')).toBe(true);
    expect(parseDataset(dataset).ok).toBe(true);
    expect(parseDataset(dataset).ok && parseDataset(dataset)).toMatchObject({
      value: { issues: dataset?.issues },
    });
  });
  it('FR-IN-06: 端点が空のエッジは読まず、持ち主の無い問題として知らせる', () => {
    const result = importTables(
      nodes,
      parseTextTable('source,target\n1,\n1,2'),
      nodeMapping,
      edgeMapping,
    );
    expect(result.dataset?.edges).toHaveLength(1);
    expect(result.dataset?.issues).toBeUndefined();
    expect(result.warnings).toMatchObject([{ code: 'invalid-value', row: 2 }]);
    expect(ja(result.warnings[0]?.text)).toBe('終点が空なので、このエッジは読み込みません。');
  });
});

describe('D-83: PR #86 のレビューで直した、部分的な読み込みで値を失う場合', () => {
  it('FR-IN-06: 仮のノードは型なしの参照の候補にならず、後の正しいエッジを落とさない', () => {
    const result = importTables(
      parseTextTable('id,label,type\n1,A,person\n2,B,person'),
      parseTextTable('source,target,st\n1,2,place\n2,1,person'),
      nodeMapping,
      { fields: { source: 0, target: 1, sourceType: 2 }, attributes: [] },
    );
    // 1 行目は始点が仮の place:1。2 行目の終点 1 は、ノード表の person:1 だけに当たる。
    expect(result.dataset?.edges).toHaveLength(2);
    expect(result.warnings.some((w) => w.code === 'ambiguous-node')).toBe(false);
  });
  it('FR-IN-06: 補う エッジ ID は、後の行が明示した ID と重ならない', () => {
    const result = importTables(
      nodes,
      parseTextTable('source,target,id\n1,2,\n1,2,row-2'),
      nodeMapping,
      {
        fields: { ...edgeMapping.fields, id: 2 },
        attributes: [],
      },
    );
    expect(result.dataset?.edges.map((e) => e.id)).toEqual(['row-2-2', 'row-2']);
  });
  it('FR-IN-06: 期間として持てない値は、元の値と列名を問題の説明に残す', () => {
    const result = importTables(
      parseTextTable('name,from,to\nA,〜1739,1742'),
      parseTextTable('source,target'),
      { fields: { label: 0, start: 1, end: 2 }, attributes: [] },
      edgeMapping,
    );
    expect(result.dataset?.nodes[0]?.time).toBeUndefined();
    const messages = (result.dataset?.issues ?? []).map((i) => i.message);
    expect(messages.some((m) => m.includes('from') && m.includes('〜1739'))).toBe(true);
    expect(messages.some((m) => m.includes('to') && m.includes('1742'))).toBe(true);
  });
});

describe('D-83: PR #86 の 2 回目のレビュー', () => {
  it('FR-IN-06: 型の異なる仮のノードが複数あれば、型なしの端点を行の順で決めず曖昧として知らせる', () => {
    for (const order of ['place,X,2\norg,X,2', 'org,X,2\nplace,X,2']) {
      const result = importTables(
        parseTextTable('id,label,type\n2,B,person'),
        parseTextTable(`st,source,target\n${order}\nperson,2,X`),
        nodeMapping,
        { fields: { sourceType: 0, source: 1, target: 2 }, attributes: [] },
      );
      expect(result.dataset?.edges).toHaveLength(2);
      expect(result.warnings).toContainEqual(
        expect.objectContaining({ code: 'ambiguous-node', row: 4 }),
      );
    }
  });
  it('FR-IN-07: 期間を持てないとき、終了の欠損の記号も元の値と列名を残す', () => {
    const result = importTables(
      parseTextTable('name,from,to\nA,〜1739,□\nB,〜1739,'),
      parseTextTable('source,target'),
      {
        fields: { label: 0, start: 1, end: 2 },
        attributes: [],
        missingTokens: [{ token: '□', reason: 'illegible' }],
      },
      edgeMapping,
    );
    const messages = (result.dataset?.issues ?? []).map((i) => i.message);
    expect(messages.some((m) => m.includes('to') && m.includes('「□」'))).toBe(true);
    // 空欄の終了は知らせない（行ごとに出すと警告があふれる）。
    expect(result.warnings.filter((w) => w.row === 3)).toHaveLength(1);
  });
});

describe('D-83: PR #86 の 3 回目のレビュー', () => {
  it('FR-IN-06: 型なしの端点は、後の行の型つきの候補も見て、全 6 通りの行の順で曖昧として知らせる', () => {
    const rows = ['place,X,2', 'org,X,2', 'person,2,X'];
    const orders = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ];
    for (const order of orders) {
      const body = order.map((i) => rows[i]).join('\n');
      const result = importTables(
        parseTextTable('id,label,type\n2,B,person'),
        parseTextTable(`st,source,target\n${body}`),
        nodeMapping,
        { fields: { sourceType: 0, source: 1, target: 2 }, attributes: [] },
      );
      // 型なしの X を含む行（person,2,X）は、表の何行目にあっても曖昧として読み込まない。
      const row = order.indexOf(2) + 2;
      expect(result.dataset?.edges).toHaveLength(2);
      expect(result.warnings).toContainEqual(
        expect.objectContaining({ code: 'ambiguous-node', row }),
      );
      expect(result.warnings.filter((w) => w.code === 'ambiguous-node')).toHaveLength(1);
    }
  });
  it('FR-IN-07: 開始が空欄や欠損の記号でも、終了の欠損の記号を元の値と列名とともに残す', () => {
    for (const start of ['', '〔欠〕']) {
      const result = importTables(
        parseTextTable(`name,from,to\nA,${start},□`),
        parseTextTable('source,target'),
        {
          fields: { label: 0, start: 1, end: 2 },
          attributes: [],
          missingTokens: [
            { token: '□', reason: 'illegible' },
            { token: '〔欠〕', reason: 'lost' },
          ],
        },
        edgeMapping,
      );
      const messages = (result.dataset?.issues ?? []).map((i) => i.message);
      expect(messages.some((m) => m.includes('to') && m.includes('「□」'))).toBe(true);
    }
  });
});

describe('D-83: PR #86 の 4 回目のレビュー', () => {
  it('FR-IN-06: 端点が空欄や欠損の記号で読み込まない行の型は、型なしの端点の候補に数えない', () => {
    for (const blank of ['', '□']) {
      const result = importTables(
        parseTextTable('id,label,type\n2,B,person'),
        parseTextTable(`st,source,target\nplace,X,2\nperson,2,X\norg,X,${blank}`),
        nodeMapping,
        {
          fields: { sourceType: 0, source: 1, target: 2 },
          attributes: [],
          missingTokens: [{ token: '□', reason: 'illegible' }],
        },
      );
      expect(result.dataset?.edges).toHaveLength(2);
      expect(result.warnings.some((w) => w.code === 'ambiguous-node')).toBe(false);
    }
  });
  it('FR-IN-06: 型なしの端点の仮のノードの型は、ノード表の型だけで決め、行の途中で変わらない', () => {
    const result = importTables(
      parseTextTable('id,label,type\n2,B,person'),
      parseTextTable('st,source,target\nperson,2,Y\nplace,X,2\nperson,2,Y'),
      nodeMapping,
      { fields: { sourceType: 0, source: 1, target: 2 }, attributes: [] },
    );
    const edges = result.dataset?.edges ?? [];
    expect(edges).toHaveLength(3);
    expect(edges[0]?.target).toBe(edges[2]?.target);
    const y = result.dataset?.nodes.find((n) => n.id === edges[0]?.target);
    expect(y?.type).toBe('person');
  });
});

describe('D-83: PR #86 の 5 回目のレビュー', () => {
  it('FR-IN-06: 読み込まない行からは仮のノードを作らない', () => {
    const result = importTables(
      parseTextTable('id,label,type'),
      parseTextTable('source,target\nphantom,'),
      nodeMapping,
      edgeMapping,
    );
    expect(result.dataset?.nodes).toHaveLength(0);
    expect(result.dataset?.edges).toHaveLength(0);
    expect(result.warnings.some((w) => w.code === 'unknown-node')).toBe(false);
  });
  it('FR-IN-06: ノード表だけで曖昧と決まる行の型は、型なしの端点の候補に数えない', () => {
    const result = importTables(
      parseTextTable('id,label,type\n2,B,person\n3,C,person\n3,D,org'),
      parseTextTable('st,source,target\nplace,X,2\nperson,2,X\norg,X,3'),
      nodeMapping,
      { fields: { sourceType: 0, source: 1, target: 2 }, attributes: [] },
    );
    expect(result.dataset?.edges).toHaveLength(2);
    const ambiguous = result.warnings.filter((w) => w.code === 'ambiguous-node');
    expect(ambiguous.map((w) => w.row)).toEqual([4]);
  });
});

describe('D-83: PR #86 の 6 回目のレビュー', () => {
  const run = (rows: readonly string[]) =>
    importTables(
      parseTextTable('id,label,type\n2,B,person'),
      parseTextTable(`st,source,target\n${rows.join('\n')}`),
      nodeMapping,
      { fields: { sourceType: 0, source: 1, target: 2 }, attributes: [] },
    );
  it('FR-IN-06: 仮のノードの曖昧さで読み込まない行の型は、別のエッジの行き先に使わない', () => {
    const rows = ['place:Z,2', 'org:Z,2', 'org:X,Z', 'place:X,2', 'person:2,X'].map((r) =>
      r.replace(':', ','),
    );
    // 行の順を逆にしても同じ結果になる。
    for (const order of [rows, [...rows].reverse()]) {
      const result = run(order);
      const dataset = result.dataset;
      // org:X → Z だけが曖昧で落ち、person:2 → X は place:X につながる。
      expect(dataset?.edges).toHaveLength(4);
      expect(result.warnings.filter((w) => w.code === 'ambiguous-node')).toHaveLength(1);
      expect(dataset?.nodes.some((n) => n.type === 'org' && n.label === 'X')).toBe(false);
      const x = dataset?.nodes.find((n) => n.label === 'X');
      expect(x?.type).toBe('place');
    }
  });
  it('FR-IN-06: 読み込まない行の型で誤接続しない（型の候補が無ければノード表の型にする）', () => {
    const result = run(['place,Z,2', 'org,Z,2', 'org,X,Z', 'person,2,X']);
    expect(result.dataset?.edges).toHaveLength(3);
    const x = result.dataset?.nodes.find((n) => n.label === 'X');
    expect(x?.type).toBe('person');
  });
});

describe('D-83: PR #86 の 7 回目のレビュー', () => {
  const rows = [
    'place,X,2',
    'place,Y,2',
    'place,T,2',
    'org,X,Y',
    'org,Y,X',
    'org,T,X',
    'org,T,Y',
    'org,W,T',
    'person,2,W',
  ];
  const run = (body: readonly string[]) =>
    importTables(
      parseTextTable('id,label,type\n2,B,person'),
      parseTextTable(`sourceType,source,target\n${body.join('\n')}`),
      nodeMapping,
      { fields: { sourceType: 0, source: 1, target: 2 }, attributes: [] },
    );
  it('FR-IN-06: 型の候補が互いに依存して決まらない行は読み込まず、その型を循環の外の端点に使わない', () => {
    for (const order of [rows, [...rows].reverse()]) {
      const result = run(order);
      const dataset = result.dataset;
      // 循環の 2 行（org,X,Y と org,Y,X）と、T が曖昧になる org,W,T を読み込まない。
      expect(dataset?.edges).toHaveLength(6);
      const w = dataset?.nodes.find((n) => n.label === 'W');
      expect(w?.type).toBe('person');
      expect(dataset?.nodes.some((n) => n.type === 'org' && n.label === 'W')).toBe(false);
    }
  });
  it('FR-IN-06: 読み込まない行の型で、循環の外のエッジを曖昧として落とさない', () => {
    const result = run([...rows, 'place,W,2']);
    expect(result.dataset?.edges).toHaveLength(7);
    const w = result.dataset?.nodes.find((n) => n.label === 'W');
    expect(w?.type).toBe('place');
  });
});

describe('D-83: PR #86 の 8 回目のレビュー', () => {
  const run = (body: readonly string[], withId = false) =>
    importTables(
      parseTextTable('id,label,type\n2,B,person'),
      parseTextTable(`${withId ? 'id,' : ''}sourceType,source,target\n${body.join('\n')}`),
      nodeMapping,
      {
        fields: withId
          ? { id: 0, sourceType: 1, source: 2, target: 3 }
          : { sourceType: 0, source: 1, target: 2 },
        attributes: [],
      },
    );
  it('FR-IN-06: 上流の循環を先に除き、下流の循環は改めて判定する', () => {
    const rows = [
      'place,U,2',
      'place,T,2',
      'org,U,U',
      'org,T,U',
      'place,X,T',
      'place,Y,T',
      'org,X,Y',
      'org,Y,X',
      'person,2,Y',
    ];
    for (const order of [rows, [...rows].reverse()]) {
      const result = run(order);
      const edges = result.dataset?.edges ?? [];
      const nodes = result.dataset?.nodes ?? [];
      const label = (id: string | undefined) => {
        const node = nodes.find((n) => n.id === id);
        return node === undefined ? '' : `${node.type}:${node.label}`;
      };
      const pairs = edges.map((e) => `${label(e.source)}>${label(e.target)}`).sort();
      // 落ちるのは org,U,U（循環）と place,X,T・place,Y,T（T が曖昧）の 3 行。
      expect(pairs).toEqual(
        [
          'org:T>place:U',
          'org:X>org:Y',
          'org:Y>org:X',
          'person:B>org:Y',
          'place:T>person:B',
          'place:U>person:B',
        ].sort(),
      );
    }
  });
  it('NFR-03: 同じ値を参照する行が多くても、依存を行どうしで全展開しない', () => {
    const rows = ['e0,place,X,2'];
    for (let i = 1; i <= 14000; i += 1) rows.push(`e${String(i)},org,X,X`);
    const started = performance.now();
    const result = run(rows, true);
    expect(result.dataset?.edges).toHaveLength(1);
    expect(performance.now() - started).toBeLessThan(10000);
  });
});

describe('D-83: PR #86 の 9 回目のレビュー', () => {
  it('NFR-03: 循環が長く連鎖する表（19,204 行）も、上流から順に短い時間で片付ける', () => {
    const rows: string[] = [];
    let n = 0;
    const add = (type: string, source: string, target: string): void => {
      rows.push(`e${String(n)},${type},${source},${target}`);
      n += 1;
    };
    for (let i = 0; i <= 3200; i += 1) {
      add('place', `K${String(i)}`, '2');
      for (let j = 0; j < 3; j += 1) add('org', `K${String(i)}`, `K${String(i)}`);
      if (i >= 1) for (let j = 0; j < 2; j += 1) add('org', `K${String(i)}`, `K${String(i - 1)}`);
    }
    expect(rows).toHaveLength(19204);
    const started = performance.now();
    const result = importTables(
      parseTextTable('id,label,type\n2,B,person'),
      parseTextTable(`id,sourceType,source,target\n${rows.join('\n')}`),
      nodeMapping,
      { fields: { id: 0, sourceType: 1, source: 2, target: 3 }, attributes: [] },
    );
    const elapsed = performance.now() - started;
    // ノードは person:2、place:K0〜K3200、奇数の i の org:Ki（1,600 件）。上流の K0 の循環を除くと K1 の org が確定し、
    // K1 の循環と K2 → K1 が曖昧で落ち、次は K2 の循環が上流になる、を繰り返す。
    expect(result.dataset?.nodes).toHaveLength(4802);
    expect(result.dataset?.edges).toHaveLength(6401);
    expect(elapsed).toBeLessThan(5000);
  });
});

describe('D-83: PR #86 の 10 回目のレビュー', () => {
  it('NFR-03: 型の異なる自己ループが多くても、判定の条件が変わるときだけ見直す', () => {
    const rows = ['e,place,X,2'];
    for (let i = 0; i < 19000; i += 1) rows.push(`e${String(i)},org-${String(i)},X,X`);
    const started = performance.now();
    const result = importTables(
      parseTextTable('id,label,type\n2,B,person'),
      parseTextTable(`id,sourceType,source,target\n${rows.join('\n')}`),
      nodeMapping,
      { fields: { id: 0, sourceType: 1, source: 2, target: 3 }, attributes: [] },
    );
    // 自己ループは互いに依存して型が決まらないので読み込まず、place:X → 2 だけが残る。
    expect(result.dataset?.edges).toHaveLength(1);
    expect(performance.now() - started).toBeLessThan(5000);
  });
});

describe('T4-19: 読み込みの問題の説明を言語ごとに出す（D-85）', () => {
  it('FR-UI-01 / FR-IN-06: 問題は訳す前の文と日本語の文を持ち、保存して開き直しても訳す前の文が残る', () => {
    const result = importTables(
      nodes,
      parseTextTable('source,target\n1,9'),
      nodeMapping,
      edgeMapping,
    );
    const issue = result.dataset?.issues?.find((i) => i.entity === 'edge');
    expect(issue?.text).toEqual({
      key: 'io.issue.unknownNode',
      params: { end: { key: 'io.end.targetCap' }, value: '9' },
    });
    // 古い版のアプリと、訳せないときのために日本語の文も残す
    expect(issue?.message).toBe(
      '終点「9」がノード表にありません。この値で仮のノードを作ってつなぎました。',
    );
    expect(translateText('en', issue?.text ?? { key: '' })).toBe(
      'Target "9" is not in the node table. A provisional node was created from this value and connected.',
    );
    // JSON を経ても（プロジェクトファイル）訳す前の文が残る
    const reopened = parseDataset(JSON.parse(JSON.stringify(result.dataset)) as unknown);
    expect(reopened.ok && reopened.value.issues?.find((i) => i.entity === 'edge')?.text).toEqual(
      issue?.text,
    );
    // 訳す前の文の無い古いファイルも開ける
    const old = JSON.parse(JSON.stringify(result.dataset)) as { issues: { text?: unknown }[] };
    for (const i of old.issues) delete i.text;
    const reopenedOld = parseDataset(old);
    expect(reopenedOld.ok && reopenedOld.value.issues?.[0]?.text).toBeUndefined();
  });
});
