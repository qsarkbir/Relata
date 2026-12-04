import { describe, expect, it } from 'vitest';
import type { MetricsResult } from '../../core/metrics';
import type { TimeMetricsResult } from '../../state';
import { columnSeries, metricOfColumn, timeMetricOptions, timeMetricsCsv } from './series';

function point(
  nodeIds: string[],
  betweenness: number[] | null,
  extra: { unstable?: boolean; nodeCount?: number } = {},
): TimeMetricsResult['points'][number] {
  const result: MetricsResult = {
    kind: 'undirected',
    nodeIds,
    node:
      betweenness === null
        ? { betweenness: { ok: false, code: 'unexpected', message: 'x' } }
        : { betweenness: { ok: true, value: betweenness } },
    global: {},
    notes: [],
  };
  return {
    bin: { earliest: 0, latest: 9 },
    nodeCount: extra.nodeCount ?? nodeIds.length,
    edgeCount: 1,
    unstable: extra.unstable ?? false,
    result,
  };
}

describe('FR-MT-07: 時点ごとの指標の値', () => {
  it('FR-MT-07: 選べる列は表の指標と同じ（有向なら入・出、HITS）', () => {
    const undirected = timeMetricOptions('undirected').map((o) => o.id);
    expect(undirected).toContain('betweenness.value');
    expect(undirected).not.toContain('degree.in');
    const directed = timeMetricOptions('directed').map((o) => o.id);
    expect(directed).toEqual(
      expect.arrayContaining(['degree.in', 'degree.out', 'eigenvector.hubs']),
    );
    expect(metricOfColumn('closeness.outgoing')).toBe('closeness');
    // FR-MT-06、D-71: コミュニティは時点ごとに番号が付け直されるので、時点ごとの指標には入れない。
    expect(undirected).not.toContain('community.value');
    expect(directed).not.toContain('community.value');
  });

  it('FR-MT-07: その時点にいないノードは値なし（0 にしない）、失敗した時点は理由を持つ', () => {
    const result: TimeMetricsResult = {
      points: [
        point(['a'], [0.5]),
        point(['a', 'b'], [0.25, 0]),
        point(['a', 'b'], null),
        point([], [], { nodeCount: 0 }),
      ],
      undatedEdges: 0,
    };
    const series = columnSeries(result, 'betweenness.value');
    expect(series.map((p) => [p.values.get('a'), p.values.get('b')])).toEqual([
      [0.5, undefined],
      [0.25, 0],
      [undefined, undefined],
      [undefined, undefined],
    ]);
    expect(series.map((p) => p.failure)).toEqual([null, null, 'unexpected', null]);
  });

  it('FR-MT-07: CSV は横長（行がノード、列が時点）で、いないノードは空欄、不安定な時点は列名に注記', () => {
    const result: TimeMetricsResult = {
      points: [point(['a'], [0.5], { unstable: true }), point(['a', 'b'], [0.25, 0])],
      undatedEdges: 0,
    };
    const csv = timeMetricsCsv({
      series: columnSeries(result, 'betweenness.value'),
      nodes: [
        { id: 'a', label: 'ابن عسكر' },
        { id: 'b', label: '=SUM(A1)' },
      ],
      binLabels: ['1500年〜1509年', '1510年〜1519年'],
      unstableNote: '（値が不安定）',
      failedNote: '（計算できず）',
    });
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv.slice(1).split('\r\n')).toEqual([
      'id,label,1500年〜1509年（値が不安定）,1510年〜1519年',
      'a,ابن عسكر,0.5,0.25',
      // 式に見える文字列は、表計算ソフトで動かないように保護される。
      "b,'=SUM(A1),,0",
      '',
    ]);
  });
});
