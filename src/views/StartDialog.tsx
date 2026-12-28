import { useRef } from 'react';
import type { MessageKey } from '../i18n';
import { uiStore, type PreviousAutosave } from '../state';
import { useT, useUi } from './hooks';
import { ModalDialog } from './ModalDialog';
import { PROJECT_FILE_INPUT_ID } from './shell/AppMenu';
import './start.css';

/** 注意書きの要素の ID（「前回の続き」のボタンの説明として結び付ける）。 */
const NOTE_ID = 'start-note';

/** 前回の自動保存の有無ごとの注意書き。 */
// 【TS】`satisfies Record<PreviousAutosave, MessageKey>` は、すべての場合に正しいキーを書いたかを検査する。
const NOTE = {
  found: 'start.note.overwrite',
  none: 'start.note.none',
  unknown: 'start.note.unknown',
} as const satisfies Record<PreviousAutosave, MessageKey>;

/** {@link StartDialog} の props。 */
export interface StartDialogProps {
  /** 「前回の続き」: 前回の自動保存を復元する。自動保存は app が持つので、呼ぶ側が渡す（D-26）。 */
  readonly onResume: () => void;
}

/**
 * スタート画面（FR-PJ-06、D-95）。猫のイラストの横で、何から始めるかを選ぶ。
 *
 * - 「前回の続き」: 前回の自動保存を復元する。保存が無ければ押せず、理由を下に書く。
 * - 「新規プロジェクト」: 閉じて最初の画面に進む。× と Esc も同じ。
 * - 「プロジェクトを開く」: ファイルを選ぶ。選ぶまでダイアログは残り、選ぶのをやめたら選び直せる
 *   （選んだ後に閉じるのは、ファイルを受け取る ProjectMenu）。
 *
 * @param props - 復元の操作
 * @returns ダイアログ
 */
export function StartDialog({ onResume }: StartDialogProps) {
  const t = useT();
  const previous = useUi((s) => s.previousAutosave);
  const canResume = previous === 'found';
  const hidden = useUi((s) => s.startDialogHidden);
  const newButton = useRef<HTMLButtonElement>(null);
  const resumeButton = useRef<HTMLButtonElement>(null);
  const close = (): void => {
    uiStore.getState().setOpenDialog(null);
  };
  return (
    <ModalDialog
      id="start"
      title={t('app.title')}
      size="input"
      className="start-dialog"
      initialFocus={canResume ? resumeButton : newButton}
      footer={
        <label className="start-hide">
          <input
            type="checkbox"
            checked={hidden}
            onChange={(e) => {
              uiStore.getState().setStartDialogHidden(e.currentTarget.checked);
            }}
          />
          {t('start.hide')}
        </label>
      }
    >
      <div className="start-body">
        {/* 【なぜ】絵は飾りで、選ぶのに要る情報を持たないので、読み上げでは飛ばす。 */}
        <img
          className="start-cat"
          src={`${import.meta.env.BASE_URL}images/start-cat.webp`}
          alt=""
          width={640}
          height={579}
        />
        <div className="start-actions">
          {/* 【なぜ】墨色の主ボタンは 1 つだけ（デザイン仕様書 §3）。続きがあれば続き、無ければ新規にする。 */}
          <button
            ref={resumeButton}
            type="button"
            className={canResume ? 'rl-primary' : undefined}
            disabled={!canResume}
            aria-describedby={NOTE_ID}
            onClick={() => {
              close();
              onResume();
            }}
          >
            {t('start.resume')}
          </button>
          <button
            ref={newButton}
            type="button"
            className={canResume ? undefined : 'rl-primary'}
            onClick={close}
          >
            {t('start.new')}
          </button>
          <button
            type="button"
            onClick={() => {
              document.getElementById(PROJECT_FILE_INPUT_ID)?.click();
            }}
          >
            {t('project.open')}
          </button>
          {/* 【なぜ】自動保存は 1 つだけなので、続きを選ばずに別のデータを開くと前回の分は消える。黙って消さない。 */}
          <p id={NOTE_ID} className="start-note">
            {t(NOTE[previous])}
          </p>
        </div>
      </div>
    </ModalDialog>
  );
}
