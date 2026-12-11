/** 暦の表示名（読み込みウィザードで共有する）。 */
import type { CalendarId } from '../../core/model';
import type { MessageKey } from '../../i18n';

/**
 * 暦の選択肢の表示名の翻訳キー。
 *
 * 【なぜ】選択肢は、暦の一覧（`CALENDAR_IDS`）から作る。暦を足すと、ここに名前を書くまで型検査が通らないので、
 * 選択肢の出し忘れが起きない（T4-02 ですべての暦を実装したので、実装済みの暦の一覧と区別しない）。
 */
// 【TS】`Record<K, V>` は「キーが K の型、値が V の型のオブジェクト」。K のすべてのキーを書かないとエラーになる。
export const CALENDAR_LABELS: Record<CalendarId, MessageKey> = {
  gregorian: 'import.gregorian',
  hijri: 'import.hijri',
  julian: 'import.julian',
  'solar-hijri': 'import.solarHijri',
  rumi: 'import.rumi',
};
