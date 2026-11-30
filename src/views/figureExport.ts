/**
 * 図（SVG・PNG・PDF）の書き出しの窓口。グラフの部品が登録し、「書き出し」のダイアログが呼ぶ（FR-OUT-01、03、04、07）。
 *
 * 【なぜ】図を作るには、グラフの部品が持つ値（位置、見た目の割り当て、文字の幅の測り方、選択中のノード）が要る。
 * これらを「書き出し」のダイアログで作り直すと、計算が二重になり、画面と書き出した図が食い違うおそれがある。
 * そこで、グラフの部品が「今の図を作る関数」をここへ登録し、ダイアログはそれを呼ぶだけにする。
 * SVG・PNG・PDF は、この関数が返す同じシーンから作る（書き出し専用の別の描画処理を持たない）。
 */
import { useSyncExternalStore } from 'react';
import type { SvgExport } from '../io/export';
import type { LegendSpec, MeasureText } from '../render';
// 【なぜ】地図の部品（maplibre-gl と deck.gl を含む大きな塊）は、型だけを import する（実行時には消える）。
// 地図は初めて開いたときだけ動的 import で読み込む（D-50）。
import type { BackgroundKind, MapPngResult, MapPngSizer } from '../map';

/** 図を作るときの要求。 */
export interface FigureRequest {
  /** 凡例を入れるか。 */
  readonly legend: boolean;
  /** 出典表記（データ名、作成日、「Relata で作成」）を入れるか。 */
  readonly credit: boolean;
  /** 作成日（`YYYY-MM-DD`）。 */
  readonly createdAt: string;
  /**
   * 時間の再生で薄く表示している要素を、書き出した図でも薄く描くか（D-38）。
   * 時刻が決まっていなければ、true でも何も変わらない。
   */
  readonly timeFade: boolean;
  /**
   * 文字の幅を測る関数。省略すると画面と同じ測り方。PDF では、PDF に描くフォントで測る関数を渡す
   * （ラベルと凡例の重なり・はみ出しの判断を、描く文字と一致させるため）。
   */
  readonly measureText?: MeasureText;
}

/**
 * 凡例だけの書き出しの材料（FR-OUT-09）。図の凡例と同じ指定と、同じ文字の測り方。
 *
 * 【なぜ】凡例の枠の幅は文字の幅で決まる。図を作ったときと同じ測り方を渡し、図の凡例とそろえる。
 */
export interface LegendExport {
  /** 凡例の指定（見出し・項目・出典表記の行）。 */
  readonly spec: LegendSpec;
  /** 文字の幅を測る関数。 */
  readonly measureText: MeasureText;
  /** 文字のフォント（CSS の `font-family`）。 */
  readonly fontFamily: string;
}

/** 今の図の作り手。 */
export interface FigureSource {
  /** データの題名（ファイル名と PDF の題名に使う）。 */
  readonly title: string;
  /** 図を作る。 */
  readonly build: (request: FigureRequest) => SvgExport;
  /**
   * 図の凡例と出典表記だけを作る（FR-OUT-09）。中身は `build` が図に入れる凡例と同じ。
   * 凡例も出典表記も選ばれていない（または出すものが無い）ときは undefined。
   */
  readonly legend: (request: FigureRequest) => LegendExport | undefined;
}

// 【TS】`Set<() => void>` は、引数も戻り値も無い関数の集合。変化を知らせる購読者を持つ。
let current: FigureSource | null = null;
const listeners = new Set<() => void>();

/**
 * 図の作り手を登録する。図が無くなったら null を渡す。
 *
 * @param source - 今の図の作り手、または null
 */
export function setFigureSource(source: FigureSource | null): void {
  if (current === source) return;
  current = source;
  for (const listener of listeners) listener();
}

/**
 * 登録されている図の作り手を、変化に追従して読む。
 *
 * @returns 今の図の作り手。図が無いときは null
 */
export function useFigureSource(): FigureSource | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => current,
  );
}

/** 地図の図を作るときの要求。凡例と出典表記の指定はグラフ図と同じ（D-60）。 */
export interface MapFigureRequest {
  /** 凡例を入れるか。 */
  readonly legend: boolean;
  /** 出典表記を入れるか。 */
  readonly credit: boolean;
  /** 作成日（`YYYY-MM-DD`）。 */
  readonly createdAt: string;
}

/** 今の地図の作り手（FR-OUT-06、D-60）。地図の部品（MapView）が登録し、「書き出し」のダイアログが呼ぶ。 */
export interface MapFigureSource {
  /** データの題名（ファイル名に使う）。 */
  readonly title: string;
  /** 画面の背景の種類。ダイアログの注意書き（タイルの扱い）を決める。 */
  readonly background: BackgroundKind;
  /** 画面と同じ表示範囲の SVG（XML 宣言なし）を作る。背景は簡易背景だけで、タイルは含めない。 */
  readonly svg: (request: MapFigureRequest) => Promise<string>;
  /**
   * 画面と同じ表示範囲の PNG を作る。タイルは新しく取らず、今のタイルを拡大する。
   *
   * @param request - 凡例と出典表記の指定
   * @param scale - 倍率（1、2、4）
   * @param sizeFor - 画素数と上限を決める関数（`io/export` の `pngSize`）
   * @returns PNG と画素数、合成の記録（倍率を下げたかを含む）
   */
  readonly png: (
    request: MapFigureRequest,
    scale: number,
    sizeFor: MapPngSizer,
  ) => Promise<MapPngResult>;
  /**
   * 地図の凡例と出典表記だけを作る（FR-OUT-09）。凡例の中身は地図の図と同じ。出典表記の地図の背景の行は、
   * 画面の背景に合わせる（簡易背景なら Natural Earth、タイルなら画面の帰属表示）。
   * 凡例も出典表記も選ばれていない（または出すものが無い）ときは undefined。
   */
  readonly legend: (request: MapFigureRequest) => LegendExport | undefined;
}

let currentMap: MapFigureSource | null = null;
const mapListeners = new Set<() => void>();

/**
 * 地図の図の作り手を登録する。地図が見えなくなったら null を渡す。
 *
 * 【なぜ】グラフ図の作り手（`setFigureSource`）とは別に持つ。グラフと地図は両方とも描いたまま
 * 隠すので（`MainViews`）、1 つの枠に入れると互いを上書きする。
 *
 * @param source - 今の地図の作り手、または null
 */
export function setMapFigureSource(source: MapFigureSource | null): void {
  if (currentMap === source) return;
  currentMap = source;
  for (const listener of mapListeners) listener();
}

/**
 * 登録されている地図の図の作り手を、変化に追従して読む。
 *
 * @returns 今の地図の作り手。地図が見えていない・書き出せないときは null
 */
export function useMapFigureSource(): MapFigureSource | null {
  return useSyncExternalStore(
    (listener) => {
      mapListeners.add(listener);
      return () => {
        mapListeners.delete(listener);
      };
    },
    () => currentMap,
  );
}
