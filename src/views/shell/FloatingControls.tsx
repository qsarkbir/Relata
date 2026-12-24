import { useEffect, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';
import type { MainView } from '../../core/project';
import { uiStore, workspaceStore } from '../../state';
import { useT, useUi, useWorkspaceView } from '../hooks';
import { DataIssueNotice } from '../import/DataIssueNotice';
import { Icon } from '../ui/icons';
import type { IconName } from '../ui/icons';
import { Tabs } from '../ui/Tabs';
import { useNarrow } from './insets';

/** パネル（`MainViews` の入れ物）の ID の接頭辞。 */
export const MAIN_VIEW_PANEL_PREFIX = 'main-view';

const VIEW_ICONS: Record<MainView, IconName> = {
  graph: 'viewGraph',
  map: 'viewMap',
  data: 'viewData',
};

/**
 * 右上の「グラフ｜地図｜データ」の切り替え（D-48 改訂。`role="tablist"`）。アイコンだけで、名前は
 * `aria-label` とツールチップで示す（2026-12-01 利用者の指示）。選んだビューは `view.workspace.mainView` に保存する。
 *
 * @returns タブの並び
 */
export function ViewSwitch() {
  const t = useT();
  const mainView = useWorkspaceView((s) => s.workspace.mainView);
  return (
    <div className="shell-view-switch shell-float">
      <Tabs
        label={t('main.views')}
        idPrefix="main-view"
        panelIdPrefix={MAIN_VIEW_PANEL_PREFIX}
        iconOnly
        tabs={(['graph', 'map', 'data'] as const).map((id) => ({
          id,
          label: t(`main.view.${id}`),
          icon: <Icon name={VIEW_ICONS[id]} />,
        }))}
        selected={mainView}
        onSelect={(id) => {
          workspaceStore.getState().patchWorkspace({ mainView: id });
        }}
      />
    </div>
  );
}

/** {@link ZoomControls} の props。 */
interface ZoomControlsProps {
  /** 拡大・縮小・全体表示の名前（グラフと地図で文言が違う）。 */
  readonly labels: { readonly in: string; readonly out: string; readonly fit: string };
  readonly onZoomIn: () => void;
  readonly onZoomOut: () => void;
  readonly onFit: () => void;
  /** 押せないとき、その理由（ツールチップに添える）。 */
  readonly disabled?: { readonly zoom: string | null; readonly fit: string | null };
}

/**
 * 右下の拡大・縮小・全体表示（36px の正方形を縦に。グラフと地図で同じ位置・見た目・キー。方針 §3.4）。
 *
 * @param props - 名前、操作、押せない理由
 * @returns 操作の並び
 */
export function ZoomControls({ labels, onZoomIn, onZoomOut, onFit, disabled }: ZoomControlsProps) {
  const t = useT();
  const zoomOff = disabled?.zoom ?? null;
  const fitOff = disabled?.fit ?? null;
  const button = (
    icon: IconName,
    label: string,
    key: string,
    run: () => void,
    off: string | null,
  ) => (
    <button
      type="button"
      className="shell-icon-button"
      aria-label={label}
      title={off === null ? `${label}（${key}）` : `${label}: ${off}`}
      aria-description={off ?? undefined}
      aria-keyshortcuts={key}
      disabled={off !== null}
      onClick={run}
    >
      <Icon name={icon} />
    </button>
  );
  return (
    <div className="shell-zoom shell-float" role="group" aria-label={t('zoom.group')}>
      {button('plus', labels.in, '+', onZoomIn, zoomOff)}
      <span className="shell-zoom-sep" aria-hidden="true" />
      {button('minus', labels.out, '-', onZoomOut, zoomOff)}
      <span className="shell-zoom-sep" aria-hidden="true" />
      {button('fit', labels.fit, '0', onFit, fitOff)}
    </div>
  );
}

/**
 * 左下の要約の欄の高さを測り、CSS 変数 `--shell-summary-h` としてアプリの要素に書く。
 *
 * 【なぜ】お知らせ（読み込めた、など）は、この欄のすぐ上に出す（D-88）。欄の高さは、読み込みの問題や地図に
 * 載らないノードの札が付いたり、その一覧を開いたりすると変わる。決め打ちの位置では重なるので、測って渡す。
 *
 * @param active - 測るか（この欄が見えているときだけ）
 * @returns 欄の要素に付ける ref
 */
function useSummaryHeight(active: boolean): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    const app = el?.closest<HTMLElement>('.app');
    if (!active || el === null || app === null || app === undefined) return;
    const observer = new ResizeObserver(() => {
      app.style.setProperty('--shell-summary-h', `${String(Math.ceil(el.offsetHeight))}px`);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      app.style.removeProperty('--shell-summary-h');
    };
  }, [active]);
  return ref;
}

/** {@link SettingsSummary} の props。 */
interface SettingsSummaryProps {
  /** このビューを表示中か。 */
  readonly active: boolean;
  /** 主な 3〜4 項目の要約（読み取り専用の文）。 */
  readonly summary: string;
  /** 要約の上に置くもの（地図の「地図に載らない n 件」、束ねる計算の状態など）。 */
  readonly above?: ReactNode;
  /** 要約の横に置く状態（束ねる計算中など）。 */
  readonly status?: ReactNode;
}

/**
 * 左下の「表示・レイアウト」のボタンと、設定の要約（方針 §4）。読み込みの問題があれば、その上に小さく出す（D-87）。
 * 要約はボタンに見えない文にする。
 * ボタンで左パネルが「表示」に切り替わる（非モーダル。図を見ながら変えられる）。
 *
 * @param props - 要約、上に置くもの
 * @returns 左下の操作
 */
export function SettingsSummary({ active, summary, above, status }: SettingsSummaryProps) {
  const t = useT();
  const narrow = useNarrow();
  const displayOpen = useUi((s) => s.panelOpen && s.panelTab === 'display');
  const root = useSummaryHeight(active && !narrow);
  return (
    <div className="shell-summary" ref={root}>
      {/* 【なぜ】グラフと地図は隠しても描いたままなので、見えているビューにだけ知らせを置く（重ねて描かない）。
          狭い画面ではこの欄ごと隠れるので、知らせは App が図の下に出す。 */}
      {active && !narrow && <DataIssueNotice />}
      {above}
      <div className="shell-summary-card shell-float">
        <button
          type="button"
          className="shell-summary-button"
          data-display-toggle
          aria-expanded={displayOpen}
          aria-controls="panel-panel-display"
          onClick={() => {
            const ui = uiStore.getState();
            if (displayOpen) ui.panelGoBack();
            else ui.showPanelTab('display', true);
          }}
        >
          <Icon name="settings" />
          {t('graph.settings')}
        </button>
        <span className="shell-summary-text" title={summary}>
          {summary}
        </span>
        {status}
      </div>
    </div>
  );
}
