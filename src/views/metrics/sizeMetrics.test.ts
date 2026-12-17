import { describe, expect, it } from 'vitest';
import type { MetricsResult } from '../../core/metrics/types';
import {
  centralityValuesOf,
  isCentralitySizeMetric,
  sizeMetricLabel,
  sizeMetricOptions,
} from './sizeMetrics';

const ok = <T>(value: T) => ({ ok: true as const, value });

const undirected: MetricsResult = {
  kind: 'undirected',
  nodeIds: ['a', 'b', 'c'],
  node: {
    betweenness: ok([0, 1, Number.NaN]),
    closeness: ok({ value: [0.5, 1, 0.5] }),
    eigenvector: ok({ kind: 'eigenvector' as const, value: [0.4, 0.8, 0.4] }),
  },
  global: {},
  notes: [],
};

const directed: MetricsResult = {
  kind: 'directed',
  nodeIds: ['a', 'b'],
  node: {
    closeness: ok({ value: [0, 1], outgoing: [1, 0] }),
    eigenvector: ok({ kind: 'hits' as const, hubs: [1, 0], authorities: [0, 1] }),
    betweenness: { ok: false, code: 'unexpected', message: 'x' },
  },
  global: {},
  notes: [],
};

describe('FR-VG-03: 大きさに使える指標（D-81）', () => {
  it('FR-VG-03: 無向では媒介・近接・PageRank・固有ベクトル中心性を選べる（T4-20）', () => {
    const ids = sizeMetricOptions('undirected').map((o) => o.id);
    expect(ids).toEqual([
      'degree',
      'inDegree',
      'outDegree',
      'betweenness.value',
      'closeness.value',
      'pagerank.value',
      'eigenvector.value',
    ]);
  });
  it('FR-VG-03: 有向では近接の入・出、PageRank、HITS のハブ・権威を選べる（D-30、T4-20）', () => {
    const options = sizeMetricOptions('directed');
    expect(options.map((o) => o.id)).toEqual([
      'degree',
      'inDegree',
      'outDegree',
      'betweenness.value',
      'closeness.value',
      'closeness.outgoing',
      'pagerank.value',
      'eigenvector.hubs',
      'eigenvector.authorities',
    ]);
    expect(options.find((o) => o.id === 'closeness.value')?.label).toBe('metrics.inCloseness');
    expect(sizeMetricOptions('mixed').map((o) => o.id)).toEqual(options.map((o) => o.id));
  });
  it('FR-VG-03: 名前は凡例と要約で同じ表から引く', () => {
    expect(sizeMetricLabel('degree')).toBe('graph.degree');
    expect(sizeMetricLabel('closeness.value')).toBe('metrics.closeness');
    expect(sizeMetricLabel('closeness.value', 'directed')).toBe('metrics.inCloseness');
    expect(sizeMetricLabel('eigenvector.hubs')).toBe('metrics.hubs');
    expect(sizeMetricLabel('unknown')).toBeNull();
    expect(isCentralitySizeMetric('betweenness.value')).toBe(true);
    expect(isCentralitySizeMetric('degree')).toBe(false);
  });
  it('FR-VG-03: 計算結果から値を取り、有限でない値は除く', () => {
    expect(centralityValuesOf(null, 'betweenness.value')).toBeNull();
    const b = centralityValuesOf(undirected, 'betweenness.value');
    expect([...(b ?? [])]).toEqual([
      ['a', 0],
      ['b', 1],
    ]);
    // 同じ結果と ID なら同じ写像（図の割り当てを作り直さない）。
    expect(centralityValuesOf(undirected, 'betweenness.value')).toBe(b);
    expect(centralityValuesOf(undirected, 'eigenvector.value')?.get('b')).toBe(0.8);
    expect(centralityValuesOf(directed, 'closeness.outgoing')?.get('a')).toBe(1);
    expect(centralityValuesOf(directed, 'eigenvector.authorities')?.get('b')).toBe(1);
  });
  it('FR-VG-03: 計算できなかった指標や、グラフの種類に無い列は空（すべて欠損）', () => {
    expect(centralityValuesOf(directed, 'betweenness.value')?.size).toBe(0);
    expect(centralityValuesOf(undirected, 'eigenvector.hubs')?.size).toBe(0);
  });
});
