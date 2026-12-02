import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { GraphView } from './GraphView';
import { MapView } from './MapView';
import { MapGate } from './MapGatePanel';
import { DataView } from './data/DataView';
import { MAIN_VIEW_PANEL_PREFIX } from './shell/FloatingControls';
import { mapGateStore } from './mapGate';
import { shellStore } from './shell/shellStore';
import { useData, useWorkspaceView } from './hooks';
import { tabElementId, tabPanelElementId } from './ui/tabIds';
import './map.css';

/**
 * 中央の主な領域。「グラフ｜地図｜データ」の 3 つのビューの入れ物（D-48 改訂）。切り替えは右上
 * （`ViewSwitch`）。選んだビューは `view.workspace.mainView` に保存する。
 *
 * 【なぜ】地図は**初めて開いたときに**描き始める。それまで地図の部品もタイルも取りに行かない（NFR-02）。
 * 一度開いたら、3 つとも描いたまま隠す（`hidden`）。切り替えても、グラフのレイアウトとズーム、地図の
 * 表示範囲と計算結果、表の並べ替えとページを失わない。地図のタブを開いた状態で保存したファイルは、
 * 開いた時点で地図を読み込む。ただし、ファイルの背景が利用者のタイルのときは、開いた人が押すまで読まない
 * （`MapGate`。D-51 補足）。
 *
 * @returns 3 つのビュー。データが無ければグラフの入れ物だけ（空の画面の案内は App が出す）
 */
export function MainViews() {
  const dataset = useData((s) => s.dataset);
  const mainView = useWorkspaceView((s) => s.workspace.mainView);
  const hold = useStore(mapGateStore, (s) => s.hold);
  // 待ちは、読み込んだそのデータにだけ効く（別のデータに替われば無効）。
  const held = hold !== null && hold.dataset === dataset ? hold : null;
  const [mapOpened, setMapOpened] = useState(false);
  // 【なぜ】描画の中での状態の更新は、「前の値から導く状態」の定石（useEffect で後から直すと 1 回余分に描く）。
  if (mainView === 'map' && dataset !== null && held === null && !mapOpened) setMapOpened(true);
  // 【なぜ】データ表示の「図で表示」で戻る先と、データ表示のときの「詳細」「表示」の中身に使う。
  useEffect(() => {
    if (mainView !== 'data') shellStore.getState().setLastFigure(mainView);
  }, [mainView]);
  return (
    <>
      <div
        id={tabPanelElementId(MAIN_VIEW_PANEL_PREFIX, 'graph')}
        role="tabpanel"
        aria-labelledby={tabElementId('main-view', 'graph')}
        className="main-view"
        hidden={mainView !== 'graph'}
      >
        <GraphView active={mainView === 'graph'} />
      </div>
      <div
        id={tabPanelElementId(MAIN_VIEW_PANEL_PREFIX, 'map')}
        role="tabpanel"
        aria-labelledby={tabElementId('main-view', 'map')}
        className="main-view"
        hidden={mainView !== 'map'}
      >
        {dataset !== null &&
          (held !== null ? (
            <MapGate host={held.host} />
          ) : (
            mapOpened && <MapView active={mainView === 'map'} />
          ))}
      </div>
      <div
        id={tabPanelElementId(MAIN_VIEW_PANEL_PREFIX, 'data')}
        role="tabpanel"
        aria-labelledby={tabElementId('main-view', 'data')}
        className="main-view main-view-data"
        hidden={mainView !== 'data'}
      >
        {dataset !== null && <DataView />}
      </div>
    </>
  );
}
