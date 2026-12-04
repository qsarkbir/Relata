/**
 * エゴネットワークのフィルタの説明文（条件のチップ「エゴ: 名前（2 段）」。T4-00、D-72）。
 */
import { expect, it } from 'vitest';
import { translate } from '../../i18n';
import { toFilterId, type FilterDef } from '../../core/filter';
import { toNodeId } from '../../core/model';
import { filterDataset } from '../../core/filter/fixtures/filterDataset';
import { plainSummary, targetText } from './filterText';
import type { Translate } from './labels';

const ja: Translate = (key, params) => translate('ja', key, params);
const en: Translate = (key, params) => translate('en', key, params);
const nf = new Intl.NumberFormat('ja');

const ego = (
  center: string,
  depth: 1 | 2 | 3,
  direction: 'both' | 'out' | 'in' = 'both',
): FilterDef => ({ id: toFilterId('e'), kind: 'ego', center: toNodeId(center), depth, direction });

it('FR-GR-06: 説明は「エゴ: 名前（n 段）」で、名前は中心のノードのラベル（アラビア文字も元のまま）', () => {
  const ds = filterDataset();
  expect(plainSummary(ja, nf, ds, ego('p2', 2), 'gregorian')).toBe('エゴ: أحمد（2 段）');
  expect(plainSummary(en, nf, ds, ego('p1', 1), 'gregorian')).toBe('Ego: Ahmad (depth 1)');
});

it('FR-GR-06: 向きを指定したときだけ、向きを書き添える', () => {
  const ds = filterDataset();
  expect(plainSummary(ja, nf, ds, ego('p1', 3, 'out'), 'gregorian')).toBe(
    'エゴ: Ahmad（3 段、出る向き）',
  );
  expect(plainSummary(en, nf, ds, ego('p1', 2, 'in'), 'gregorian')).toBe(
    'Ego: Ahmad (depth 2, incoming)',
  );
});

it('FR-GR-06: 中心がデータに無ければ、ID をそのまま出す。対象はノード', () => {
  const ds = filterDataset();
  expect(plainSummary(ja, nf, ds, ego('nobody', 1), 'gregorian')).toBe('エゴ: nobody（1 段）');
  expect(targetText(ja, ego('p1', 1))).toBe('ノード');
});

it('FR-GR-06: 同じラベル（表記の揺れを含む）のノードが他にもあれば、名前に ID を添える', () => {
  const ds = filterDataset();
  const first = ds.nodes[0];
  if (first === undefined) throw new Error('fixture にノードがない');
  const twin = { ...ds, nodes: [...ds.nodes, { ...first, id: toNodeId('twin') }] };
  const { label, id } = first;
  expect(plainSummary(ja, nf, twin, ego(id, 1), 'gregorian')).toBe(
    `エゴ: ${label}（${id}）（1 段）`,
  );
  expect(plainSummary(en, nf, twin, ego(id, 1), 'gregorian')).toBe(
    `Ego: ${label} (${id}) (depth 1)`,
  );
});
