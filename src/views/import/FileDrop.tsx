import { useId, useRef, useState } from 'react';
import { useT } from '../hooks';
import { Icon, type IconName } from '../ui/icons';

/** {@link FileDrop} の props。 */
interface FileDropProps {
  /** 選べるファイルの種類（input の accept）。 */
  readonly accept: string;
  /** 欄の下に出す形式の一覧（「CSV · TSV · Excel (.xlsx)」など）。 */
  readonly formats: string;
  /** 見えない input の読み上げの名前。 */
  readonly inputLabel: string;
  /** 欄の中央のアイコン。 */
  readonly icon?: IconName;
  readonly disabled?: boolean;
  /** ファイルが選ばれた（またはドロップされた）。 */
  readonly onFile: (file: File) => void;
}

/**
 * ファイルを選ぶ欄（UI 改善 第二弾 §6.1 C）。「ファイルを選択」のボタンと、ドラッグ＆ドロップを受ける枠。
 *
 * 【なぜ】ブラウザ標準のファイルの欄（「Choose File」「No file chosen」）は、言語が画面と合わず、
 * 見た目もほかの部品とそろわない。標準の input は見えなくして残し（キーボードと読み上げ、自動テストの
 * ファイル指定はこの input を通る）、見える部分を自前で描く。
 *
 * @param props - 受けるファイルの種類、形式の一覧、読み上げの名前、選んだときの処理
 * @returns ファイルの欄
 */
export function FileDrop({
  accept,
  formats,
  inputLabel,
  icon = 'table',
  disabled = false,
  onFile,
}: FileDropProps) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const hintId = useId();
  return (
    <div
      className="rl-drop"
      data-dragging={dragging ? 'true' : undefined}
      onDragOver={(event) => {
        if (disabled) return;
        // 【なぜ】既定の動き（ブラウザがファイルを開く）を止めないと、drop が届かない。
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => {
        setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        if (disabled) return;
        const file = event.dataTransfer.files[0];
        if (file !== undefined) onFile(file);
      }}
    >
      <Icon name={icon} />
      <button
        type="button"
        disabled={disabled}
        aria-describedby={hintId}
        onClick={() => {
          input.current?.click();
        }}
      >
        {t('import.chooseFile')}
      </button>
      <span id={hintId} className="rl-drop-hint">
        <span className="rl-drop-formats">{formats}</span>
        <span className="rl-drop-drag">{t('import.dropHint')}</span>
      </span>
      <input
        ref={input}
        className="visually-hidden"
        type="file"
        accept={accept}
        tabIndex={-1}
        aria-label={inputLabel}
        disabled={disabled}
        onChange={(event) => {
          const picked = event.currentTarget.files?.[0];
          // 【なぜ】同じファイルをもう一度選んでも change が起きるよう、選択を空に戻す。
          event.currentTarget.value = '';
          if (picked !== undefined) onFile(picked);
        }}
      />
    </div>
  );
}
