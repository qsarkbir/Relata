import { describe, expect, it } from 'vitest';
import { parseWorkspace } from './tableView';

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
