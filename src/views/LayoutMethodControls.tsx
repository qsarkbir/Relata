import { useEffect, useMemo, useRef, useState } from 'react';
import { countNoCoordinates, resolveColumnOrder } from '../core/layout';
import { useStore } from 'zustand';
import { effectiveGeoAttrs, geoInputsFor, geoLayoutState } from './geoInputs';
import { GeoSourceControls } from './GeoSourceControls';
import { mapViewStore } from '../state';
import { resolveGeoSource } from '../core/project';
import type { Dataset } from '../core/model';
import type { RelataGraph } from '../core/graph';
import type { GraphViewSettings } from '../core/project';
import { useT } from './hooks';

/** {@link NoCoordinatesNote} の props。 */
interface NoteProps {
  readonly dataset: Dataset;
  readonly graph: RelataGraph;
  readonly view: GraphViewSettings;
}

/**
 * 地理座標の配置で、座標なしの列に置いたノードの件数を示す（FR-VG-02）。
 * 緯度・経度が両方そろうまでは、選ぶよう促す（その間は配置を計算しない）。
 *
 * 【なぜ】絞り込みで除いた件数とは別の文言にする。座標なしのノードは図から消えず、端の列にある。
 * @param props - データ、表示中のグラフ、表示の設定
 * @returns 件数の文。地理座標の配置でない、またはグラフが空なら null
 */
export function NoCoordinatesNote({ dataset, graph, view }: NoteProps) {
  const t = useT();
  // 【なぜ】座標の出どころは地図と共通の設定（`view.geoSource`。D-46）。無ければ旧版の `geoAttrs` を読み替える。
  const geoSource = useStore(mapViewStore, (s) => s.geoSource);
  const source = useMemo(() => resolveGeoSource(geoSource, view), [geoSource, view]);
  const state = geoLayoutState(dataset, source, effectiveGeoAttrs(geoSource, view.geoAttrs));
  const ready = state === 'ready';
  const count = useMemo(
    () =>
      view.layout === 'geo' && ready ? countNoCoordinates(geoInputsFor(dataset, graph, source)) : 0,
    [dataset, graph, view.layout, source, ready],
  );
  if (view.layout !== 'geo' || graph.order === 0) return null;
  return (
    <p className="graph-no-coordinates" role="status" data-testid="no-coordinates">
      {state === 'not-found'
        ? t('graph.geo.notFound')
        : !ready
          ? t('graph.geo.choose')
          : t('graph.noCoordinates', { count })}
    </p>
  );
}

/** {@link LayoutMethodControls} の props。 */
interface ControlsProps extends NoteProps {
  /** 設定を変えたあと、配置を計算し直す（明示的な操作なので呼ぶ側が始める）。 */
  readonly onChange: (change: Partial<GraphViewSettings>) => void;
  /**
   * 座標の出どころの選択肢を作る元のデータ。省略すれば `dataset`。
   * 【なぜ】地点でまとめたとき、`dataset` は地点のデータ（今の座標の属性しか持たない）。出どころの選択肢は
   *   元のデータの属性から作らないと、別の緯度・経度の属性に切り替えられない（D-73。PR #78 のレビュー M-02）。
   */
  readonly sourceData?: Dataset;
}

/**
 * 層状（列の順）と地理座標（緯度・経度の属性）の設定欄。
 *
 * @param props - データ、表示中のグラフ、表示の設定、変更の受け取り先、座標の出どころの選択肢の元のデータ
 * @returns 方式に応じた設定欄。どちらでもなければ null
 */
export function LayoutMethodControls({
  dataset,
  graph,
  view,
  onChange,
  sourceData,
}: ControlsProps) {
  const t = useT();
  const list = useRef<HTMLOListElement>(null);
  // 【なぜ】↑↓で端まで動かすとそのボタンが無効になり、フォーカスが失われる。動かした列の、
  // 押せる側のボタンへフォーカスを戻すため、動かした直後の再描画の後に移す。
  const [focusTarget, setFocusTarget] = useState<{ type: string; dir: 'up' | 'down' } | null>(null);
  useEffect(() => {
    if (focusTarget === null || list.current === null) return;
    const row = [...list.current.querySelectorAll('li')].find(
      (li) => li.dataset.type === focusTarget.type,
    );
    const first = row?.querySelector<HTMLButtonElement>(`button[data-dir="${focusTarget.dir}"]`);
    const other = row?.querySelector<HTMLButtonElement>(
      `button[data-dir="${focusTarget.dir === 'up' ? 'down' : 'up'}"]`,
    );
    (first?.disabled === false ? first : other)?.focus();
    setFocusTarget(null);
  }, [focusTarget, view.columnOrder]);
  if (view.layout === 'layered') {
    const present = graph.nodes().map((id) => graph.getNodeAttribute(id, 'type'));
    const order = resolveColumnOrder(present, view.columnOrder ?? []);
    const name = (id: string) => dataset.nodeTypes.find((type) => type.id === id)?.label ?? id;
    const move = (index: number, delta: -1 | 1) => {
      const next = [...order];
      const [item] = next.splice(index, 1);
      if (item === undefined) return;
      next.splice(index + delta, 0, item);
      onChange({ columnOrder: next });
      setFocusTarget({ type: item, dir: delta === -1 ? 'up' : 'down' });
    };
    return (
      <div className="graph-layout-method">
        {order.length <= 1 && <p className="rl-section-note">{t('graph.layered.single')}</p>}
        <ol className="graph-column-order" aria-label={t('graph.layered.order')} ref={list}>
          {order.map((type, i) => (
            <li key={type} data-type={type}>
              <span className="graph-column-name">
                <bdi>{name(type)}</bdi>
              </span>
              <button
                type="button"
                data-dir="up"
                disabled={i === 0}
                aria-label={t('graph.layered.up', { name: name(type) })}
                onClick={() => {
                  move(i, -1);
                }}
              >
                ↑
              </button>
              <button
                type="button"
                data-dir="down"
                disabled={i === order.length - 1}
                aria-label={t('graph.layered.down', { name: name(type) })}
                onClick={() => {
                  move(i, 1);
                }}
              >
                ↓
              </button>
            </li>
          ))}
        </ol>
      </div>
    );
  }
  if (view.layout === 'geo') {
    return (
      <div className="graph-layout-method">
        {/* 【なぜ】座標の出どころは地図と共通（D-46）。地図の設定と同じ部品を使い、選んだら配置を計算し直す。 */}
        <GeoSourceControls
          dataset={sourceData ?? dataset}
          geoAttrs={view.geoAttrs}
          alwaysShowAttrs
          onGeoAttrs={(next) => {
            onChange({ geoAttrs: next });
          }}
        />
      </div>
    );
  }
  return null;
}
