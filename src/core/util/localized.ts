/**
 * 言語ごとに訳して見せる文（読み込みの問題、日付を読めない理由など）を、訳す前の形で持つための型と関数。
 *
 * 【なぜ】以前は、core と io が利用者に見せる説明を日本語の文として作っていた。英語の画面でも
 * 「ヘッダと列数が異なります。」のように日本語のまま出ていた（2026-12-17 の利用者の指摘、設計書 D-85）。
 * core と io は言語を知らない（画面の言語はストアにある）ので、文そのものではなく
 * 「辞書のキー」と「差し込む値」だけを返し、画面（views）が今の言語の辞書で文にする。
 * 値はプロジェクトファイルにも保存できるよう、JSON にできる形（文字列・数・入れ子のオブジェクト）だけにする。
 */

/**
 * 訳す前の文の入れ子の深さの上限。根を 0 と数え、これより深い入れ子は形が正しくないものとして扱う。
 *
 * 【なぜ】ファイルから来る値は、何段にでも入れ子にできる。上限なしに再帰でたどると、数千段の入れ子で
 * 呼び出しの積み重ねが溢れ（Maximum call stack size exceeded）、プロジェクト全体を開けなくなる
 * （PR #88 のレビュー）。実際の説明は 2 段（説明 → 日付の理由 → 暦の名前）なので、8 で十分に余裕がある。
 * 検査（isLocalizedText）と訳す処理（i18n の translateText）で同じ値を使う。
 */
export const MAX_LOCALIZED_DEPTH = 8;

/**
 * 差し込む値。文字列・数のほか、それ自体を訳す文（「始点」「西暦」など）も入れられる。
 */
// 【TS】型の定義の中で自分自身（LocalizedText）を参照する「再帰的な型」。入れ子の深さに制限は無い。
export type LocalizedParam = string | number | LocalizedText;

/**
 * 訳す前の文。`key` は辞書（`src/i18n/messages/ja.ts`）のキー。
 *
 * @example
 * const t: LocalizedText = { key: 'io.issue.unknownNode', params: { end: { key: 'io.end.source' }, value: 'Ali' } };
 */
// 【TS】`K extends string = string` はジェネリクスの「既定の型」。`LocalizedText` とだけ書けば
//       キーは任意の文字列、`LocalizedText<DateTextKey>` と書けば、キーを決まった文字列の和集合に絞れる。
export interface LocalizedText<K extends string = string> {
  readonly key: K;
  readonly params?: Readonly<Record<string, LocalizedParam>>;
}

/**
 * 訳す前の文を作る。
 *
 * @param key - 辞書のキー
 * @param params - 差し込む値（無ければ省く）
 * @returns 訳す前の文
 */
export function localized<K extends string>(
  key: K,
  params?: Readonly<Record<string, LocalizedParam>>,
): LocalizedText<K> {
  // 【なぜ】差し込みが無いときは params の項目自体を作らない。保存したファイルを小さく、比べやすくするため。
  return params === undefined ? { key } : { key, params };
}

/**
 * 外から来た値（プロジェクトファイルなど）が、訳す前の文の形をしているかを確かめる。
 *
 * 入れ子が {@link MAX_LOCALIZED_DEPTH} より深ければ false を返す（深さに比例して再帰しないため）。
 *
 * 計算量: O(入れ子の値の数)。再帰の深さは MAX_LOCALIZED_DEPTH まで。
 *
 * @param x - 確かめる値
 * @param depth - 今の入れ子の深さ（根は 0。呼ぶ側は省く）
 * @returns 訳す前の文の形なら true
 */
// 【TS】`x is LocalizedText` は型ガード。true を返した分岐では、x を LocalizedText として扱える。
export function isLocalizedText(x: unknown, depth = 0): x is LocalizedText {
  if (depth > MAX_LOCALIZED_DEPTH) return false;
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return false;
  const o = x as Record<string, unknown>; // 理由: 直前でオブジェクト（配列でも null でもない）と確かめた
  if (typeof o.key !== 'string' || o.key === '') return false;
  if (Object.keys(o).some((k) => k !== 'key' && k !== 'params')) return false;
  if (o.params === undefined) return true;
  const params = o.params;
  if (typeof params !== 'object' || params === null || Array.isArray(params)) return false;
  return Object.values(params).every(
    (v) =>
      typeof v === 'string' ||
      (typeof v === 'number' && Number.isFinite(v)) ||
      isLocalizedText(v, depth + 1),
  );
}

/** 訳す前の文を持つ例外。`text` を画面で訳して見せる。 */
export type LocalizedError = Error & { readonly text: LocalizedText };

/**
 * 例外に、訳す前の文を持たせる。
 *
 * `message` には辞書のキーが入る（開発者がログで見るため）。利用者に見せる文は、画面が `text` から作る。
 *
 * @param error - 例外（`RangeError` など、種類は呼ぶ側が選ぶ）
 * @param text - 訳す前の文
 * @returns text を持つ同じ例外
 * @example
 * throw withText(new RangeError(), localized('io.error.xlsxOnly'));
 */
// 【なぜ】例外の種類（RangeError、TypeError など）は呼ぶ側やテストが区別に使うので、専用の例外の
//   クラスを作らず、既存の例外に項目を足す。
export function withText<E extends Error>(error: E, text: LocalizedText): E & LocalizedError {
  if (error.message === '') error.message = text.key;
  return Object.assign(error, { text });
}

/**
 * 例外が訳す前の文を持っていれば、それを返す。
 *
 * @param error - 受け取った例外（何が来るか分からないので unknown）
 * @returns 訳す前の文。持たなければ undefined
 */
export function errorText(error: unknown): LocalizedText | undefined {
  if (!(error instanceof Error) || !('text' in error)) return undefined;
  return isLocalizedText(error.text) ? error.text : undefined;
}

/**
 * Web Worker との間で送る、例外の写し（設計書 D-86）。
 *
 * 【なぜ】Worker が投げた例外は、Comlink が `name`・`message`・`stack` だけを写し、訳す前の文
 * （`text`）を落とす。落とすと画面が今の言語で訳せない。そこで Worker は例外を投げず、この形の
 * 素のオブジェクト（structured clone できる）にして返し、画面の側で例外に戻す。
 */
export interface ErrorRecord {
  /** 例外の種類（`RangeError` など）。 */
  readonly name: string;
  /** 開発者向けの文。 */
  readonly message: string;
  /** 訳す前の文（あれば）。 */
  readonly text?: LocalizedText;
}

/**
 * 捕まえた例外を、Worker の外へ送れる写しにする。
 *
 * @param failure - 捕まえた値（何が来るか分からないので unknown）
 * @returns 例外の写し
 * @example
 * try { previewImport(...) } catch (e) { return { ok: false, error: toErrorRecord(e) }; }
 */
export function toErrorRecord(failure: unknown): ErrorRecord {
  if (!(failure instanceof Error)) return { name: 'Error', message: String(failure) };
  const text = errorText(failure);
  return { name: failure.name, message: failure.message, ...(text === undefined ? {} : { text }) };
}

/**
 * 例外の写しを、例外に戻す（`toErrorRecord` の逆）。
 *
 * @param record - 例外の写し
 * @returns 例外。組み込みの種類（RangeError、TypeError、SyntaxError）は同じ種類で作り、訳す前の文を戻す
 */
export function fromErrorRecord(record: ErrorRecord): Error {
  // 【なぜ】io が投げる種類（RangeError など）は、テストや呼ぶ側が区別に使うので、組み込みの種類なら戻す。
  const error =
    record.name === 'RangeError'
      ? new RangeError(record.message)
      : record.name === 'TypeError'
        ? new TypeError(record.message)
        : record.name === 'SyntaxError'
          ? new SyntaxError(record.message)
          : new Error(record.message);
  if (error.name !== record.name) error.name = record.name;
  return record.text === undefined ? error : withText(error, record.text);
}
