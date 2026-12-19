/**
 * 表の読み込みの変換の Worker を起動して呼ぶ client（FR-IN-06、NFR-03、設計書 D-86、T4-17）。
 *
 * 公開する API は `run(request)` と `cancel()`。古い結果の破棄（どの依頼の結果を画面に出すか）は
 * state の controller と画面の仕事で、ここには含めない。作りは指標の client（`metrics.client.ts`）と同じ。
 *
 * 【なぜ】`cancel()` は、保留中の Promise を `AbortError` で reject してから Worker を terminate し、
 * 次の `run` のために作り直す。terminate すると Comlink の Promise は決して終わらない（永遠に保留になる）
 * ため、先に自分で reject する。
 */
import { wrap } from 'comlink';
import type { ImportPreview, ImportPreviewRequest } from '../io/table/preview';
import { fromErrorRecord } from '../core/util/localized';
import type { ImportPreviewOutcome, ImportPreviewWorkerApi } from './importPreview.worker';

// 【なぜ】state は io を import できない（設計書 §4.1）。controller が依頼と結果の型を名指せるよう、
//   型だけをここから再 export する。
export type { ImportPreview, ImportPreviewRequest } from '../io/table/preview';

/**
 * Worker そのものの失敗（起動できない、スクリプトを読めない、メッセージを読めない）を表す例外の名前。
 *
 * 【なぜ】列の設定の不備（変換が投げる例外）と区別する。Worker の失敗は設定を直しても変わらず、
 * もう一度試せば直ることが多いので、画面は「列の設定を確認してください」ではなく再試行を案内する
 * （PR #90 のレビュー）。
 */
export const IMPORT_WORKER_FAILURE = 'ImportWorkerFailure';

/**
 * Worker そのものの失敗の例外を作る。
 *
 * @param detail - 環境が返した詳しい理由（空なら空のまま。画面は空のとき詳細を出さない）
 * @returns 名前が `IMPORT_WORKER_FAILURE` の例外
 */
function workerFailure(detail: string): Error {
  const error = new Error(detail);
  error.name = IMPORT_WORKER_FAILURE;
  return error;
}

/**
 * 例外が Worker そのものの失敗か。
 *
 * @param failure - 捕まえた値
 * @returns Worker の失敗なら true（列の設定の不備や中止なら false）
 */
export function isImportWorkerFailure(failure: unknown): boolean {
  return failure instanceof Error && failure.name === IMPORT_WORKER_FAILURE;
}

/** 起動した Worker と、それを呼ぶ口。テストでは偽物に差し替える。 */
export interface ImportPreviewWorkerHandle {
  readonly api: { preview(request: ImportPreviewRequest): Promise<ImportPreviewOutcome> };
  /** Worker を止める。 */
  terminate(): void;
  /**
   * Worker の失敗（`error`、`messageerror` のイベント）を受ける関数を登録する。
   *
   * 【なぜ】Worker のファイルの読み込みの失敗などは Comlink の Promise に届かない（永遠に保留になる）。
   * client が自分で受けて、保留中の依頼を reject する。
   */
  onFailure(listener: (error: Error) => void): void;
}

/** client の公開 API。 */
export interface ImportPreviewClient {
  /**
   * 変換を頼む。Worker がなければ起動する。
   *
   * @param request - 変換の依頼
   * @returns 確認画面の結果。列の対応が不正なら、変換が投げた例外（訳す前の文 `text` を含む）で reject する。
   *   Worker そのものが失敗したら `isImportWorkerFailure` が true の例外で、`cancel()` されたら
   *   `name` が 'AbortError' の例外で reject する
   */
  run(request: ImportPreviewRequest): Promise<ImportPreview>;
  /** 保留中の変換を AbortError で reject し、Worker を止め、次の `run` で作り直す。 */
  cancel(): void;
}

/**
 * 本物の Worker を起動する。
 *
 * @returns Worker と、Comlink で包んだ呼び出し口
 */
function spawnImportPreviewWorker(): ImportPreviewWorkerHandle {
  // 【なぜ】`new URL(..., import.meta.url)` の形で書くと、Vite が Worker のファイルを別にビルドする。
  const worker = new Worker(new URL('./importPreview.worker.ts', import.meta.url), {
    type: 'module',
  });
  const api = wrap<ImportPreviewWorkerApi>(worker);
  return {
    api: { preview: (request) => api.preview(request) },
    terminate: () => {
      worker.terminate();
    },
    onFailure: (listener) => {
      worker.addEventListener('error', (event) => {
        // 【なぜ】スクリプトを読めなかったときなど、event.message は空（undefined）のことがある。
        //   そのときは詳細を持たせない（「…: undefined」と出さない。PR #90 のレビュー）。
        listener(new Error(typeof event.message === 'string' ? event.message : ''));
      });
      worker.addEventListener('messageerror', () => {
        listener(new Error(''));
      });
    },
  };
}

/**
 * client を作る。
 *
 * @param spawn - Worker を起動する関数。既定は本物の Worker。テストでは偽物を渡す
 * @returns client
 *
 * @example
 * ```ts
 * const client = createImportPreviewClient();
 * const preview = await client.run(request);
 * ```
 */
export function createImportPreviewClient(
  spawn: () => ImportPreviewWorkerHandle = spawnImportPreviewWorker,
): ImportPreviewClient {
  let handle: ImportPreviewWorkerHandle | null = null;
  // 保留中の依頼の reject 関数。cancel や Worker の失敗で、まとめて reject する。
  const pending = new Set<(reason: Error) => void>();

  /**
   * 保留中の依頼をすべて reject し、Worker を捨てる（次の run で作り直す）。
   *
   * @param reason - reject の理由
   */
  const rejectAllAndDiscard = (reason: Error): void => {
    const rejects = [...pending];
    pending.clear();
    const dead = handle;
    handle = null;
    for (const reject of rejects) reject(reason);
    try {
      dead?.terminate();
    } catch {
      // 【なぜ】すでに壊れた Worker の terminate の失敗は、利用者に知らせても対処できないので無視する。
    }
  };

  return {
    run(request) {
      let current: ImportPreviewWorkerHandle;
      try {
        if (handle === null) {
          const spawned = spawn();
          spawned.onFailure((error) => {
            // 古い（すでに捨てた）Worker の失敗は、新しい Worker に影響させない。
            // 【なぜ】列の設定の不備と区別できるよう、Worker の失敗の例外にそろえる。
            if (handle === spawned) rejectAllAndDiscard(workerFailure(error.message));
          });
          handle = spawned;
        }
        current = handle;
      } catch (error) {
        // 【なぜ】spawn の同期の例外（Worker を作れない環境など）も、Worker の失敗として reject にそろえる。
        return Promise.reject(workerFailure(toError(error).message));
      }
      return new Promise<ImportPreview>((resolve, reject) => {
        pending.add(reject);
        current.api.preview(request).then(
          (outcome) => {
            // cancel や失敗の後なら、すでに reject されている。二重に決着させない。
            if (!pending.delete(reject)) return;
            if (outcome.ok) resolve(outcome.preview);
            // 【なぜ】画面（useErrorMessage）は例外の訳す前の文を今の言語で訳すので、写しから例外に戻す。
            else reject(fromErrorRecord(outcome.error));
          },
          (error: unknown) => {
            // 【なぜ】Worker の変換は例外を写しで返す（投げない）ので、ここに来るのは通信の失敗だけ。
            if (pending.delete(reject)) reject(workerFailure(toError(error).message));
          },
        );
      });
    },
    cancel() {
      // 【なぜ】変換していないときは何もしない。待っている Worker は次の変換で使い回す（起動し直しを省く）。
      if (pending.size === 0) return;
      rejectAllAndDiscard(new DOMException('読み込みの変換を中止しました', 'AbortError'));
    },
  };
}

/**
 * 例外を Error にそろえる。
 *
 * @param error - 捕まえた値（unknown）
 * @returns Error
 */
function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/** アプリ全体で使う client。 */
export const importPreviewClient: ImportPreviewClient = createImportPreviewClient();
