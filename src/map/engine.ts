/**
 * 地図の部品の入口（命令的な API）。素の DOM 要素に、MapLibre GL の地図と deck.gl の重ねを作る
 * （FR-MP-01、FR-MP-06、NFR-02。D-50、D-51、D-52）。
 *
 * React を使わず、views の薄い部品が `import('../map')` で動的に読み込んで呼ぶ。
 * 時間や絞り込みの状態は持たない（設計書 §9.2、D-17）。持つのは、地図の見た目の状態
 * （背景、表示範囲）だけで、保存と共有は呼ぶ側（state）が行う。
 *
 * 【なぜ】deck.gl は `interleaved: false`（MapLibre と別の canvas に重ねる）で使う。
 * 同じ WebGL の文脈に混ぜる方式は、MapLibre 本体の更新に deck.gl が追随する必要があり、
 * 不具合の切り分けが難しい。別の canvas なら互いの描画に干渉せず、地図を平面で使う（D-54）本機能では
 * 層の前後の入れ替えも要らない。PNG の書き出し（T3-06b）は、2 枚の canvas を重ねて描き直す。
 */
// 【TS】`import type { … }` は型だけの import。実行時には消えるので、deck.gl の本体を余計に読み込まない
//       （`verbatimModuleSyntax` が、型だけの import に `type` を付けることを求める）。
import { Map as MapLibreMap, setWorkerUrl } from 'maplibre-gl';
// 【TS】`?url` は Vite の機能で、ファイルの中身ではなく、出力した後の URL（文字列）を受け取る import。
//       型は `vite/client` が `string` として宣言している。
// 【なぜ】MapLibre 6 の Worker は、既定では「自分の隣の maplibre-gl-worker.mjs」を探す。Vite がまとめた後は
//   隣に無く 404 になるので、`?url` でファイルを出力に含めて、その場所を教える（外部への通信ではなく同じサイトの中）。
//   Worker の本体は他のファイルを import しない 1 つのファイルなので、`?url` で足りる。
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MapboxOverlay } from '@deck.gl/mapbox';
import type { PickingInfo } from '@deck.gl/core';
import type { GeoBBox } from '../core/geo';
import type { MapViewport } from '../core/project/mapView';
import { weightsFor } from '../render/bundling/bundleGraph';
import type { LegendSpec } from '../render/scene/build';
import type { Scene } from '../render/scene/types';
import {
  attributionFor,
  buildStyle,
  resolveBackground,
  MAP_ZOOM_RANGE,
  type BackgroundKind,
  type BackgroundSetting,
  type BackgroundTexts,
  type MapAttribution,
  type ResolvedBackground,
} from './background';
import {
  cameraToViewport,
  clampViewport,
  fitViewport,
  sameViewport,
  selectionBounds,
  viewportToCamera,
  WORLD_BBOX,
} from './viewport';
import type { FitOptions } from './viewport';
import {
  buildMapScene,
  mapLabels,
  updateMapGeometry,
  type MapNetwork,
  type MapScene,
} from './scene';
import { networkLayers, type MapPick } from './networkLayers';
import { createLabelOverlay } from './labelOverlay';
import {
  buildMapFigure,
  mapFigureScene,
  attributionTexts,
  type MapFigureInput,
  parseLand,
  type LandPolygons,
  type MapFigure,
  type MapFigureOptions,
} from './exportSvg';
import { composeMapPng, drawDeckLayers, type MapPngResult, type MapPngSizer } from './exportPng';
import { timeWindowOf, type TimeSettings } from '../core/time';
import {
  indexMapPlayback,
  degreeRadius,
  constantTripDays,
  mapPlaybackFrame,
  sameMapTime,
  type MapPlaybackFrame,
  type MapPlaybackOptions,
  type MapPlaybackVisibility,
  type MapTimeIndex,
} from './playback';
import './map.css';

// 絶対 URL にして渡す（基準の違う場所から読まれても迷わないように）。モジュールを読んだときに 1 回だけ。
setWorkerUrl(new URL(workerUrl, document.baseURI).href);

// 【TS】`import.meta.env.BASE_URL` も Vite が埋め込む値（`vite.config.ts` の `base`。型は `vite/client`）。

/** 簡易背景の GeoJSON の、サイト内の場所（`public/geo/`。D-51）。 */
const LAND_PATH = 'geo/land-50m.geojson';

// 【TS】文字列リテラルの共用体型。理由の綴りを間違えるとコンパイルエラーになる。
/** 地図を作れなかった理由。 */
export type MapUnavailableReason =
  /** この環境で WebGL2 が使えない（MapLibre 6 は WebGL2 が必須）。 */
  | 'webgl2-unavailable'
  /** WebGL2 はあるが、地図の初期化に失敗した。 */
  | 'init-failed';

/** 表示範囲の変化の段階。`move` は動いている間（毎フレーム）、`end` は止まったとき。 */
export type ViewportPhase = 'move' | 'end';

/** 表示範囲の変化を受け取る関数。 */
export type ViewportListener = (viewport: MapViewport, phase: ViewportPhase) => void;

/** 地図の実行中の問題。画面の知らせに使う。 */
export interface MapEngineError {
  /** `tile`: タイルの取得に失敗、`land`: 簡易背景のデータの取得に失敗、`other`: そのほか。 */
  readonly kind: 'tile' | 'land' | 'other';
  readonly message: string;
}

/** `createMapEngine` の設定。 */
export interface MapEngineOptions {
  /** 背景の設定。`view.map` の `background` と `customTiles` をそのまま渡せる。 */
  readonly background: BackgroundSetting;
  /** 背景まわりの文言（簡易背景の帰属表示の文、「地図の誤りを報告」のリンク）。 */
  readonly texts?: BackgroundTexts;
  /**
   * 最初の表示範囲。null か省略なら、世界全体を枠に収める。
   * 【なぜ】null は「データに合わせる」を意味する（`MapViewSettings.viewport`）。
   * データに合わせる計算は、座標を知っている呼ぶ側が `fitBounds` で行う。
   */
  readonly viewport?: MapViewport | null;
  /**
   * `viewport` が null のときの、最初に収める緯度経度の範囲（データの座標の範囲）。省略すれば世界全体。
   * 【なぜ】作ってから `fitBounds` で動かすと、最初の表示（世界全体）のタイルを 1 段ぶん余計に取りに行く
   * （OSM への無駄な要求になる。D-51）。最初から正しい範囲で作れば、取るのは表示する段だけで済む。
   */
  readonly initialBounds?: GeoBBox;
  /**
   * `initialBounds` を収めるときの、浮いた操作部に隠れる幅（px）。見える範囲に収める（D-62）。
   */
  readonly initialInsets?: FitOptions['insets'];
  /** 実行中の問題の通知（タイルや簡易背景のデータの取得の失敗）。 */
  readonly onError?: (error: MapEngineError) => void;
  /** Shift ＋ ドラッグで選んだ地理範囲の通知。 */
  readonly onSelectArea?: (bbox: GeoBBox) => void;
  /** 簡易背景のデータの URL を差し替える（既定は `public/geo/land-50m.geojson`）。 */
  readonly landUrl?: string;
}

/** `fitBounds` の設定。 */
export interface FitBoundsOptions {
  /** 余白（px。既定 40）。 */
  readonly padding?: number;
  /** ズームの上限（既定 12。点が 1 つのときに寄りすぎないため）。 */
  readonly maxZoom?: number;
  /** 枠のうち、浮いた操作部に隠れる幅（px）。範囲はその内側に収める（D-62）。 */
  readonly insets?: FitOptions['insets'];
}

/** 凡例だけの書き出しで渡す、画面の背景の情報（出典表記の行を決める）。 */
export interface MapLegendScreen {
  /** 画面の背景の種類。 */
  readonly background: BackgroundKind;
  /** 画面の右下の帰属表示の文字（`© OpenStreetMap contributors` など。リンクの案内は除く）。 */
  readonly attribution: readonly string[];
}

/** 地図の部品の操作。 */
export interface MapEngine {
  /**
   * 背景を切り替える。簡易背景に切り替えたときだけ、陸地のデータを読み込む。
   *
   * @param background - 背景の設定
   * @param texts - 文言（省略すると、作ったときの文言のまま）
   * @returns 解決結果。`problem` が付けば、利用者のタイルが使えない（海の色だけを描く）
   */
  setBackground(background: BackgroundSetting, texts?: BackgroundTexts): ResolvedBackground;
  /** 今の帰属表示（右下に出ているもの。書き出しの画像に入れるときに使う）。 */
  getAttribution(): MapAttribution;
  /**
   * 表示範囲を設定する（通知は出さない。呼んだ側が自分で決めた値なので、戻ってこない）。
   *
   * @param viewport - 表示範囲（範囲外は収める）
   */
  setViewport(viewport: MapViewport): void;
  /** 今の表示範囲。 */
  getViewport(): MapViewport;
  /**
   * 緯度経度の範囲を枠に収める（「全体を表示」と初めて開いたときの表示）。通知は出さない。
   *
   * @param bbox - 範囲（`west > east` は 180° をまたぐ）
   * @param options - 余白、ズームの上限
   * @returns 実際の表示範囲（枠の大きさと地図の制約で収めた後の値。保存するのはこれ）
   */
  fitBounds(bbox: GeoBBox, options?: FitBoundsOptions): MapViewport;
  /**
   * 表示範囲の変化（利用者の操作と、ズームの操作）を受け取る。`setViewport` と `fitBounds` では呼ばれない。
   *
   * @param listener - 受け取る関数
   * @returns 受け取りをやめる関数
   */
  onViewportChange(listener: ViewportListener): () => void;
  /** ズームを 1 段階上げる（操作ボタン用）。 */
  zoomIn(): void;
  /** ズームを 1 段階下げる（操作ボタン用）。 */
  zoomOut(): void;
  /** 枠の大きさに合わせ直す。枠の大きさが変わったとき（タブの切り替えで見えたときなど）に呼ぶ。 */
  resize(): void;
  /**
   * 地図に描くグラフと選択を差し替える。
   *
   * @param network - 地図に描くデータ
   * @param onPick - 地図上で押したノードかエッジ（背景なら null）
   */
  setNetwork(network: MapNetwork, onPick: (pick: MapPick | null) => void): void;
  /**
   * 日付の索引や再生中の見た目を設定する。時刻そのものは共有の時計から受け取る。
   * @param options - 日付の出どころ、区切り、表示の設定
   * @param time - 共有の現在時刻
   */
  setPlayback(options: MapPlaybackOptions, time: TimeSettings): void;
  /**
   * 共有の時計が進んだとき、地図の表示を更新する。ここで時刻は進めない。
   * @param time - 共有の現在時刻
   */
  setTime(time: TimeSettings): void;
  /** 今描いている濃さを渡し、以後の変化を通知する。戻り値は購読を解く。 */
  onPlaybackVisibility(listener: (visibility: MapPlaybackVisibility | null) => void): () => void;
  /**
   * 画面と同じ表示範囲の、書き出し用の図（SVG と、PNG の部品）を作る（FR-OUT-06、D-60）。
   * 簡易背景の陸地は、このサイトの `public/geo/` から読む（外部には通信しない）。
   *
   * 【TS】`Omit<T, 'land'>` は T から項目 `land` を除いた型。陸地は engine が読むので、呼ぶ側は渡さない。
   *
   * @param options - 図の題と、凡例の作り方
   * @returns 図
   * @throws 地図にデータがまだ無い、枠の大きさが 0、陸地を読めないとき
   */
  exportFigure(options: Omit<MapFigureOptions, 'land'>): Promise<MapFigure>;
  /**
   * 画面と同じ地図を PNG にする。背景がタイルのときは、タイルを新しく取りに行かず、今のタイルを拡大して使う。
   *
   * 【TS】`A & B` は「交差型」。図の指定（`Omit<…>`）に、PNG だけの項目（倍率と画素数の関数）を足した型。
   *
   * @param options - 図の題、凡例の作り方、倍率、画素数を決める関数
   * @returns PNG と、合成の記録
   * @throws 地図にデータがまだ無い、枠の大きさが 0、描けないとき
   */
  exportPng(
    options: Omit<MapFigureOptions, 'land'> & { scale: number; sizeFor: MapPngSizer },
  ): Promise<MapPngResult>;
  /**
   * 凡例と出典表記だけを書き出すための材料を作る（FR-OUT-09）。陸地もタイルも読まない（同期）。
   *
   * 図の書き出しと同じ写しから、図に載る点と線のシーンを作り、`legendFor` に渡す。
   *
   * @param legendFor - 凡例の指定を作る関数。図に載る点と線のシーンと、画面の背景（種類と帰属表示の文字）を受け取る
   * @returns 凡例の指定と、凡例の文字の幅を測る関数（地図の凡例の欄と同じ）。出すものが無ければ undefined
   * @throws 地図にデータがまだ無い、枠の大きさが 0 のとき
   */
  exportLegend(
    legendFor: (figure: Scene, screen: MapLegendScreen) => LegendSpec | undefined,
  ): { spec: LegendSpec; textWidth: (text: string) => number } | undefined;
  /**
   * 今の背景の種類（`resolveBackground` の結果）。利用者のタイルが使えない（空・不正な URL）ときは `custom-empty`。
   * 【なぜ】views が設定から自分で判定し直すと、不正な URL の扱いが食い違うため、engine の判定をそのまま使う。
   */
  backgroundKind(): BackgroundKind;
  /** 表示中のタイルなどを読み終えたか（テストの待ち合わせ用）。 */
  isLoaded(): boolean;
  /** 地図を壊して、DOM と WebGL の資源を解放する。何度呼んでもよい。 */
  destroy(): void;
}

/**
 * `createMapEngine` の結果。
 *
 * 【TS】`ok` の値で分かれる「判別共用体」。`if (r.ok)` の枝では `r.engine` が、else の枝では
 * `r.reason` が読める。成功のときに理由を、失敗のときに操作を読む誤りを、型が防ぐ。
 * 各項目の `readonly` は、作った後に書き換えられない印（呼ぶ側が結果を壊さないように）。
 */
export type MapEngineResult =
  | { readonly ok: true; readonly engine: MapEngine }
  | { readonly ok: false; readonly reason: MapUnavailableReason };

/**
 * WebGL2 が使えるかを、使い捨ての canvas で確かめる。
 *
 * @returns 使えれば true
 */
function hasWebGL2(): boolean {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2');
  if (gl === null) return false;
  // 【なぜ】確かめるだけに使った文脈をすぐ手放す（ブラウザが同時に持てる文脈の数には上限がある）。
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return true;
}

/**
 * 簡易背景のデータの絶対 URL を作る。
 *
 * 【なぜ】MapLibre は GeoJSON を Worker で読み、Worker からの相対 URL は基準がずれるので、絶対にしておく。
 * `import.meta.env.BASE_URL` は Vite の `base`（相対の `./`。D-93）なので、開いているページの場所を基準に解決する。
 *
 * @returns 絶対 URL
 */
function defaultLandUrl(): string {
  return new URL(`${import.meta.env.BASE_URL}${LAND_PATH}`, document.baseURI).href;
}

/**
 * 帰属表示の要素の中身を作り直す（`textContent` で入れる。利用者の文を HTML として解釈しない）。
 * @param el - 帰属表示の要素
 * @param attribution - 表示する部品
 */
function renderAttribution(el: HTMLElement, attribution: MapAttribution): void {
  el.replaceChildren();
  attribution.forEach((part, i) => {
    if (i > 0) el.append(' | ');
    if (part.href === undefined) {
      const span = document.createElement('span');
      span.textContent = part.text;
      el.append(span);
    } else {
      const a = document.createElement('a');
      a.href = part.href;
      a.textContent = part.text;
      a.target = '_blank';
      a.rel = 'noopener';
      el.append(a);
    }
  });
}

/**
 * 地図の部品を作る。
 *
 * 作った時点で、選んだ背景のタイル（または簡易背景のデータ）の取得が始まる。呼ぶ前には通信しない（NFR-02）。
 * 地図は平面で、傾き・回転を使わない。`container` には、大きさが決まった（幅と高さが 0 でない）要素を渡す。
 * 大きさの変化は、中で `ResizeObserver` が見て合わせる（`container-type: size` の枠の中でも動く）。
 *
 * @param container - 地図を入れる要素（呼ぶ側が持つ。中身は地図が管理する）
 * @param options - 設定
 * @returns 操作、または作れなかった理由
 *
 * @example
 * ```ts
 * const r = createMapEngine(el, { background: { background: 'osm', customTiles: { url: '', attribution: '' } } });
 * if (r.ok) { r.engine.fitBounds(bbox); r.engine.onViewportChange((v, phase) => { if (phase === 'end') save(v); }); }
 * ```
 */
export function createMapEngine(
  container: HTMLElement,
  options: MapEngineOptions,
): MapEngineResult {
  if (!hasWebGL2()) return { ok: false, reason: 'webgl2-unavailable' };

  const landUrl = options.landUrl ?? defaultLandUrl();
  let texts: BackgroundTexts = options.texts ?? {};
  let setting = options.background;
  let styleKey = '';
  const range = MAP_ZOOM_RANGE;
  const initial = clampViewport(
    options.viewport ??
      fitViewport(options.initialBounds ?? WORLD_BBOX, {
        ...sizeOf(container),
        range,
        ...(options.initialInsets === undefined ? {} : { insets: options.initialInsets }),
      }),
    range,
  );

  let map: MapLibreMap;
  try {
    const style = buildStyle(setting, { landUrl });
    styleKey = JSON.stringify(style);
    map = new MapLibreMap({
      container,
      style,
      ...viewportToCamera(initial),
      minZoom: range.min,
      maxZoom: range.max,
      // 平面の地図: 傾きと回転は使わない（D-54）。
      pitch: 0,
      minPitch: 0,
      maxPitch: 0,
      bearing: 0,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      // 180° の両側を一度に囲むために世界を横につなぐ。deck.gl もこの設定を読んで図を繰り返す。
      renderWorldCopies: true,
      boxZoom: {
        // 【なぜ】MapLibre の矩形表示・中断・クリック抑止を使う。完了時の既定の拡大だけを選択に差し替える。
        boxZoomEnd: (current, start, end) => {
          const { width, height } = sizeOf(container);
          // 地図の外で放しても、囲んだ範囲を表示枠の内側に限る。
          const x = (n: number): number => Math.min(width, Math.max(0, n));
          const y = (n: number): number => Math.min(height, Math.max(0, n));
          if (Math.abs(x(start.x) - x(end.x)) <= 3 || Math.abs(y(start.y) - y(end.y)) <= 3) return;
          const a = current.unproject([x(start.x), y(start.y)]);
          const b = current.unproject([x(end.x), y(end.y)]);
          options.onSelectArea?.(
            selectionBounds({ lat: a.lat, lon: a.lng }, { lat: b.lat, lon: b.lng }),
          );
        },
      },
      // 【なぜ】大きさの追随は、下の ResizeObserver が通知を出さずに行う。MapLibre 自身の追随
      //   （window と枠の監視）は、利用者の操作と見分けのつかない move を出すので切る。
      trackResize: false,
      // 帰属表示は自前の要素で出す。MapLibre のロゴと部品は使わない。
      attributionControl: false,
      maplibreLogo: false,
      // 【なぜ】表示中のタイルを、期限が切れたからと裏で取り直さない（不要な再取得を増やさない。D-51）。
      //   取り直すときは、ブラウザの HTTP キャッシュが条件つきの要求で確かめる（こちらは見出しを足さない）。
      refreshExpiredTiles: false,
      // ズーム中、まだ届いていない遠い段のタイルの取得は取り消す（既定どおり。明示して、変えないようにする）。
      cancelPendingTileRequestsWhileZooming: true,
    });
  } catch {
    return { ok: false, reason: 'init-failed' };
  }
  // 回転の操作を切る（キーボードの Shift+矢印、2 本指の回転）。
  map.keyboard.disableRotation();
  map.touchZoomRotate.disableRotation();

  let onPick: ((pick: MapPick | null) => void) | null = null;
  const overlay = new MapboxOverlay({
    interleaved: false,
    layers: [],
    // 平面の図形は、深さではなく層の順で重ねる。点は線の上に表示され、選択でも先に当たる。
    parameters: { depthWriteEnabled: false, depthCompare: 'always' },
    pickingRadius: 3,
    // 【TS】deck.gl の `PickingInfo<T>` の `T` は、当たった行（`info.object`）の型。地図の層はどれも
    //       `pick` を持つ行（`Line`、`Area`、`Dot`）を渡しているので、`{ pick: MapPick }` に狭めて読む。
    //       層ごとの行の型が違うので、共通の部分だけを宣言した（`as` で行の型を偽らない）。背景（何も
    //       当たらない）のときは `object` が無いので、null を返して選択の解除に使う。
    onClick: (info: PickingInfo<{ readonly pick: MapPick }>) => {
      onPick?.(info.object?.pick ?? null);
    },
  });
  map.addControl(overlay);
  const clearSelection = (e: KeyboardEvent): void => {
    // 矩形を描いている間の Escape は MapLibre が操作の中断に使う。
    if (e.key === 'Escape' && !map.boxZoom.isActive()) onPick?.(null);
  };
  map.getCanvas().addEventListener('keydown', clearSelection);
  const labelOverlay = createLabelOverlay(container);
  let network: MapNetwork | null = null;
  let baseScene: MapScene | null = null;
  let scene: MapScene | null = null;
  let draw: ReturnType<typeof networkLayers> | null = null;
  let playback: MapPlaybackOptions | null = null;
  let timeIndex: MapTimeIndex | null = null;
  let radius: (degree: number) => number = () => 0;
  let time: TimeSettings | null = null;
  let frame: MapPlaybackFrame | null = null;
  const visibilityListeners = new Set<(visibility: MapPlaybackVisibility | null) => void>();
  let excluded = new Set<string>();
  let bandWeights: Float64Array | undefined;
  let labelFrame: number | null = null;
  const scheduleLabels = (): void => {
    if (labelFrame !== null || network === null) return;
    labelFrame = requestAnimationFrame(() => {
      labelFrame = null;
      if (scene === null || network === null) return;
      labelOverlay.update(
        mapLabels(
          scene,
          network,
          readViewport(map),
          sizeOf(container),
          labelOverlay.textWidth,
          frame,
        ),
      );
    });
  };
  const indexTime = (): void => {
    if (network === null || playback === null) return;
    timeIndex = indexMapPlayback(network.graph, network.positions, playback.dates, playback.axis);
    radius = degreeRadius(timeIndex, playback.nodeSize);
  };
  // 層を作り直して deck.gl に渡す。選択だけが変わったときは、図形（scene）を作らずにここだけを呼ぶ。
  const paint = (): void => {
    if (network === null || scene === null) return;
    draw ??= networkLayers(scene.zoom);
    overlay.setProps({ layers: draw(scene, frame, network) });
  };
  const refresh = (): void => {
    if (network === null || baseScene === null || scene === null) return;
    const window =
      time === null || playback === null ? null : timeWindowOf(time, playback.calendar);
    const previous = frame;
    frame =
      window !== null && playback !== null && timeIndex !== null
        ? mapPlaybackFrame(
            timeIndex,
            window,
            playback.settings,
            radius,
            previous,
            // 「一定」の粒子は、再生の速度からデータの日数に直す（FR-EX-11）。書き出しもこのコマを使う。
            time === null
              ? null
              : constantTripDays(playback.settings, time.speed, playback.calendar),
          )
        : null;
    const bundle = network.bundled;
    let weightsChanged = false;
    if (bundle !== undefined && scene.bundle?.style === 'bands') {
      const nextExcluded = new Set<string>();
      if (frame !== null)
        for (const [id, level] of frame.opacity)
          if (level === 0 && bundle.graph.edgeIndex.has(id)) nextExcluded.add(id);
      // 時刻が進んでも、現れているエッジの集合が同じコマでは帯の頂点を作り直さない。
      if (
        excluded.size !== nextExcluded.size ||
        [...excluded].some((id) => !nextExcluded.has(id))
      ) {
        excluded = nextExcluded;
        bandWeights =
          excluded.size === 0
            ? undefined
            : weightsFor(
                bundle.graph,
                [...bundle.graph.edgeIndex.keys()].filter((id) => !excluded.has(id)),
              );
        weightsChanged = true;
      }
    }
    if (
      frame?.radii !== previous?.radii ||
      weightsChanged ||
      (draw === null && (frame?.radii.size ?? 0) > 0)
    ) {
      scene = updateMapGeometry(
        baseScene,
        scene,
        frame?.radii,
        bundle === undefined || bandWeights === undefined
          ? bundle
          : { ...bundle, weights: bandWeights },
      );
    }
    paint();
    if (frame?.opacity !== previous?.opacity || frame?.fadedNodes !== previous?.fadedNodes)
      for (const listener of visibilityListeners) listener(frame);
    if (network.labels === 'all' || (network.labels === 'selected' && network.selected.size > 0)) {
      const ids = network.labels === 'all' ? network.positions.keys() : network.selected;
      for (const id of ids) {
        if (
          previous?.radii.get(id) !== frame?.radii.get(id) ||
          previous?.fadedNodes.has(id) !== frame?.fadedNodes.has(id)
        ) {
          scheduleLabels();
          break;
        }
      }
    }
  };
  const rebuildScene = (): void => {
    if (network === null) return;
    baseScene = buildMapScene(network, map.getZoom());
    scene = baseScene;
    excluded = new Set();
    bandWeights = undefined;
    draw = null;
    refresh();
  };

  const attributionEl = document.createElement('div');
  attributionEl.className = 'relata-map-attribution';
  attributionEl.dataset.mapAttribution = '';
  container.append(attributionEl);
  const showAttribution = (): MapAttribution => {
    const a = attributionFor(setting, texts);
    renderAttribution(attributionEl, a);
    return a;
  };
  let attribution = showAttribution();

  // 表示中のタイルを読んでいる間は、枠に `aria-busy="true"` を付ける（読み終えて静止したら false）。
  // 【なぜ】MapLibre は画像の要求を同時に 16 件までしか出さず、残りは前の要求が返るのを待ってから出す。
  //   そのため要求は 2 回以上に分かれて届き、間が 1 秒を超えることもある。E2E が「要求の数がしばらく
  //   変わらない」ことで読み込みの終わりを推し量ると、後の組を取りこぼす（地図の書き出しの E2E が時々
  //   落ちた原因）。MapLibre 自身の `idle`（タイルを読み終え、動きもフェードも終わった）を外から見える
  //   形にして、テストはそれを待つ。`aria-busy` は「中身を更新中」を支援技術に伝える属性で、意味も合う。
  container.setAttribute('aria-busy', 'true');
  const markBusy = (): void => {
    container.setAttribute('aria-busy', 'true');
  };
  map.on('dataloading', markBusy);
  map.on('movestart', markBusy);
  map.on('idle', () => {
    container.setAttribute('aria-busy', 'false');
  });

  // 呼ぶ側の操作による動きは通知しない（戻ってきて循環するのを避ける）。
  let silent = false;
  const listeners = new Set<ViewportListener>();
  const emit = (phase: ViewportPhase): void => {
    if (silent || listeners.size === 0) return;
    const v = readViewport(map);
    for (const l of listeners) l(v, phase);
  };
  map.on('move', () => {
    scheduleLabels();
    emit('move');
  });
  map.on('moveend', () => {
    // パンは位置をずらすだけ。ズームが確定したら、縁の切断、矢じりと帯の幅だけ作り直す。
    if (scene !== null && scene.zoom !== map.getZoom()) rebuildScene();
    scheduleLabels();
    emit('end');
  });

  // 【なぜ】タイルは 1 枚ごとに失敗を出す（404 なら画面のタイル数だけ）。同じ背景の同じ種類の失敗は
  //   最初の 1 回だけ伝える（画面の知らせが洪水にならないように）。背景を変えたら数え直す。
  const reported = new Set<MapEngineError['kind']>();
  map.on('error', (e) => {
    if (options.onError === undefined) return;
    const cause: unknown = e.error;
    const message = cause instanceof Error ? cause.message : 'unknown error';
    // 【TS】`'sourceId' in e` は「型ガード」。イベントの型は取得元を持つとは限らないので、
    //       持っているかを実行時に確かめ、true の枝で `e.sourceId` を読めるようにする（`as` を使わない）。
    const sourceId: unknown = 'sourceId' in e ? e.sourceId : undefined;
    const kind = sourceId === 'tiles' ? 'tile' : sourceId === 'land' ? 'land' : 'other';
    if (reported.has(kind)) return;
    reported.add(kind);
    options.onError({ kind, message });
  });

  // 枠の大きさの変化に追随する。
  // 【なぜ】大きさの変化で MapLibre が出す move の通知は、利用者の操作ではないので伝えない。
  //   伝えると、呼ぶ側が「表示範囲を利用者が決めた」と受け取り、「データに合わせる」（null）を失う。
  //   MapLibre 6 の `trackResize` は枠の大きさも見るが、その resize が出す move は止められないので、
  //   自前の ResizeObserver に任せる。
  const resizeSilently = (): void => {
    const was = silent;
    silent = true;
    try {
      map.resize();
      scheduleLabels();
    } finally {
      silent = was;
    }
  };
  const observer = new ResizeObserver(resizeSilently);
  observer.observe(container);

  let destroyed = false;

  // 書き出し用の陸地（簡易背景）。1 度だけ読み、同じサイトの `public/geo/` から取る。
  let landPromise: Promise<LandPolygons | null> | null = null;
  const loadLand = (): Promise<LandPolygons | null> => {
    landPromise ??= fetch(landUrl)
      .then((response) => {
        if (!response.ok) throw new Error(`land: ${String(response.status)}`);
        return response.json() as Promise<unknown>;
      })
      .then(parseLand);
    // 失敗は次の書き出しで読み直せるよう、記憶を捨てて伝える。
    landPromise.catch(() => {
      landPromise = null;
    });
    return landPromise;
  };
  // 書き出しの元になる画面の状態を、1 度だけ読む（同期。途中で await しない）。
  // 【なぜ】再生中は、待っている間にコマが進む。ラベルと凡例の SVG と、deck.gl の点と線は、同じ 1 つの
  // 写しから作る（別のコマが 1 枚に重ならないように）。PNG のやり直しも、この写しを使い続ける。
  const takeSnapshot = (): MapFigureInput => {
    if (destroyed) throw new Error('map is destroyed');
    const size = sizeOf(container);
    if (network === null || scene === null || size.width === 0 || size.height === 0)
      throw new Error('map is not ready');
    return {
      scene,
      network,
      viewport: readViewport(map),
      size,
      frame,
      textWidth: labelOverlay.textWidth,
      background: resolveBackground(setting).kind,
      screenAttribution: attribution,
    };
  };
  // 陸地を読み終えてから写しを取る（陸地を待つ間に画面が動くので、写しは待った後に取る）。
  const landThenSnapshot = async (): Promise<{
    snapshot: MapFigureInput;
    land: LandPolygons | null;
  }> => {
    if (destroyed) throw new Error('map is destroyed');
    const land = await loadLand();
    return { snapshot: takeSnapshot(), land };
  };
  const isTiled = (kind: BackgroundKind): boolean => kind === 'osm' || kind === 'custom';
  // 待っている間に `destroy()` されたら、待ちを失敗にして終わらせる。
  const pendingCaptures = new Set<(error: Error) => void>();
  // MapLibre の今の canvas を、表示中のタイルを読み終えた描画の直後（`idle`）に 2D の canvas に写し、
  // 同じ瞬間の写しと対で返す。
  // 【なぜ】`preserveDrawingBuffer` が false なので、描画の直後でないと読めない。MapLibre は `render` を
  //   出した同じ処理の中で、読み残しも動きもフェードも無ければ `idle` を出すので、`idle` の中ではまだ
  //   その描画を読める。写しも同じイベントの中で取らないと、待つ間のパン・ズーム・背景の切り替えで、
  //   タイルの画像と点・線・帰属表示がずれる。
  // 【なぜ】以前は次の `render` で写していたため、タイルの要求が分かれて届く途中（D-51 補足の (4) で新しく
  //   取りには行かないが、画面が既に頼んだ分は届く）だと、欠けたタイルやフェード途中の半透明のタイルが
  //   画像に入ることがあった。待つのは画面が既に頼んだタイルだけで、要求は増やさない。
  // 読み込みが終わらない（遅い回線、再生で描き直しが続く）ときは 5 秒で待つのをやめ、次の描画を写す。
  // それでも描画が来なければ 10 秒で諦める。
  const captureTiles = (): Promise<{ tiles: CanvasImageSource; snapshot: MapFigureInput }> =>
    new Promise((resolve, reject) => {
      if (destroyed) {
        reject(new Error('map is destroyed'));
        return;
      }
      const settle = (): void => {
        window.clearTimeout(timer);
        window.clearTimeout(fallback);
        map.off('idle', onRender);
        map.off('render', onRender);
        pendingCaptures.delete(fail);
      };
      const fail = (error: Error): void => {
        settle();
        reject(error);
      };
      const timer = window.setTimeout(() => {
        fail(new Error('tile capture timeout'));
      }, 10_000);
      const fallback = window.setTimeout(() => {
        map.off('idle', onRender);
        map.on('render', onRender);
        map.triggerRepaint();
      }, 5_000);
      const onRender = (): void => {
        try {
          const source = map.getCanvas();
          const copy = document.createElement('canvas');
          copy.width = source.width;
          copy.height = source.height;
          const ctx = copy.getContext('2d');
          if (ctx === null) throw new Error('2D context unavailable');
          ctx.drawImage(source, 0, 0);
          const snapshot = takeSnapshot();
          settle();
          resolve({ tiles: copy, snapshot });
        } catch (error) {
          fail(error instanceof Error ? error : new Error('tile capture failed'));
        }
      };
      pendingCaptures.add(fail);
      // 読み終えて静止していれば、描き直した直後にすぐ `idle` が来る（待たずに写せる）。
      map.on('idle', onRender);
      map.triggerRepaint();
    });

  const engine: MapEngine = {
    setBackground(next, nextTexts) {
      setting = next;
      if (nextTexts !== undefined) texts = nextTexts;
      const style = buildStyle(setting, { landUrl });
      const key = JSON.stringify(style);
      // 【なぜ】同じスタイルなら入れ替えない（再取得と一瞬の白抜けを避ける）。
      if (key !== styleKey) {
        styleKey = key;
        reported.clear();
        map.setStyle(style, { diff: false });
      }
      attribution = showAttribution();
      return resolveBackground(setting);
    },
    getAttribution: () => attribution,
    setViewport(v) {
      const next = clampViewport(v, range);
      if (sameViewport(next, readViewport(map))) return;
      silent = true;
      try {
        map.jumpTo(viewportToCamera(next));
      } finally {
        silent = false;
      }
    },
    getViewport: () => readViewport(map),
    fitBounds(bbox, fitOptions) {
      const target = fitViewport(bbox, { ...sizeOf(container), ...fitOptions, range });
      silent = true;
      try {
        map.jumpTo(viewportToCamera(target));
      } finally {
        silent = false;
      }
      // 地図の制約（世界が枠を覆う最小ズームなど）で動いた後の値を返す。
      return readViewport(map);
    },
    onViewportChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    zoomIn: () => void map.zoomIn(),
    zoomOut: () => void map.zoomOut(),
    resize: resizeSilently,
    setNetwork(next, listener) {
      onPick = listener;
      if (network === next) return;
      const previous = network;
      if (previous?.graph !== next.graph) labelOverlay.resetMeasurements();
      const inputChanged = previous?.graph !== next.graph || previous.positions !== next.positions;
      network = next;
      // 【なぜ】選択とラベルの設定だけが変わったとき（クリック、ラベルの切り替え）は、図形を作り直さない。
      //   5,000 ノード・20,000 エッジでは、図形の作り直しに 0.7〜1.7 秒かかる（NFR-03）。色と太さは
      //   層のアクセサーが選択を読んで決めるので、層を作り直して渡せば足りる。
      if (previous !== null && baseScene !== null && sameShape(previous, next)) {
        paint();
        scheduleLabels();
        return;
      }
      if (inputChanged) indexTime();
      rebuildScene();
      scheduleLabels();
    },
    setPlayback(next, current) {
      const datesChanged = playback?.dates !== next.dates || playback.axis !== next.axis;
      playback = next;
      time = current;
      if (datesChanged) indexTime();
      else if (timeIndex !== null) radius = degreeRadius(timeIndex, next.nodeSize);
      refresh();
      scheduleLabels();
    },
    setTime(next) {
      if (sameMapTime(time, next, playback?.settings.particlePace === 'constant')) return;
      time = next;
      refresh();
    },
    onPlaybackVisibility(listener) {
      visibilityListeners.add(listener);
      listener(frame);
      return () => {
        visibilityListeners.delete(listener);
      };
    },
    isLoaded: () => map.loaded(),
    backgroundKind: () => resolveBackground(setting).kind,
    exportLegend(legendFor) {
      // 【なぜ】`takeSnapshot` も確かめるが、ほかの書き出し（exportFigure など）とそろえて入口で弾く。
      if (destroyed) throw new Error('map is destroyed');
      const snapshot = takeSnapshot();
      const spec = legendFor(mapFigureScene(snapshot), {
        background: snapshot.background,
        attribution: attributionTexts(snapshot.screenAttribution),
      });
      return spec === undefined || spec.items.length === 0
        ? undefined
        : { spec, textWidth: snapshot.textWidth };
    },
    async exportFigure(exportOptions) {
      if (destroyed) throw new Error('map is destroyed');
      const { snapshot, land } = await landThenSnapshot();
      return buildMapFigure(snapshot, { ...exportOptions, land });
    },
    async exportPng({ scale, sizeFor, ...figureOptions }) {
      if (destroyed) throw new Error('map is destroyed');
      // 背景がタイルなら、陸地は読まず、今のタイルを写す（D-51 補足の (4)。新しく取らない）。写しはタイルを
      // 写した瞬間のものを使う。待つ間に背景が替わったら、新しい背景でやり直す（最大 3 回）。
      let tiles: CanvasImageSource | null = null;
      let snapshot: MapFigureInput | null = null;
      let land: LandPolygons | null = null;
      for (let attempt = 0; snapshot === null; attempt++) {
        if (attempt >= 3) throw new Error('background kept changing');
        if (isTiled(resolveBackground(setting).kind)) {
          const captured = await captureTiles();
          if (isTiled(captured.snapshot.background)) {
            tiles = captured.tiles;
            snapshot = captured.snapshot;
          }
        } else {
          const loaded =
            resolveBackground(setting).kind === 'custom-empty'
              ? { snapshot: takeSnapshot(), land: null }
              : await landThenSnapshot();
          // 陸地を待つ間にタイルの背景へ替わったら、写しを捨ててやり直す。
          if (!isTiled(loaded.snapshot.background)) {
            snapshot = loaded.snapshot;
            land = loaded.land;
          }
        }
      }
      const figure = buildMapFigure(snapshot, { ...figureOptions, land });
      const { scene: pngScene, network: pngNetwork, frame: pngFrame, viewport, size } = snapshot;
      return composeMapPng({
        figure,
        scale,
        sizeFor,
        hasAttribution: attributionTexts(snapshot.screenAttribution).length > 0,
        tiles,
        drawLayers: (layerScale) =>
          drawDeckLayers({
            // 画面の層とは別の層を作る（deck.gl の層は 1 つの deck.gl にしか属せない）。やり直しでも同じ写しを使う。
            layers: networkLayers(pngScene.zoom)(pngScene, pngFrame, pngNetwork),
            viewport,
            ...size,
            scale: layerScale,
          }),
      });
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const fail of [...pendingCaptures]) fail(new Error('map is destroyed'));
      observer.disconnect();
      listeners.clear();
      visibilityListeners.clear();
      if (labelFrame !== null) cancelAnimationFrame(labelFrame);
      labelOverlay.destroy();
      map.getCanvas().removeEventListener('keydown', clearSelection);
      // 【なぜ】canvas は壊す前に取っておく。壊した後は取れず、WebGL の文脈（ブラウザが同時に持てる数に
      //   上限がある）を、ガベージコレクションまで手放せないため。地図を開閉し直すたびに文脈が溜まると、
      //   古い文脈から失われていく。
      const canvases = [map.getCanvas(), overlay.getCanvas()];
      map.removeControl(overlay);
      overlay.finalize();
      map.remove();
      attributionEl.remove();
      for (const canvas of canvases) {
        // 同じ canvas に同じ種類を求めると、作ってある文脈がそのまま返る。
        canvas?.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
      }
    },
  };
  return { ok: true, engine };
}

// 【TS】`as const satisfies readonly (keyof MapNetwork)[]` は、配列を読み取り専用のリテラル型にしつつ
//       （`as const`）、要素がすべて MapNetwork の項目名であることを検査する（`satisfies`。綴りの誤りを止める）。
/** 変わると図形を作り直す項目。 */
export const SHAPE_KEYS = [
  'graph',
  'positions',
  'encoding',
  'direction',
  'edgeShape',
  'bundled',
] as const satisfies readonly (keyof MapNetwork)[];
/** 変わっても図形を保ち、色・太さ・ラベルだけ更新する項目。 */
export const LIGHT_KEYS = [
  'selected',
  'selectedEdgeKeys',
  'labels',
] as const satisfies readonly (keyof MapNetwork)[];
// 【なぜ】MapNetwork に項目を足したとき、2 つの一覧のどちらかへ分類し忘れると、この型が `never` でなくなり
//   型検査が止まる（分類漏れで、図形が更新されない／毎回作り直される不具合を防ぐ）。
type Unclassified = Exclude<
  keyof MapNetwork,
  (typeof SHAPE_KEYS)[number] | (typeof LIGHT_KEYS)[number]
>;
/** 分類漏れの検査用の型。漏れがあると `ALL_KEYS_CLASSIFIED` の代入が型エラーになる。 */
export type AssertAllKeysClassified = [Unclassified] extends [never]
  ? true
  : { unclassified: Unclassified };
/** 型検査のためだけの値（実行時の意味はない）。 */
export const ALL_KEYS_CLASSIFIED: AssertAllKeysClassified = true;

/**
 * 図形を作り直さずに済む 2 つのデータか（選択とラベルの設定だけが違うか）を判定する。
 *
 * @param a - 前のデータ
 * @param b - 新しいデータ
 * @returns 形に関わる項目が、参照として同じなら true
 */
function sameShape(a: MapNetwork, b: MapNetwork): boolean {
  return SHAPE_KEYS.every((key) => a[key] === b[key]);
}

// 地図の今の表示範囲。
function readViewport(map: MapLibreMap): MapViewport {
  const c = map.getCenter();
  return cameraToViewport({ center: [c.lng, c.lat], zoom: map.getZoom() });
}

// 枠の大きさ（px）。
function sizeOf(el: HTMLElement): { width: number; height: number } {
  return { width: el.clientWidth, height: el.clientHeight };
}
