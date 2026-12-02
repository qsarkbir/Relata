import { describe, expect, it } from 'vitest';
import { MAX_GEO_LAT } from '../core/geo';
import {
  cameraToViewport,
  clampViewport,
  fitViewport,
  sameViewport,
  selectionBounds,
  viewportToCamera,
  wrapLongitude,
  WORLD_BBOX,
} from './viewport';

describe('FR-MP-04: 画面から戻した矩形の地理範囲', () => {
  it('FR-MP-04: ドラッグの方向にかかわらず日付変更線をまたいだ短い方の範囲を保つ', () => {
    const a = { lat: 20, lon: 170 };
    const b = { lat: 10, lon: 190 };
    const expected = { west: 170, east: -170, south: 10, north: 20 };
    expect(selectionBounds(a, b)).toEqual(expected);
    expect(selectionBounds(b, a)).toEqual(expected);
    expect(selectionBounds({ ...a, lon: -190 }, { ...b, lon: -170 })).toEqual(expected);
    expect(selectionBounds({ ...a, lon: -170 }, { ...b, lon: 170 })).toEqual({
      ...expected,
      west: -170,
      east: 170,
    });
  });

  it('FR-MP-04: 360° 以上なら全経度、180° ちょうどの端ならまたがない範囲', () => {
    expect(selectionBounds({ lat: -89, lon: -190 }, { lat: 89, lon: 190 })).toEqual(WORLD_BBOX);
    expect(selectionBounds({ lat: -1, lon: 170 }, { lat: 1, lon: 180 })).toEqual({
      west: 170,
      east: 180,
      south: -1,
      north: 1,
    });
    expect(selectionBounds({ lat: -1, lon: 180 }, { lat: 1, lon: 190 })).toEqual({
      west: -180,
      east: -170,
      south: -1,
      north: 1,
    });
  });
});

describe('FR-MP-01: 表示範囲の変換', () => {
  it('FR-MP-01: 表示範囲とカメラは往復で元に戻る', () => {
    const v = { lon: 44.4, lat: 33.3, zoom: 6.5 };
    expect(cameraToViewport(viewportToCamera(v))).toEqual(v);
  });

  it('FR-MP-01: 経度は [-180, 180) に折り返す', () => {
    expect(wrapLongitude(190)).toBe(-170);
    expect(wrapLongitude(-190)).toBe(170);
    expect(wrapLongitude(180)).toBe(-180);
    expect(wrapLongitude(45)).toBe(45);
  });

  it('FR-MP-01: 緯度・ズームは範囲に収め、数でない値は 0 に倒す', () => {
    expect(clampViewport({ lon: 0, lat: 90, zoom: 30 })).toEqual({
      lon: 0,
      lat: MAX_GEO_LAT,
      zoom: 19,
    });
    expect(clampViewport({ lon: 0, lat: -90, zoom: -3 })).toEqual({
      lon: 0,
      lat: -MAX_GEO_LAT,
      zoom: 0,
    });
    expect(clampViewport({ lon: Number.NaN, lat: Number.NaN, zoom: Number.NaN })).toEqual({
      lon: 0,
      lat: 0,
      zoom: 0,
    });
  });

  it('FR-MP-01: 同じ表示範囲かを、小さな差を許して比べる', () => {
    expect(sameViewport({ lon: 1, lat: 2, zoom: 3 }, { lon: 1 + 1e-9, lat: 2, zoom: 3 })).toBe(
      true,
    );
    expect(sameViewport({ lon: 1, lat: 2, zoom: 3 }, { lon: 1.001, lat: 2, zoom: 3 })).toBe(false);
  });
});

describe('FR-MP-01: 範囲に合わせる（fitBounds の計算）', () => {
  const size = { width: 1000, height: 600, padding: 0 };

  it('FR-MP-01: 世界全体は、幅が収まるズームになる（幅 1024 px でズーム 1）', () => {
    const v = fitViewport(WORLD_BBOX, { width: 1024, height: 4000, padding: 0 });
    expect(v.zoom).toBeCloseTo(1, 6);
    expect(v.lon).toBeCloseTo(0, 6);
    expect(v.lat).toBeCloseTo(0, 6);
  });

  it('FR-MP-01: 範囲の中心を中心にし、範囲がちょうど枠に収まる', () => {
    const bbox = { west: 40, south: 30, east: 50, north: 36 };
    const v = fitViewport(bbox, size);
    expect(v.lon).toBeCloseTo(45, 6);
    // 緯度の中心はメルカトルの中点なので、単純な平均（33）よりわずかに北になる。
    expect(v.lat).toBeGreaterThan(33);
    expect(v.lat).toBeLessThan(33.2);
    // 経度 10° の幅 = 世界の 1/36。1000 px に収まる最大のズーム: log2(1000 / (512/36))。
    const zx = Math.log2(1000 / (512 / 36));
    expect(v.zoom).toBeLessThanOrEqual(zx + 1e-9);
  });

  it('FR-MP-01: 余白の分だけ、ズームが下がる', () => {
    const bbox = { west: 40, south: 30, east: 50, north: 36 };
    const a = fitViewport(bbox, { ...size, padding: 0 });
    const b = fitViewport(bbox, { ...size, padding: 100 });
    expect(b.zoom).toBeLessThan(a.zoom);
  });

  it('FR-MP-01: 点（幅も高さも 0）は、その点を中心に上限のズーム', () => {
    const v = fitViewport({ west: 44, south: 33, east: 44, north: 33 }, { ...size, maxZoom: 10 });
    expect(v.zoom).toBe(10);
    expect(v.lon).toBeCloseTo(44, 6);
    expect(v.lat).toBeCloseTo(33, 6);
  });

  it('FR-MP-01: 既定のズームの上限は 12。それより狭い範囲でも寄りすぎない', () => {
    const v = fitViewport({ west: 44, south: 33, east: 44.0001, north: 33.0001 }, size);
    expect(v.zoom).toBe(12);
  });

  it('FR-MP-01: 180° をまたぐ範囲は、日付変更線をまたいだ区間として扱う', () => {
    // 西 170°、東 -170°（幅 20°）。中心は 180°（= -180°）。
    const v = fitViewport({ west: 170, south: -10, east: -170, north: 10 }, size);
    expect(Math.abs(v.lon)).toBeCloseTo(180, 6);
    // 幅 20° なので、反対側を回る 340° の範囲ではなく、狭い範囲に合わせたズーム。
    expect(v.zoom).toBeGreaterThan(3);
  });

  it('FR-MP-01: 枠が小さくて余白が大きくても、ズームは範囲内に収まる', () => {
    const v = fitViewport(WORLD_BBOX, { width: 10, height: 10, padding: 40 });
    expect(v.zoom).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(v.zoom)).toBe(true);
  });
});

describe('fitViewport の見える範囲（D-62）', () => {
  const bbox = { west: -10, south: 20, east: 30, north: 40 };
  const size = { width: 1280, height: 800, padding: 0 };

  it('D-62: 左に隠れる幅があると、範囲の中心は見える範囲の中央に来る（地図の中心は西へずれる）', () => {
    const plain = fitViewport(bbox, size);
    const inset = fitViewport(bbox, {
      ...size,
      insets: { top: 0, right: 0, bottom: 0, left: 360 },
    });
    // 見える幅が狭いので、ズームは同じか小さい。
    expect(inset.zoom).toBeLessThanOrEqual(plain.zoom);
    // 範囲の中心（経度 10）が見える範囲の中央（枠の中心から右へ 180 px）に来るよう、地図の中心は西へずれる。
    expect(inset.lon).toBeLessThan(10);
    const pxPerDegree = (512 * 2 ** inset.zoom) / 360;
    expect((10 - inset.lon) * pxPerDegree).toBeCloseTo(180, 0);
  });

  it('D-62: 見える範囲が狭すぎるときは、枠の全体を使う', () => {
    const tiny = fitViewport(bbox, {
      width: 400,
      height: 300,
      padding: 0,
      insets: { top: 0, right: 0, bottom: 0, left: 360 },
    });
    expect(tiny).toEqual(fitViewport(bbox, { width: 400, height: 300, padding: 0 }));
  });
});
