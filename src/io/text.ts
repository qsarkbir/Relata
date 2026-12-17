/**
 * 読み込みの問題や例外の説明を、訳す前の文（辞書のキーと差し込む値）として作る小道具（設計書 D-85）。
 *
 * 【なぜ】io は画面の言語を知らない。以前は日本語の文を作っていたので、英語の画面でも日本語のまま出た
 * （2026-12-17 の利用者の指摘）。キーは i18n の辞書のキーの型（`MessageKey`）で縛り、打ち間違いと
 * 辞書の書き漏れを型検査で見つける。i18n の関数は、例外の `message` と、保存する問題の日本語の文
 * （古い版のアプリのため）を作るときだけ使う。
 */
import { translateText, type MessageKey } from '../i18n';
import {
  localized,
  withText,
  type LocalizedParam,
  type LocalizedText,
} from '../core/util/localized';

/** io が作る、訳す前の文。キーは i18n の辞書のキー。 */
export type IoText = LocalizedText<MessageKey>;

/**
 * 訳す前の文を作る。
 *
 * @param key - 辞書のキー
 * @param params - 差し込む値（入れ子の訳す前の文も入れられる）
 * @returns 訳す前の文
 * @example
 * ioText('io.issue.unknownNode', { end: ioText('io.end.source'), value: 'Ali' });
 */
export function ioText(key: MessageKey, params?: Readonly<Record<string, LocalizedParam>>): IoText {
  return localized(key, params);
}

/**
 * 訳す前の文を持つ例外を作る。投げるのは呼ぶ側（`throw ioError(...)`）。
 *
 * @param kind - 例外の種類（`RangeError` など。テストや呼ぶ側が種類で区別するため、呼ぶ側が選ぶ）
 * @param key - 辞書のキー
 * @param params - 差し込む値
 * @returns 訳す前の文を `text` に、日本語の文を `message` に持つ例外
 */
// 【TS】`new (message: string) => E` は「文字列を渡して new すると E を作るもの」の型（コンストラクタの型）。
//       `RangeError` などのクラスそのものを値として渡せる。
// 【なぜ】`message` には日本語の文を入れる。開発者がログで読めるようにし、画面は `text` を今の言語で訳す。
export function ioError<E extends Error>(
  kind: new (message: string) => E,
  key: MessageKey,
  params?: Readonly<Record<string, LocalizedParam>>,
): E {
  const text = ioText(key, params);
  return withText(new kind(translateText('ja', text) ?? key), text);
}
