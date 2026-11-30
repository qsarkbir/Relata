/**
 * 凡例と出典表記だけを、図とは別に書き出す（FR-OUT-09、設計書 D-60 補足 2）。
 *
 * 【なぜ】スライド（PowerPoint など）では、利用者が凡例の文字の位置や大きさを自分で整えたい。図の中に
 * 焼き込んだ凡例（PNG）は動かせないので、凡例だけを次の 2 つの形で出す。
 * - SVG: 見本の図形（`<circle>`、`<path>` など）と文字（`<text>`）を、1 つずつ別の要素として並べる。
 *   PowerPoint で「図形に変換」すると、文字は文字の枠として残る（文字を画像にしない）。
 * - テキスト: 見出しと項目の文字だけ。色の見本は付けない（SVG の見本か、図そのものを見て色を合わせる）。
 *
 * 凡例の配置（`layoutLegend`）と描画（`renderSvg`）は、図の凡例と同じ関数を使う（見え方を食い違わせない）。
 */
import { layoutLegend } from '../scene/build';
import type { LegendSpec, MeasureText } from '../scene/build';
import type { Scene } from '../scene/types';
import { estimateTextWidth } from '../text/width';
import { renderSvg } from './render';

/** 凡例だけの SVG の、枠の外側の余白（px）。 */
const OUTER_PAD = 8;

/** `renderLegendSvg` の選択肢。 */
export interface LegendSvgOptions {
  /**
   * 文字の幅を測る関数。図を作ったときと同じものを渡す（凡例の枠の幅を図の凡例とそろえる）。
   * 省略すると文字数から見積もる。
   */
  readonly measureText?: MeasureText;
  /** 文字のフォント（CSS の `font-family`）。既定は `sans-serif`。 */
  readonly fontFamily?: string;
  /** 文字の大きさ（px）。既定は 12（図の凡例と同じ）。 */
  readonly fontSize?: number;
  /** SVG の題（`<title>`）。 */
  readonly title?: string;
}

/** 凡例だけの SVG。 */
export interface LegendSvg {
  /** SVG の文字列（XML 宣言なし）。 */
  readonly svg: string;
  /** 全体の大きさ（px）。 */
  readonly width: number;
  readonly height: number;
}

/**
 * 凡例の指定を、凡例だけの SVG にする。
 *
 * 計算量は O(項目数)。
 *
 * @param spec - 凡例の指定（views の `buildFigureLegend` が作る）
 * @param options - 文字の測り方、フォント、題
 * @returns SVG と大きさ
 * @example
 * const { svg } = renderLegendSvg({ title: '凡例', items: [{ label: '人物', fill: '#0072b2' }] });
 */
export function renderLegendSvg(spec: LegendSpec, options: LegendSvgOptions = {}): LegendSvg {
  const fontSize = options.fontSize ?? 12;
  const fontFamily = options.fontFamily ?? 'sans-serif';
  const font = `${String(fontSize)}px ${fontFamily}`;
  const measure = options.measureText;
  const textWidth = (text: string): number => {
    const w = measure?.(text, font);
    // 【なぜ】測れなかった（NaN、負、undefined）ときは見積もりに戻す。図の凡例（buildScene）と同じ扱い。
    return w !== undefined && Number.isFinite(w) && w >= 0 ? w : estimateTextWidth(text, fontSize);
  };
  const legend = layoutLegend(spec, OUTER_PAD, OUTER_PAD, fontSize, textWidth);
  const width = legend.width + OUTER_PAD * 2;
  const height = legend.height + OUTER_PAD * 2;
  const scene: Scene = {
    width,
    height,
    fontFamily,
    nodes: [],
    edges: [],
    labels: [],
    legend,
    omitted: {
      nodesWithoutPosition: [],
      edgesWithoutEndpoint: 0,
      selfLoops: 0,
      widthsUnmatched: false,
    },
  };
  // 【なぜ】空の `<g id="edges">` などが残るが、要素が無いので見た目にも編集にも影響しない。
  // 凡例の描き方を図と 1 か所にまとめる方を優先する。
  const svg = renderSvg(scene, options.title === undefined ? {} : { title: options.title });
  return { svg, width, height };
}

/**
 * 凡例の指定を、貼り付けられるテキストにする。
 *
 * 書式:
 * - 題（「凡例」）と見出しは、そのまま 1 行。見出しの前には空行を入れる。
 * - 見本のある項目は、字下げ（空白 2 つ）して 1 行。
 * - 見本の無い文字だけの行（地図に載らないノードの行、出典表記の行）は、字下げしない。
 *   見本のある項目の直後に来るときは、前に空行を入れる（直前の見出しの項目と取り違えないように）。
 *
 * 【なぜ】色の見本（`#rrggbb`）は付けない。大きさの代表値や線の見本では色に意味が無く、色の行と
 * 区別できないため、付けると読み手が取り違える。色が要るときは凡例の SVG を使う。
 * 右から左へ書く文字（アラビア文字など）は、行ごとに書字方向が決まるので、そのまま書く（NFR-09）。
 *
 * @param spec - 凡例の指定
 * @returns 改行（`\n`）で区切ったテキスト。末尾に改行を付ける
 * @example
 * legendToText({ title: '凡例', items: [{ label: '型', fill: '#999', mark: 'none', bold: true }, { label: '人物', fill: '#0072b2' }] });
 * // => '凡例\n\n型\n  人物\n'
 */
export function legendToText(spec: LegendSpec): string {
  const lines: string[] = [];
  if (spec.title !== undefined) lines.push(spec.title);
  // 直前の行が、見本のある項目か。
  let afterSwatch = false;
  for (const item of spec.items) {
    const mark = item.mark ?? 'node';
    if (item.bold === true) {
      if (lines.length > 0) lines.push('');
      lines.push(item.label);
      afterSwatch = false;
    } else if (mark === 'none') {
      if (afterSwatch) lines.push('');
      lines.push(item.label);
      afterSwatch = false;
    } else {
      lines.push(`  ${item.label}`);
      afterSwatch = true;
    }
  }
  return lines.join('\n') + '\n';
}
