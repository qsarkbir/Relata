/**
 * 表示範囲（`MapViewport`）と MapLibre・deck.gl のカメラの相互の変換、範囲に合わせる計算（FR-MP-01）。
 *
 * 純粋な関数だけ。ズームは MapLibre と deck.gl が共通に使う値（ズーム 0 で世界の幅が 512 px）。
 * 【なぜ】OSM の「ズーム 19」（256 px のタイルの番号）とは 1 つずれる（同じ見え方が MapLibre では 1 小さい）。
 * 保存する `MapViewport.zoom` は、deck.gl の描画と同じ値でそろえたほうが、ノードの座標変換で混乱しない。
 */
// 【TS】`type GeoBBox` のように、波括弧の中で名前の前に `type` を付けると、その名前だけが型の import になる
//       （実行時には消える）。値の `MAX_GEO_LAT` と、同じ import の 1 行にまとめて書ける。
import { MAX_GEO_LAT, MAX_GEO_LON, type GeoBBox } from '../core/geo';
import { mercator } from '../core/layout/geo';
import type { LatLon } from '../core/layout/geo';
import type { MapViewport } from '../core/project/mapView';
import { MAP_MAX_ZOOM, MAP_MIN_ZOOM, type ZoomRange } from './background';

/** ズーム 0 のときの世界の幅（px）。 */
export const WORLD_SIZE_AT_ZOOM_0 = 512;

/**
 * MapLibre に渡すカメラ（中心の [経度, 緯度] とズーム）。
 *
 * 【TS】`[number, number]` は「タプル型」。長さ 2 の配列で、要素ごとに型が決まっている
 * （`number[]` と違い、要素が足りない・多い書き方をコンパイルが止める）。
 * 他の型は `readonly`（書き換え不可）にしているが、ここだけは MapLibre の型（`LngLatLike`）が
 * 読み取り専用でない組を求めるので、`readonly` を付けない。
 */
export interface MapCamera {
  center: [number, number];
  zoom: number;
}

/**
 * 経度を [-180, 180) に折り返す。
 *
 * @param lon - 経度（度）
 * @returns 折り返した経度
 */
export function wrapLongitude(lon: number): number {
  // 【なぜ】範囲内の値はそのまま返す（折り返しの計算で浮動小数点の誤差が入り、往復で値が変わるのを避ける）。
  if (lon >= -180 && lon < 180) return lon;
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

/**
 * 折り返し前の矩形の隅を、地理フィルタで扱える範囲に直す（FR-MP-04）。
 *
 * @param a - 地図上の矩形の一方の隅
 * @param b - 反対側の隅
 * @returns 180° をまたぐときは west > east となる範囲
 */
export function selectionBounds(a: LatLon, b: LatLon): GeoBBox {
  const west = Math.min(a.lon, b.lon);
  const east = Math.max(a.lon, b.lon);
  const allLongitudes = east - west >= 360;
  const wrappedEast = wrapLongitude(east);
  return {
    west: allLongitudes ? -MAX_GEO_LON : wrapLongitude(west),
    // 【なぜ】東端がちょうど日付変更線なら +180° を使う。端が 180° の区間をまたぐ区間にしない。
    east: allLongitudes || wrappedEast === -MAX_GEO_LON ? MAX_GEO_LON : wrappedEast,
    south: clampLatitude(Math.min(a.lat, b.lat)),
    north: clampLatitude(Math.max(a.lat, b.lat)),
  };
}

function clampLatitude(lat: number): number {
  return Math.min(MAX_GEO_LAT, Math.max(-MAX_GEO_LAT, lat));
}

/**
 * 表示範囲を、使える範囲に収める。経度は折り返し、緯度は Web メルカトルの限界、ズームは範囲に丸める。
 *
 * @param v - 表示範囲
 * @param range - ズームの範囲（既定は `MAP_MIN_ZOOM`〜`MAP_MAX_ZOOM`）
 * @returns 収めた表示範囲。数でない値（NaN など）は 0 に倒す
 */
export function clampViewport(
  v: MapViewport,
  range: ZoomRange = { min: MAP_MIN_ZOOM, max: MAP_MAX_ZOOM },
): MapViewport {
  const fin = (n: number): number => (Number.isFinite(n) ? n : 0);
  return {
    lon: wrapLongitude(fin(v.lon)),
    lat: clampLatitude(fin(v.lat)),
    zoom: Math.min(range.max, Math.max(range.min, fin(v.zoom))),
  };
}

/**
 * 表示範囲を MapLibre のカメラに変換する。
 *
 * @param v - 表示範囲
 * @returns カメラ
 */
export function viewportToCamera(v: MapViewport): MapCamera {
  return { center: [v.lon, v.lat], zoom: v.zoom };
}

/**
 * MapLibre のカメラを表示範囲に変換する。経度は [-180, 180) に折り返す。
 *
 * @param camera - 中心とズーム
 * @returns 表示範囲
 */
export function cameraToViewport(camera: MapCamera): MapViewport {
  return { lon: wrapLongitude(camera.center[0]), lat: camera.center[1], zoom: camera.zoom };
}

/**
 * 同じ表示範囲か（描き直しを避けるための比較）。
 *
 * @param a - 表示範囲
 * @param b - 表示範囲
 * @param epsilon - 許す差（既定は 1e-7。経緯度 1 万分の 1 mm 未満、ズーム 1e-7）
 * @returns 同じなら true
 */
export function sameViewport(a: MapViewport, b: MapViewport, epsilon = 1e-7): boolean {
  return (
    Math.abs(a.lon - b.lon) < epsilon &&
    Math.abs(a.lat - b.lat) < epsilon &&
    Math.abs(a.zoom - b.zoom) < epsilon
  );
}

// 緯度から、メルカトルの y（0〜1。北が 0）。
// 出典: Web メルカトル（EPSG:3857）の球面メルカトルの式 y = ln(tan(π/4 + φ/2))（φ は緯度）。
//       Snyder, J. P. (1987) "Map Projections: A Working Manual", USGS Professional Paper 1395, §7（式 7-7）。
//       `mercator` の中心を原点とする度の座標を、世界の幅 1・北端 0 に直す。計算量 O(1)。
function mercatorY(lat: number): number {
  const clamped = clampLatitude(lat);
  return 0.5 + mercator({ lat: clamped, lon: 0 }).y / 360;
}

// メルカトルの y から緯度（上の式の逆。φ = atan(sinh(y'))。Snyder 1987 の式 7-4 に相当）。
function latitudeOfY(y: number): number {
  const n = Math.PI - 2 * Math.PI * y;
  return (180 / Math.PI) * Math.atan(Math.sinh(n));
}

/**
 * 範囲に合わせるときの設定。
 *
 * 【TS】`?` を付けた項目は「省略できる」。使うときの型は `number | undefined` になるので、
 * `options.padding ?? 40` のように、省略されたときの値を決めて使う。
 */
export interface FitOptions {
  /** 地図の枠の幅（px）。 */
  readonly width: number;
  /** 地図の枠の高さ（px）。 */
  readonly height: number;
  /** 範囲の周りの余白（px。既定 40）。 */
  readonly padding?: number;
  /** ズームの上限。点が 1 つのときや極端に狭い範囲で寄りすぎないため（既定 12）。 */
  readonly maxZoom?: number;
  /** ズームの範囲（既定は地図全体の範囲）。 */
  readonly range?: ZoomRange;
  /**
   * 枠のうち、浮いた操作部に隠れる幅（px。上下左右）。範囲はその内側（見える範囲）に収める（D-62）。
   * 【なぜ】左パネルは地図に重ねる（開閉で地図の枠を変えない）ので、枠の全体に収めるとパネルの下に隠れる。
   */
  readonly insets?: {
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
    readonly left: number;
  };
}

/**
 * 緯度経度の範囲がちょうど収まる表示範囲を求める（「全体を表示」と初めて開いたときの表示。FR-MP-01）。
 *
 * 経度 180°をまたぐ範囲（`west > east`）も扱う。点（幅も高さも 0）は、中心をその点にして上限のズームにする。
 * 平面のメルカトル投影で、`幅 px / (512 × 2^ズーム)` が範囲の幅（0〜1）に収まる最大のズームを選ぶ。
 * 計算量は O(1)。
 *
 * 【なぜ】MapLibre の `cameraForBounds` を使わず自前で計算する。WebGL の無い単体テストで確かめられ、
 * 画面の大きさがまだ 0 のとき（隠れたタブ）も、呼び出す側が決めた大きさで計算できるため。
 *
 * @param bbox - 緯度経度の範囲
 * @param options - 枠の大きさ、余白、上限
 * @returns 表示範囲
 */
export function fitViewport(bbox: GeoBBox, options: FitOptions): MapViewport {
  const padding = options.padding ?? 40;
  const range = options.range ?? { min: MAP_MIN_ZOOM, max: MAP_MAX_ZOOM };
  const maxZoom = Math.min(options.maxZoom ?? 12, range.max);
  // 経度 180°をまたぐ範囲は、東端に 360 を足して連続した区間にする。
  const east = bbox.west > bbox.east ? bbox.east + 360 : bbox.east;
  const dx = (east - bbox.west) / 360;
  const yNorth = mercatorY(bbox.north);
  const ySouth = mercatorY(bbox.south);
  const dy = Math.abs(ySouth - yNorth);
  const insets = options.insets ?? { top: 0, right: 0, bottom: 0, left: 0 };
  // 見える範囲が狭すぎる（窓が小さい）ときは、枠の全体を使う。
  const usable =
    options.width - insets.left - insets.right >= 160 &&
    options.height - insets.top - insets.bottom >= 120;
  const inset = usable ? insets : { top: 0, right: 0, bottom: 0, left: 0 };
  const availW = Math.max(1, options.width - inset.left - inset.right - 2 * padding);
  const availH = Math.max(1, options.height - inset.top - inset.bottom - 2 * padding);
  // 範囲が 0 の向きは、その向きで決まるズームを無限大として、他方に任せる。
  const zx = dx > 0 ? Math.log2(availW / (WORLD_SIZE_AT_ZOOM_0 * dx)) : Number.POSITIVE_INFINITY;
  const zy = dy > 0 ? Math.log2(availH / (WORLD_SIZE_AT_ZOOM_0 * dy)) : Number.POSITIVE_INFINITY;
  const zoom = Math.min(range.max, Math.max(range.min, Math.min(zx, zy, maxZoom)));
  // 見える範囲の中心は、枠の中心から (left - right) / 2、(top - bottom) / 2 ずれる。範囲の中心がそこに
  // 来るよう、地図の中心を逆向きにずらす（メルカトルの座標は 0〜1。ズーム z で 1 が WORLD × 2^z px）。
  const scale = WORLD_SIZE_AT_ZOOM_0 * 2 ** zoom;
  const shiftX = (inset.left - inset.right) / 2 / scale;
  const shiftY = (inset.top - inset.bottom) / 2 / scale;
  return {
    lon: wrapLongitude((bbox.west + east) / 2 - shiftX * 360),
    lat: latitudeOfY(Math.min(1, Math.max(0, (yNorth + ySouth) / 2 - shiftY))),
    zoom,
  };
}

/** 地図全体を収めるときの範囲。 */
export const WORLD_BBOX: GeoBBox = {
  west: -MAX_GEO_LON,
  south: -MAX_GEO_LAT,
  east: MAX_GEO_LON,
  north: MAX_GEO_LAT,
};
