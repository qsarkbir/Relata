import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { CALENDAR_DISPLAYS, isCalendarDisplay } from '../../core/time';
import { detailHistoryStore, displayStore, PANEL_TABS, selectionStore, uiStore } from '../../state';
import type { PanelTab, SelectionSets } from '../../state';
import type { Dataset } from '../../core/model';
import type { MessageKey } from '../../i18n';
import { BuildSettings } from '../BuildControl';
import { FilterPanel } from '../FilterPanel';
import { MetricsPanel } from '../MetricsPanel';
import { hasHomonym } from '../filter/filterText';
import type { Translate } from '../filter/labels';
import {
  useData,
  useDetailHistory,
  useDisplay,
  useSelection,
  useT,
  useUi,
  useWorkspaceView,
} from '../hooks';
import { tRich } from '../richText';
import { SearchBox } from '../shell/SearchBox';
import { shellStore, useShell } from '../shell/shellStore';
import type { PanelSlotId } from '../shell/shellStore';
import { PanelSection } from '../ui/CollapsibleSection';
import { Field } from '../ui/Field';
import { Icon } from '../ui/icons';
import { Tabs } from '../ui/Tabs';
import { tabElementId, tabPanelElementId } from '../ui/tabIds';
import { BUILD_SECTION_ID, ConditionChips, CountsRow } from './PanelHeader';
import './panel.css';

/** タブとパネルを結ぶ ID の接頭辞。 */
export const PANEL_PREFIX = 'panel';

/** 「表示」のタブの中の、共通（暦）の節の ID。 */
export const COMMON_SECTION_ID = 'display-common';

const TAB_NAMES: Record<PanelTab, MessageKey> = {
  filter: 'panel.tab.filter',
  detail: 'panel.tab.detail',
  metrics: 'panel.tab.metrics',
  display: 'panel.tab.display',
};

/**
 * パネルの中の描き場所（各ビューがポータルで中身を描く。D-63）。
 *
 * @param props - 描き場所の ID と、見せるか
 * @returns div 要素
 */
function Slot({ id, hidden }: { readonly id: PanelSlotId; readonly hidden: boolean }) {
  // 【なぜ】ref のコールバックは同じ関数を保つ（描画のたびに作り直すと、外して付け直すことになり、
  //   ポータルの中身が作り直されて、入力の途中の値が消える）。
  const ref = useCallback(
    (el: HTMLDivElement | null) => {
      shellStore.getState().setSlot(id, el);
    },
    [id],
  );
  return <div className="panel-slot" data-slot={id} hidden={hidden} ref={ref} />;
}

/** この量（CSS ピクセル）より下へスクロールしたら、「先頭へ」のボタンを出す。 */
const TO_TOP_THRESHOLD = 320;

/**
 * 開いているタブの中身を下へスクロールしたときに出す「先頭へ」のボタン。
 *
 * 【なぜ】「表示」のタブは節が多く長い（構築・レイアウト・表示・スタイル・束ね・共通）。下の節を直した後、
 * 上の節や「閉じる」へ戻るのに長くスクロールし直さずに済むようにする（2026-12-03 の利用者の要望）。
 * どのタブでも同じ形で出す（絞り込みも長くなるため）。
 *
 * @param props - 開いているタブ
 * @returns ボタン。上の方にいるときは null
 */
function ToTopButton({ tab }: { readonly tab: PanelTab }) {
  const t = useT();
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = document.getElementById(tabPanelElementId(PANEL_PREFIX, tab));
    if (el === null) return;
    const onScroll = () => {
      setShown(el.scrollTop > TO_TOP_THRESHOLD);
    };
    onScroll();
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
    };
  }, [tab]);
  if (!shown) return null;
  return (
    <button
      type="button"
      className="panel-to-top shell-float"
      onClick={() => {
        const el = document.getElementById(tabPanelElementId(PANEL_PREFIX, tab));
        if (el === null) return;
        // 【なぜ】動きを減らす設定の利用者には、滑らかなスクロールをしない（WCAG 2.3.3）。
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        el.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
        // ボタンは消えるので、フォーカスを開いているタブへ移す（フォーカスを見失わせない）。
        document.getElementById(tabElementId(PANEL_PREFIX, tab))?.focus();
      }}
    >
      <Icon name="chevronUp" />
      {t('panel.toTop')}
    </button>
  );
}

/**
 * 選択が変わったら「詳細」に移り、選択が無くなったら直前のタブへ戻す（D-63）。
 *
 * 【なぜ】ノードを選んだら、その詳細がすぐ見えるようにする（図の中のカードの代わり）。利用者が選択を
 * 解除したら、見ていたタブ（絞り込みなど）へ戻す。データの置き換えで選択が消えたときも同じ。
 */
function useDetailFollowsSelection(): void {
  useEffect(
    () =>
      selectionStore.subscribe((s, prev) => {
        const had = prev.nodes.size > 0 || prev.edges.size > 0;
        const has = s.nodes.size > 0 || s.edges.size > 0;
        if (has && (s.nodes !== prev.nodes || s.edges !== prev.edges)) {
          uiStore.getState().showPanelTab('detail', true);
        } else if (had && !has && uiStore.getState().panelTab === 'detail') {
          uiStore.getState().panelGoBack();
        }
      }),
    [],
  );
}

/**
 * 左パネル（D-62、D-63）。上に検索・件数・条件のチップ、その下に 4 つのタブ
 * （絞り込み｜詳細｜指標｜表示）。右端のつまみで畳める（畳むと検索と件数だけが浮いて残る）。
 *
 * 【なぜ】畳んでも、タブの中身は描いたまま隠す（`hidden`）。外すと、フィルタの下書きや指標の計算が
 * 捨てられ、開き直したときに作業が失われるため。開閉と開いているタブは保存しない（D-44、方針 Q4）。
 *
 * @returns aside 要素
 */
export function LeftPanel() {
  const t = useT();
  const open = useUi((s) => s.panelOpen);
  const tab = useUi((s) => s.panelTab);
  const back = useUi((s) => s.panelBack);
  const dataset = useData((s) => s.dataset);
  const mainView = useWorkspaceView((s) => s.workspace.mainView);
  const hasSelection = useSelection((s) => s.nodes.size > 0 || s.edges.size > 0);
  const calendar = useDisplay((s) => s.calendar);
  useDetailFollowsSelection();
  // 【なぜ】Esc で「表示」を閉じ、開く前のタブへ戻す（引き出しのときと同じ操作。方針 §4）。
  //   ビューの設定はポータルで描くので、React のイベントは React の木（ビューの部品）を伝わり、
  //   このパネルには届かない。DOM の上で伝わるキーを、DOM に直接登録して受ける。
  const displayPanel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = displayPanel.current;
    if (el === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.stopPropagation();
      closeDisplay();
    };
    el.addEventListener('keydown', onKeyDown);
    return () => {
      el.removeEventListener('keydown', onKeyDown);
    };
  }, []);
  // 検索と件数・チップの箱の高さを、CSS の変数 `--rl-panel-top-height` に写す。
  // 【なぜ】パネルを畳んだデータ表示では、この箱が表の上に浮いて残る。データ表示の見出しをその高さまで
  //   下げないと、小タブや表の操作部が隠れる（2026-12 の利用者の確認）。チップの数で高さが変わるので測る。
  const topRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = topRef.current;
    if (el === null || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => {
      root.style.setProperty('--rl-panel-top-height', `${String(el.offsetHeight)}px`);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--rl-panel-top-height');
    };
  }, []);
  // 【なぜ】データ表示のときは、直前に見ていた図（グラフか地図）の詳細と設定を出す（選択は共有）。
  const lastFigure = useShell((s) => s.lastFigure);
  const figure = mainView === 'data' ? lastFigure : mainView;
  const handleLabel = t(open ? 'panel.collapse' : 'panel.expand', { panel: t('panel.name') });
  const backLabel = t('panel.backTo', { tab: t(TAB_NAMES[back ?? 'filter']) });
  // 【なぜ】隣接ノードへ移った後は、「戻る」をまず前の対象へ戻す操作にする（T4-05、方針 §6）。
  //   前の対象が無くなったら、今までどおり直前のタブへ戻る。
  const previousTarget = useDetailHistory((s) => s.entries.at(-1));
  const backToTarget =
    previousTarget === undefined || dataset === null
      ? null
      : backTargetLabel(t, dataset, previousTarget);

  return (
    <aside
      className="left-panel"
      aria-label={t('panel.name')}
      data-open={open ? 'true' : 'false'}
      id="left-panel"
    >
      <div className="panel-top" ref={topRef}>
        <SearchBox />
        {dataset !== null && (
          <div className="panel-summary">
            <CountsRow />
            <ConditionChips />
          </div>
        )}
      </div>
      <div className="panel-body" hidden={!open}>
        <Tabs
          label={t('panel.tabs')}
          idPrefix={PANEL_PREFIX}
          tabs={PANEL_TABS.map((id) => ({ id, label: t(TAB_NAMES[id]) }))}
          selected={tab}
          onSelect={(id) => {
            uiStore.getState().showPanelTab(id);
          }}
        />
        <div
          id={tabPanelElementId(PANEL_PREFIX, 'filter')}
          role="tabpanel"
          aria-labelledby={tabElementId(PANEL_PREFIX, 'filter')}
          className="panel-tabpanel"
          hidden={tab !== 'filter'}
        >
          <FilterPanel />
        </div>
        <div
          id={tabPanelElementId(PANEL_PREFIX, 'detail')}
          role="tabpanel"
          aria-labelledby={tabElementId(PANEL_PREFIX, 'detail')}
          className="panel-tabpanel"
          hidden={tab !== 'detail'}
        >
          <div className="panel-back-row">
            <button
              type="button"
              className="rl-link"
              data-back={backToTarget === null ? 'tab' : 'target'}
              onClick={() => {
                if (!detailHistoryStore.getState().goBack()) uiStore.getState().panelGoBack();
              }}
            >
              <Icon name="back" />
              {/* 【なぜ】文の部品（<bdi> と文字）を 1 つにまとめる。ボタンは flex で子の間に隙間を空けるため。 */}
              <span>{backToTarget ?? backLabel}</span>
            </button>
          </div>
          {!hasSelection && <p className="panel-placeholder">{t('panel.detail.empty')}</p>}
          <Slot id="detail-graph" hidden={figure !== 'graph'} />
          <Slot id="detail-map" hidden={figure !== 'map'} />
        </div>
        <div
          id={tabPanelElementId(PANEL_PREFIX, 'metrics')}
          role="tabpanel"
          aria-labelledby={tabElementId(PANEL_PREFIX, 'metrics')}
          className="panel-tabpanel"
          hidden={tab !== 'metrics'}
        >
          <MetricsPanel />
        </div>
        <div
          id={tabPanelElementId(PANEL_PREFIX, 'display')}
          role="tabpanel"
          aria-labelledby={tabElementId(PANEL_PREFIX, 'display')}
          className="panel-tabpanel"
          hidden={tab !== 'display'}
          ref={displayPanel}
        >
          <div className="panel-back-row">
            <button type="button" className="rl-link" onClick={closeDisplay}>
              <Icon name="back" />
              {t('panel.display.close')}
            </button>
            <span className="panel-back-note">
              {t(figure === 'map' ? 'panel.display.scopeMap' : 'panel.display.scopeGraph')}
            </span>
          </div>
          {dataset === null ? (
            <p className="panel-placeholder">{t('app.region.filters.placeholder')}</p>
          ) : (
            <>
              <DisplayCategories figure={figure} />
              <PanelSection
                title={t('build.title')}
                id={BUILD_SECTION_ID}
                info={
                  <>
                    <p>{t('build.scope')}</p>
                    <p>{t('build.noteShortcut')}</p>
                  </>
                }
              >
                <BuildSettings />
              </PanelSection>
              <Slot id="display-graph" hidden={figure !== 'graph'} />
              <Slot id="display-map" hidden={figure !== 'map'} />
              <PanelSection
                title={t('panel.display.common')}
                id={COMMON_SECTION_ID}
                info={<p>{t('conditions.calendar.hint')}</p>}
              >
                {/* 表示する暦（R-24）。軽い表示の変更なので、選んだらすぐ反映する。 */}
                <Field label={t('conditions.calendar')}>
                  <select
                    aria-label={t('conditions.calendar')}
                    title={t('conditions.calendar.hint')}
                    value={calendar}
                    onChange={(e) => {
                      const v = e.currentTarget.value;
                      if (isCalendarDisplay(v)) displayStore.getState().setCalendar(v);
                    }}
                  >
                    {CALENDAR_DISPLAYS.map((c) => (
                      <option key={c} value={c}>
                        {t(`calendar.display.${c}`)}
                      </option>
                    ))}
                  </select>
                </Field>
              </PanelSection>
            </>
          )}
        </div>
        {open && <ToTopButton tab={tab} />}
      </div>
      <button
        type="button"
        className="panel-handle"
        aria-label={handleLabel}
        title={handleLabel}
        aria-expanded={open}
        aria-controls="left-panel"
        onClick={() => {
          uiStore.getState().setPanelOpen(!open);
        }}
      >
        <Icon name={open ? 'chevronLeft' : 'chevronRight'} />
      </button>
    </aside>
  );
}

/**
 * 「詳細」の「戻る」の文言（前の対象へ戻るとき）。名前は `<bdi>` で隔離する（NFR-09）。
 *
 * @param t - 翻訳の関数
 * @param dataset - データセット
 * @param target - 戻る先の選択
 * @returns ボタンの中身
 */
function backTargetLabel(t: Translate, dataset: Dataset, target: SelectionSets): ReactNode {
  // 【なぜ】隣接ノードの一覧は 1 件のノードの詳細にだけ出るので、戻る先はふつう 1 件のノード。
  //   それ以外（エッジも選んでいた等）は「前の選択」とだけ書く。
  const [only] = target.nodes;
  if (target.nodes.size !== 1 || only === undefined) return t('panel.backToPrevious');
  const node = dataset.nodes.find((n) => n.id === only);
  if (node === undefined) return tRich(t, 'panel.backToTarget', {}, { name: only });
  // 【なぜ】同名異人（史料の人名に多い）は ID を添えて見分ける（エゴの中心と同じ規則）。
  //   名前と ID は別々に `<bdi>` で隔離する。まとめて 1 つに入れると、アラビア文字の名前の向きに
  //   引きずられて「（d）」が名前の左に回ってしまう（NFR-09）。
  return hasHomonym(dataset, node)
    ? tRich(t, 'panel.backToTargetWithId', {}, { name: node.label, id: node.id })
    : tRich(t, 'panel.backToTarget', {}, { name: node.label });
}

/** 「表示」のタブを閉じ、開く前のタブへ戻し、フォーカスを「表示・レイアウト」のボタンへ戻す。 */
function closeDisplay(): void {
  uiStore.getState().panelGoBack();
  requestAnimationFrame(() => {
    const button = Array.from(document.querySelectorAll<HTMLElement>('[data-display-toggle]')).find(
      (el) => el.offsetParent !== null,
    );
    button?.focus();
  });
}

/** 「表示」のカテゴリ（節へ移る見出しの一覧）。 */
const CATEGORIES: Record<'graph' | 'map', readonly (readonly [string, MessageKey])[]> = {
  graph: [
    [BUILD_SECTION_ID, 'display.category.build'],
    ['display-graph-layout', 'display.category.layout'],
    ['display-graph-labels', 'display.category.display'],
    ['display-graph-style', 'display.category.style'],
    ['display-graph-bundling', 'display.category.bundling'],
    [COMMON_SECTION_ID, 'display.category.common'],
  ],
  map: [
    ['display-map-background', 'display.category.map'],
    [BUILD_SECTION_ID, 'display.category.build'],
    ['display-map-style', 'display.category.style'],
    ['display-map-labels', 'display.category.display'],
    ['display-map-bundling', 'display.category.bundling'],
    [COMMON_SECTION_ID, 'display.category.common'],
  ],
};

/**
 * 「表示」のカテゴリの一覧。押すとその節へ移る。
 *
 * @param props - グラフか地図か
 * @returns ナビゲーションの要素
 */
function DisplayCategories({ figure }: { readonly figure: 'graph' | 'map' }) {
  const t = useT();
  return (
    <nav className="panel-categories" aria-label={t('display.categories')}>
      {CATEGORIES[figure].map(([id, key]) => (
        <button
          key={id}
          type="button"
          className="panel-category"
          onClick={() => {
            const el = document.getElementById(id);
            el?.scrollIntoView({ block: 'start', behavior: 'smooth' });
            el?.focus({ preventScroll: true });
          }}
        >
          {t(key)}
        </button>
      ))}
    </nav>
  );
}
