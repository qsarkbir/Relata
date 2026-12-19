/**
 * 表の読み込みの変換（`previewImport`）を行う Web Worker（FR-IN-06、NFR-03、設計書 D-86、T4-17）。
 *
 * 役割の分担: 変換の中身は `src/io/table/preview.ts`、Comlink での公開はこのファイル、Worker の起動と
 * 中止は `importPreview.client.ts`。ここは薄く保つ（変換は Vitest で Worker を使わずにテストする）。
 *
 * 【なぜ】変換は同期の計算で、NFR-03 の規模（エッジ 2 万行）では画面が止まって見える。Worker で動かすと、
 * 変換中も画面が応答し、「中止」で Worker を止められる（同期の計算は途中で止められないので、止めるのは
 * terminate しかない）。
 */
import { expose } from 'comlink';
import {
  previewImportRequest,
  type ImportPreview,
  type ImportPreviewRequest,
} from '../io/table/preview';
import { toErrorRecord, type ErrorRecord } from '../core/util/localized';

// 【TS】`ok` の真偽で形が分かれる「判別共用体」。`if (outcome.ok)` の中では preview が、
//       外では error があると TypeScript が分かる。
/**
 * Worker の変換の結果。成功なら確認画面の結果、失敗なら例外の写し。
 *
 * 【なぜ】例外を投げずに写しで返す。Comlink は投げた例外の訳す前の文（`text`。設計書 D-85）を落とすため
 * （`ErrorRecord` の説明）。
 */
export type ImportPreviewOutcome =
  | { readonly ok: true; readonly preview: ImportPreview }
  | { readonly ok: false; readonly error: ErrorRecord };

/** Worker が Comlink で公開する関数の集まり。 */
const api = {
  /**
   * 表を変換する。同期の計算なので途中では止められない。中止は client が Worker を terminate して行う。
   *
   * @param request - 変換の依頼（表と列の対応）
   * @returns 成功なら確認画面の結果、失敗（列の対応の不正など）なら例外の写し
   */
  preview(request: ImportPreviewRequest): ImportPreviewOutcome {
    try {
      return { ok: true, preview: previewImportRequest(request) };
    } catch (failure) {
      return { ok: false, error: toErrorRecord(failure) };
    }
  },
};

/** Worker の公開 API の型。client が `wrap<ImportPreviewWorkerApi>` で使う。 */
export type ImportPreviewWorkerApi = typeof api;

expose(api);
