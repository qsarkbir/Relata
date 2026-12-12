import { afterEach, describe, expect, it } from 'vitest';
import { toNodeTypeId, type Dataset } from '../../core/model';
import { workspaceStore } from '../../state';
import { showMetricColumn } from './showMetricColumn';

const dataset: Dataset = {
  graphMode: 'undirected',
  nodeTypes: [{ id: toNodeTypeId('person'), label: '人物' }],
  nodes: [],
  edges: [],
  schema: [],
  meta: { title: 't' },
};

afterEach(() => {
  workspaceStore.getState().reset();
});

describe('FR-TB-01: 大きさに選んだ中心性の列を表に出す（D-81）', () => {
  it('FR-TB-01: 列を選んでいないときは、既定の列の後ろに足す', () => {
    showMetricColumn(dataset, 'betweenness.value');
    const columns = workspaceStore.getState().table.node.columns;
    expect(columns?.at(-1)).toBe('metric:betweenness.value');
    expect(columns?.length).toBeGreaterThan(1);
  });
  it('FR-TB-01: 既にある列は足さず、他の表の設定は変えない', () => {
    const ws = workspaceStore.getState();
    ws.patchTable({
      target: 'edge',
      node: { ...ws.table.node, columns: ['label', 'metric:closeness.value'] },
    });
    showMetricColumn(dataset, 'closeness.value');
    expect(workspaceStore.getState().table.node.columns).toEqual([
      'label',
      'metric:closeness.value',
    ]);
    showMetricColumn(dataset, 'eigenvector.value');
    expect(workspaceStore.getState().table.node.columns).toEqual([
      'label',
      'metric:closeness.value',
      'metric:eigenvector.value',
    ]);
    expect(workspaceStore.getState().table.target).toBe('edge');
  });
});
