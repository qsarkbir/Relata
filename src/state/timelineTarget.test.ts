import { describe, expect, it } from 'vitest';
import { DEFAULT_TIMELINE } from '../core/project';
import type { Dataset } from '../core/model';
import { sampleDataset } from '../core/model/fixtures/sampleDataset';
import { createDataStore } from './dataStore';
import { withDatedTarget } from './timeAxis';
import { bindTimelineToData, createTimelineStore } from './timelineStore';

/**
 * 見本のデータから、ノードの日付（期間と日付の属性）を除き、エッジにだけ期間を持たせたものを作る。
 *
 * @returns エッジにだけ日付があるデータ
 */
function edgeDatedOnly(): Dataset {
  const ds = sampleDataset();
  const span = ds.nodes.find((n) => n.time?.kind === 'span')?.time;
  if (span === undefined) throw new Error('見本に期間がありません');
  return {
    ...ds,
    schema: ds.schema.filter((def) => def.valueType !== 'date'),
    // 【なぜ】期間（time）を外し、属性も空にする（日付の属性も年表の出どころになるため）。
    nodes: ds.nodes.map((n) => {
      const copy = { ...n, attrs: {} };
      delete copy.time;
      return copy;
    }),
    edges: ds.edges.map((e) => ({ ...e, time: span })),
  };
}

describe('年表の対象を日付のある方に合わせる（FR-TM-01。2026-12-12 のレビュー M-08）', () => {
  it('FR-TM-01: ノードに日付が無くエッジにあれば、対象をエッジにする', () => {
    const ds = edgeDatedOnly();
    expect(withDatedTarget(ds, DEFAULT_TIMELINE).target).toBe('edge');
  });

  it('FR-TM-01: 今の対象に日付があれば、利用者の選んだ対象を保つ（同じ参照）', () => {
    const ds = sampleDataset();
    expect(withDatedTarget(ds, DEFAULT_TIMELINE)).toBe(DEFAULT_TIMELINE);
  });

  it('FR-TM-01: データを入れ替えると、日付のある方へ対象が移る', () => {
    const data = createDataStore();
    const timeline = createTimelineStore();
    bindTimelineToData(timeline, data);
    data.getState().setDataset(edgeDatedOnly());
    expect(timeline.getState().timeline.target).toBe('edge');
  });
});
