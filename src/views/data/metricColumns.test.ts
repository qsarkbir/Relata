import { describe, expect, it } from 'vitest';
import type { MetricsResult } from '../../core/metrics';
import type { GraphNode } from '../../core/model';
import { toNodeId } from '../../core/model';
import { METRIC_COLUMN_PREFIX, metricTableColumns } from './metricColumns';

const result: MetricsResult = {
  kind: 'directed',
  nodeIds: ['a', 'b'],
  global: {},
  notes: [],
  node: {
    degree: { ok: true, value: { total: [1, 2], in: [0, 1], out: [1, 1] } },
    pagerank: { ok: false, code: 'noConvergence', message: 'internal message' },
  },
};

/**
 * 表の行（ノード）。指標の列は ID だけを読む。
 *
 * @param id - ノードの ID
 * @returns ノード
 */
function node(id: string): GraphNode {
  return { id: toNodeId(id), type: 'person', label: id, attrs: {} } as GraphNode; // 理由: 列が読むのは id だけ
}

describe('決定 Q2: ノードごとの指標をデータ表示の表の列にする', () => {
  it('FR-MT-04: 列のキーは metric: の接頭辞を持ち、既定では出さず、数の列にする', () => {
    const columns = metricTableColumns(result);
    const degree = columns.find((c) => c.key === `${METRIC_COLUMN_PREFIX}degree.total`);
    expect(degree).toMatchObject({ numeric: true, defaultVisible: false });
    expect(degree?.cell(node('b'))).toEqual({
      kind: 'values',
      items: [{ kind: 'number', value: 2, significantDigits: 6 }],
    });
    expect(degree?.sortKey(node('a'))).toBe(1);
  });

  it('FR-MT-04: グラフに無いノードと、計算できなかった指標は欠損にする（0 と偽らない）', () => {
    const columns = metricTableColumns(result);
    const degree = columns.find((c) => c.key === `${METRIC_COLUMN_PREFIX}degree.total`);
    const pagerank = columns.find((c) => c.key === `${METRIC_COLUMN_PREFIX}pagerank.value`);
    expect(degree?.cell(node('z'))).toEqual({ kind: 'missing', reason: null });
    expect(degree?.sortKey(node('z'))).toBeNull();
    expect(pagerank?.cell(node('a'))).toEqual({ kind: 'missing', reason: null });
  });

  it('FR-MT-04: 同じ計算結果なら同じ列の配列を返す（表の並べ替えで使い回す）', () => {
    expect(metricTableColumns(result)).toBe(metricTableColumns(result));
  });
});

describe('D-81: 表の指標の値の桁', () => {
  it('FR-MT-04: セルの値は丸めず、表示の有効桁数（6）を添える（レビュー C-02）', () => {
    const r: MetricsResult = {
      kind: 'undirected',
      nodeIds: ['a'],
      global: {},
      notes: [],
      node: { betweenness: { ok: true, value: [0.6000000000000001] } },
    };
    const col = metricTableColumns(r).find(
      (c) => c.key === `${METRIC_COLUMN_PREFIX}betweenness.value`,
    );
    expect(col?.cell(node('a'))).toEqual({
      kind: 'values',
      items: [{ kind: 'number', value: 0.6000000000000001, significantDigits: 6 }],
    });
  });
});
