import { useRef, useState } from 'react';
import { serializeProjectWithReport } from '../io/project';
import {
  takeSnapshot,
  dataStore,
  filterStore,
  uiStore,
  graphViewStore,
  workspaceStore,
  displayStore,
  timelineStore,
  timeStore,
  mapViewStore,
  metricsSettingsStore,
} from '../state';
import { useData, useT, useUi } from './hooks';
import { ModalDialog } from './ModalDialog';
import { PROJECT_FILE_INPUT_ID } from './shell/AppMenu';
import { ConfirmOpenDialog } from './ConfirmOpenDialog';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { Icon } from './ui/icons';
import { downloadText, projectFileName } from './projectFile';
import { localDateString } from './export/exportActions';
import { closeProject } from './projectClose';
import { openProjectFile } from './projectLoad';
import { projectNoticeStore } from './projectNotice';

/** ProjectMenu の props。 */
export interface ProjectMenuProps {
  /** 自動保存を消す操作。IndexedDB は app が持つので、呼ぶ側が渡す（views は app を import しない。D-26）。 */
  readonly onClearAutosave: () => void;
  /** プロジェクトを閉じた後に呼ぶ操作（閉じたプロジェクトの自動保存を消す。D-89）。 */
  readonly onProjectClosed: () => void;
}

/**
 * プロジェクトの「保存」「開く」ボタンと、保存のダイアログ（FR-PJ-01、FR-IN-08、FR-PJ-02、FR-OUT-01）。
 *
 * メニューの「保存…」（Ctrl/⌘+S）でダイアログが開き、プロジェクト（.relata.json）を保存する。自動保存を消す操作も、このダイアログに置く。
 * 【なぜ】図（SVG・PNG・PDF）やグラフのデータ、CSV の書き出しは、別の「書き出し」のダイアログにまとめた
 * （T2-08。保存はプロジェクトだけ。保存と書き出しは別の操作）。
 *
 * @param props - 自動保存を消す操作、プロジェクトを閉じた後の操作
 * @returns ボタンの並び
 */
export function ProjectMenu({ onClearAutosave, onProjectClosed }: ProjectMenuProps) {
  const t = useT();
  const hasData = useData((s) => s.dataset !== null);
  const title = useData((s) => s.dataset?.meta.title ?? '');
  const setOpenDialog = useUi((s) => s.setOpenDialog);
  const confirmNew = useUi((s) => s.openDialog === 'new');
  // 【TS】`useRef<HTMLInputElement>(null)` は、型引数で「中身は input 要素」と指定する。描画前は null。
  const input = useRef<HTMLInputElement>(null);
  // 【なぜ】データがあるときは、選んだファイルをいったん持ち、確認の後で読む（D-33 (1)）。
  const [pending, setPending] = useState<File | null>(null);
  // 自動保存の削除の確認を開いているか（§6.4。「無効にする」と取り違えないよう、消す前に確かめる）。
  const [confirmClear, setConfirmClear] = useState(false);
  const downloadButton = useRef<HTMLButtonElement>(null);

  const save = (): void => {
    const snapshot = takeSnapshot(dataStore, filterStore, {
      graph: graphViewStore,
      workspace: workspaceStore,
      display: displayStore,
      timeline: timelineStore,
      time: timeStore,
      map: mapViewStore,
      metrics: metricsSettingsStore,
    });
    if (snapshot === null) return;
    // 【なぜ】日時は呼ぶ側（ここ）で作って渡す。io は Date を使わない（CLAUDE.md）。
    const savedAt = new Date().toISOString();
    // 【なぜ】タイルの URL の鍵は保存しない（D-52）。除いたら、ファイルを渡した先で入れ直しが要ることを知らせる。
    const saved = serializeProjectWithReport(snapshot, savedAt);
    // 【なぜ】ファイル名の日付は利用者の地域の日付にする（図の書き出しと同じ）。保存日時（savedAt）は UTC の
    //   ままファイルの中に残す。UTC の日付だと、日本では朝 9 時より前の保存が前日の名前になった（レビュー L-02）。
    downloadText(projectFileName(snapshot.dataset.meta.title, localDateString()), saved.text);
    if (saved.strippedKeys.length > 0)
      projectNoticeStore.getState().show({ kind: 'tile-keys-stripped', names: saved.strippedKeys });
    else if (saved.tileUrlDropped) projectNoticeStore.getState().show({ kind: 'tile-url-dropped' });
  };

  const close = (): void => {
    setOpenDialog(null);
  };
  return (
    <>
      <ModalDialog
        id="save"
        title={t('save.title')}
        size="sm"
        className="save-dialog"
        // 【なぜ】保存のダイアログを開くのは保存するため。Enter ですぐダウンロードできるよう、主ボタンに置く。
        initialFocus={downloadButton}
        footer={
          <>
            <button type="button" onClick={close}>
              {t('dialog.cancel')}
            </button>
            {/* 【なぜ】保存はブラウザのダウンロードなので、実際の動きどおり「ダウンロード」と書く（§6.4）。 */}
            <button
              ref={downloadButton}
              type="button"
              className="rl-primary"
              disabled={!hasData}
              onClick={() => {
                close();
                save();
              }}
            >
              {t('save.download')}
            </button>
          </>
        }
      >
        <SaveBody
          onAskClear={() => {
            setConfirmClear(true);
          }}
        />
      </ModalDialog>
      <ConfirmDialog
        open={confirmClear}
        title={t('save.clear.title')}
        confirmLabel={t('save.clear.confirm')}
        danger
        onCancel={() => {
          setConfirmClear(false);
        }}
        onConfirm={() => {
          setConfirmClear(false);
          close();
          onClearAutosave();
        }}
      >
        <p>{t('save.clear.body')}</p>
      </ConfirmDialog>
      {/* 新しいプロジェクト（FR-PJ-05）。閉じると戻せないので、今の名前を示して確かめる。 */}
      <ConfirmDialog
        open={confirmNew}
        title={t('new.title')}
        confirmLabel={t('new.confirm')}
        onCancel={close}
        onConfirm={() => {
          close();
          closeProject();
          onProjectClosed();
        }}
      >
        <dl className="rl-compare">
          <dt>{t('replace.current')}</dt>
          <dd>
            <bdi>{title}</bdi>
          </dd>
        </dl>
        <p>{t('new.body')}</p>
        <div className="rl-callout">
          <Icon name="warning" />
          <p>{t('new.warning')}</p>
        </div>
      </ConfirmDialog>
      {/* 【なぜ】見えない input を、メニューの「プロジェクトを開く…」と Ctrl/⌘+O から開く（ID で探す）。 */}
      <input
        ref={input}
        id={PROJECT_FILE_INPUT_ID}
        type="file"
        accept=".json,application/json"
        hidden
        data-testid="project-file-input"
        aria-label={t('project.open')}
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          // 【なぜ】同じファイルをもう一度選んでも change が起きるよう、選択を空に戻す。
          e.currentTarget.value = '';
          if (file === undefined) return;
          // 起動時のダイアログから選んだときは、ここで閉じる（選ぶのをやめたときは残す。D-95）。
          if (uiStore.getState().openDialog === 'start') close();
          if (hasData) setPending(file);
          else void openProjectFile(file, uiStore);
        }}
      />
      <ConfirmOpenDialog
        target={pending === null ? null : { name: pending.name, kind: 'project' }}
        onConfirm={() => {
          if (pending !== null) void openProjectFile(pending, uiStore);
          setPending(null);
        }}
        onCancel={() => {
          setPending(null);
        }}
      />
    </>
  );
}

/**
 * 保存のダイアログの本文（§6.4）。実際にできるファイルの名前と、保存する内容を短く示す。
 * 自動保存の管理は、保存の操作と取り違えないよう、折りたたみの中に分ける。
 *
 * @param props - 自動保存の削除を確かめる操作
 * @returns 本文
 */
function SaveBody({ onAskClear }: { readonly onAskClear: () => void }) {
  const t = useT();
  const title = useData((s) => s.dataset?.meta.title ?? null);
  return (
    <>
      {title === null ? (
        <p className="rl-muted">{t('save.noData')}</p>
      ) : (
        <>
          <div className="save-file">
            <Icon name="file" />
            <bdi className="save-file-name">{projectFileName(title, localDateString())}</bdi>
          </div>
          <p className="rl-muted">{t('save.contents')}</p>
        </>
      )}
      <details className="rl-disclosure save-autosave">
        <summary>{t('save.autosave')}</summary>
        <div className="rl-disclosure-body">
          <p>{t('save.autosave.hint')}</p>
          <button type="button" className="rl-danger" onClick={onAskClear}>
            {t('project.clearAutosave')}
          </button>
        </div>
      </details>
    </>
  );
}
