import { useRef } from 'react';
import { MainViews } from '../views/MainViews';
import { AboutDialog } from '../views/AboutDialog';
import { ExportMenu } from '../views/export/ExportMenu';
import { SampleCard, SamplesDialog } from '../views/SampleCard';
import { StartDialog } from '../views/StartDialog';
import { ProjectMenu } from '../views/ProjectMenu';
import { ImportWizard } from '../views/ImportWizard';
import { DataIssueNotice } from '../views/import/DataIssueNotice';
import { ProjectNotice } from '../views/ProjectNoticePanel';
import { TaskPanel } from '../views/TaskPanel';
import { LeftPanel } from '../views/panel/LeftPanel';
import { ViewSwitch } from '../views/shell/FloatingControls';
import { Legend } from '../views/shell/Legend';
import { TimeBand } from '../views/shell/TimeBand';
import { useMapHold } from '../views/mapGate';
import { useNarrow, useSheetInset } from '../views/shell/insets';
import { KeysDialog } from '../views/shell/shortcuts';
import { useGlobalShortcuts } from '../views/shell/useGlobalShortcuts';
import { useData, useT, useUi, useWorkspaceView } from '../views/hooks';
import { uiStore } from '../state';
import { autosave, clearAutosave, discardAutosave } from './autosaveService';
import { usePlaybackClock } from './playbackClock';
import './fonts.css';
import './ui-tokens.css';
import './tokens.css';
import './app.css';
import '../views/shell/shell.css';

/**
 * アプリ全体の最上位コンポーネント。画面の骨格（D-62）を組み立てる。
 *
 * 配置（Design のキャンバスの「配置の約束」）:
 * - 図（グラフ・地図）を全面に置く。データ表示のときは表を中央に出す。
 * - 左: 唯一のパネル（上に検索・件数・条件、その下に 絞り込み｜詳細｜指標｜表示）。図に重ねる。
 * - 右上: 「グラフ｜地図｜データ」の切り替えと凡例。右下: 拡大・縮小・全体表示（各ビュー）。
 * - 左下: 「表示・レイアウト」と設定の要約（各ビュー）。下: 時間の帯（時間の情報があるときだけ）。
 * - 上端の中央: 一時的な知らせ（失敗など）。読み込みの問題は左下に小さく出す（D-87）。進行表示と取り消しは時間の帯の上の中央。
 *
 * 文言は `src/i18n/` の辞書から取る（FR-UI-01）。
 *
 * @returns アプリの要素
 */
// 【TS】`.tsx` は JSX（HTML に似た記法）を書ける TypeScript のファイル。
//       戻り値の型は、TypeScript が JSX の中身から推論するので書かなくてよい。
export function App() {
  usePlaybackClock();
  useGlobalShortcuts();
  const t = useT();
  const dataset = useData((s) => s.dataset);
  const panelOpen = useUi((s) => s.panelOpen);
  const mainView = useWorkspaceView((s) => s.workspace.mainView);
  const narrow = useNarrow();
  const mapHeld = useMapHold(dataset) !== null;
  // 左下の要約（SettingsSummary）が画面に無いとき。地図は、利用者のタイルの許可を待つ間（MapGate）は要約が無い。
  const summaryHidden = narrow || mainView === 'data' || (mainView === 'map' && mapHeld);
  const appRef = useRef<HTMLDivElement>(null);
  useSheetInset(appRef, narrow && dataset !== null);

  return (
    <div
      ref={appRef}
      className="app"
      data-panel={panelOpen ? 'open' : 'closed'}
      data-view={mainView}
      data-narrow={narrow ? 'true' : 'false'}
      data-empty={dataset === null ? 'true' : 'false'}
    >
      {/* 【なぜ】常設のアプリバーは置かない（図を広く使う。方針 §3.1）。題はメニューの上端に出し、
          見出しの構造のために、ここには見えない h1 を置く。 */}
      <h1 className="visually-hidden">{t('app.title')}</h1>
      {/* 【なぜ】Tab の順は、左のパネル（検索から）→ 右上の切り替え → 図、にする（見た目は重ね順で決める）。 */}
      <LeftPanel />
      {dataset !== null && (
        <div className="shell-top-right">
          <ViewSwitch />
          {mainView !== 'data' && <Legend />}
        </div>
      )}
      <div className="shell-stage" data-bottom-column>
        {/* 【なぜ】図とお知らせを 1 つの枠に入れる。広い画面では、お知らせを図の上（失敗は上の中央、ほかは
            左下の要約の上）に浮かべるので、時間の帯を除いた「図の枠」を基準に置けるようにするため。
            狭い画面では枠を消し（display: contents）、お知らせを図と帯の間に並べて、帯の操作を覆わない（shell.css）。 */}
        <div className="shell-figure">
          <main className="shell-main" aria-label={t('app.region.main')}>
            <MainViews />
            {dataset === null && (
              <div className="shell-empty">
                <h2>{t('app.empty.title')}</h2>
                <p>{t('app.empty.body')}</p>
                <div className="shell-empty-actions">
                  <button
                    type="button"
                    className="rl-primary"
                    onClick={() => {
                      uiStore.getState().requestImport();
                    }}
                  >
                    {t('menu.import')}
                  </button>
                </div>
                <SampleCard />
              </div>
            )}
          </main>
          <div className="shell-notices">
            <ProjectNotice
              onRestoreAutosave={() => {
                void autosave.restore();
              }}
              onOverwriteAutosave={() => {
                void autosave.overwrite();
              }}
            />
          </div>
        </div>
        {/* 【なぜ】読み込みの問題は、図では左下の要約の上に小さく出す（SettingsSummary）。要約の無いデータ表示、
            狭い画面、地図の許可待ちでは、図や表を覆わないよう、その下に 1 行で並べる（D-87）。 */}
        {summaryHidden && (
          <div className="shell-issues">
            <DataIssueNotice />
          </div>
        )}
        <TimeBand />
      </div>
      <TaskPanel />
      {/* ダイアログ（メニューと近道から開く。中身は今までのまま）。 */}
      <ImportWizard />
      <ProjectMenu
        onClearAutosave={() => {
          void clearAutosave();
        }}
        onProjectClosed={() => {
          void discardAutosave();
        }}
      />
      <StartDialog
        onResume={() => {
          void autosave.restore();
        }}
      />
      <ExportMenu />
      <AboutDialog />
      <KeysDialog />
      <SamplesDialog />
    </div>
  );
}
