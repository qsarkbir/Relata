import { describe, expect, it } from 'vitest';
import type { FilterDef } from '../core/filter';
import type { GeoBBox, GeoSource } from '../core/geo';
import { toNodeTypeId } from '../core/model';
import { buildGeoAreaFilter, isGeoAreaApplied } from './geoAreaFilter';
import { GEO_AREA_FILTER_ID } from './filter/filterIds';

const bbox: GeoBBox = { west: 10, east: 20, south: 30, north: 40 };
const source: GeoSource = { kind: 'geo' };
const place = toNodeTypeId('place');

function existing(missing: 'include' | 'exclude'): FilterDef {
  return { id: GEO_AREA_FILTER_ID, kind: 'geo', bbox, source, missing };
}

describe('地図の矩形からの地理フィルタ', () => {
  it('FR-MP-04: 既存が無いときの欠損の扱いは exclude', () => {
    expect(buildGeoAreaFilter(undefined, bbox, source, undefined).missing).toBe('exclude');
  });
  it('FR-FL-06: 同じ ID の既存フィルタの missing: include を引き継ぐ', () => {
    expect(buildGeoAreaFilter(existing('include'), bbox, source, undefined).missing).toBe(
      'include',
    );
  });
  it('FR-FL-06: 別の種類のフィルタしか無ければ exclude（引き継がない）', () => {
    const other: FilterDef = {
      id: GEO_AREA_FILTER_ID,
      kind: 'text',
      target: 'node',
      query: 'a',
      matching: 'loose',
    };
    expect(buildGeoAreaFilter(other, bbox, source, undefined).missing).toBe('exclude');
  });
  it('FR-MP-04: 仲介の型を passTypes に入れる', () => {
    expect(buildGeoAreaFilter(undefined, bbox, source, place).passTypes).toEqual([place]);
  });
  it('FR-MP-04: 含めるに変えた後も、同じ条件なら適用済みと判定する', () => {
    expect(isGeoAreaApplied(existing('include'), bbox, source, undefined)).toBe(true);
    expect(isGeoAreaApplied(existing('exclude'), bbox, source, undefined)).toBe(true);
  });
  it('FR-MP-04: 矩形・仲介の型が違えば未適用、既存が無ければ未適用', () => {
    expect(isGeoAreaApplied(existing('include'), { ...bbox, north: 41 }, source, undefined)).toBe(
      false,
    );
    expect(isGeoAreaApplied(existing('include'), bbox, source, place)).toBe(false);
    expect(isGeoAreaApplied(undefined, bbox, source, undefined)).toBe(false);
  });
});
