/**
 * 凡例と出典表記だけを、図とは別に書き出す（FR-OUT-09、設計書 D-60 補足 2）。
 *
 * 【なぜ】スライド（PowerPoint など）では、利用者が凡例の文字の位置や大きさを自分で整えたい。図の中に
 * 焼き込んだ凡例（PNG）は動かせないので、凡例だけを次の 2 つの形で出す。
 * - SVG: 見本の図形（`<circle>`、`<path>` など）と文字（`<text>`）を、1 つずつ別の要素として並べる。
 *   PowerPoint で「図形に変換」すると、文字は文字の枠として残る（文字を画像にしない）。
 * - テキスト: 見出しと項目の文字だけ。色の見本は付けない（SVG の見本か、図そのものを見て色を合わせる）。
 *   右から左へ書く行は向きの分離で囲み、貼り付け先の段落の向きに左右されないようにする。
 *
 * 凡例の配置（`layoutLegend`）と描画（`renderSvg`）は、図の凡例と同じ関数を使う（見え方を食い違わせない）。
 */
import { layoutLegend } from '../scene/build';
import type { LegendSpec, MeasureText } from '../scene/build';
import type { LegendMark, Scene } from '../scene/types';
import { detectDirection } from '../text/direction';
import { estimateTextWidth } from '../text/width';
import { renderSvg } from './render';

/** 凡例だけの SVG の、枠の外側の余白（px）。 */
const OUTER_PAD = 8;

/** `renderLegendSvg` の選択肢。 */
// 【TS】`readonly` を付けた項目は、作った後に書き換えられない。受け取った選択肢を関数の中で変えないことを型で示す。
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
  /** 全体の幅（px）。 */
  readonly width: number;
  /** 全体の高さ（px）。 */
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
// 【TS】`options: LegendSvgOptions = {}` は引数の既定値。省いて呼ぶと `{}`（すべて既定）になる。
export function renderLegendSvg(spec: LegendSpec, options: LegendSvgOptions = {}): LegendSvg {
  const fontSize = options.fontSize ?? 12;
  const fontFamily = options.fontFamily ?? 'sans-serif';
  const font = `${String(fontSize)}px ${fontFamily}`;
  const measure = options.measureText;
  const textWidth = (text: string): number => {
    // 【TS】`measure?.(…)` は、measure が undefined なら呼ばずに undefined を返す（省略できる関数の呼び出し）。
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

// 見本（図形や線）のある種類か。
// 【TS】`Record<LegendMark, boolean>` は「LegendMark のすべての値をキーに持つ対応表」。見本の種類が増えたとき、
//       ここに書き足さないと型エラーになる（字下げするかを決め忘れない）。
const HAS_SWATCH: Record<LegendMark, boolean> = {
  node: true,
  line: true,
  arrow: true,
  taper: true,
  gradient: true,
  none: false,
};

// 右から左へ書く文字の行を、Unicode の向きの分離（RLI U+2067 … PDI U+2069）で囲む。
// 【なぜ】PowerPoint や Word は、貼り付けた段落の向きを段落の設定（既定は左から右）で決める。数字や括弧で
// 始まるアラビア文字のラベルは、そのままだと並びが崩れることがある。分離で囲むと、段落の向きに関わらず
// 中は右から左に並ぶ（Unicode Bidirectional Algorithm, UAX #9, 2013 以降の isolate）。
//
// 改行（CR、LF、U+2028、U+2029 など）は空白にして 1 行にする。【なぜ】データの題名や出典に改行が
// 入っていると、行が分かれて字下げの規則が崩れ、向きの分離も段落の境で閉じられて 2 行目に効かない。
// SVG の `<text>` でも改行は空白として表示されるので、図の凡例と見え方がそろう。
function isolate(label: string): string {
  const line = label.replace(/\r\n|[\r\n\v\f\u0085\u2028\u2029]/gu, ' ');
  return detectDirection(line) === 'rtl' ? `\u2067${line}\u2069` : line;
}

/**
 * 凡例の指定を、貼り付けられるテキストにする。
 *
 * 書式:
 * - 題（「凡例」）と見出しは、そのまま 1 行。見出しの前には空行を入れる。
 * - 見本のある項目は、字下げ（空白 2 つ）して 1 行。
 * - 見本の無い文字だけの行（地図に載らないノードの行、出典表記の行）は、字下げしない。
 *   見本のある項目の直後に来るときは、前に空行を入れる（直前の見出しの項目と取り違えないように）。
 * - 右から左へ書く文字の行は、向きの分離（U+2067 と U+2069）で囲む（字下げの空白は外側）。
 *
 * 【なぜ】色の見本（`#rrggbb`）は付けない。大きさの代表値や線の見本では色に意味が無く、色の行と
 * 区別できないため、付けると読み手が取り違える。色が要るときは凡例の SVG を使う。
 *
 * @param spec - 凡例の指定
 * @returns 改行（`\n`）で区切ったテキスト。末尾に改行を付ける。題も項目も無ければ空文字列
 * @example
 * legendToText({ title: '凡例', items: [{ label: '型', fill: '#999', mark: 'none', bold: true }, { label: '人物', fill: '#0072b2' }] });
 * // => '凡例\n\n型\n  人物\n'
 */
export function legendToText(spec: LegendSpec): string {
  const lines: string[] = [];
  if (spec.title !== undefined) lines.push(isolate(spec.title));
  // 直前の行が、見本のある項目か。
  let afterSwatch = false;
  for (const item of spec.items) {
    const label = isolate(item.label);
    if (item.bold === true) {
      if (lines.length > 0) lines.push('');
      lines.push(label);
      afterSwatch = false;
    } else if (!HAS_SWATCH[item.mark ?? 'node']) {
      if (afterSwatch) lines.push('');
      lines.push(label);
      afterSwatch = false;
    } else {
      lines.push(`  ${label}`);
      afterSwatch = true;
    }
  }
  // 出すものが無ければ空文字列（改行だけを返さない）。
  return lines.length === 0 ? '' : lines.join('\n') + '\n';
}
