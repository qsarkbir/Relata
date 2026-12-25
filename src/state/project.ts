import type { StoreApi } from 'zustand/vanilla';

import type { DataState } from './dataStore';
import { EMPTY_IMPORT_SETTINGS } from './dataStore';
import type { FilterStoreState } from './filterStore';
import { selectFilterState } from './filterStore';

import type { ProjectView, ProjectParts } from '../core/project';
import type { GraphViewSettings } from '../core/project';
import type { GraphViewState } from './graphViewStore';
import { isDefaultBundlingView } from './graphViewStore';
import type { WorkspaceViewState } from './workspaceStore';
import type { MapViewState } from './mapViewStore';
import { geoSourceToSave, isOmittableMapView } from './mapViewStore';
import type { TimelineViewState } from './timelineStore';
import { isDefaultTimeline } from './timelineStore';
import { DEFAULT_TABLE_VIEW, DEFAULT_TIMELINE, DEFAULT_WORKSPACE } from '../core/project';
import { withDatedTarget } from './timeAxis';
import type { DisplayState } from './displayStore';
import { DEFAULT_CALENDAR_DISPLAY, isDefaultTimeSettings } from '../core/time';
import type { TimeStoreState } from './timeStore';
import type { MetricsSettingsState } from './metricsSettingsStore';
import { OMITTED_MAP_VIEW, isDefaultMetricsView } from '../core/project';
import { selectTimeSettings } from './timeStore';
/** 保存用表示状態の共通型。 */
export type ProjectSnapshotView = ProjectView;
/** 保存する中身の共通型。 */
export type ProjectSnapshot = ProjectParts;
// 【TS】`[K in keyof T]-?` は、T の全キーについて「任意」の印（?）を外した表を作る。
//       `ProjectSnapshotView` に任意の項目を足すと、この表にも書かないと型エラーになる（書き忘れの防止）。
/** `view` の各項目を、ストアから取り出す関数の表。 */
const VIEW_PROJECTORS: {
  readonly [K in keyof Pick<ProjectSnapshotView, 'filter'>]-?: (
    f: FilterStoreState,
  ) => ProjectSnapshotView[K];
} = {
  filter: selectFilterState,
};

/**
 * 保存する表示設定のストアの組。どれも任意。
 * 【なぜ】位置引数を並べず 1 つのオブジェクトにまとめる。表示設定のストアが増えても（暦、年表など）、
 * 呼ぶ側の引数の順を気にせず、項目を足すだけで済む。
 */
export interface ViewTargets {
  readonly graph?: StoreApi<GraphViewState>;
  readonly workspace?: StoreApi<WorkspaceViewState>;
  /** 表示する暦（R-24）。渡したときだけ保存・復元の対象にする。 */
  readonly display?: StoreApi<DisplayState>;
  /** 年表の設定（R-23）。渡したときだけ保存・復元の対象にする。 */
  readonly timeline?: StoreApi<TimelineViewState>;
  /** 時間の再生の設定（FR-TM-02）。再生中かどうかは保存しない。 */
  readonly time?: StoreApi<TimeStoreState>;
  /** 地図の設定と座標の出どころ（D-46、D-59）。渡したときだけ保存・復元の対象にする。 */
  readonly map?: StoreApi<MapViewState>;
  /** 指標の設定（コミュニティの解像度と種。D-71）。渡したときだけ保存・復元の対象にする。 */
  readonly metrics?: StoreApi<MetricsSettingsState>;
}

// 既定と同じ束ねる設定を落とす（項目ごと無くす）。
function withoutDefaultBundling(view: GraphViewSettings): GraphViewSettings {
  if (view.bundling === undefined || !isDefaultBundlingView(view.bundling)) return view;
  // 【TS】分割代入の rest で `bundling` だけを除いた残りを作る（元のオブジェクトは変えない）。
  // 【なぜ】項目を列挙して作り直すと、設定に項目が増えたとき書き漏らす。コピーしてから `bundling` だけを消す。
  // 【TS】`-readonly [K in keyof T]` は、全項目の readonly を外した型（`delete` は任意の項目にだけ使える）。
  const copy: { -readonly [K in keyof GraphViewSettings]: GraphViewSettings[K] } = { ...view };
  delete copy.bundling;
  return copy;
}

/**
 * ストアから保存する中身を取り出す。
 *
 * @param data - dataStore
 * @param filter - filterStore
 * @param targets - 任意の表示設定のストア（`graph`: グラフ表示、`workspace`: 下の段と表、`display`: 表示する暦）
 * @returns 保存する中身。データが無ければ null（保存するものが無い）
 */
export function takeSnapshot(
  data: StoreApi<DataState>,
  filter: StoreApi<FilterStoreState>,
  targets: ViewTargets = {},
): ProjectSnapshot | null {
  const { dataset, importSettings } = data.getState();
  if (dataset === null) return null;
  const f = filter.getState();
  const graphView = targets.graph?.getState().view;
  const ws = targets.workspace?.getState();
  const timeline = targets.timeline?.getState().timeline;
  const time = targets.time === undefined ? undefined : selectTimeSettings(targets.time.getState());
  const mapState = targets.map?.getState();
  const metrics = targets.metrics?.getState().settings;
  const geoSource =
    mapState === undefined
      ? undefined
      : geoSourceToSave(mapState.geoSource, graphView ?? undefined);
  return {
    dataset,
    importSettings,
    view: {
      filter: VIEW_PROJECTORS.filter(f),
      // 【なぜ】束ねる設定が既定（無効）と同じなら書かない。任意の項目なので、無ければ既定が補われる（D-24）。
      ...(graphView == null ? {} : { graph: withoutDefaultBundling(graphView) }),
      // 【なぜ】既定のままなら書かない。任意の項目なので、無ければ読み込みで既定が補われる（D-44）。
      ...(ws === undefined || ws.table === DEFAULT_TABLE_VIEW ? {} : { table: ws.table }),
      ...(ws === undefined || ws.workspace === DEFAULT_WORKSPACE
        ? {}
        : { workspace: ws.workspace }),
      ...(targets.display === undefined
        ? {}
        : { display: { calendar: targets.display.getState().calendar } }),
      // 【なぜ】既定と同じ内容なら書かない（任意の項目。D-24）。
      ...(timeline === undefined || isDefaultTimeline(timeline) ? {} : { timeline }),
      // 【なぜ】再生中かどうかは保存しない（開いた直後に動き出さないため）。既定と同じなら書かない。
      ...(time === undefined || isDefaultTimeSettings(time) ? {} : { time }),
      // 【なぜ】地図の設定は、省いたときに補う設定と同じなら書かない（D-59。任意の項目）。ただし、グラフの設定も
      //   無いファイルは「表示を一度も保存していない」と読むので（applySnapshot）、そのときは必ず書く。
      ...(mapState === undefined || (graphView != null && isOmittableMapView(mapState.map))
        ? {}
        : { map: mapState.map }),
      // 座標の出どころも、既定と同じなら書かない。
      ...(geoSource === undefined ? {} : { geoSource }),
      // 【なぜ】指標の設定も、既定（解像度 1、種 1）と同じなら書かない（任意の項目。D-24）。
      ...(metrics === undefined || isDefaultMetricsView(metrics) ? {} : { metrics }),
    },
  };
}

/**
 * 読み込んだプロジェクトをストアに入れる。
 *
 * 【なぜ】順序が大事。データと設定を 1 回の更新（`loadDataset`）で入れると、`bindFilterToData` が
 * フィルタを初期化する。保存されていたフィルタは必ずその後に `reset` で入れる（逆だと保存した状態が消える）。
 *
 * @param snapshot - 読み込んだ中身
 * @param data - dataStore
 * @param filter - filterStore
 * @param targets - 任意の表示設定のストア（`graph`: グラフ表示、`workspace`: 下の段と表、`display`: 表示する暦）
 */
export function applySnapshot(
  snapshot: ProjectSnapshot,
  data: StoreApi<DataState>,
  filter: StoreApi<FilterStoreState>,
  targets: ViewTargets = {},
): void {
  const { graph, workspace } = targets;
  data.getState().loadDataset(snapshot.dataset, snapshot.importSettings);
  filter.getState().reset(snapshot.view.filter);
  graph?.getState().setView(snapshot.view.graph ?? null);
  // 【なぜ】項目が無いファイル（版 1、新しい項目の無い版 2）は、既定に戻す（前のプロジェクトの設定を残さない）。
  workspace?.getState().reset({
    ...(snapshot.view.table === undefined ? {} : { table: snapshot.view.table }),
    ...(snapshot.view.workspace === undefined ? {} : { workspace: snapshot.view.workspace }),
  });
  targets.display
    ?.getState()
    .setCalendar(snapshot.view.display?.calendar ?? DEFAULT_CALENDAR_DISPLAY);
  // 【なぜ】年表の設定を保存していないファイルは、既定の対象（ノード）に日付が無く、エッジにあれば
  //   エッジにする（withDatedTarget。レビュー M-08）。保存した設定は、利用者の選んだものとしてそのまま使う。
  targets.timeline
    ?.getState()
    .reset(snapshot.view.timeline ?? withDatedTarget(snapshot.dataset, DEFAULT_TIMELINE));
  targets.time?.getState().reset(snapshot.view.time);
  // 【なぜ】項目が無いファイル（版 2 以前）は既定に戻す（前のプロジェクトの背景や表示範囲を残さない）。
  //   ただし、グラフの設定があって地図の設定だけが無いファイルは、以前の版が既定（平方根）のまま省いたものなので、
  //   そのときの見た目で開く（D-08 改訂）。どちらも無いファイル（公開の見本など）は、今の既定で開く。
  const savedMap =
    snapshot.view.map ?? (snapshot.view.graph === undefined ? undefined : OMITTED_MAP_VIEW);
  targets.map?.getState().reset({
    ...(savedMap === undefined ? {} : { map: savedMap }),
    ...(snapshot.view.geoSource === undefined ? {} : { geoSource: snapshot.view.geoSource }),
  });
  // 【なぜ】項目が無いファイル（版 3 以前、既定のままのファイル）は既定に戻す（前のプロジェクトの種を残さない）。
  targets.metrics?.getState().reset(snapshot.view.metrics);
}

/**
 * 今のプロジェクトを閉じ、データと表示の設定をアプリを開いたときの状態に戻す（FR-PJ-05）。
 *
 * 【なぜ】データを null にするだけでは、データの差し替えで引き継ぐ設定（地図の背景、年表の対象、暦、帯の高さなど）が
 * 次のプロジェクトに残る。「新しいプロジェクト」では、前の作業の設定を残さない。
 *
 * @param data - dataStore
 * @param filter - filterStore
 * @param targets - 任意の表示設定のストア
 */
export function clearProject(
  data: StoreApi<DataState>,
  filter: StoreApi<FilterStoreState>,
  targets: ViewTargets = {},
): void {
  // 順序は applySnapshot と同じ（データが先。データに連動する初期化の後に、残りを既定へ戻す）。
  data.getState().loadDataset(null, EMPTY_IMPORT_SETTINGS);
  filter.getState().reset();
  targets.graph?.getState().setView(null);
  targets.workspace?.getState().reset({});
  targets.display?.getState().setCalendar(DEFAULT_CALENDAR_DISPLAY);
  targets.timeline?.getState().reset();
  targets.time?.getState().reset();
  targets.map?.getState().reset({});
  targets.metrics?.getState().reset();
}
