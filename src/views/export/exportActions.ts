/**
 * 「書き出し」の各形式の実行（FR-OUT-01、03、04、05）。画面の部品から呼ぶ、React に依存しない関数。
 *
 * 図（SVG・PNG・PDF）は、グラフの部品が登録した「図の作り手」（figureExport.ts）が返す同じシーンから作る。
 * 利用者のデータはブラウザの外に送らない（NFR-02）。PDF のフォントも、このサイトから読み込む。
 */
import type { RelataGraph } from '../../core/graph';
import type { Dataset } from '../../core/model';
import {
  createPdf,
  downloadBlob,
  exportGexf,
  exportGraphml,
  loadPdfShaper,
  renderPng,
  visualFromScene,
  withExtension,
} from '../../io/export';
import { pngSize } from '../../io/export';
import type { PngSize } from '../../io/export';
import { legendToText, renderLegendSvg, renderSvg } from '../../render';
import type {
  FigureRequest,
  FigureSource,
  LegendExport,
  MapFigureRequest,
  MapFigureSource,
} from '../figureExport';

/**
 * 今日の日付（利用者の地域の暦）を `YYYY-MM-DD` にする。
 *
 * 【なぜ】出典表記の作成日。core は Date を使わない規約なので、views で作って渡す。
 * `toISOString` は UTC なので、夜に書き出すと日付がずれる。地域の年月日を使う。
 *
 * @param now - 現在の時刻
 * @returns 例: `2026-11-23`
 */
export function localDateString(now: Date = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * ファイル名の基にする名前を作る。
 *
 * ASCII の英数字と `-`、`_`、`.` 以外は `_` にする。読み取れる文字が無ければ `relata`。
 * 【なぜ】非 ASCII のファイル名は、環境によって名前が失われる（プロジェクトの保存と同じ理由）。
 *
 * @param title - データの題名
 * @param date - 作成日
 * @returns 拡張子なしの名前
 */
export function exportBaseName(title: string, date: string): string {
  const cleaned = title
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^[._]+/, '')
    .slice(0, 60);
  return `${/[A-Za-z0-9]/.test(cleaned) ? cleaned : 'relata'}-${date}`;
}

/** 図の書き出しの選択。 */
// 【TS】`foo?: T` は省略できる項目。`exactOptionalPropertyTypes` が有効なので、「無い」ことと
//       「undefined を入れる」ことは区別される（呼ぶ側は項目そのものを省く）。
export interface FigureChoices {
  readonly legend: boolean;
  readonly credit: boolean;
  /** 時間の再生の薄い表示を図に含めるか。 */
  readonly timeFade: boolean;
  readonly pngScale: number;
  /** PDF のフォントのフォルダの URL。 */
  readonly fontBaseUrl: string;
  /** フォントの読み込みの進み（0 から 1）。 */
  readonly onFontProgress?: (fraction: number) => void;
  /** PDF の作成に入った（フォントの読み込みが終わった）ことを知らせる。 */
  readonly onMaking?: () => void;
}

/** 図の書き出しの結果。画面に知らせる内容。 */
export interface FigureOutcome {
  /** PNG で、上限のために倍率を下げたとき、その大きさ。 */
  readonly clamped?: PngSize;
  /**
   * 凡例のテキストをどこへ出したか（FR-OUT-09）。`clipboard` はクリップボード、`file` は
   * クリップボードに書き込めなかったので保存したテキストファイル。
   */
  readonly legendText?: 'clipboard' | 'file';
}

/**
 * 図を SVG で書き出す。
 *
 * @param source - 図の作り手
 * @param choices - 選択
 * @param date - 作成日
 * @returns 画面に知らせる内容
 */
export function exportSvgFigure(
  source: FigureSource,
  choices: FigureChoices,
  date: string,
): FigureOutcome {
  const figure = source.build(request(choices, date));
  downloadBlob(figure.blob, withExtension(exportBaseName(source.title, date), 'svg'));
  return {};
}

function request(choices: FigureChoices, date: string): FigureRequest {
  return {
    legend: choices.legend,
    credit: choices.credit,
    timeFade: choices.timeFade,
    createdAt: date,
  };
}

/**
 * 図を PNG で書き出す。
 *
 * @param source - 図の作り手
 * @param choices - 選択（倍率を含む）
 * @param date - 作成日
 * @returns 倍率を下げたときの知らせ
 */
export async function exportPngFigure(
  source: FigureSource,
  choices: FigureChoices,
  date: string,
): Promise<FigureOutcome> {
  const figure = source.build(request(choices, date));
  // 【なぜ】PNG は透明より白の背景を既定にする（論文や発表の資料に貼るため）。
  const svg = renderSvg(figure.scene, { background: '#ffffff', title: source.title });
  const result = await renderPng(svg, figure.width, figure.height, choices.pngScale);
  downloadBlob(result.blob, withExtension(exportBaseName(source.title, date), 'png'));
  return result.size.clamped ? { clamped: result.size } : {};
}

/**
 * 図を PDF で書き出す。フォントは初回だけ、このサイトから読み込む。
 *
 * @param source - 図の作り手
 * @param choices - 選択
 * @param date - 作成日
 * @returns 画面に知らせる内容
 */
export async function exportPdfFigure(
  source: FigureSource,
  choices: FigureChoices,
  date: string,
): Promise<FigureOutcome> {
  const shaper = await loadPdfShaper(choices.fontBaseUrl, choices.onFontProgress);
  choices.onMaking?.();
  // 【なぜ】PDF に描くフォントで文字の幅を測ってシーンを作る。画面のフォントで測ると、
  // PDF の文字とラベル・凡例の配置がずれる。
  const figure = source.build({ ...request(choices, date), measureText: shaper.measure });
  const blob = await createPdf(figure.scene, shaper, { title: source.title });
  downloadBlob(blob, withExtension(exportBaseName(source.title, date), 'pdf'));
  return {};
}

function mapRequest(choices: FigureChoices, date: string): MapFigureRequest {
  return { legend: choices.legend, credit: choices.credit, createdAt: date };
}

/**
 * 地図を SVG で書き出す（FR-OUT-06）。画面と同じ表示範囲で、背景は簡易背景（タイルは含めない）。
 *
 * @param source - 地図の作り手
 * @param choices - 選択
 * @param date - 作成日
 * @returns 画面に知らせる内容
 */
export async function exportMapSvg(
  source: MapFigureSource,
  choices: FigureChoices,
  date: string,
): Promise<FigureOutcome> {
  const svg = await source.svg(mapRequest(choices, date));
  const blob = new Blob(['<?xml version="1.0" encoding="UTF-8"?>\n', svg], {
    type: 'image/svg+xml;charset=utf-8',
  });
  downloadBlob(blob, withExtension(`${exportBaseName(source.title, date)}-map`, 'svg'));
  return {};
}

/**
 * 地図を PNG で書き出す（FR-OUT-06）。タイルの背景は新しく取らず、今のタイルを拡大して使う。
 *
 * @param source - 地図の作り手
 * @param choices - 選択（倍率を含む）
 * @param date - 作成日
 * @returns 倍率を下げたときの知らせ
 */
export async function exportMapPng(
  source: MapFigureSource,
  choices: FigureChoices,
  date: string,
): Promise<FigureOutcome> {
  const result = await source.png(mapRequest(choices, date), choices.pngScale, pngSize);
  downloadBlob(result.blob, withExtension(`${exportBaseName(source.title, date)}-map`, 'png'));
  return result.size.clamped ? { clamped: result.size } : {};
}

/** 凡例だけの書き出しの対象。グラフ図と地図で、ファイル名の付け方だけが違う。 */
export interface LegendTarget {
  /** データの題名（ファイル名と SVG の題に使う）。 */
  readonly title: string;
  /** ファイル名の末尾（グラフ図は `legend`、地図は `map-legend`）。 */
  readonly suffix: string;
  /** 凡例の材料を作る。出すものが無ければ undefined。 */
  readonly legend: () => LegendExport | undefined;
}

/**
 * グラフ図の凡例だけの書き出しの対象を作る。
 *
 * @param source - 図の作り手
 * @param choices - 選択（凡例と出典表記を入れるか）
 * @param date - 作成日
 * @returns 書き出しの対象
 */
export function graphLegendTarget(
  source: FigureSource,
  choices: FigureChoices,
  date: string,
): LegendTarget {
  return {
    title: source.title,
    suffix: 'legend',
    legend: () => source.legend(request(choices, date)),
  };
}

/**
 * 地図の凡例だけの書き出しの対象を作る。
 *
 * @param source - 地図の作り手
 * @param choices - 選択（凡例と出典表記を入れるか）
 * @param date - 作成日
 * @returns 書き出しの対象
 */
export function mapLegendTarget(
  source: MapFigureSource,
  choices: FigureChoices,
  date: string,
): LegendTarget {
  return {
    title: source.title,
    suffix: 'map-legend',
    legend: () => source.legend(mapRequest(choices, date)),
  };
}

/**
 * 凡例だけの書き出しで、出すもの（凡例の項目も出典表記も）が無いことを表す誤り。
 *
 * 【なぜ】やり直しても結果が変わらないので、画面は「もう一度お試しください」ではなく、
 * 「凡例も出典表記も選ばれていません」と知らせる。そのために、ほかの失敗と型で見分ける。
 */
export class NothingToExportError extends Error {
  constructor() {
    super('no legend to export');
    this.name = 'NothingToExportError';
  }
}

function legendOrThrow(target: LegendTarget): LegendExport {
  const legend = target.legend();
  // 【なぜ】ボタンは「凡例も出典表記も選ばれていない」ときは押せない。それでも出すものが無ければ、失敗として知らせる。
  if (legend === undefined) throw new NothingToExportError();
  return legend;
}

/**
 * 凡例と出典表記だけを SVG で書き出す（FR-OUT-09）。文字は `<text>` のまま入る。
 *
 * @param target - 書き出しの対象
 * @param date - 作成日
 * @returns 画面に知らせる内容
 * @throws 出すものが無いとき
 */
export function exportLegendSvg(target: LegendTarget, date: string): FigureOutcome {
  const legend = legendOrThrow(target);
  const { svg } = renderLegendSvg(legend.spec, {
    measureText: legend.measureText,
    fontFamily: legend.fontFamily,
    title: target.title,
  });
  const blob = new Blob(['<?xml version="1.0" encoding="UTF-8"?>\n', svg], {
    type: 'image/svg+xml;charset=utf-8',
  });
  downloadBlob(
    blob,
    withExtension(`${exportBaseName(target.title, date)}-${target.suffix}`, 'svg'),
  );
  return {};
}

/** クリップボードへ文字を書く関数（`navigator.clipboard.writeText` と同じ形。テストで差し替える）。 */
export type WriteClipboard = (text: string) => Promise<void>;

// ブラウザのクリップボード。使えない環境（http の別のホストなど）では null。
function browserClipboard(): WriteClipboard | null {
  // 【なぜ】`navigator.clipboard` は安全な文脈（https、localhost）でしか無い。型の上では常にあるので、実行時に確かめる。
  // 【TS】`Partial<Navigator>` は、Navigator の項目をすべて省略可能にした型。代入するだけで（`as` なしで）
  //       `clipboard` が `Clipboard | undefined` になり、無い場合の分岐を型が求める。
  // `navigator` そのものが無い環境（Node など）もあるので、先に確かめる。
  if (typeof navigator === 'undefined') return null;
  const nav: Partial<Navigator> = navigator;
  const clipboard = nav.clipboard;
  return clipboard === undefined ? null : (text) => clipboard.writeText(text);
}

/**
 * 凡例と出典表記だけをテキストにして、クリップボードへ書く（FR-OUT-09）。
 * 書き込めなければ、テキストファイル（UTF-8）として保存する。
 *
 * 【なぜ】クリップボードは、権限や文脈（https でないなど）で拒まれることがある。そのときも利用者が
 * 文字を手に入れられるよう、保存に切り替える（何も起きない、を避ける）。
 *
 * @param target - 書き出しの対象
 * @param date - 作成日
 * @param write - クリップボードへ書く関数。省略はブラウザのクリップボード
 * @returns どこへ出したか
 * @throws 出すものが無いとき
 */
export async function copyLegendText(
  target: LegendTarget,
  date: string,
  write: WriteClipboard | null = browserClipboard(),
): Promise<FigureOutcome> {
  const text = legendToText(legendOrThrow(target).spec);
  if (write !== null) {
    try {
      await write(text);
      return { legendText: 'clipboard' };
    } catch {
      // 下で保存に切り替える。
    }
  }
  // 【なぜ】Windows のメモ帳などで文字化けしないよう、BOM を付けた UTF-8 にする。
  const blob = new Blob(['\uFEFF', text], { type: 'text/plain;charset=utf-8' });
  downloadBlob(
    blob,
    withExtension(`${exportBaseName(target.title, date)}-${target.suffix}`, 'txt'),
  );
  return { legendText: 'file' };
}

/**
 * 表示中のグラフを GraphML または GEXF で書き出す。
 *
 * @param kind - 形式
 * @param dataset - 元のデータ
 * @param graph - 表示中のグラフ
 * @param date - 作成日（GEXF の更新日にも使う）
 * @param source - 図の作り手。あれば、画面の図と同じ位置・大きさ・色を書く。null なら表示情報を省く
 */
export function exportNetworkFile(
  kind: 'graphml' | 'gexf',
  dataset: Dataset,
  graph: RelataGraph,
  date: string,
  source: FigureSource | null = null,
): void {
  const base = exportBaseName(dataset.meta.title, date);
  // 【なぜ】凡例・出典・時間の薄い表示は、位置や色に影響しない（図の外側に足すだけ）ので最小の要求で作る。
  const visual =
    source === null
      ? undefined
      : visualFromScene(
          source.build({ legend: false, credit: false, timeFade: false, createdAt: date }).scene,
        );
  const text =
    kind === 'graphml'
      ? exportGraphml(dataset, graph, visual)
      : exportGexf(dataset, graph, {
          modifiedDate: date,
          ...(visual === undefined ? {} : { visual }),
        });
  const type = kind === 'graphml' ? 'application/graphml+xml' : 'application/gexf+xml';
  downloadBlob(
    new Blob([text], { type: `${type};charset=utf-8` }),
    withExtension(base, kind === 'graphml' ? 'graphml' : 'gexf'),
  );
}
