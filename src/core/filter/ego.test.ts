/**
 * `ego`（エゴネットワーク）のフィルタの型・parse・check と、構築の前の段階での扱い（T4-00、D-72）。
 *
 * 段数を数える適用（構築・射影の後の段階）は T4-04 で足す。ここでは、型を足しても既存の絞り込みが
 * 変わらないこと、保存の往復と検査ができることを確かめる。
 */
import { describe, expect, it } from 'vitest';
import { toNodeId } from '../model';
import { applyFilters } from './apply';
import { checkFilterState } from './check';
import { fid, filterDataset, sorted, st } from './fixtures/filterDataset';
import { parseFilterState } from './parse';
import { EGO_DEPTHS, EGO_DIRECTIONS, FILTER_KINDS, type FilterDef } from './types';

const ego = (over: Partial<Extract<FilterDef, { kind: 'ego' }>> = {}): FilterDef => ({
  id: fid('e'),
  kind: 'ego',
  center: toNodeId('p2'),
  depth: 2,
  direction: 'both',
  ...over,
});

// 保存した JSON の 1 件のフィルタを書き換えて読み直す。
const parseOne = (f: Record<string, unknown>) =>
  parseFilterState({ filters: [f], edgeRule: 'both-ends', showIsolated: false });

describe('ego のフィルタの型と parse（FR-GR-06、D-72）', () => {
  it('FR-GR-06: 種類の一覧に ego があり、段数は 1〜3、向きは both・out・in', () => {
    expect(FILTER_KINDS).toContain('ego');
    expect(EGO_DEPTHS).toEqual([1, 2, 3]);
    expect(EGO_DIRECTIONS).toEqual(['both', 'out', 'in']);
  });

  it('FR-GR-06 / FR-PJ-01: すべての段数と向きの組が JSON を往復しても同じになる', () => {
    for (const depth of EGO_DEPTHS) {
      for (const direction of EGO_DIRECTIONS) {
        const state = st([ego({ depth, direction })]);
        expect(parseFilterState(JSON.parse(JSON.stringify(state)))).toEqual({
          ok: true,
          value: state,
        });
      }
    }
  });

  it('FR-GR-06: 段数が 1〜3 の整数でなければ、壊れた箇所を返す', () => {
    for (const depth of [0, 4, 1.5, '2', null, undefined]) {
      expect(
        parseOne({ id: 'e', kind: 'ego', center: 'p2', depth, direction: 'both' }),
      ).toMatchObject({ ok: false, path: 'filters[0].depth' });
    }
  });

  it('FR-GR-06: 向きが both・out・in のどれでもなければ、壊れた箇所を返す', () => {
    for (const direction of ['either', '', 1, undefined]) {
      expect(parseOne({ id: 'e', kind: 'ego', center: 'p2', depth: 1, direction })).toMatchObject({
        ok: false,
        path: 'filters[0].direction',
      });
    }
  });

  it('FR-GR-06: 中心が空でない文字列でなければ、壊れた箇所を返す', () => {
    for (const center of ['', 5, undefined]) {
      expect(parseOne({ id: 'e', kind: 'ego', center, depth: 1, direction: 'both' })).toMatchObject(
        { ok: false, path: 'filters[0].center' },
      );
    }
  });

  it('FR-PJ-01: 余分な項目は落とす（__proto__ も引き継がない）', () => {
    const r = parseFilterState(
      JSON.parse(
        '{"filters":[{"id":"e","kind":"ego","center":"p2","depth":3,"direction":"in","x":1,"__proto__":{"y":2}}]}',
      ),
    );
    expect(r).toEqual({ ok: true, value: st([ego({ depth: 3, direction: 'in' })]) });
  });
});

describe('ego のフィルタの検査（FR-GR-06、D-72）', () => {
  it('FR-GR-06: 中心がデータにあれば問題なし', () => {
    expect(checkFilterState(filterDataset(), st([ego()]))).toEqual([]);
  });

  it('FR-GR-06: 中心がデータに無ければ ego-center-missing を報告する（フィルタは落とさない）', () => {
    const state = st([ego({ center: toNodeId('nobody') })]);
    expect(checkFilterState(filterDataset(), state)).toEqual([
      { kind: 'ego-center-missing', filterId: fid('e'), nodeId: 'nobody' },
    ]);
  });

  it('FR-EX-09 / PR #78 M-01: 地点の中心は元のデータで調べない（まとめた後のグラフで調べる）', () => {
    const state = st([ego({ center: toNodeId('@place:["a","city","fes"]') })]);
    expect(checkFilterState(filterDataset(), state)).toEqual([]);
  });
});

describe('ego のフィルタと構築の前の絞り込み（D-72。段数の適用は T4-04）', () => {
  it('FR-GR-06: applyFilters の段階では何も絞らない（ego があってもなくても結果が同じ）', () => {
    const ds = filterDataset();
    const base = applyFilters(ds, st([]));
    const withEgo = applyFilters(ds, st([ego({ depth: 1, direction: 'out' })]));
    expect(sorted(withEgo.nodeIds)).toEqual(sorted(base.nodeIds));
    expect(sorted(withEgo.edgeIds)).toEqual(sorted(base.edgeIds));
    // 欠損の扱いを持たないので、欠損で除いた件数は 0
    expect(withEgo.missingExcluded.get(fid('e'))).toBe(0);
  });
});
