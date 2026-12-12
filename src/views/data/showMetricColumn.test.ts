import { afterEach, describe, expect, it } from 'vitest';
import { workspaceStore } from '../../state';
import { showMetricColumn, showNodeColumns } from './showMetricColumn';

afterEach(() => {
  workspaceStore.getState().reset();
});

describe('FR-TB-01: 大きさに選んだ中心性の列を表に出す（D-81）', () => {
  it('FR-TB-01: 列を選んでいないときは、既定の列を固めず「足した列」に加える（M-03）', () => {
    showMetricColumn('betweenness.value');
    const node = workspaceStore.getState().table.node;
    expect(node.columns).toBeNull();
    expect(node.extraColumns).toEqual(['metric:betweenness.value']);
    // 2 回目は重ねない。
    showMetricColumn('betweenness.value');
    expect(workspaceStore.getState().table.node.extraColumns).toEqual(['metric:betweenness.value']);
  });
  it('FR-TB-01: 列を選んであるときは一覧の後ろに足し、既にある列は足さず、他の設定は変えない', () => {
    const ws = workspaceStore.getState();
    ws.patchTable({
      target: 'edge',
      node: { ...ws.table.node, columns: ['label', 'metric:closeness.value'] },
    });
    showMetricColumn('closeness.value');
    expect(workspaceStore.getState().table.node.columns).toEqual([
      'label',
      'metric:closeness.value',
    ]);
    showNodeColumns(['metric:eigenvector.value', 'metric:closeness.value']);
    expect(workspaceStore.getState().table.node.columns).toEqual([
      'label',
      'metric:closeness.value',
      'metric:eigenvector.value',
    ]);
    expect(workspaceStore.getState().table.target).toBe('edge');
  });
});
