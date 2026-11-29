import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { toFilterId } from '../../core/filter';
import type { FilterDef } from '../../core/filter';
import { makeAttrs, toNodeId, toNodeTypeId } from '../../core/model';
import type { Dataset } from '../../core/model';
import { AppliedList } from './AppliedList';

const arabicType = toNodeTypeId('مكان');
const dataset: Dataset = {
  graphMode: 'mixed',
  nodeTypes: [{ id: arabicType, label: 'مكان' }],
  nodes: [
    {
      id: toNodeId('n1'),
      type: arabicType,
      label: 'دمشق',
      attrs: makeAttrs([
        ['lat', { kind: 'value', value: 33.5 }],
        ['lon', { kind: 'value', value: 36.3 }],
      ]),
    },
  ],
  edges: [],
  schema: [
    { key: 'lat', label: 'خط العرض', appliesTo: 'node', valueType: 'number' },
    { key: 'lon', label: 'خط الطول', appliesTo: 'node', valueType: 'number' },
  ],
  meta: { title: 't' },
};
const geo: FilterDef = {
  id: toFilterId('geo-test'),
  kind: 'geo',
  bbox: { west: 30, east: 40, south: 30, north: 40 },
  source: { kind: 'attrs', lat: 'lat', lon: 'lon' },
  missing: 'exclude',
};

// 【なぜ】サーバー描画（renderToStaticMarkup）では、zustand は初期状態を読む（getInitialState）。
// 表示言語は初期値（ja）のままなので、文言の確認は日本語で行う。
function html(filters: readonly FilterDef[]): string {
  return renderToStaticMarkup(
    <AppliedList dataset={dataset} filters={filters} issues={[]} missingExcluded={new Map()} />,
  );
}

describe('適用中の一覧（地理フィルタ）', () => {
  it('NFR-09: アラビア文字の型名・属性名は <bdi> で隔離して出る', () => {
    const out = html([geo]);
    expect(out).toContain('<bdi>مكان</bdi>');
    expect(out).toContain('<bdi>خط العرض</bdi>');
    expect(out).toContain('<bdi>خط الطول</bdi>');
  });
  it('FR-MP-04: 通す型も <bdi> で隔離して出る', () => {
    const out = html([{ ...geo, passTypes: [arabicType] }]);
    expect(out).toContain('<bdi>مكان</bdi>');
  });
  it('FR-MP-04: 解除ボタンの読み上げ文に、対象の型と区切りが含まれる', () => {
    const out = html([geo]);
    const label = /aria-label="([^"]*)"/.exec(out)?.[1] ?? '';
    expect(label).toContain('مكان');
    expect(label).toContain('خط العرض');
    expect(label).toContain('緯度 30〜40°');
    expect(label).toContain('・');
  });
  it('FR-MP-04: 通す型があれば読み上げ文にも含まれる', () => {
    const out = html([{ ...geo, passTypes: [arabicType] }]);
    const label = /aria-label="([^"]*)"/.exec(out)?.[1] ?? '';
    expect(label).toContain('通す仲介の型: مكان');
  });
});
