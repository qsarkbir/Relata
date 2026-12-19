/**
 * 表の読み込みの変換の依頼と、古い結果の破棄（FR-IN-06、NFR-03、設計書 D-17、D-86、T4-17）。
 *
 * 【なぜ】views は workers を import しない（設計書 §4.1、D-17）。ウィザードはこの controller を通して
 * Worker に変換を頼む。controller は版番号を持ち、後から別の依頼や中止が来たら、前の依頼の結果を
 * 捨てる（Worker も止める）。
 */
import {
  importPreviewClient,
  isImportWorkerFailure,
  type ImportPreview,
  type ImportPreviewClient,
  type ImportPreviewRequest,
} from '../workers/importPreview.client';

// 【なぜ】views は workers を import しないので、Worker の失敗の判定をここから渡す。
export { isImportWorkerFailure };

/** 変換の依頼の口。 */
export interface ImportPreviewController {
  /**
   * 変換を頼む。前の依頼が終わっていなければ、それを中止してから頼む。
   *
   * @param request - 変換の依頼
   * @returns 確認画面の結果。後から別の依頼か `cancel()` が来たら null（結果は捨てた）。
   *   列の対応が不正なときなど、変換の失敗はそのまま reject する
   */
  request(request: ImportPreviewRequest): Promise<ImportPreview | null>;
  /** 変換中なら中止する（Worker を止め、結果を捨てる）。変換していなければ何もしない。 */
  cancel(): void;
}

/**
 * controller を作る。
 *
 * @param client - Worker の client。既定はアプリ全体で使う client。テストでは偽物を渡す
 * @returns controller
 *
 * @example
 * ```ts
 * const preview = await importPreviewController.request(request);
 * if (preview === null) return; // 中止された
 * ```
 */
export function createImportPreviewController(
  client: ImportPreviewClient = importPreviewClient,
): ImportPreviewController {
  // 最新の依頼の番号。結果が届いたとき、番号が変わっていれば古い依頼の結果として捨てる。
  let version = 0;
  return {
    async request(request) {
      const own = ++version;
      // 【なぜ】Worker は同期の変換を途中で止められないので、前の依頼が残っていれば Worker ごと止める。
      //   止めないと、前の変換が終わるまで新しい変換が始まらない。
      client.cancel();
      try {
        const preview = await client.run(request);
        return own === version ? preview : null;
      } catch (failure) {
        // 中止（AbortError）と、古い依頼の失敗は、利用者に知らせない（新しい依頼の結果を待つ）。
        if (own !== version || isAbort(failure)) return null;
        throw failure;
      }
    },
    cancel() {
      version++;
      client.cancel();
    },
  };
}

/**
 * 中止による reject か。
 *
 * @param failure - 捕まえた値
 * @returns 中止なら true
 */
function isAbort(failure: unknown): boolean {
  // 【なぜ】DOMException が Error を継ぐかは環境による。instanceof に頼らず name で見る。
  return (
    typeof failure === 'object' &&
    failure !== null &&
    'name' in failure &&
    failure.name === 'AbortError'
  );
}

/** アプリ全体で使う controller。 */
export const importPreviewController: ImportPreviewController = createImportPreviewController();
