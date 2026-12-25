import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { timelineSourceOptions } from '../../core/filter';
import { WORKSPACE_HEIGHT_MAX, WORKSPACE_HEIGHT_MIN } from '../../core/project';
import type { BandTab } from '../../core/project';
import { workspaceStore } from '../../state';
import { useData, useT, useWorkspaceView } from '../hooks';
import { TimelineView } from '../timeline/TimelineView';
import { TimeControls } from '../timeline/TimeControls';
import { TimeMetricsView } from '../timeMetrics/TimeMetricsView';
import { Icon } from '../ui/icons';
import { Tabs } from '../ui/Tabs';
import { tabElementId, tabPanelElementId } from '../ui/tabIds';
import '../workspace.css';

/** タブとパネルを結ぶ ID の接頭辞。 */
const PREFIX = 'band';
/** 矢印キー 1 回で変える高さ（CSS ピクセル）と、PageUp / PageDown の幅。 */
const STEP = 24;
/** 図の高さの下限（CSS ピクセル）。graph.css の `.graph-canvas` の min-block-size と同じ（D-49）。 */
const GRAPH_HEIGHT_MIN = 240;
/**
 * 帯の高さの上限を、骨格の内側の高さに対する割合で表す（D-49）。
 * CSS の `min(保存した高さ, 40cqb)`（下の style）と、広げる操作の丸めの両方で同じ値を使う。
 */
export const BOTTOM_MAX_RATIO = 0.4;
/** 年表の棒グラフの下限（CSS ピクセル）。方針 §3.7 で 160px 以上。timeline.css の `.timeline-main` と同じ。 */
const TIMELINE_CHART_MIN = 160;
/** 年表の下限を測れるまでの仮の値（初回の描画だけ）。 */
const TIMELINE_FLOOR_FALLBACK = 300;
const BIG_STEP = 96;

/**
 * 時間の帯（D-49 改訂、方針 §3.7）。旧版の下の段の代わりに、図の下に置く。
 *
 * 畳むと 1 行（再生・時点・スクラバー・前後のコマ）。広げると、年表か時点ごとの指標（FR-MT-07）を出す。
 * 時間の情報があるときだけ出し、データ表示のときは隠す。
 * 中身（`tab`）、広げているか（`open`）、高さは workspaceStore に持ち、プロジェクトに保存する（D-44）。
 *
 * 【なぜ】畳んでも中身は描いたまま隠す（`hidden`）。外すと、年表の範囲の選択や指標の計算を失うため。
 * 開閉は、フィルタ、選択、viewport に触れない。
 * @returns 時間の帯。時間の情報が無いか、データ表示のときは null
 */
export function TimeBand() {
  const t = useT();
  const dataset = useData((s) => s.dataset);
  const mainView = useWorkspaceView((s) => s.workspace.mainView);
  // 【なぜ】時間の情報（日付の出どころの候補）があるときだけ出す。データ表示のときは隠す（方針 §7）。
  const hasTime = useMemo(
    () =>
      dataset !== null &&
      (timelineSourceOptions(dataset, 'node').length > 0 ||
        timelineSourceOptions(dataset, 'edge').length > 0),
    [dataset],
  );
  const visible = hasTime && mainView !== 'data';
  const { tab, open, height } = useWorkspaceView((s) => s.workspace);
  const drag = useRef<{ y: number; height: number } | null>(null);
  const panel = useRef<HTMLElement | null>(null);
  // 【なぜ】段の「実際の高さ」（実効の高さ）を測って持つ。保存している高さ（height）は、窓が低いと
  //   CSS の min(…, 40cqb) と中身の下限で変わる。ドラッグの開始値、キー操作の基準、aria-valuenow は
  //   すべてこの実際の高さにそろえる（そろえないと、操作が数十 px 空振りする）。保存する値は窓で
  //   書き換えない（D-44）。
  const [effective, setEffective] = useState<number>(height);
  // 年表の下限: 操作の部分 ＋ 棒グラフ ＋ 凡例 ＋ 年表の中の間隔 ＋ 段の余白（D-49、D-87）。操作や凡例が折り返すと
  // 変わるので、測る。
  const [timelineFloor, setTimelineFloor] = useState<number>(TIMELINE_FLOOR_FALLBACK);
  // 分割バーで実際に広げられる上限（aria-valuemax）。窓と図の余裕で変わるので、測る。
  const [growthMax, setGrowthMax] = useState<number>(WORKSPACE_HEIGHT_MAX);
  /**
   * 中央の列（`data-bottom-column`）と、その内側の高さ。
   *
   * @returns 列の要素と内側の高さ。列が見つからなければ null
   */
  const column = (): { el: HTMLElement; inner: number } | null => {
    const el = panel.current?.closest<HTMLElement>('[data-bottom-column]');
    if (el === null || el === undefined) return null;
    const style = getComputedStyle(el);
    const inner =
      el.clientHeight - parseFloat(style.paddingBlockStart) - parseFloat(style.paddingBlockEnd);
    return { el, inner };
  };
  /**
   * 時点ごとの指標の中身が、スクロールせずにすべて入る段の高さ。
   *
   * @returns 高さ（CSS ピクセル）。年表のときは、棒グラフがいくらでも伸びるので Infinity
   */
  const contentHeight = (): number => {
    const view = panel.current?.querySelector<HTMLElement>(
      '.bottom-body:not([hidden]) > .time-metrics',
    );
    const body = view?.parentElement;
    if (view === null || view === undefined || body === null || body === undefined) return Infinity;
    return Math.ceil(body.getBoundingClientRect().height + view.scrollHeight - view.clientHeight);
  };
  /**
   * 広げられる高さの上限。中央の列の {@link BOTTOM_MAX_RATIO}、図が下限（240 px）を下回らない余裕、
   * 中身がすべて入る高さのうち、最も小さいもの。いまの実際の高さより低くはしない。
   *
   * @param current - いまの実際の高さ
   * @returns 上限（CSS ピクセル）
   */
  const growthLimit = (current: number): number => {
    const col = column();
    if (col === null) return WORKSPACE_HEIGHT_MAX;
    // 【なぜ】T3-03 で地図の枠にも同じ印を付ける。見えている（display:none でない）枠だけを見る。
    const frame = Array.from(document.querySelectorAll<HTMLElement>('[data-main-frame]')).find(
      (el) => el.offsetParent !== null,
    );
    const slack =
      frame === undefined ? Infinity : Math.max(0, frame.offsetHeight - GRAPH_HEIGHT_MIN);
    return Math.max(
      current,
      Math.min(
        WORKSPACE_HEIGHT_MAX,
        Math.floor(col.inner * BOTTOM_MAX_RATIO),
        current + slack,
        // 【なぜ】見えている高さより大きい値を保存すると、年表に切り替えたときに帯が急に高くなる（PR #96 のレビュー）。
        contentHeight(),
      ),
    );
  };
  // 分割バーで高さを変えられるか。時点ごとの指標は中身に合わせて縮むので、下限より低いときは動かす余地が無い。
  const [resizable, setResizable] = useState(true);
  /**
   * 段の中身が高さに入りきらず、中でスクロールしているか。
   *
   * @returns 入りきっていなければ true
   */
  const overflows = (): boolean => {
    const view = panel.current?.querySelector<HTMLElement>(
      '.bottom-body:not([hidden]) > .time-metrics',
    );
    return view !== null && view !== undefined && view.scrollHeight > view.clientHeight + 1;
  };
  // 開いているタブの下限（中身で決まる。D-49）。
  const floor = tab === 'timeline' ? timelineFloor : WORKSPACE_HEIGHT_MIN;
  useEffect(() => {
    const body = panel.current?.querySelector<HTMLElement>('.bottom-body:not([hidden])');
    if (!open || body === null || body === undefined) return;
    const head = body.querySelector<HTMLElement>('.timeline-head');
    const foot = body.querySelector<HTMLElement>('.timeline-foot');
    const view = body.querySelector<HTMLElement>('.timeline-view');
    const measure = () => {
      const now = Math.round(body.getBoundingClientRect().height);
      setEffective(now);
      // 時点ごとの指標は、中身がすべて入っていれば、それより高くはならない（D-90）。
      const fits = tab === 'timeMetrics' && !overflows();
      setGrowthMax(fits ? now : growthLimit(now));
      setResizable(!fits || now > WORKSPACE_HEIGHT_MIN);
      if (head !== null && view !== null) {
        const bodyStyle = getComputedStyle(body);
        const padding =
          parseFloat(bodyStyle.paddingBlockStart) + parseFloat(bodyStyle.paddingBlockEnd);
        const gap = parseFloat(getComputedStyle(view).rowGap) || 0;
        // 【なぜ】図以外の部品（操作、案内の文、凡例）をすべて足す。凡例を数えずに、残りの高さへ押し込んでいた
        //   ため、文字の途中で切れていた（D-87）。offsetHeight は整数に丸めるので、小数のまま足して切り上げる。
        const parts = Array.from(view.children);
        const fixed = parts.reduce(
          (sum, el) =>
            sum +
            (el.classList.contains('timeline-main')
              ? TIMELINE_CHART_MIN
              : el.getBoundingClientRect().height),
          0,
        );
        setTimelineFloor(Math.ceil(fixed + gap * Math.max(0, parts.length - 1) + padding));
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    if (head !== null) observer.observe(head);
    if (foot !== null) observer.observe(foot);
    const col = column();
    if (col !== null) observer.observe(col.el);
    return () => {
      observer.disconnect();
    };
    // 【なぜ】measure は描画のたびに作り直される関数。依存に入れると毎回つなぎ直すので、
    //   測る元になる値（開閉、タブ、保存した高さ）だけを依存にする。
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 上の理由で、依存を絞っている
  }, [open, tab, height, visible]);
  const patch = (change: { open?: boolean; height?: number; tab?: BandTab }) => {
    workspaceStore.getState().patchWorkspace(change);
  };
  // 【TS】`as const` で ID を `string` ではなく文字列リテラル型 `'timeline'` に保つ（`Tabs` の型引数 Id になる）。
  const tabs = [
    { id: 'timeline' as const, label: t('workspace.tab.timeline') },
    { id: 'timeMetrics' as const, label: t('workspace.tab.timeMetrics') },
  ];
  const toggleLabel = t(open ? 'band.collapse' : 'band.expand');
  /**
   * いまの実際の高さをその場で測る。キーを続けて押したとき、`effective`（ResizeObserver 経由で遅れて
   * 更新される）ではなく、直前の操作が反映された DOM の値を基準にするため。
   *
   * @returns 開いている段の実際の高さ（CSS ピクセル）
   */
  const liveHeight = (): number => {
    const body = panel.current?.querySelector<HTMLElement>('.bottom-body:not([hidden])');
    return body === null || body === undefined
      ? effective
      : Math.round(body.getBoundingClientRect().height);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const base = liveHeight();
    // 上へ動かすと段が高くなる（段の上の縁を動かす分割バーのため）。
    const change =
      e.key === 'ArrowUp'
        ? base + STEP
        : e.key === 'ArrowDown'
          ? base - STEP
          : e.key === 'PageUp'
            ? base + BIG_STEP
            : e.key === 'PageDown'
              ? base - BIG_STEP
              : e.key === 'Home'
                ? WORKSPACE_HEIGHT_MIN
                : e.key === 'End'
                  ? WORKSPACE_HEIGHT_MAX
                  : undefined;
    if (change === undefined) return;
    e.preventDefault();
    // 下限にいるのに縮める操作は、保存した高さも変えない（見た目が変わらないのに値だけ動くのを避ける）。
    if (change < base && base <= floor) return;
    // 中身がすべて入っている指標の段は、それより高くならない。保存した高さも変えない（同じ理由）。
    if (change > base && tab === 'timeMetrics' && !overflows()) return;
    // 広げる向きだけ、窓の余裕で丸める。
    patch({ height: change > base ? Math.min(change, growthLimit(base)) : change });
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    // 【なぜ】既定の動作（ドラッグ中の文字の選択、画像のドラッグ）を止める。止めないと、つかんだまま
    //   動かすと下の表の文字が選択されてしまう。
    e.preventDefault();
    drag.current = { y: e.clientY, height: liveHeight() };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (start !== null) {
      const wanted = start.height + (start.y - e.clientY);
      if (wanted < start.height && start.height <= floor) return;
      if (wanted > liveHeight() && tab === 'timeMetrics' && !overflows()) return;
      patch({
        height: wanted > start.height ? Math.min(wanted, growthLimit(start.height)) : wanted,
      });
    }
  };
  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
  };
  // 【なぜ】高さは「保存した高さ」と「中央の列の割合」の小さいほう（cqb は列の内側の高さの 1%）。
  const bodySize = `min(${String(height)}px, ${String(BOTTOM_MAX_RATIO * 100)}cqb)`;
  if (!visible) return null;
  return (
    <section ref={panel} className="time-band" aria-label={t('band.region')} data-open={open}>
      {open && resizable && (
        // 【なぜ】WAI-ARIA の「ウィンドウ分割バー」。フォーカスでき、矢印キーで動かせる。
        //   ドラッグでもキーでも同じ patchWorkspace を通すので、保存と範囲の制限が 1 か所に集まる。
        <div
          className="bottom-resizer"
          role="separator"
          aria-orientation="horizontal"
          aria-controls={tabPanelElementId(PREFIX, tab)}
          aria-label={t('band.resize')}
          aria-valuenow={effective}
          aria-valuemin={Math.min(floor, effective)}
          aria-valuemax={Math.max(growthMax, effective)}
          title={t('workspace.resize.hint')}
          tabIndex={0}
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        />
      )}
      <div className="band-bar">
        <TimeControls
          variant={open ? 'full' : 'compact'}
          middle={
            open ? (
              <Tabs
                label={t('band.tabs')}
                idPrefix={PREFIX}
                tabs={tabs}
                selected={tab}
                onSelect={(id) => {
                  patch({ tab: id, open: true });
                }}
              />
            ) : undefined
          }
        />
        <button
          type="button"
          className="shell-icon-button"
          aria-label={toggleLabel}
          title={toggleLabel}
          aria-expanded={open}
          aria-controls={tabPanelElementId(PREFIX, tab)}
          onClick={() => {
            patch({ open: !open });
          }}
        >
          <Icon name={open ? 'chevronDown' : 'chevronUp'} />
        </button>
      </div>
      {/* 畳んでも描いたまま隠す。中身ごとにパネルを並べ、選んでいないものを隠す（中身を作り直さない）。 */}
      <div
        id={tabPanelElementId(PREFIX, 'timeline')}
        role={open ? 'tabpanel' : undefined}
        aria-labelledby={open ? tabElementId(PREFIX, 'timeline') : undefined}
        className="bottom-body bottom-body-timeline"
        style={{ blockSize: `max(${String(timelineFloor)}px, ${bodySize})` }}
        hidden={!open || tab !== 'timeline'}
      >
        <TimelineView />
      </div>
      <div
        id={tabPanelElementId(PREFIX, 'timeMetrics')}
        role={open ? 'tabpanel' : undefined}
        aria-labelledby={open ? tabElementId(PREFIX, 'timeMetrics') : undefined}
        className="bottom-body bottom-body-time-metrics"
        // 【なぜ】高さを決め打ちにせず、上限だけを与える。計算する前は操作の 2 行しか無いのに、保存した高さ
        //   （既定 290 px）をそのまま使うと、起動して復元した直後などに、下が大きく空く（2026-12-25 の利用者の
        //   指摘。D-90）。計算の結果が出ると、上限まで中身に合わせて伸び、その先は中でスクロールする。
        style={{ maxBlockSize: `max(${String(WORKSPACE_HEIGHT_MIN)}px, ${bodySize})` }}
        hidden={!open || tab !== 'timeMetrics'}
      >
        <TimeMetricsView active={open && tab === 'timeMetrics'} />
      </div>
    </section>
  );
}
