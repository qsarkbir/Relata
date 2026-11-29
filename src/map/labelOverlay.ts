/** ブラウザがアラビア文字と混在する文字を組版する SVG のラベル層（NFR-09、D-53）。 */
import type { SceneLabel } from '../render/scene/types';
import { FADED_OPACITY } from '../render/scene/timeFade';
import { estimateTextWidth } from '../render/text/width';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** ラベルの文字の大きさ（px）。測定と描画（シーンのラベル）で同じ値を使う。 */
const LABEL_FONT_SIZE = 12;

/** ラベルの層の操作。 */
export interface LabelOverlay {
  /** 文字列の幅（px）を返す。同じ文字列は測り直さない。測れないときは見積もる。 */
  readonly textWidth: (text: string) => number;
  /** ラベルを画面の位置に描き直す（前のラベルは全部置き換える）。 */
  readonly update: (labels: readonly SceneLabel[]) => void;
  /** 測定のキャッシュを捨てる（グラフが変わったとき。フォントの読み込み後の測り直しにも使う）。 */
  readonly resetMeasurements: () => void;
  /** 層を DOM から外す。 */
  readonly destroy: () => void;
}

/**
 * SVG のラベルの層を作り、画面上の位置と内容を更新する関数を返す。
 *
 * 【なぜ】文字は WebGL ではなく SVG で描く。アラビア文字のつなげ書きと右から左の並び（NFR-09）は、
 * ブラウザの組版に任せるのがいちばん確実で、WebGL に文字を貼ると自前でそれを再現することになる。
 *
 * @param host - 地図の要素
 * @returns ラベルの更新、文字幅の測定、後片付けの操作
 */
export function createLabelOverlay(host: HTMLElement): LabelOverlay {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.classList.add('relata-map-labels');
  svg.setAttribute('aria-hidden', 'true');
  host.append(svg);
  const measure = document.createElement('canvas').getContext('2d');
  const widths = new Map<string, number>();
  if (measure !== null) measure.font = `${String(LABEL_FONT_SIZE)}px sans-serif`;
  return {
    textWidth: (text: string): number => {
      const measured = widths.get(text);
      if (measured !== undefined) return measured;
      // 【なぜ】2D 文脈が取れない環境（測れない）では、NaN を返さず、コードポイント数から見積もる。
      //   NaN のままだと、ラベルの重なりの判定が壊れる（比較がすべて false になる）。
      const measuredWidth = measure?.measureText(text).width;
      const width =
        measuredWidth !== undefined && Number.isFinite(measuredWidth) && measuredWidth >= 0
          ? measuredWidth
          : estimateTextWidth(text, LABEL_FONT_SIZE);
      widths.set(text, width);
      return width;
    },
    update(labels: readonly SceneLabel[]): void {
      const children = document.createDocumentFragment();
      for (const label of labels) {
        const text = document.createElementNS(SVG_NS, 'text');
        if (label.nodeId !== null) text.dataset.nodeId = label.nodeId;
        text.setAttribute('x', String(label.x));
        text.setAttribute('y', String(label.y));
        text.setAttribute('font-size', String(label.fontSize));
        text.setAttribute('direction', label.direction);
        text.setAttribute('unicode-bidi', 'embed');
        // SVG の start は書字方向の先頭。右から左の文字では右端が基準になる。
        text.setAttribute('text-anchor', 'start');
        if (label.faded === true) text.setAttribute('opacity', String(FADED_OPACITY));
        // 利用者のラベルに < や & があっても、SVG の構造や外部通信を作ることはない。
        text.textContent = label.text;
        children.append(text);
      }
      svg.replaceChildren(children);
    },
    resetMeasurements(): void {
      widths.clear();
    },
    destroy(): void {
      svg.remove();
    },
  };
}
