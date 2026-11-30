import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
// 【TS】`import type` は型だけを取り込み、実行時には消える（JavaScript に何も残らない）。地図の部品の本体
//       （maplibre-gl と deck.gl を含む大きな塊）は、下の `import('../map')` で地図を初めて開くときに読む。
//       型だけの import は、この「遅延して読む」性質を損なわない。
import type {
  BackgroundKind,
  MapEngine,
  MapLegendScreen,
  MapNetwork,
  MapPick,
  MapPlaybackOptions,
} from '../map';
import { assertNever } from '../core/util/assertNever';
import {
  bboxContains,
  geoSourceTypes,
  sameGeoSource,
  type GeoBBox,
  type GeoSource,
} from '../core/geo';
import { resolveGeoSource } from '../core/project';
import { mercator } from '../core/layout/geo';
import { binCalendarOf } from '../core/time';
import type { Dataset, EdgeId, NodeId } from '../core/model';
import {
  graphViewStore,
  getTimeAxis,
  getTimeIndex,
  mapBundlingController,
  mapViewStore,
  placeNodes,
  selectedGraphEdges,
  selectionStore,
  timeStore,
} from '../state';
import {
  useData,
  useDisplay,
  useMapView,
  useSelection,
  useT,
  useTimelineView,
  useUi,
} from './hooks';
import { getNumberFormat } from './intl';
import { MainViewTabs } from './MainViewTabs';
import { MapSettings } from './MapSettings';
import { MapSelectionCard } from './MapSelectionCard';
import { MapUnplaced } from './MapUnplaced';
import { BundlingStatus } from './BundlingControls';
import { graphEncodingWithLegends } from './graphEncoding';
import { setMapFigureSource } from './figureExport';
import { buildFigureLegend } from './figureLegend';
import type { Scene } from '../render';
import { UNPLACED_REASONS } from '../state';
import { useBundling } from './useBundling';
import { useNetwork } from './useNetwork';
import { Chip } from './ui/Chip';
import { Field } from './ui/Field';
import { Icon, IconButton } from './ui/icons';
import { StatusMessage } from './ui/StatusMessage';
import { Toolbar, ToolbarGroup } from './ui/Toolbar';
import { tRich } from './richText';
import { useTimeStateText } from './timeFade';
import './graph.css';
import './map.css';

/** 地図の部品の状態。`ready` になるまでは、地図の枠に「読み込み中」を重ねる。 */
type EngineStatus = 'loading' | 'ready' | 'webgl2-unavailable' | 'init-failed' | 'load-failed';

/** {@link MapView} の props。 */
interface Props {
  /** いま見えているか（「グラフ｜地図」の切り替えで隠れている間は false。戻ったときに大きさを合わせ直す）。 */
  readonly active: boolean;
}

// 矩形は選択の一部として一時的に保持する。別のデータ・出どころ・共有選択には持ち越さない。
interface AreaSelection {
  readonly bbox: GeoBBox;
  readonly dataset: Dataset;
  readonly source: GeoSource;
  readonly nodes: ReadonlySet<NodeId>;
  readonly edges: ReadonlySet<EdgeId>;
}

// この小さな注記だけが表示上の時刻を購読し、地図の画面全体を毎コマ描き直さない。
function MapTimeNote() {
  const t = useT();
  const time = useTimeStateText();
  return time === '' ? null : (
    <p className="graph-time-note" data-testid="map-time-note" dir="auto">
      <bdi>{t('map.playback.time', { time })}</bdi>
    </p>
  );
}

/**
 * 地図の画面（薄い部品。FR-MP-01、FR-MP-04、FR-MP-05、FR-MP-06。D-48）。
 *
 * 地図そのもの（MapLibre と deck.gl）は `src/map/` にあり、**この部品が最初に描かれたときに**動的 import で
 * 読み込む（それまで、地図の部品もタイルも簡易背景のデータも取りに行かない。NFR-02、D-50）。
 * この部品はストアを読み、値と更新の関数を地図の部品に渡すだけで、計算はしない（座標の取り出しは
 * core、仕分けは state の `placeNodes`）。
 *
 * 【なぜ】時間の再生の時計はここに置かない（アプリに 1 つ。D-17）。地図の表示範囲は、利用者の操作が
 * 止まったときだけストアに保存する（動いている間の毎フレームを保存しない）。
 *
 * @param props - 見えているか
 * @returns 地図の画面
 */
export function MapView({ active }: Props) {
  const t = useT();
  const locale = useUi((s) => s.locale);
  const nf = getNumberFormat(locale);
  const dataset = useData((s) => s.dataset);
  const timeline = useTimelineView((s) => s.timeline);
  const display = useDisplay((s) => s.calendar);
  const map = useMapView((s) => s.map);
  const geoSource = useMapView((s) => s.geoSource);
  const graphView = useStore(graphViewStore, (s) => s.view);
  const selected = useSelection((s) => s.nodes);
  const selectedEdges = useSelection((s) => s.edges);
  const network = useNetwork();
  const graph = network?.graph ?? null;

  const frame = useRef<HTMLDivElement>(null);
  const engineHost = useRef<HTMLDivElement>(null);
  const engineRef = useRef<MapEngine | null>(null);
  // 【TS】`typeof import('../map')` は「モジュール `../map` 全体（export の集まり）の型」。値としては読み込まず、
  //       型だけを使う。読み込み後のモジュールを入れておく入れ物の型に使う。
  const mapModule = useRef<typeof import('../map') | null>(null);
  const [status, setStatus] = useState<EngineStatus>('loading');
  const [engineReady, setEngineReady] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [cardOpen, setCardOpen] = useState(true);
  const [areaSelection, setAreaSelection] = useState<AreaSelection | null>(null);
  const drawer = useRef<HTMLElement>(null);
  const drawerToggle = useRef<HTMLButtonElement>(null);

  // 座標の出どころは、地図とグラフの地理座標の配置で共通（D-46）。
  // 【なぜ】グラフの表示設定（`graphView`）は、グラフを動かすたびに作り直される。読み替えの結果が同じなら
  //   前の値を使い続け、仕分けの計算し直しや「データに合わせる」の再実行を避ける。
  const resolved = resolveGeoSource(geoSource, graphView ?? undefined);
  const [source, setSource] = useState(resolved);
  if (!sameGeoSource(source, resolved)) setSource(resolved);
  // 表示中のノードの仕分け。絞り込み後の集合から毎回数え直す。
  const placement = useMemo(
    () => (dataset === null || graph === null ? null : placeNodes(dataset, graph, source)),
    [dataset, graph, source],
  );
  // フィルタで今の地図から点が消えても、別の範囲を選び直せる。座標を持つ型は元のデータで決める。
  const canSelectArea = useMemo(
    () => dataset !== null && geoSourceTypes(dataset, source).size > 0,
    [dataset, source],
  );
  const area =
    areaSelection?.dataset === dataset &&
    areaSelection.source === source &&
    areaSelection.nodes === selected &&
    areaSelection.edges === selectedEdges
      ? areaSelection.bbox
      : null;
  if (areaSelection !== null && area === null) setAreaSelection(null);
  // 【なぜ】束ねる Worker には、画面のズームや中心から独立したメルカトルの座標を渡す（D-55）。
  const positions = useMemo(
    () => new Map(placement?.placed.map((node) => [node.id, mercator(node)])),
    [placement],
  );
  const bundlingView = useBundling({
    graph,
    positions,
    layoutBusy: false,
    settings: map.bundling,
    // 【なぜ】地図のタブが隠れている間は、controller に新しい入力を伝えない（束ねる計算をしない）。
    //   無効（enabled: false）として渡すと controller が前の結果を捨て、タブを開き直すたびに同じ入力で
    //   計算し直してしまう。伝えるのを止めるだけなら、開き直したときに入力が変わっていなければ前の結果を
    //   そのまま使い、変わっていれば最新のグラフ・座標で 1 回だけ計算する（隠れている間に何度変わっても 1 回）。
    paused: !active,
    controller: mapBundlingController,
    taskKey: 'map.bundleTask',
  });
  const encodingWithLegends = useMemo(
    () =>
      dataset === null || graph === null
        ? null
        : graphEncodingWithLegends(dataset, graph, map.encoding),
    [dataset, graph, map.encoding],
  );
  const encoding = encodingWithLegends?.encoding ?? null;
  const selectedEdgeList = useMemo(
    () => (graph === null ? [] : selectedGraphEdges(graph, selectedEdges)),
    [graph, selectedEdges],
  );
  const selectedEdgeKeys = useMemo(() => new Set(selectedEdgeList), [selectedEdgeList]);
  const bundle = bundlingView.result;
  const bundled = useMemo(
    () =>
      map.bundling.enabled && bundle?.sources[0] === graph && bundle.sources[1] === positions
        ? {
            paths: bundle.paths,
            graph: bundle.graph,
            style: map.bundling.style,
            scale: map.encoding.edgeWidth.scale,
          }
        : undefined,
    [
      map.bundling.enabled,
      map.bundling.style,
      graph,
      positions,
      bundle,
      map.encoding.edgeWidth.scale,
    ],
  );
  const mapNetwork = useMemo<MapNetwork | null>(
    () =>
      graph === null || encoding === null
        ? null
        : {
            graph,
            positions,
            encoding,
            selected,
            selectedEdgeKeys,
            direction: map.direction,
            edgeShape: map.edgeShape,
            labels: map.labels,
            ...(bundled === undefined ? {} : { bundled }),
          },
    [
      graph,
      positions,
      encoding,
      selected,
      selectedEdgeKeys,
      map.direction,
      map.edgeShape,
      map.labels,
      bundled,
    ],
  );
  const playback = useMemo<MapPlaybackOptions | null>(
    () =>
      dataset === null
        ? null
        : {
            dates: getTimeIndex(dataset, timeline),
            axis: getTimeAxis(dataset, timeline, display),
            calendar: binCalendarOf(display),
            settings: map.playback,
            nodeSize: map.encoding.nodeSize,
          },
    [dataset, timeline, display, map.playback, map.encoding.nodeSize],
  );

  // 最新の値を、地図の部品の作成（1 回だけ）から読むための参照。
  const bbox = placement?.bbox ?? null;
  // 【なぜ】表示範囲が未保存（null）で座標があるときは、地図を作る時点で、データに合わせた最初の表示範囲を渡す。
  //   世界全体で作ってから合わせると、見ないズームのタイルを先に取りに行く（OSM の利用規約は無駄な取得を嫌う。D-51 補足）。
  //   どのデータ・出どころに合わせたかは `fitted` に覚える（下の「合わせる」効果が二重に動かさないため）。
  const fitted = useRef<{ dataset: unknown; source: unknown } | null>(null);
  const latest = useRef({ map, t, bbox, dataset, source, placement, active, canSelectArea });
  useEffect(() => {
    latest.current = { map, t, bbox, dataset, source, placement, active, canSelectArea };
  });

  // ---- 地図の部品を読み込み、作る。外れるときに壊す（StrictMode の二重実行でも 1 つだけ残る）。
  useEffect(() => {
    const host = engineHost.current;
    if (host === null) return;
    const lifetime = { cancelled: false };
    let engine: MapEngine | null = null;
    let stop: (() => void) | null = null;
    import('../map').then(
      (m) => {
        // 【なぜ】読み込みの間に外れたら、地図を作らない（作ると、すぐ壊すことになり、タイルも取りに行く）。
        if (lifetime.cancelled) return;
        mapModule.current = m;
        const { map: current, t: tr, bbox: dataBox, dataset: ds, source: src } = latest.current;
        // 保存はしない（null のまま「データに合わせる」を保つ）。`initialBounds` は viewport が null のときだけ効く。
        const fitsData = current.viewport === null && dataBox !== null;
        if (fitsData) fitted.current = { dataset: ds, source: src };
        const result = m.createMapEngine(host, {
          background: { background: current.background, customTiles: current.customTiles },
          viewport: current.viewport,
          ...(current.viewport === null && dataBox !== null ? { initialBounds: dataBox } : {}),
          texts: { reportMapErrorLabel: tr('map.reportError') },
          onSelectArea: (selectedBox) => {
            const current = latest.current;
            if (
              !current.active ||
              !current.canSelectArea ||
              current.dataset === null ||
              current.placement === null
            )
              return;
            const hits = current.placement.placed
              .filter(({ lat, lon }) => bboxContains(selectedBox, lat, lon))
              .map(({ id }) => id);
            // グラフと同じく今の選択に加える。地理フィルタの条件は最後の矩形で決める。
            selectionStore.getState().add({ nodes: hits });
            const { nodes, edges } = selectionStore.getState();
            setAreaSelection({
              bbox: selectedBox,
              dataset: current.dataset,
              source: current.source,
              nodes,
              edges,
            });
            setCardOpen(true);
          },
        });
        if (!result.ok) {
          setStatus(result.reason);
          return;
        }
        engine = result.engine;
        engineRef.current = engine;
        // 利用者の操作が止まったときだけ保存する。動いている間（move）は保存しない。
        stop = engine.onViewportChange((v, phase) => {
          if (phase === 'end') mapViewStore.getState().setViewport(v);
        });
        setStatus('ready');
        setEngineReady(true);
      },
      () => {
        if (!lifetime.cancelled) setStatus('load-failed');
      },
    );
    return () => {
      lifetime.cancelled = true;
      stop?.();
      engine?.destroy();
      engineRef.current = null;
      mapModule.current = null;
      setEngineReady(false);
    };
  }, []);

  // ---- 背景（と文言）が変わったら、地図へ渡す。同じ設定なら地図の部品が何もしない。
  useEffect(() => {
    if (!engineReady) return;
    engineRef.current?.setBackground(
      { background: map.background, customTiles: map.customTiles },
      { reportMapErrorLabel: t('map.reportError') },
    );
  }, [engineReady, map.background, map.customTiles, t]);

  // ---- 保存された表示範囲が変わったら（ファイルを開いたなど）、地図へ渡す。同じ値なら何もしない。
  useEffect(() => {
    const engine = engineRef.current;
    const m = mapModule.current;
    if (!engineReady || engine === null || m === null || map.viewport === null) return;
    if (!m.sameViewport(engine.getViewport(), map.viewport)) engine.setViewport(map.viewport);
  }, [engineReady, map.viewport]);

  // ---- 隠れていた地図が見えたら、枠の大きさに合わせ直す。
  // 【なぜ】下の「データに合わせる」より先に置く。枠の大きさを合わせてから、表示範囲を決めるため。
  useEffect(() => {
    if (active && engineReady) engineRef.current?.resize();
  }, [active, engineReady]);

  // ---- 「書き出し」のダイアログから、今の地図を SVG・PNG にできるよう、作り手を登録する（FR-OUT-06、D-60）。
  // 【なぜ】書き出しの関数は、描くたびに作り直さず、最新の値を参照（`exportInputs`）から読む。登録の入れ替えは、
  //   地図が書き出せる状態かどうか（見えている・作れた・載るノードがある）が変わったときだけにする。
  const exportInputs = useRef({
    dataset,
    graph,
    placement,
    encodingWithLegends,
    bundled,
    map,
    t,
    nf,
  });
  useEffect(() => {
    exportInputs.current = { dataset, graph, placement, encodingWithLegends, bundled, map, t, nf };
  });
  const canExport = active && engineReady && placement !== null && placement.placed.length > 0;
  const exportTitle = dataset?.meta.title ?? '';
  useEffect(() => {
    if (!canExport) {
      setMapFigureSource(null);
      return;
    }
    // 凡例と出典表記の指定を、地図の図に載った点と線（`figure`）から作る関数。
    // SVG の出典表記に足す行。背景の種類は engine の判定（不正な URL も `custom-empty`）を使う。
    const creditLinesFor = (kind: BackgroundKind): string[] => {
      const tr = exportInputs.current.t;
      if (kind === 'custom-empty') return [];
      return kind === 'simple'
        ? [tr('export.map.credit.background')]
        : [tr('export.map.credit.background'), tr('export.map.credit.noTiles')];
    };
    // 凡例だけを書き出すときの、地図の背景の出典の行。画面の背景に合わせる（FR-OUT-09）。
    // 【なぜ】凡例だけの書き出しは、PNG（画面と同じ背景）と組み合わせて使うことが多い。タイルなら、
    // その著作権の表記（© OpenStreetMap contributors など）を凡例の出典にも残す。
    const screenCreditLines = (screen: MapLegendScreen): string[] => {
      const tr = exportInputs.current.t;
      switch (screen.background) {
        case 'custom-empty':
          return [];
        case 'simple':
          return [tr('export.map.credit.background')];
        case 'osm':
        case 'custom':
          return screen.attribution.length === 0
            ? []
            : // 区切りは図の中の帰属表示（`attributionFragment`）と同じ ` | `。
              [tr('export.map.credit.tiles', { text: screen.attribution.join(' | ') })];
        default:
          return assertNever(screen.background, 'BackgroundKind');
      }
    };
    // `creditLines` は出典表記に足す地図の背景の行（SVG は Natural Earth、PNG は画像の中の帰属表示が
    // 出典なので空、凡例だけは画面の背景）。
    const legendFor = (
      request: { legend: boolean; credit: boolean; createdAt: string },
      creditLines: readonly string[],
    ): ((figure: Scene) => ReturnType<typeof buildFigureLegend>) => {
      return (figure) => {
        const x = exportInputs.current;
        if (x.dataset === null || x.graph === null || x.encodingWithLegends === null)
          return undefined;
        const placement = x.placement;
        const unplaced = placement?.unplaced.length ?? 0;
        // 座標のないノードの 1 行。理由ごとの件数（0 件の理由は省く）と、片端が座標なしのエッジの件数。
        const reasons = UNPLACED_REASONS.filter((r) => (placement?.counts[r] ?? 0) > 0).map((r) =>
          x.t(`export.map.reason.${r}`, { n: x.nf.format(placement?.counts[r] ?? 0) }),
        );
        const unplacedNote =
          unplaced > 0
            ? x.t('export.map.unplaced', {
                count: x.nf.format(unplaced),
                reasons: reasons.join(x.t('export.map.reasonSeparator')),
                edges: x.nf.format(placement?.edgesWithoutCoordinates ?? 0),
              })
            : undefined;
        const bundle = x.bundled;
        return buildFigureLegend({
          t: x.t,
          formatNumber: (n) => x.nf.format(n),
          dataset: x.dataset,
          graph: x.graph,
          settings: x.map.encoding,
          encoding: x.encodingWithLegends.encoding,
          legends: x.encodingWithLegends.legends,
          // 【なぜ】帯の図は、濃淡を選んでいても先細りで描く（renderer の規則。グラフ図と同じ）。
          directedStyle:
            bundle !== undefined && bundle.style !== 'overlay' && x.map.direction === 'gradient'
              ? 'taper'
              : x.map.direction,
          scene: figure,
          ...(bundle === undefined ? {} : { bundleGraph: bundle.graph }),
          legend: request.legend,
          ...(unplacedNote === undefined ? {} : { unplacedNote }),
          ...(request.credit
            ? {
                credit: {
                  title: x.dataset.meta.title,
                  ...(x.dataset.meta.source === undefined ? {} : { source: x.dataset.meta.source }),
                  date: request.createdAt,
                },
                creditLines,
              }
            : {}),
        });
      };
    };
    const engineOrThrow = (): MapEngine => {
      const engine = engineRef.current;
      if (engine === null) throw new Error('map engine is not ready');
      return engine;
    };
    setMapFigureSource({
      title: exportTitle,
      background: engineOrThrow().backgroundKind(),
      svg: async (request) => {
        const engine = engineOrThrow();
        const kind = engine.backgroundKind();
        const figure = await engine.exportFigure({
          title: exportTitle,
          // SVG の背景は Natural Earth。画面がタイルなら、タイルを含めないことも書く。陸地を描かない
          // （利用者のタイルが使えない）ときは、どちらも書かない。
          legendFor: legendFor(request, creditLinesFor(kind)),
        });
        return figure.svg;
      },
      png: (request, scale, sizeFor) => {
        const engine = engineOrThrow();
        return engine.exportPng({
          title: exportTitle,
          // PNG は画像の中の帰属表示（画面と同じ）が出典なので、足さない。
          legendFor: legendFor(request, []),
          scale,
          sizeFor,
        });
      },
      legend: (request) => {
        if (!request.legend && !request.credit) return undefined;
        const result = engineOrThrow().exportLegend((figure, screen) =>
          legendFor(request, screenCreditLines(screen))(figure),
        );
        if (result === undefined) return undefined;
        // 【なぜ】地図の凡例の欄と同じ測り方（12px の sans-serif で測る関数）を、フォントの引数を無視して使う。
        return {
          spec: result.spec,
          measureText: (text) => result.textWidth(text),
          fontFamily: 'sans-serif',
        };
      },
    });
    return () => {
      setMapFigureSource(null);
    };
  }, [canExport, exportTitle, map.background, map.customTiles.url]);

  const clearSelection = useCallback(() => {
    // ノードを含まない矩形だけを選んでいる場合も、範囲を解除する。
    setAreaSelection(null);
    selectionStore.getState().clear();
  }, [setAreaSelection]);

  const pickOnMap = useCallback(
    (item: MapPick | null) => {
      if (item === null) {
        clearSelection();
        return;
      }
      setAreaSelection(null);
      const selection = selectionStore.getState();
      if (item.kind === 'node') selection.select({ nodes: [item.id] });
      else if (graph?.hasEdge(item.id) === true)
        selection.select({ edges: graph.getEdgeAttribute(item.id, 'edgeIds') });
      setCardOpen(true);
    },
    [clearSelection, graph, setAreaSelection, setCardOpen],
  );

  useEffect(() => {
    if (active && engineReady && mapNetwork !== null)
      engineRef.current?.setNetwork(mapNetwork, pickOnMap);
  }, [active, engineReady, mapNetwork, pickOnMap]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!active || !engineReady || engine === null || playback === null) return;
    // 同じ時計の値で再開する。隠れている間は WebGL にコマを送らない。
    engine.setPlayback(playback, timeStore.getState());
    return timeStore.subscribe((s) => {
      engine.setTime(s);
    });
  }, [active, engineReady, playback]);

  const subscribePlaybackVisibility = useCallback<MapEngine['onPlaybackVisibility']>(
    (listener) =>
      (engineReady ? engineRef.current?.onPlaybackVisibility(listener) : undefined) ??
      (() => undefined),
    [engineReady],
  );

  // ---- 表示範囲が未保存（null）のあいだは、データの座標に合わせる。返った値は保存しない（null のまま）。
  // 【なぜ】フィルタの変更のたびに動かすと、見ている場所から飛ぶ。データか出どころが変わったときだけ合わせる。
  // 【なぜ】隠れている間（枠が 0×0）は合わせず、`fitted` も更新しない。0×0 で合わせると結果が壊れ、
  //   戻ったときに「合わせた」と誤って判断してしまう。見えたとき（`active`）に、改めて合わせる。
  useEffect(() => {
    const engine = engineRef.current;
    if (!active || !engineReady || engine === null || map.viewport !== null || bbox === null)
      return;
    if (fitted.current?.dataset === dataset && fitted.current.source === source) return;
    fitted.current = { dataset, source };
    engine.fitBounds(bbox);
  }, [active, engineReady, map.viewport, bbox, dataset, source]);

  const fitAll = useCallback(() => {
    const engine = engineRef.current;
    if (engine === null || bbox === null) return;
    // 「全体を表示」は利用者が選んだ範囲なので、返った値を保存する。
    mapViewStore.getState().setViewport(engine.fitBounds(bbox));
  }, [bbox]);

  // 一覧のノードを押すと選択に入り、選択中のノードを押すと選択から外れる（`aria-pressed` の切り替えと合わせる）。
  const pick = useCallback(
    (id: NodeId) => {
      const sel = selectionStore.getState();
      if (sel.nodes.has(id)) sel.remove({ nodes: [id] });
      else {
        sel.select({ nodes: [id] });
        setCardOpen(true);
      }
    },
    [setCardOpen],
  );

  const toggleDrawer = (): void => {
    const next = !drawerOpen;
    setDrawerOpen(next);
    // 【なぜ】開いたら引き出しへフォーカスを移す（グラフの設定と同じ。キーボードの利用者が地図を通り過ぎずに済む）。
    if (next) requestAnimationFrame(() => drawer.current?.focus());
  };

  if (dataset === null || graph === null || placement === null) return null;

  const hasSelection = area !== null || selected.size > 0 || selectedEdges.size > 0;
  const firstSelected = selected.values().next().value;
  const labelOf = (id: NodeId): string => dataset.nodes.find((n) => n.id === id)?.label ?? id;
  const selectionTitle =
    selected.size === 1 && firstSelected !== undefined
      ? labelOf(firstSelected)
      : selected.size === 0
        ? area === null
          ? t('evidence.edgeCount', { count: nf.format(selectedEdges.size) })
          : t('map.selection.area')
        : t('graph.selection.count', { count: nf.format(selected.size) });
  const removed = map.customTiles.removedParams ?? [];
  const keyNotice = map.background === 'custom' && removed.length > 0;
  const noCoordinates = graph.order > 0 && placement.placed.length === 0;
  const unavailableText =
    status === 'webgl2-unavailable'
      ? t('map.unavailable.webgl2')
      : status === 'init-failed'
        ? t('map.unavailable.initFailed')
        : status === 'load-failed'
          ? t('map.unavailable.loadFailed')
          : null;

  return (
    <section className="graph-view map-view" aria-labelledby="map-title">
      <h2 id="map-title" className="visually-hidden">
        {t('map.title')}
      </h2>
      <Toolbar label={t('map.toolbar')}>
        <MainViewTabs host="map" />
        {hasSelection && (
          <Chip
            title={
              selected.size === 1 && firstSelected !== undefined
                ? labelOf(firstSelected)
                : undefined
            }
            onRemove={{
              label: t('graph.selection.clear'),
              run: clearSelection,
            }}
          >
            {selected.size === 1 && firstSelected !== undefined ? (
              <>
                <bdi>{labelOf(firstSelected)}</bdi>
                {!positions.has(firstSelected) && <> ({t('graph.selection.hiddenShort')})</>}
              </>
            ) : (
              selectionTitle
            )}
          </Chip>
        )}
        <ToolbarGroup>
          <IconButton
            icon="zoomIn"
            label={t('map.zoomIn')}
            disabled={status !== 'ready'}
            onClick={() => {
              engineRef.current?.zoomIn();
            }}
          />
          <IconButton
            icon="zoomOut"
            label={t('map.zoomOut')}
            disabled={status !== 'ready'}
            onClick={() => {
              engineRef.current?.zoomOut();
            }}
          />
          <IconButton
            icon="fit"
            label={t('map.fit')}
            disabled={status !== 'ready' || bbox === null}
            description={bbox === null ? t('map.fit.disabled') : undefined}
            onClick={fitAll}
          />
        </ToolbarGroup>
        <ToolbarGroup>
          <Field label={t('graph.bundle.toggle')} inline>
            <input
              type="checkbox"
              checked={map.bundling.enabled}
              onChange={(e) => {
                mapViewStore.getState().patchMap({
                  bundling: { ...map.bundling, enabled: e.currentTarget.checked },
                });
              }}
            />
          </Field>
        </ToolbarGroup>
        <span className="rl-toolbar-spacer" />
        <button
          type="button"
          ref={drawerToggle}
          className="graph-settings-toggle"
          aria-expanded={drawerOpen}
          aria-controls="map-settings-drawer"
          onClick={toggleDrawer}
        >
          <Icon name="settings" /> {t('map.settings')}
        </button>
      </Toolbar>
      {!drawerOpen && (
        <BundlingStatus
          view={bundlingView}
          enabled={map.bundling.enabled}
          controller={mapBundlingController}
        />
      )}
      <div className="graph-body" data-drawer={drawerOpen ? 'open' : 'closed'}>
        <div className="graph-main">
          <div className="graph-stage">
            <div className="graph-canvas map-canvas" data-main-frame="map" ref={frame}>
              {/* 地図の部品が中身を管理する要素。React はここに子を描かない。 */}
              <div
                className="map-engine"
                ref={engineHost}
                title={canSelectArea ? t('map.selection.areaHint') : undefined}
              />
              {status === 'loading' && (
                <div className="map-overlay map-overlay-center">
                  <StatusMessage state={{ kind: 'loading', message: t('map.loading') }} />
                </div>
              )}
              {unavailableText !== null && (
                <div className="map-overlay map-overlay-center" role="alert">
                  <strong>{t('map.unavailable')}</strong>
                  <p>{unavailableText}</p>
                </div>
              )}
              {status === 'ready' && graph.order === 0 && (
                <div className="map-overlay map-overlay-top" role="status">
                  {t('map.noNodes')}
                </div>
              )}
              {status === 'ready' && noCoordinates && (
                <div
                  className="map-overlay map-overlay-top"
                  role="status"
                  data-testid="map-no-coordinates"
                >
                  <strong>{t('map.noCoordinates.title')}</strong>
                  <p>{t('map.noCoordinates.body')}</p>
                </div>
              )}
              {keyNotice && status === 'ready' && (
                <div className="map-overlay map-overlay-key" role="status">
                  {tRich(t, 'map.tileKeysRemoved', {}, { names: removed.join(', ') })}
                </div>
              )}
              <MapUnplaced placement={placement} onPick={pick} selected={selected} />
              {active && status === 'ready' && <MapTimeNote />}
            </div>
            {active && hasSelection && (
              <MapSelectionCard
                dataset={dataset}
                graph={graph}
                selected={selected}
                selectedEdges={selectedEdges}
                edgeKeys={selectedEdgeList}
                placed={positions}
                area={area}
                source={source}
                subscribePlaybackVisibility={subscribePlaybackVisibility}
                {...(network?.projection.kind === 'applied'
                  ? { viaType: network.projection.options.via }
                  : {})}
                heading={selectionTitle}
                expanded={cardOpen}
                onToggle={() => {
                  setCardOpen((v) => !v);
                }}
                onEscape={() => {
                  clearSelection();
                  engineHost.current
                    ?.querySelector<HTMLCanvasElement>('canvas.maplibregl-canvas')
                    ?.focus();
                }}
              />
            )}
          </div>
        </div>
        <aside
          id="map-settings-drawer"
          className="graph-drawer"
          ref={drawer}
          tabIndex={-1}
          hidden={!drawerOpen}
          aria-label={t('map.drawer')}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && drawerOpen) {
              e.stopPropagation();
              setDrawerOpen(false);
              drawerToggle.current?.focus();
            }
          }}
        >
          <h3 className="graph-drawer-title">{t('map.drawer.title')}</h3>
          <p className="rl-section-note graph-drawer-note">{t('map.settingsScope')}</p>
          <MapSettings
            dataset={dataset}
            geoAttrs={graphView?.geoAttrs}
            bundlingView={bundlingView}
          />
        </aside>
      </div>
    </section>
  );
}
