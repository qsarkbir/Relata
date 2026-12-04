import type { EgoNote } from '../../core/graph';
import { assertNever } from '../../core/util/assertNever';
import type { Translate } from './labels';

/**
 * エゴネットワークの適用の注意（`Network.egoNotes`）を文にする（D-72）。
 *
 * 【なぜ】中心が消えて 0 件になったとき、図が空になるだけでは原因が分からない。理由を文で示す（NFR-07）。
 *
 * @param t - 翻訳の関数
 * @param note - 注意
 * @returns 文
 */
export function egoNoteText(t: Translate, note: EgoNote): string {
  // 【TS】判別共用体を `code` で分け、`default` の assertNever で種類の書き忘れを型で検出する。
  switch (note.code) {
    case 'center-absent':
      return t(`ego.note.center-absent.${note.cause}`);
    case 'no-overlap':
      return t('ego.note.no-overlap');
    case 'direction-ignored':
      return t('ego.note.direction-ignored');
    default:
      return assertNever(note);
  }
}
