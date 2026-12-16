import { describe, expect, it } from 'vitest';
import { parseTableView, parseWorkspace } from './tableView';

describe('view.workspace.timeMetric（D-57 補足、FR-MT-07）', () => {
  it('FR-MT-07: 時点ごとの指標の列とタブを読み、形の崩れた列は捨てる（版を上げない）', () => {
    const r = parseWorkspace({ tab: 'timeMetrics', timeMetric: 'betweenness.value' });
    expect(r.ok && r.value).toMatchObject({ tab: 'timeMetrics', timeMetric: 'betweenness.value' });
    for (const x of ['betweenness', 'a.b.c', '<x>.value', 5, null, 'x'.repeat(70) + '.value']) {
      const bad = parseWorkspace({ timeMetric: x });
      expect(bad.ok && 'timeMetric' in bad.value).toBe(false);
    }
  });
});

describe('view.workspace の読み替え（D-44 補足、D-48 改訂）', () => {
  it('FR-UI-02: 旧版で表を開いて保存したものは、図を出したまま、データ表示の小タブを表に合わせ、帯は畳む', () => {
    const r = parseWorkspace({ mainView: 'graph', tab: 'table', open: true, height: 300 });
    expect(r.ok && r.value).toEqual({
      mainView: 'graph',
      tab: 'timeline',
      open: false,
      height: 300,
      dataTab: 'table',
    });
    const m = parseWorkspace({ tab: 'missing', open: true });
    expect(m.ok && m.value).toMatchObject({ dataTab: 'missing', open: false, tab: 'timeline' });
  });

  it('FR-UI-02: 年表を広げていたものは帯を広げたまま読む', () => {
    const r = parseWorkspace({ tab: 'timeline', open: true });
    expect(r.ok && r.value).toMatchObject({ tab: 'timeline', open: true, dataTab: 'table' });
  });

  it('FR-UI-02: データ表示（mainView: data）と小タブを読み、知らない値は既定に戻す', () => {
    const r = parseWorkspace({ mainView: 'data', dataTab: 'missing' });
    expect(r.ok && r.value).toMatchObject({ mainView: 'data', dataTab: 'missing' });
    const bad = parseWorkspace({ mainView: 'split', dataTab: 'chart' });
    expect(bad.ok && bad.value).toMatchObject({ mainView: 'graph', dataTab: 'table' });
  });
});

describe('view.table の足した列（D-81 の補足）', () => {
  it('FR-TB-01: 既定の列のときだけ extraColumns を読み、壊れた要素と重複は捨てる（版を上げない）', () => {
    const r = parseTableView({
      node: {
        columns: null,
        extraColumns: ['metric:betweenness.value', 3, '', 'metric:betweenness.value'],
      },
      edge: { columns: ['label'], extraColumns: ['x'] },
    });
    expect(r.ok && r.value.node).toEqual({
      sort: null,
      columns: null,
      extraColumns: ['metric:betweenness.value'],
    });
    // 列を明示しているときは、足した列は意味を持たないので読まない。
    expect(r.ok && r.value.edge).toEqual({ sort: null, columns: ['label'] });
  });
});

describe('表の「問題のある行だけ」（D-83）', () => {
  it('FR-TB-01: issuesOnly は true のときだけ読み、往復で同じ形に戻す', () => {
    const r = parseTableView({
      target: 'edge',
      edge: { sort: null, columns: null, issuesOnly: true },
    });
    expect(r.ok && r.value.edge).toEqual({ sort: null, columns: null, issuesOnly: true });
    for (const x of [false, 'true', 1]) {
      const other = parseTableView({ node: { sort: null, columns: null, issuesOnly: x } });
      expect(other.ok && 'issuesOnly' in other.value.node).toBe(false);
    }
  });
});
