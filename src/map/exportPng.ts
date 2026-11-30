/**
 * 地図の PNG の書き出し（FR-OUT-06、D-60）。MapLibre の canvas、deck.gl の canvas、SVG の文字の層を 1 枚に重ねる。
 *
 * 重ねる順（下から）: 背景 → 点と線（deck.gl）→ ラベル・帰属表示・凡例の欄（SVG を画像として描く）。
 * - 背景が簡易背景（同梱の陸地）なら、`buildMapFigure` の背景 SVG を倍率に合わせて描き直す（ぼけない）。
 * - 背景がタイル（OSM、利用者の XYZ）なら、**タイルを新しく取りに行かない**。今 MapLibre が描いている
 *   canvas を拡大して敷く（D-51 補足の (4)。細かいズームの取り直しは先読みに近く、OSM の規約に反する）。
 * - 点と線は、書き出し専用の deck.gl を画面の外に作り、倍率（`useDevicePixels`）を掛けて同じ層を描き直す。
 *
 * 【なぜ】このファイルは DOM と WebGL を使う（単体テストでは確かめられない。E2E で確かめる）。
 * 文字は WebGL に貼らず SVG にして、アラビア文字の連結と右から左の並びをブラウザに任せる（NFR-09）。
 */
// 【TS】`import type` は型だけの import（実行時には消える）。
import { Deck, Layer, MapView } from '@deck.gl/core';
import type { LayersList } from '@deck.gl/core';
import type { MapViewport } from '../core/project/mapView';
import { withRootSize } from './exportSvg';
import type { MapFigure } from './exportSvg';

/** PNG の大きさの計算結果（`io/export` の `PngSize` と同じ形。map は io を import しないので、views が関数で渡す）。 */
export interface MapPngSize {
  readonly width: number;
  readonly height: number;
  /** 実際に使う倍率（上限で下げたときは、要求より小さい）。 */
  readonly scale: number;
  /** 上限のために倍率を下げたか。 */
  readonly clamped: boolean;
}

/** 図の大きさと倍率から、PNG の画素数を決める関数。 */
export type MapPngSizer = (width: number, height: number, scale: number) => MapPngSize;

/** 書き出した PNG。 */
export interface MapPngResult {
  readonly blob: Blob;
  readonly size: MapPngSize;
  /** 合成に使った層の記録（テストと利用者への説明用）。 */
  readonly composed: {
    /** 背景の描き方。`tiles`: 今のタイルの canvas を拡大、`vector`: 簡易背景を描き直し。 */
    readonly background: 'tiles' | 'vector';
    /** 帰属表示を画像に入れたか。 */
    readonly attribution: boolean;
  };
}

/** `composeMapPng` の部品。 */
export interface MapPngParts {
  readonly figure: MapFigure;
  /** 帰属表示を画像に入れるか（背景が使えない `custom-empty` のときだけ、出す帰属表示が無い）。 */
  readonly hasAttribution: boolean;
  /** 要求する倍率（1、2、4）。 */
  readonly scale: number;
  readonly sizeFor: MapPngSizer;
  /**
   * 背景がタイルのとき、書き出しの状態を取った直後に写した、今のタイルの canvas。簡易背景なら null（描き直す）。
   * 【なぜ】WebGL の canvas は描いた直後でないと読めないので、呼ぶ側が描画のイベントの中で 2D に写して渡す。
   */
  readonly tiles: CanvasImageSource | null;
  /**
   * 点と線を、枠の大きさ × 倍率の canvas に描いて返す。
   * 【なぜ】ラベルと凡例の SVG と同じ 1 つの状態（再生のコマ、表示範囲）から描くこと。やり直しでも同じ状態を使う。
   */
  readonly drawLayers: (scale: number) => Promise<CanvasImageSource>;
}

/**
 * SVG の文字列を、描ける画像にする。
 *
 * @param svg - `width` と `height` を持つ SVG
 * @returns デコード済みの画像
 */
async function svgImage(svg: string): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * 層を重ねて PNG にする。`toBlob` が失敗する環境（メモリ不足など）では、倍率を半分にして最大 3 回やり直す。
 *
 * @param parts - 図、倍率、各層の描き手
 * @returns PNG と画素数
 * @throws 画像にできないとき
 */
export async function composeMapPng(parts: MapPngParts): Promise<MapPngResult> {
  const { figure } = parts;
  const { tiles } = parts;
  let requested = parts.scale;
  for (let attempt = 0; ; attempt++) {
    const size = parts.sizeFor(figure.width, figure.height, requested);
    const clamped = size.clamped || requested < parts.scale;
    // 【なぜ】SVG は、この試行の画素数を root の width と height に入れてから画像にする（viewBox は元のまま）。
    // 1 倍の大きさで読み込んだ画像を拡大して描くと、ブラウザによっては 1 倍でラスタ化され、2・4 倍でぼける。
    const background =
      tiles === null
        ? await svgImage(withRootSize(figure.backgroundSvg, size.width, size.height))
        : null;
    const overlay = await svgImage(withRootSize(figure.overlaySvg, size.width, size.height));
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext('2d');
    // 【なぜ】2D の文脈が取れないのは、canvas が大きすぎる環境（メモリ不足）で起きる。`toBlob` の失敗と同じく、
    // 倍率を半分にしてやり直す（`io/export/png.ts` の `canvasToPng` と同じ扱い）。
    if (ctx === null) {
      if (attempt >= 2) throw new Error('2D context unavailable');
      requested = size.scale / 2;
      continue;
    }
    // 画像の画素数は切り上げた値なので、図の座標から画素への倍率は縦横で少しずつ違う。
    const sx = size.width / figure.width;
    const sy = size.height / figure.height;
    const frameW = figure.frameWidth * sx;
    const frameH = figure.frameHeight * sy;
    // 【なぜ】PNG は透明より白を既定にする（論文や発表の資料に貼るため。グラフ図の PNG と同じ）。
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size.width, size.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (background !== null) ctx.drawImage(background, 0, 0, size.width, size.height);
    else if (tiles !== null) ctx.drawImage(tiles, 0, 0, frameW, frameH);
    let layers: CanvasImageSource;
    try {
      layers = await parts.drawLayers(size.scale);
    } catch (error) {
      // deck.gl の描画領域が、要求の大きさまで取れなかった（GPU の上限）。倍率を下げてやり直す。
      if (error instanceof DeckSizeError && attempt < 2) {
        requested = size.scale / 2;
        continue;
      }
      throw error;
    }
    ctx.drawImage(layers, 0, 0, frameW, frameH);
    ctx.drawImage(overlay, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/png');
    });
    if (blob !== null)
      return {
        blob,
        size: { ...size, clamped },
        composed: {
          background: tiles === null ? 'vector' : 'tiles',
          attribution: parts.hasAttribution,
        },
      };
    if (attempt >= 2) throw new Error('toBlob failed');
    requested = size.scale / 2;
  }
}

/** deck.gl の描画領域が、要求した大きさにならなかったときの失敗。呼ぶ側が倍率を下げてやり直す。 */
export class DeckSizeError extends Error {}

/** `drawDeckLayers` の入力。 */
export interface DeckSnapshot {
  /** 描く層（画面と同じ層を、新しく作ったもの）。 */
  readonly layers: LayersList;
  readonly viewport: MapViewport;
  /** 枠の大きさ（CSS px）。 */
  readonly width: number;
  readonly height: number;
  /** 倍率（描画のバッファは CSS の大きさ × 倍率）。 */
  readonly scale: number;
}

// 層の一覧（入れ子の配列、null、false を含みうる）から、層だけを取り出す。
function collectLayers(list: unknown, out: Layer[] = []): Layer[] {
  // 【なぜ】`as unknown[]` は、`Array.isArray` が返す `any[]` を「何も分からない」型に戻すだけの変換（`any` を広げない）。
  if (Array.isArray(list)) for (const item of list as unknown[]) collectLayers(item, out);
  // 【なぜ】deck.gl の `Layer` は props の型を総称で持ち、`instanceof` で絞ると any になる。層の一覧を渡すだけ。
  // eslint-disable-next-line @typescript-eslint/no-unsafe-argument -- deck.gl の Layer は総称の型が any に絞られるため
  else if (list instanceof Layer) out.push(list);
  return out;
}

/**
 * deck.gl の層を、画面の外に作った deck.gl で描き、2D の canvas に写して返す。
 *
 * 【なぜ】画面の deck.gl を使わない。倍率を変えると画面のバッファが変わり、画面がちらつく。書き出し専用の
 * deck.gl を作って、層と表示範囲だけを同じにする。点の半径や線幅は画面の px で指定してあり、倍率
 * （`useDevicePixels`）に比例して太くなるので、2 倍・4 倍でも画面と同じ見た目で細かく描ける。
 * 描き終えたら、deck.gl と WebGL の文脈を解放する（文脈の数にはブラウザの上限がある）。
 *
 * @param input - 層、表示範囲、大きさ、倍率
 * @returns 枠の大きさ × 倍率の 2D canvas
 * @throws 描けなかったとき、または 10 秒以内に描き終えなかったとき
 */
export function drawDeckLayers(input: DeckSnapshot): Promise<HTMLCanvasElement> {
  const wantW = Math.floor(input.width * input.scale);
  const wantH = Math.floor(input.height * input.scale);
  // 【なぜ】GPU の上限を先に調べる。上限を超える大きさは、描いても縮められるだけなので、すぐ失敗にして
  // 倍率を下げさせる（`controller: false` の静的な描画は、初回の後にアイドルになり、待っても来ない）。
  const limit = gpuLimit();
  if (limit !== null && Math.max(wantW, wantH) > limit)
    return Promise.reject(new DeckSizeError('requested size exceeds the GPU limit'));
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  // 画面の外に置く。`display: none` だと大きさが 0 になり、WebGL が描けない。
  host.style.cssText = `position:fixed;left:-100000px;top:0;width:${String(input.width)}px;height:${String(input.height)}px;pointer-events:none;`;
  document.body.append(host);
  const layers = collectLayers(input.layers);
  return new Promise<HTMLCanvasElement>((resolve, reject) => {
    let finished = false;
    let deck: Deck<MapView> | null = null;
    const cleanup = (): void => {
      const canvas = host.querySelector('canvas');
      deck?.finalize();
      // deck.gl は自分では WebGL の文脈を解放しない（engine の破棄と同じ理由）。
      canvas?.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
      host.remove();
    };
    // 【なぜ】後片付けは、描画のコールバック（`onAfterRender`）から抜けた後に回す。コールバックの中で
    // deck.gl を壊すと、描画の途中の状態を壊すおそれがある。
    const cleanupLater = (): void => {
      window.setTimeout(cleanup, 0);
    };
    const finish = (error: Error | null, canvas?: HTMLCanvasElement): void => {
      if (finished) return;
      finished = true;
      window.clearTimeout(timer);
      window.clearInterval(ticker);
      cleanupLater();
      if (error !== null || canvas === undefined) reject(error ?? new Error('no canvas'));
      else resolve(canvas);
    };
    const timer = window.setTimeout(() => {
      finish(new Error('deck.gl render timeout'));
    }, 10_000);
    // 【なぜ】静的な描画（`controller: false`）は、初回の後にアイドルになり、`onAfterRender` が続けて来ない。
    // 大きさの確定と層の読み込みを待つ間、短い間隔で再描画を明示的に求める。
    const ticker = window.setInterval(() => {
      deck?.redraw('export');
    }, 50);
    // 要求の大きさになった後の描画の回数（層の読み込みを待つ長さは、大きさが決まってから数える）。
    let sizedFrames = 0;
    // 大きさが要求に届かない描画が、同じ大きさのまま続いた回数。
    let stuck = 0;
    let lastSize = '';
    try {
      deck = new Deck({
        parent: host,
        views: new MapView({ repeat: true }),
        viewState: {
          longitude: input.viewport.lon,
          latitude: input.viewport.lat,
          zoom: input.viewport.zoom,
          pitch: 0,
          bearing: 0,
        },
        controller: false,
        layers,
        useDevicePixels: input.scale,
        // 画面の deck.gl（`engine.ts`）と同じ。平面の図形は、深さではなく層の順で重ねる。
        parameters: { depthWriteEnabled: false, depthCompare: 'always' },
        onError: (error) => {
          finish(error);
        },
        onAfterRender: ({ gl }) => {
          const canvas = host.querySelector('canvas');
          if (canvas === null) return;
          const w = gl.drawingBufferWidth;
          const h = gl.drawingBufferHeight;
          // 【なぜ】最初の描画は、描画領域がまだ既定の大きさ（300×150）のことがある。目的の大きさになってから
          // 写す（写した後に引き伸ばすと、点が楕円になり、ぼける）。
          if (w < wantW - 1 || h < wantH - 1) {
            // 同じ大きさのまま数回描いても届かないなら、GPU に縮められたとみなし、倍率を下げてやり直させる。
            const now = `${String(w)}x${String(h)}`;
            stuck = now === lastSize ? stuck + 1 : 0;
            lastSize = now;
            if (stuck >= 5)
              finish(new DeckSizeError('deck.gl drawing buffer is smaller than requested'));
            return;
          }
          sizedFrames += 1;
          // 層の読み込みが終わった描画（大きさが決まってから遅くても 3 回目）を写す。
          if (!(layers.every((l) => l.isLoaded) || sizedFrames >= 3)) return;
          const copy = document.createElement('canvas');
          copy.width = w;
          copy.height = h;
          const ctx = copy.getContext('2d');
          if (ctx === null) {
            finish(new DeckSizeError('2D context unavailable'));
            return;
          }
          // 【なぜ】deck.gl の WebGL canvas は描いた直後（このコールバックの中）に読む。
          ctx.drawImage(canvas, 0, 0);
          finish(null, copy);
        },
      });
    } catch (error) {
      finish(error instanceof Error ? error : new Error('deck.gl failed'));
    }
  });
}

// 使い捨ての WebGL2 から、描画領域の 1 辺の上限（レンダーバッファ、ビューポート、テクスチャの最小値）を調べる。
// 調べられなければ null。
function gpuLimit(): number | null {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2');
  if (gl === null) return null;
  try {
    const render: unknown = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE);
    const texture: unknown = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const viewport: unknown = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
    const values: number[] = [];
    if (typeof render === 'number') values.push(render);
    if (typeof texture === 'number') values.push(texture);
    if (viewport instanceof Int32Array) values.push(...viewport);
    return values.length === 0 ? null : Math.min(...values);
  } finally {
    // 使い捨ての文脈は、すぐ手放す（文脈の数にはブラウザの上限がある）。
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
