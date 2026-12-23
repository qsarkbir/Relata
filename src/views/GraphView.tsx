import { EncodingControls } from './EncodingControls';
import { GeoSourceInfo } from './GeoSourceControls';
import { MissingDisplayControls } from './MissingDisplayControls';
import { graphEncodingWithLegends } from './graphEncoding';
import { useCommunityValues, useSizeMetricValues } from './metrics/useCurrentMetrics';
import { createGraphMeasure } from './graphMeasure';
/** グラフ表示と操作。元データとフィルタは既存ストアを参照する（T1-19）。 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand';
import { toSnapshot } from '../core/graph';
import { DEFAULT_BUNDLING_VIEW, DEFAULT_GRAPH_VIEW, resolveGeoSource } from '../core/project';
import type { GraphViewSettings } from '../core/project';
import type { NodeId } from '../core/model';
import { toNodeId } from '../core/model';
import { findMissingElements } from '../core/missing';
import { matchIncludes, LOOSE_MATCH } from '../core/text';
import {
  buildScene,
  fitZoomFor,
  markOutOfTime,
  renderSvg,
  selectedEdgeWidth,
  MAX_ZOOM,
  MIN_ZOOM,
  SELECTION_EDGE_COLOR,
  SELECTION_IN_COLOR,
  SELECTION_OUT_COLOR,
  UNRELATED_EDGE_OPACITY,
} from '../render';
import type { Scene, SceneBundling } from '../render';
import { createSvgExport } from '../io/export';
import { setFigureSource } from './figureExport';
import type { FigureRequest } from './figureExport';
import { buildFigureLegend } from './figureLegend';
import { Icon } from './ui/icons';
import { InfoTip } from './ui/InfoTip';
import { PanelSection } from './ui/CollapsibleSection';
import { Field } from './ui/Field';
import { LayoutMethodControls, NoCoordinatesNote } from './LayoutMethodControls';
import { effectiveGeoAttrs, geoInputsFor, geoLayoutState } from './geoInputs';
import { getNumberFormat } from './intl';
import { StatusMessage } from './ui/StatusMessage';
import { BundlingControls, BundlingInfo, BundlingStatus } from './BundlingControls';
import { useBundling } from './useBundling';
import {
  bundlingController,
  detailHistoryStore,
  graphViewStore,
  layoutController,
  mapViewStore,
  selectedGraphEdges,
  selectionStore,
  timeFadeStore,
  uiStore,
} from '../state';
import { useData, useSelection, useT, useUi } from './hooks';
import { TimeFadeNote } from './TimeFadeNote';
import { useTimeFade } from './timeFade';
import { useNetwork, useNetworkDataset } from './useNetwork';
import { clientToSvg, useRangeSelect } from './useRangeSelect';
import { RangeSelectSummary } from './RangeSelectSummary';
import { EgoControl } from './EgoControl';
import { visibleArea } from './shell/visibleArea';
import { egoDirectionAvailable } from './egoDirection';
import { egoNoteText } from './filter/egoNotes';
import { NeighborEvidence, SelectedEdges } from './ProjectionEvidence';
import { PlaceMembers } from './GroupingNotice';
import { NodeNeighbors, SelectionCard } from './SelectionCard';
import { SettingsSummary, ZoomControls } from './shell/FloatingControls';
import { useVisibleInsets } from './shell/insets';
import { shellStore, useShell } from './shell/shellStore';
import { bundlingSummaryPart, encodingSummaryParts } from './shell/summary';
import { assertNever } from '../core/util/assertNever';
import './graph.css';

/** 図の枠の既定の大きさ（CSS ピクセル）。枠の大きさを測るまでと、測れない環境で使う。 */
const DEFAULT_CANVAS = { width: 800, height: 500 } as const;
/**
 * シーンの組み直しを、拡大の操作の後まで待つ大きさの目安（ノード数 + エッジ数）。
 * これを超える図は、拡大の最中は今のシーンを引き伸ばし、操作が止まってから作り直す（NFR-03）。
 */
const LIVE_SCENE_LIMIT = 3000;
/** 重い図で、拡大の操作が止まってからシーンを作り直すまでの待ち（ミリ秒）。 */
const RESCALE_DELAY = 120;
/**
 * 束ねた図のシーン作成の重さの見積もりで、折れ線の点 16 個を 1 要素（ノードかエッジ）と数える。
 * 帯のシーン作成は 5,000 本（1 本約 33 点）で約 210 ms（renderer の測定）。1 本あたり約 3 要素分になる。
 */
const BUNDLE_POINTS_PER_UNIT = 16;

/**
 * 2 つの座標の表が、全ノードで x・y とも同じか。
 * @param a - 座標の表
 * @param b - 座標の表
 * @returns 同じなら true
 */
function sameCoordinates(
  a: ReadonlyMap<NodeId, { readonly x: number; readonly y: number }>,
  b: ReadonlyMap<NodeId, { readonly x: number; readonly y: number }>,
): boolean {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const [id, p] of b) {
    const q = a.get(id);
    if (q?.x !== p.x || q.y !== p.y) return false;
  }
  return true;
}

/**
 * 図の中の点 (x, y) を動かさずに、拡大率を factor 倍にする。
 *
 * 【なぜ】部品の外に置き、ストアから今の値を読む。ホイールの処理を一度だけ登録しても、
 * 古い表示の値を使わずに済むため。
 * @param factor - 拡大率に掛ける倍率
 * @param x - 固定する点の x（SVG の座標）
 * @param y - 固定する点の y（SVG の座標）
 */
function zoomAround(factor: number, x: number, y: number): void {
  const current = graphViewStore.getState().view ?? DEFAULT_GRAPH_VIEW;
  const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, current.viewport.zoom * factor));
  graphViewStore.getState().setView({
    ...current,
    viewport: {
      zoom,
      x: x - ((x - current.viewport.x) * zoom) / current.viewport.zoom,
      y: y - ((y - current.viewport.y) * zoom) / current.viewport.zoom,
    },
  });
}

/**
 * Workerの位置をSVGへ描き、選択・検索・固定・保存・SVG出力を操作する。
 * @param props - ビューが見えているか。隠れている間は再生で SVG を描き直さない。
 * @returns データがない場合はnull、それ以外はグラフの操作領域
 */
export function GraphView({ active = true }: { readonly active?: boolean }) {
  const dataset = useData((s) => s.dataset);
  const stored = useStore(graphViewStore, (s) => s.view);
  const view = stored ?? DEFAULT_GRAPH_VIEW;
  const t = useT();
  const locale = useUi((s) => s.locale);
  const nf = getNumberFormat(locale);
  // 【なぜ】選択は state の selectionStore に置く（D-40）。表ビューなど他のビューと共有し、
  // 設定の引き出しやカードの開閉では変わらない。データを置き換えると、ストア側が空にする。
  const selected = useSelection((s) => s.nodes);
  const selectedEdges = useSelection((s) => s.edges);
  // 【なぜ】検索の語は左上の検索欄（骨格）が持つ。図は合うノードを強調するだけ（フィルタではない）。
  const query = useShell((s) => s.query);
  // 【なぜ】設定と詳細は、左パネルの中の描き場所へポータルで描く（D-63）。計算の状態（配置の世代、
  //   計算中など）をこの部品の外へ出さずに、パネルの中で操作できる。
  const displaySlot = useShell((s) => s.slots['display-graph']);
  const detailSlot = useShell((s) => s.slots['detail-graph']);
  const displayOpen = useUi((s) => s.panelOpen && s.panelTab === 'display');
  const {
    top: insetTop,
    right: insetRight,
    bottom: insetBottom,
    left: insetLeft,
  } = useVisibleInsets();
  const cardTitle = useRef<HTMLHeadingElement>(null);
  const [highlight, setHighlight] = useState<'both' | 'in' | 'out'>('both');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [iteration, setIteration] = useState(0);
  // 【なぜ】ドラッグや固定の切り替えで計算を中止したかを覚えておく。中止の後に位置の無いノードが
  // 残っていたら、操作が終わった時点で計算をやり直す（レビューの推奨。そのままだと、利用者が
  // 「再配置する」を押すまで、位置の決まらないノードが図に出ない）。
  const interrupted = useRef(false);
  const handledIteration = useRef(0);
  // 【なぜ】方式を変えたとき、再配置のとき、列の順や属性を変えたときは、計算の後に図を収め直す
  // （「全体を表示」と同じ）。位置が全く変わるので、前の拡大率のままだと図が画面の外に出ることがある。
  const refitAfterLayout = useRef(false);
  // 【なぜ】座標の出どころは「計算し直す操作」（phase3-plan §4.1）。地図の設定で出どころが変わったときも、
  // 地理座標の配置なら即時に計算し直す。読み替え後の出どころの内容（種類と属性名）で比べる。
  const geoSourceStored = useStore(mapViewStore, (s) => s.geoSource);
  const geoSourceKey = JSON.stringify(resolveGeoSource(geoSourceStored, view));
  const seenGeoSourceKey = useRef(geoSourceKey);
  useEffect(() => {
    if (seenGeoSourceKey.current === geoSourceKey) return;
    seenGeoSourceKey.current = geoSourceKey;
    if (view.layout !== 'geo') return;
    refitAfterLayout.current = true;
    // 【なぜ】出どころは別のストア（地図と共通）の値。その変化に合わせて計算を始める同期なので、効果の中で状態を進める。
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 外部の状態の変化に合わせて計算し直す
    setIteration((v) => v + 1);
  }, [geoSourceKey, view.layout]);
  const svg = useRef<SVGSVGElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const rangeRect = useRef<SVGRectElement>(null);
  // 【なぜ】フックは早期 return より前で呼ぶ（呼ぶ順序を変えない）。
  // 【なぜ】枠の大きさは利用者がつまみで変えられる。SVG の座標を CSS ピクセルと 1 対 1 にするため、
  // 測った大きさを viewBox に使う。レイアウトの効果は大きさの変化で動かしたくないので、ref にも写す。
  const [canvas, setCanvas] = useState<{ width: number; height: number }>(DEFAULT_CANVAS);
  const canvasRef = useRef<{ width: number; height: number }>(DEFAULT_CANVAS);
  const drag = useRef<{
    id?: NodeId;
    /** 押した場所のエッジのキー（ノードでなければ）。離したときに、動いていなければ選ぶ。 */
    edgeKey?: string;
    x: number;
    y: number;
    px: number;
    py: number;
    moved: boolean;
  } | null>(null);
  // 【なぜ】描画・配置・指標が、同じ射影後のグラフを使う。計算は state の getNetwork が 1 か所で行う（D-39）。
  const network = useNetwork();
  // 【なぜ】グラフのノードを ID で引くとき（色・ラベル・座標・詳細）は、ノードに対応するデータを使う。
  //   地点でまとめたときは地点のデータ、まとめていなければ元のデータ（D-73）。
  const nodeData = useNetworkDataset(network);
  // 元のエッジの記録（ID → エッジ）。まとめたエッジの根拠を詳細に出すときに使う。
  const edgeRecords = useMemo(
    () => new Map((dataset?.edges ?? []).map((edge) => [edge.id, edge])),
    [dataset],
  );
  const range = useRangeSelect(svg, rangeRect, (key) => {
    const g = network?.graph;
    if (g?.hasEdge(key) !== true) return [];
    return g.getEdgeAttribute(key, 'edgeIds');
  });
  const graph = network?.graph ?? null;
  const selectedEdgeKeys = useMemo(
    () => (graph === null ? [] : selectedGraphEdges(graph, selectedEdges)),
    [graph, selectedEdges],
  );
  const selectedEdgeSet = useMemo(() => new Set(selectedEdgeKeys), [selectedEdgeKeys]);
  const patch = (change: Partial<GraphViewSettings>) => {
    graphViewStore
      .getState()
      .setView({ ...(graphViewStore.getState().view ?? DEFAULT_GRAPH_VIEW), ...change });
  };
  // 【なぜ】色を「コミュニティ」にしたときだけ番号を使う。他の色では、指標の計算が終わっても描き直さない。
  const communityValues = useCommunityValues();
  const communities = view.encoding.nodeColor.kind === 'community' ? communityValues : null;
  // 大きさを中心性にしたときだけ、その値を使う（D-81）。
  const sizeValues = useSizeMetricValues(view.encoding);
  const encodingWithLegends = useMemo(
    () =>
      graph === null || nodeData === null
        ? null
        : graphEncodingWithLegends(nodeData, graph, view.encoding, communities, sizeValues),
    [graph, nodeData, view.encoding, communities, sizeValues],
  );
  const encoding = useMemo(() => encodingWithLegends?.encoding ?? {}, [encodingWithLegends]);
  // 【なぜ】「欠損の表示」の判定は core の関数で行う。図のエッジはまとめた後のものなので、元のエッジのどれかが
  // 欠損していれば、そのエッジ（グラフのキー）を破線にする。位置や配置の計算には関わらない（再配置しない）。
  const missingMarks = useMemo(() => {
    if (graph === null || nodeData === null) return { nodes: undefined, edges: undefined };
    const found = findMissingElements(
      nodeData,
      view.missingDisplay.nodeAttrs,
      view.missingDisplay.edgeAttrs,
    );
    const edges = new Set<string>();
    if (found.edges.size > 0)
      graph.forEachEdge((key, attrs) => {
        if (attrs.edgeIds.some((id) => found.edges.has(id))) edges.add(key);
      });
    return { nodes: found.nodes, edges };
  }, [graph, nodeData, view.missingDisplay]);
  const visibleSelected = useMemo(
    () => new Set([...selected].filter((id) => graph?.hasNode(id))),
    [selected, graph],
  );
  const positions = useMemo(() => new Map(view.positions.map((p) => [p.id, p])), [view.positions]);
  const measureText = useMemo(() => createGraphMeasure(), []);
  // 【なぜ】再生の「時刻の外」は、配置やシーンの組み立てには入れない（再生のたびに再配置・再構築しない。R-17）。
  //   組み立て済みのシーンに、薄くする印だけを後から付ける。フィルタ、件数、指標には関わらない。
  const timeFade = useTimeFade(active);
  // 【なぜ】半径・線の太さ・文字・矢じりは、拡大しても設定した px のままにする（利用者の報告）。
  //   図全体を scale() で拡大せず、シーンの側で位置だけを倍率に合わせて作る（buildScene の zoom）。
  //   倍率が変わるとシーンを作り直すので、重い図は、拡大の操作が止まってから作り直し、その間は
  //   今のシーンを引き伸ばして見せる（NFR-03）。軽い図は、操作のたびにそのまま作り直す。
  const [settledZoom, setSettledZoom] = useState(view.viewport.zoom);
  // 束ねた図: 結果と設定。計算し直す時機は state の bundlingController が決める（D-55）。
  const bundlingSettings = view.bundling ?? DEFAULT_BUNDLING_VIEW;
  // 【なぜ】束ねる計算の入力は座標（x・y）だけ。固定・解除（`fixed` の切り替え）で配列が作り直されても、
  //   座標が同じなら前の Map を使い回し、「座標が変わった」と見なして束ね直さない。
  const [bundleCoords, setBundleCoords] = useState(positions);
  if (!sameCoordinates(bundleCoords, positions))
    // 【なぜ】描画の途中での state の更新は、React が許す「前の値との差から導く」書き方（すぐ描き直される）。
    setBundleCoords(positions);
  // 【なぜ】ノードをドラッグしている間は座標が動き続けるので、束ねる計算を始めない（離したら始める）。
  const [dragging, setDragging] = useState(false);
  const bundlingView = useBundling({
    graph,
    positions: bundleCoords,
    layoutBusy: busy || dragging,
    settings: bundlingSettings,
    controller: bundlingController,
    taskKey: 'graph.bundleTask',
  });
  // 【なぜ】入力が変わった直後の 1 回の描画で、古い経路を新しい座標に重ねない。結果を作ったときの入力と
  //   今の入力が同じときだけ使う（controller は effect で入力の変化を知るため、描画が 1 回先に走る）。
  const bundleResult =
    bundlingView.result !== null &&
    bundlingView.result.sources[0] === graph &&
    bundlingView.result.sources[1] === bundleCoords
      ? bundlingView.result
      : null;
  const edgeWidthScale = view.encoding.edgeWidth.scale;
  // 【なぜ】計算中・中止・失敗・無効のときは bundled を渡さない（束ねない図を描いたまま。図を消さない）。
  const bundled = useMemo<SceneBundling | undefined>(
    () =>
      bundlingSettings.enabled && bundleResult !== null
        ? {
            paths: bundleResult.paths,
            graph: bundleResult.graph,
            style: bundlingSettings.style,
            // 【なぜ】束の太さにも、エッジの太さと同じ利用者のスケール（FR-VG-04）を効かせる。
            scale: edgeWidthScale,
          }
        : undefined,
    [bundlingSettings.enabled, bundlingSettings.style, bundleResult, edgeWidthScale],
  );
  const bundledPoints = useMemo(
    () => bundled?.paths.reduce((sum, p) => sum + p.points.length / 2, 0) ?? 0,
    [bundled],
  );
  // 【なぜ】束ねた図は点が多いので、重い図と同じく、ズームが止まってからシーンを作り直す。
  const live =
    graph === null ||
    graph.order + graph.size + bundledPoints / BUNDLE_POINTS_PER_UNIT <= LIVE_SCENE_LIMIT;
  const sceneZoom = live ? view.viewport.zoom : settledZoom;
  useEffect(() => {
    if (live || settledZoom === view.viewport.zoom) return;
    const timer = setTimeout(() => {
      setSettledZoom(view.viewport.zoom);
    }, RESCALE_DELAY);
    return () => {
      clearTimeout(timer);
    };
  }, [live, settledZoom, view.viewport.zoom]);
  /** 倍率 zoom のシーンを作る（図に出す要素の指定は、画面の描画と全体表示で同じ）。 */
  const buildAt = useCallback(
    (
      sourceGraph: NonNullable<typeof graph>,
      sourcePositions: ReadonlyMap<NodeId, { readonly x: number; readonly y: number }>,
      zoom: number,
    ) =>
      buildScene(sourceGraph, sourcePositions, encoding, {
        labels: view.labels,
        largeLabelCount: view.largeLabelCount,
        selected: visibleSelected,
        includeSelection: true,
        directedStyle: view.direction,
        measureText,
        zoom,
        // 【なぜ】束ねた図では、選んだエッジを帯の上に細い線で強調する（帯はエッジごとに色を変えられない）。
        ...(bundled === undefined ? {} : { selectedEdgeKeys: selectedEdgeSet }),
        // 【TS】条件付きスプレッド: `...(条件 ? {} : { 項目 })` は、値がある時だけ項目を足す。
        //   値が無いとき、項目そのものを作らず、既定の扱いを buildScene 側に任せるため。
        ...(missingMarks.nodes === undefined ? {} : { missingNodes: missingMarks.nodes }),
        ...(missingMarks.edges === undefined ? {} : { missingEdges: missingMarks.edges }),
        ...(bundled === undefined ? {} : { bundled }),
      }),
    [
      bundled,
      selectedEdgeSet,
      encoding,
      view.labels,
      view.largeLabelCount,
      visibleSelected,
      view.direction,
      measureText,
      missingMarks,
    ],
  );
  const scene = useMemo(
    () => (graph === null ? null : buildAt(graph, positions, sceneZoom)),
    [graph, positions, sceneZoom, buildAt],
  );
  // 【なぜ】シーンの座標は「位置 × 倍率 ＋ ずれ」。ずれは最初のノードから逆算する（余白と範囲の補正）。
  const offset =
    scene?.nodes[0] === undefined
      ? { x: 0, y: 0 }
      : {
          x: scene.nodes[0].x - (positions.get(scene.nodes[0].id)?.x ?? 0) * sceneZoom,
          y: scene.nodes[0].y - (positions.get(scene.nodes[0].id)?.y ?? 0) * sceneZoom,
        };
  /**
   * 全体が枠に収まるように、倍率と位置を決めて反映する。ノードが 0 件のときは何もしない。
   * 【なぜ】0 件の図は余白だけなので、収める倍率が巨大になり、フィルタを解除した後も残ってしまう。
   */
  // 【なぜ】全体表示は「見える範囲」（パネルと浮いた操作部を除いた範囲）に収める（D-62）。
  //   見える範囲が狭すぎる（窓が小さい）ときも、枠の全体には戻さない。以前は枠の全体に戻していたため、
  //   小さなスマートフォンでは、ほとんどのノードが上の検索やズームの裏に置かれた（2026-12-12 の
  //   レビュー H-10）。足りない分だけ差し引きを減らし（上と左から）、最小の幅と高さを確保する。
  const visible = useMemo(
    () =>
      visibleArea(canvas, {
        top: insetTop,
        right: insetRight,
        bottom: insetBottom,
        left: insetLeft,
      }),
    [canvas, insetTop, insetRight, insetBottom, insetLeft],
  );
  const visibleRef = useRef(visible);
  useEffect(() => {
    visibleRef.current = visible;
  }, [visible]);
  const fit = useCallback(() => {
    if (graph === null) return;
    const fitted = fitZoomFor((z) => buildAt(graph, positions, z), visible);
    const first = fitted.scene.nodes[0];
    if (first === undefined) return;
    const dx = first.x - (positions.get(first.id)?.x ?? 0) * fitted.zoom;
    const dy = first.y - (positions.get(first.id)?.y ?? 0) * fitted.zoom;
    setSettledZoom(fitted.zoom);
    graphViewStore.getState().setView({
      ...(graphViewStore.getState().view ?? DEFAULT_GRAPH_VIEW),
      viewport: {
        zoom: fitted.zoom,
        x: visible.x + visible.width / 2 - (fitted.scene.width / 2 - dx),
        y: visible.y + visible.height / 2 - (fitted.scene.height / 2 - dy),
      },
    });
  }, [graph, positions, visible, buildAt]);
  const hasNodes = (scene?.nodes.length ?? 0) > 0;
  // 【なぜ】フィルタなどで 0 件になった後、1 件以上に戻ったときは、自動で全体を表示する。0 件の間に
  //   変えた倍率（や、以前の巨大な倍率）を引き継ぐと、解除した直後の図が画面の外に出る（利用者の報告）。
  //   データを開いた直後（保存した表示を復元する場合）は対象にしない。0 件になったのが絞り込みの結果で、
  //   同じデータのまま戻ったときだけ行う。
  const emptyByFilter =
    graph !== null && dataset !== null && graph.order === 0 && dataset.nodes.length > 0;
  const wasEmpty = useRef<{ empty: boolean; dataset: typeof dataset }>({
    empty: false,
    dataset,
  });
  const restored = graph !== null && graph.order > 0;
  useEffect(() => {
    const before = wasEmpty.current;
    wasEmpty.current = { empty: emptyByFilter, dataset };
    if (before.empty && before.dataset === dataset && restored) fit();
  }, [emptyByFilter, restored, dataset, fit]);
  // 読み込みのウィザードがファイルの座標を最初の配置にしたときの「全体を収める」要求（FR-IN-10）。
  // 【なぜ】見えていて、枠の大きさを測り終え、ノードが描けるようになってから 1 回だけ行う。隠れている間や
  //   測る前に収めると、違う枠の大きさで倍率を決めてしまう。
  const fitPending = useStore(graphViewStore, (s) => s.fitPending);
  useEffect(() => {
    if (!fitPending || !active || !hasNodes) return;
    // 【なぜ】枠の大きさを測る前（既定の大きさ DEFAULT_CANVAS のまま）に収めると、倍率と位置がずれる。
    if (canvas === DEFAULT_CANVAS || canvas.width <= 0 || canvas.height <= 0) return;
    graphViewStore.getState().clearFit();
    // 【なぜ】効果の中で直接 setState しないよう、マイクロタスクに回す（ImportWizard と同じ）。
    queueMicrotask(fit);
  }, [fitPending, active, hasNodes, canvas, fit]);
  /** 操作のために計算を中止する。計算中だったら、後でやり直す印を付ける。 */
  const interruptLayout = () => {
    if (busy) interrupted.current = true;
    layoutController.cancel();
    setBusy(false);
  };
  /** 中止した計算で位置が欠けたままなら、計算をやり直す。 */
  const resumeLayout = () => {
    if (!interrupted.current || graph === null) return;
    interrupted.current = false;
    const saved = new Set(
      (graphViewStore.getState().view ?? DEFAULT_GRAPH_VIEW).positions.map((p) => p.id),
    );
    if (graph.nodes().some((id) => !saved.has(toNodeId(id)))) setIteration((v) => v + 1);
  };
  // 【なぜ】データを置き換えたら、前のデータの検索語を残さない。
  useEffect(() => {
    shellStore.getState().setQuery('');
  }, [dataset]);

  useEffect(() => {
    if (graph === null) return;
    const lifetime = { cancelled: false };
    // 【なぜ】版番号と古い結果の破棄は state の layoutController が持つ（D-17）。
    // ここでは効果の後片付けが済んだかだけを見る。
    const isStale = () => lifetime.cancelled;
    const current = graphViewStore.getState().view ?? DEFAULT_GRAPH_VIEW;
    const savedIds = new Set(current.positions.map((p) => p.id));
    const allSaved = graph.nodes().every((id) => savedIds.has(toNodeId(id)));
    // 【なぜ】座標の出どころは地図と共通（`view.geoSource`。D-46）。どのノードにも座標が取り出せない間
    //   （出どころが `geo` なのに `geo` を持つノードが無い）は計算せず、前の配置を上書きしない。
    const geoSourceNow = resolveGeoSource(mapViewStore.getState().geoSource, current);
    const waitingForGeo =
      current.layout === 'geo' &&
      nodeData !== null &&
      geoLayoutState(
        nodeData,
        geoSourceNow,
        effectiveGeoAttrs(mapViewStore.getState().geoSource, current.geoAttrs),
      ) !== 'ready';
    if (waitingForGeo) handledIteration.current = iteration;
    if (waitingForGeo || (allSaved && iteration === handledIteration.current)) {
      queueMicrotask(() => {
        if (!isStale()) {
          setBusy(false);
          setError(false);
        }
      });
      return () => {
        lifetime.cancelled = true;
      };
    }
    handledIteration.current = iteration;
    const task = uiStore.getState().startTask({ key: 'graph.layoutTask' }, () => {
      layoutController.cancel();
      setBusy(false);
    });
    const run = async () => {
      await Promise.resolve();
      if (isStale()) return;
      setBusy(true);
      setError(false);
      const kind = current.layout === 'fixed' && !allSaved ? 'circular' : current.layout;
      // 層状・地理座標の入力。属性の値の検査（座標なし）はここ（メインスレッド）で済ませ、Worker へは数だけ渡す。
      const methodOptions =
        kind === 'layered'
          ? { columnOrder: current.columnOrder ?? [] }
          : kind === 'geo' && nodeData !== null
            ? { geo: geoInputsFor(nodeData, graph, geoSourceNow) }
            : {};
      const outcome = await layoutController.run({
        job: {
          snapshot: toSnapshot(graph),
          options: { kind, seed: current.seed, positions: current.positions, ...methodOptions },
        },
        rounds: kind === 'forceatlas2' ? 10 : 0,
        onProgress: (fraction) => {
          uiStore.getState().updateTask(task, fraction);
        },
        apply: (positions) => {
          const merged = new Map(current.positions.map((p) => [p.id, p]));
          for (const p of positions) merged.set(p.id, p);
          const nextPositions = [...merged.values()];
          const refit = refitAfterLayout.current;
          refitAfterLayout.current = false;
          // 保存された全座標は再開時にそのまま使う。初回だけ全体を収める。
          const raw = new Map(nextPositions.map((p) => [p.id, p]));
          // 【なぜ】収める先は「見える範囲」（パネルと浮いた操作部を除く。D-62）。
          const size = visibleRef.current;
          // 【なぜ】全体表示の倍率は、半径や文字が px のままのシーンから求める（fitZoomFor）。
          //   収め直すときだけ計算する（シーンの組み立てを 3 回するため。計算の途中の反映では省く）。
          const fitted =
            current.positions.length === 0 || refit
              ? fitZoomFor((z) => buildScene(graph, raw, encoding, { measureText, zoom: z }), size)
              : null;
          const first = fitted?.scene.nodes[0];
          // 【なぜ】ノードが 0 件のときは倍率を変えない（収める対象が無い）。
          if (fitted !== null && first !== undefined) {
            const dx = first.x - (raw.get(first.id)?.x ?? 0) * fitted.zoom;
            const dy = first.y - (raw.get(first.id)?.y ?? 0) * fitted.zoom;
            setSettledZoom(fitted.zoom);
            patch({
              positions: nextPositions,
              viewport: {
                zoom: fitted.zoom,
                x: size.x + size.width / 2 - (fitted.scene.width / 2 - dx),
                y: size.y + size.height / 2 - (fitted.scene.height / 2 - dy),
              },
            });
          } else patch({ positions: nextPositions });
        },
      });
      uiStore.getState().endTask(task);
      if (outcome === 'error' && !isStale()) setError(true);
      if (!isStale()) setBusy(false);
    };
    void run();
    return () => {
      lifetime.cancelled = true;
      layoutController.cancel();
      uiStore.getState().endTask(task);
    };
    // 位置・viewportの保存更新では反復を再開しない。入力グラフと方式/seed、明示再計算だけを監視する。
  }, [graph, nodeData, view.layout, view.seed, iteration, measureText, encoding]);
  const hasFigure = nodeData !== null && graph !== null && scene !== null;
  // 【なぜ】「書き出し」のダイアログから図を書き出せるよう、今の図を作る関数を登録する（figureExport.ts）。
  const canExport = hasFigure && scene.nodes.length > 0;
  useEffect(() => {
    if (!canExport || encodingWithLegends === null) {
      setFigureSource(null);
      return;
    }
    // 図の作り方の選択。書き出しの要求（時間の薄い表示、文字の測り方）から作る。
    const optionsFor = (request: FigureRequest) => {
      const exportFade = timeFadeStore.getState();
      return {
        labels: view.labels,
        largeLabelCount: view.largeLabelCount,
        // 【なぜ】選択ラベルの候補は渡し、選択の輪郭だけを書き出しから除く。
        selected: visibleSelected,
        includeSelection: false,
        directedStyle: view.direction,
        measureText: request.measureText ?? measureText,
        ...(missingMarks.nodes === undefined ? {} : { missingNodes: missingMarks.nodes }),
        ...(missingMarks.edges === undefined ? {} : { missingEdges: missingMarks.edges }),
        // 【なぜ】束ねた図は、SVG・PNG・PDF にも同じ帯で書き出す（画面と書き出しを食い違わせない）。
        ...(bundled === undefined ? {} : { bundled }),
        // 【なぜ】画面で薄く表示している要素を、書き出しでも薄くする（画面と図を食い違わせない）。
        // 利用者が「書き出し」のダイアログで外したときと、何も薄くしていないときは付けない。
        ...(request.timeFade && (exportFade.nodes.size > 0 || exportFade.edges.size > 0)
          ? { timeFade: exportFade }
          : {}),
        title: nodeData.meta.title,
      };
    };
    // 凡例の指定。図に現れた破線の種類などを調べるため、凡例なしのシーン（`plain`）を見てから作る。
    const legendSpecFor = (request: FigureRequest, plain: Scene) =>
      buildFigureLegend({
        t,
        formatNumber: (n) => nf.format(n),
        dataset: nodeData,
        graph,
        settings: view.encoding,
        encoding,
        legends: encodingWithLegends.legends,
        // 【なぜ】帯の図は、濃淡を選んでいても先細りで描く（renderer の規則）。凡例を図と合わせる。
        directedStyle:
          bundled?.style !== 'overlay' && bundled !== undefined && view.direction === 'gradient'
            ? 'taper'
            : view.direction,
        scene: plain,
        ...(bundled === undefined ? {} : { bundleGraph: bundled.graph }),
        legend: request.legend,
        ...(request.credit
          ? {
              credit: {
                title: nodeData.meta.title,
                ...(nodeData.meta.source === undefined ? {} : { source: nodeData.meta.source }),
                date: request.createdAt,
              },
            }
          : {}),
      });
    setFigureSource({
      title: nodeData.meta.title,
      build: (request) => {
        const options = optionsFor(request);
        const plain = createSvgExport(graph, positions, encoding, options);
        if (!request.legend && !request.credit) return plain;
        const legend = legendSpecFor(request, plain.scene);
        return legend === undefined
          ? plain
          : createSvgExport(graph, positions, encoding, { ...options, legend });
      },
      legend: (request) => {
        if (!request.legend && !request.credit) return undefined;
        // 【なぜ】図の凡例と同じ中身にするため、図と同じ選択で凡例なしのシーンを作り、そこから凡例を決める。
        // SVG の文字列とファイルは要らないので、シーンだけを作る（クリップボードへ書く前の処理を短くする）。
        // 時刻の外の薄い印（`markOutOfTime`）は凡例の中身に影響しないので付けない。
        const scene = buildScene(graph, positions, encoding, optionsFor(request));
        const spec = legendSpecFor(request, scene);
        // 地図（`exportLegend`）と同じく、項目が 0 件のときも「出すものが無い」とする。
        return spec === undefined || spec.items.length === 0
          ? undefined
          : {
              spec,
              measureText: request.measureText ?? measureText,
              fontFamily: scene.fontFamily,
            };
      },
    });
    return () => {
      setFigureSource(null);
    };
  }, [
    canExport,
    nodeData,
    graph,
    positions,
    encoding,
    encodingWithLegends,
    view.labels,
    view.largeLabelCount,
    view.direction,
    view.encoding,
    visibleSelected,
    measureText,
    missingMarks,
    bundled,
    t,
    nf,
  ]);
  useEffect(() => {
    const element = svg.current;
    if (!hasFigure || element === null) return;
    // 【なぜ】React の onWheel は passive で登録されるので、preventDefault が効かず、拡大・縮小と同時に
    // ページもスクロールしてしまう。DOM に直接 passive: false で登録して、ページのスクロールを止める。
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      // 【なぜ】ノードが無いときは拡大・縮小しない（巨大な倍率が残るため）。
      if (!hasNodes) return;
      const matrix = element.getScreenCTM();
      const p =
        matrix === null
          ? { x: event.clientX, y: event.clientY }
          : new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
      zoomAround(event.deltaY < 0 ? 1.1 : 1 / 1.1, p.x, p.y);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      element.removeEventListener('wheel', onWheel);
    };
  }, [hasFigure, hasNodes]);
  useEffect(() => {
    const element = frame.current;
    if (!hasFigure || element === null || typeof ResizeObserver === 'undefined') return;
    // 【なぜ】枠の大きさ（窓の大きさ、下の段の高さ、左右のパネルの開閉）を測り、viewBox と全体表示に使う。
    const observer = new ResizeObserver(() => {
      // 【なぜ】「グラフ｜地図」の切り替えで隠れると枠の大きさは 0 になる。0 を測った値として採ると、
      //   戻ったときに viewBox が一瞬 1×1 になり、倍率や全体表示の計算が乱れる。隠れている間は前の値を保つ（D-48）。
      if (element.clientWidth === 0 && element.clientHeight === 0) return;
      const width = Math.max(1, Math.round(element.clientWidth));
      const height = Math.max(1, Math.round(element.clientHeight));
      canvasRef.current = { width, height };
      // 【なぜ】既定の大きさのままの値（DEFAULT_CANVAS）は、同じ大きさを測っても新しい値に替え、
      //   「測り終えた」ことを見分けられるようにする（読み込み後の全体表示で使う）。
      setCanvas((previous) =>
        previous !== DEFAULT_CANVAS && previous.width === width && previous.height === height
          ? previous
          : { width, height },
      );
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [hasFigure]);
  // 【なぜ】SVG の文字列は、図の内容（シーン・選択・検索・強調）が変わったときだけ作り直す。
  // パンやズーム、矩形選択のたびに全体を組み直さない（描画の負荷を避ける）。
  const inner = useMemo(() => {
    if (scene === null) return '';
    const matchSet = new Set(
      query === ''
        ? []
        : (graph?.nodes() ?? []).filter(
            (id) =>
              matchIncludes(graph?.getNodeAttribute(id, 'label') ?? '', query, LOOSE_MATCH) ||
              matchIncludes(id, query, LOOSE_MATCH),
          ),
    );
    const marked = markOutOfTime(scene, timeFade.nodes, timeFade.edges);
    const display = {
      ...marked,
      nodes: marked.nodes.map((node) =>
        matchSet.has(node.id) ? { ...node, fill: '#ffcc00' } : node,
      ),
      edges: marked.edges.map((edge) => ({
        ...edge,
        // 選んだエッジは、色に加えて太さでも示す（色だけで伝えない）。
        ...(selectedEdgeSet.has(edge.id) ? { width: selectedEdgeWidth(edge.width) } : {}),
        color: selectedEdgeSet.has(edge.id)
          ? SELECTION_EDGE_COLOR
          : visibleSelected.has(edge.source) && visibleSelected.has(edge.target)
            ? SELECTION_EDGE_COLOR
            : !edge.directed &&
                (visibleSelected.has(edge.source) || visibleSelected.has(edge.target))
              ? SELECTION_EDGE_COLOR
              : visibleSelected.has(edge.target)
                ? SELECTION_IN_COLOR
                : visibleSelected.has(edge.source)
                  ? SELECTION_OUT_COLOR
                  : edge.color,
        opacity:
          selectedEdgeSet.has(edge.id) ||
          (visibleSelected.size === 0 && selectedEdgeSet.size === 0) ||
          (highlight !== 'in' && visibleSelected.has(edge.source)) ||
          (highlight !== 'out' && visibleSelected.has(edge.target))
            ? edge.opacity
            : UNRELATED_EDGE_OPACITY,
      })),
    };
    const markup = renderSvg(display, { idPrefix: 'graph-view-' });
    // 生成器が検証・エスケープしたSVGの中身だけを使う。任意の利用者HTMLは挿入しない。
    return markup.slice(markup.indexOf('>') + 1, markup.lastIndexOf('</svg>'));
  }, [scene, graph, query, visibleSelected, selectedEdgeSet, highlight, timeFade]);
  /**
   * 見える範囲の中心を動かさずに拡大・縮小する。
   *
   * @param factor - 倍率に掛ける値
   */
  const zoomBy = (factor: number) => {
    if (!hasNodes) return;
    zoomAround(factor, visible.x + visible.width / 2, visible.y + visible.height / 2);
  };
  /**
   * ノードを見える範囲の中央へ移す（倍率は変えない。方針 §5）。
   *
   * @param id - ノードの ID
   */
  const centerOn = (id: NodeId) => {
    const p = positions.get(id);
    if (p === undefined) return;
    const current = (graphViewStore.getState().view ?? DEFAULT_GRAPH_VIEW).viewport;
    patch({
      viewport: {
        ...current,
        x: visible.x + visible.width / 2 - p.x * current.zoom,
        y: visible.y + visible.height / 2 - p.y * current.zoom,
      },
    });
  };
  // 【なぜ】骨格（キーボードの近道、検索）から届く命令を、見えているときだけ 1 回実行する。最新の関数は
  //   ref に写し、命令の効果が描画のたびに走らないようにする。
  const command = useShell((s) => s.command);
  const handledCommand = useRef(command?.seq ?? 0);
  const actions = useRef({ zoomBy, centerOn, fit });
  useEffect(() => {
    actions.current = { zoomBy, centerOn, fit };
  });
  useEffect(() => {
    if (command === null || command.seq <= handledCommand.current) return;
    handledCommand.current = command.seq;
    if (!active) return;
    if (command.kind === 'zoom') {
      if (command.dir === 'fit') actions.current.fit();
      else actions.current.zoomBy(command.dir === 'in' ? 1.25 : 0.8);
      return;
    }
    actions.current.centerOn(command.id);
    // 【なぜ】検索で選んだ後にフォーカスが body へ落ちないよう、「詳細」の見出しへ移す。詳細はポータルで
    //   後から描かれるので、見出しが現れるまで数フレーム待つ。
    let frames = 10;
    const focusHeading = () => {
      if (cardTitle.current !== null && cardTitle.current.offsetParent !== null)
        cardTitle.current.focus();
      else if (frames-- > 0) requestAnimationFrame(focusHeading);
    };
    requestAnimationFrame(focusHeading);
  }, [command, active]);

  if (dataset === null || nodeData === null || graph === null || scene === null) return null;
  // 選択中の先頭。表示中の選択を優先し、無ければ（絞り込みで見えなくなった）選択の先頭を詳細に出す。
  const selectedId = [...visibleSelected][0] ?? [...selected][0];
  const point = (clientX: number, clientY: number) => clientToSvg(svg.current, clientX, clientY);
  // 【なぜ】シーンは倍率 sceneZoom で作ってある。今の倍率との差は、作り直しを待つ間だけ引き伸ばして見せる
  //   （軽い図や、待ちが終わった後は 1 で、`translate` だけ）。位置が viewport.zoom のとおりに並ぶ。
  const stretch = view.viewport.zoom / sceneZoom;
  const choose = (id: string) => {
    if (id === '') {
      selectionStore.getState().clear();
      return;
    }
    selectionStore.getState().select({ nodes: [toNodeId(id)] });
  };
  // 選択中のノードの名前。表示されていなければ元のデータから引く（選択は消さない）。
  const nodeLabel = (id: NodeId): string =>
    graph.hasNode(id)
      ? graph.getNodeAttribute(id, 'label')
      : (nodeData.nodes.find((n) => n.id === id)?.label ?? id);
  const nodeTypeLabel = (id: NodeId): string | null => {
    const node = nodeData.nodes.find((n) => n.id === id);
    if (node === undefined) return null;
    return nodeData.nodeTypes.find((nt) => nt.id === node.type)?.label ?? node.type;
  };

  const grouping = network?.grouping;
  // 選んだ元のエッジが、今のグラフのどのエッジにも対応しない（射影の設定やフィルタが変わった）。
  // 【なぜ】選択は消さず、表示されていないと示す（D-40）。
  const hiddenEdges = selectedEdges.size > 0 && selectedEdgeKeys.length === 0;
  // 選択の要約と「選択したノードで絞り込む」のボタン。件数に応じて詳細の中の位置を変える。
  const rangeSummary =
    selected.size >= 1 ? (
      <RangeSelectSummary
        ids={selected}
        nodeLabel={nodeLabel}
        passTypes={network?.projection.kind === 'applied' ? [network.projection.options.via] : []}
        // 【なぜ】仲介の型（組織など）は元のデータの型。地点のデータには無い（PR #78 のレビュー）。
        typeLabel={(id) => dataset.nodeTypes.find((nt) => nt.id === id)?.label ?? id}
        isVisible={(id) => graph.hasNode(id)}
        {...(grouping?.kind === 'applied'
          ? { expand: (id: NodeId) => grouping.result.groups.get(id)?.members ?? [id] }
          : {})}
      />
    ) : null;
  // 詳細の見出し。ノードを選んでいればその名前、エッジだけなら選んだ本数。
  // 複数選択のときは件数にする（先頭のノード名にすると、本文の一覧と重なる）。
  const cardHeading =
    selected.size > 1
      ? t('graph.selection.count', { count: nf.format(selected.size) })
      : selectedId !== undefined
        ? nodeLabel(selectedId)
        : hiddenEdges
          ? t('evidence.selectedEdges')
          : t('evidence.edgeCount', { count: nf.format(selectedEdgeKeys.length) });
  const selectedVisible = selectedId !== undefined && graph.hasNode(selectedId);
  const typeName = selectedId === undefined || selected.size > 1 ? null : nodeTypeLabel(selectedId);
  const summary = [
    t('summary.layout', { value: layoutName(t, view.layout) }),
    ...encodingSummaryParts(t, nodeData, view.encoding, { kind: graph.type }),
    bundlingSummaryPart(t, bundlingSettings.enabled),
  ].join(' · ');
  const zoomOff = hasNodes ? null : t('graph.zoomDisabled');
  const egoAbsent = network?.egoNotes.find(
    (n) => n.code === 'center-absent' || n.code === 'no-overlap',
  );

  const detail =
    selectedId !== undefined || selectedEdges.size > 0 ? (
      <SelectionCard
        heading={cardHeading}
        headingRef={cardTitle}
        meta={
          selectedId !== undefined && selected.size <= 1 ? (
            <>
              {typeName !== null && <>{typeName} · </>}
              <bdi className="detail-id">{selectedId}</bdi>
            </>
          ) : undefined
        }
        onEscape={() => {
          selectionStore.getState().clear();
          // 詳細が消えたら、キーボードの利用者が続けて操作できるよう図へ戻す。
          svg.current?.focus();
        }}
      >
        {/* 【なぜ】複数選択では、絞り込みのボタンを先頭に置く（単一ノードの操作は出さないため）。 */}
        {selected.size > 1 && rangeSummary}
        {selectedEdgeKeys.length > 0 && (
          <SelectedEdges
            graph={graph}
            edgeKeys={selectedEdgeKeys}
            // 【なぜ】地点でまとめたエッジは、どの人物の間のどの関係から来たかを元の記録で示す（D-73）。
            {...(grouping?.kind === 'applied' ? { records: edgeRecords } : {})}
          />
        )}
        {hiddenEdges && (
          <>
            <p className="graph-card-hidden">{t('evidence.edgeHidden')}</p>
            <button
              type="button"
              onClick={() => {
                // ノードの選択は残し、表示されていないエッジの選択だけを解除する。
                selectionStore.getState().select({ nodes: selected });
              }}
            >
              {t('evidence.clearEdges')}
            </button>
          </>
        )}
        {selectedId === undefined || selected.size > 1 ? null : selectedVisible ? (
          <>
            <div className="detail-actions">
              <button
                type="button"
                onClick={() => {
                  centerOn(selectedId);
                }}
              >
                <Icon name="locate" />
                {t('detail.center')}
              </button>
              <button
                type="button"
                onClick={() => {
                  // 【なぜ】計算開始時の固定状態を持つWorker結果で、直後の固定操作を上書きしない。
                  // ドラッグと同じく世代を進め、待機中の結果も失敗も無効にする。
                  interruptLayout();
                  patch({
                    positions: (graphViewStore.getState().view ?? DEFAULT_GRAPH_VIEW).positions.map(
                      (p) => (p.id === selectedId ? { ...p, fixed: !p.fixed } : p),
                    ),
                  });
                  resumeLayout();
                }}
              >
                <Icon name="pin" />
                {positions.get(selectedId)?.fixed ? t('graph.unpin') : t('graph.pin')}
              </button>
            </div>
            <div className="detail-highlight">
              <Field label={t('graph.highlight')} inline>
                <select
                  aria-label={t('graph.highlight')}
                  value={highlight}
                  onChange={(e) => {
                    const v = e.currentTarget.value;
                    if (v === 'both' || v === 'in' || v === 'out') setHighlight(v);
                  }}
                >
                  <option value="both">{t('graph.both')}</option>
                  <option value="in">{t('graph.in')}</option>
                  <option value="out">{t('graph.out')}</option>
                </select>
              </Field>
              <InfoTip topic={t('graph.highlight')}>
                <p>{t('graph.highlightLegend')}</p>
              </InfoTip>
            </div>
            {network !== null && (
              <EgoControl
                center={selectedId}
                directed={egoDirectionAvailable(dataset, network.projection.kind === 'applied')}
              />
            )}
            {grouping !== undefined && <PlaceMembers status={grouping} nodeId={selectedId} />}
            {(network?.projection.kind === 'applied' || grouping?.kind === 'applied') && (
              <NeighborEvidence graph={graph} nodeId={selectedId} />
            )}
            <NodeNeighbors
              graph={graph}
              id={selectedId}
              onPick={(id) => {
                // 【なぜ】隣接ノードへ移るときは、前の対象を覚える（「戻る」で戻れるように。T4-05）。
                detailHistoryStore.getState().goToNeighbor(id);
              }}
            />
          </>
        ) : (
          // 【なぜ】フィルタで見えなくなっても選択は消さない（R-19）。理由を文で示し、色だけに頼らない。
          <p className="graph-card-hidden">{t('graph.selection.hidden')}</p>
        )}
        {/* 【なぜ】1 件の選択では、主な操作（固定）を先に置き、絞り込みは末尾に置く（キーボードの順を変えない）。 */}
        {selected.size === 1 && rangeSummary}
      </SelectionCard>
    ) : null;

  const settings = (
    <aside id="graph-settings-drawer" className="view-settings" aria-label={t('graph.drawer')}>
      <PanelSection
        title={t('display.category.layout')}
        id="display-graph-layout"
        info={
          <>
            <p>{t('graph.relayout.note')}</p>
            <h3>{t('graph.layered')}</h3>
            <p>{t('graph.layered.note')}</p>
            <h3>{t('graph.geo')}</h3>
            <p>{t('graph.geo.note')}</p>
            <GeoSourceInfo />
          </>
        }
      >
        <Field label={t('graph.layout')}>
          <select
            aria-label={t('graph.layout')}
            value={view.layout}
            onChange={(e) => {
              const value = e.currentTarget.value;
              if (
                value === 'forceatlas2' ||
                value === 'circular' ||
                value === 'fixed' ||
                value === 'layered' ||
                value === 'geo'
              ) {
                patch({ layout: value });
                refitAfterLayout.current = true;
                setIteration((v) => v + 1);
              }
            }}
          >
            <option value="forceatlas2">ForceAtlas2</option>
            <option value="circular">{t('graph.circular')}</option>
            <option value="fixed">{t('graph.fixed')}</option>
            <option value="layered">{t('graph.layered')}</option>
            <option value="geo">{t('graph.geo')}</option>
          </select>
        </Field>
        <LayoutMethodControls
          dataset={nodeData}
          sourceData={dataset}
          graph={graph}
          view={view}
          onChange={(change) => {
            // 【なぜ】列の順・属性の変更は配置の明示的な操作なので、ここで計算を始める。
            patch(change);
            refitAfterLayout.current = true;
            setIteration((v) => v + 1);
          }}
        />
        <Field label={t('graph.seed')}>
          <input
            type="number"
            min="0"
            max="4294967295"
            value={view.seed}
            onChange={(e) => {
              const value = e.currentTarget.valueAsNumber;
              if (Number.isInteger(value) && value >= 0 && value <= 0xffffffff) {
                patch({ seed: value, positions: view.positions.filter((p) => p.fixed) });
                setIteration((v) => v + 1);
              }
            }}
          />
        </Field>
        <div className="panel-action-row">
          <button
            type="button"
            className="rl-primary"
            disabled={busy}
            onClick={() => {
              refitAfterLayout.current = true;
              setIteration((v) => v + 1);
            }}
          >
            {t('graph.relayout')}
          </button>
        </div>
      </PanelSection>
      <PanelSection
        title={t('display.category.display')}
        id="display-graph-labels"
        info={
          <>
            <h3>{t('graph.section.missing')}</h3>
            <p>{t('missing.display.note')}</p>
            <p>{t('missing.display.legend')}</p>
          </>
        }
      >
        <Field label={t('graph.labels')}>
          <select
            aria-label={t('graph.labels')}
            value={view.labels}
            onChange={(e) => {
              const value = e.currentTarget.value;
              if (value === 'all' || value === 'selected' || value === 'large')
                patch({ labels: value });
            }}
          >
            <option value="all">{t('graph.all')}</option>
            <option value="selected">{t('graph.selected')}</option>
            <option value="large">{t('graph.large')}</option>
          </select>
        </Field>
        <Field label={t('graph.direction')}>
          <select
            aria-label={t('graph.direction')}
            value={view.direction}
            onChange={(e) => {
              const value = e.currentTarget.value;
              if (value === 'arrow' || value === 'taper' || value === 'gradient')
                patch({ direction: value });
            }}
          >
            <option value="arrow">{t('graph.arrow')}</option>
            <option value="taper">{t('graph.taper')}</option>
            <option value="gradient">{t('graph.gradient')}</option>
          </select>
        </Field>
        <h4 className="rl-panel-subtitle">{t('graph.section.missing')}</h4>
        <MissingDisplayControls
          dataset={nodeData}
          settings={view.missingDisplay}
          onChange={(value) => {
            patch({ missingDisplay: value });
          }}
        />
      </PanelSection>
      <PanelSection
        title={t('display.category.style')}
        id="display-graph-style"
        info={<p>{t('graph.numericHint')}</p>}
      >
        <EncodingControls
          dataset={nodeData}
          settings={view.encoding}
          onChange={(value) => {
            patch({ encoding: value });
          }}
        />
      </PanelSection>
      <PanelSection
        title={t('graph.section.bundling')}
        id="display-graph-bundling"
        info={<BundlingInfo />}
      >
        <BundlingControls
          settings={bundlingSettings}
          view={bundlingView}
          controller={bundlingController}
          onChange={(next) => {
            patch({ bundling: next });
          }}
        />
      </PanelSection>
    </aside>
  );

  return (
    <section className="graph-view" aria-labelledby="graph-title">
      <h2 id="graph-title" className="visually-hidden">
        {t('graph.title')}
      </h2>
      <div className="graph-canvas" data-main-frame="graph" ref={frame}>
        <svg
          ref={svg}
          viewBox={`0 0 ${String(canvas.width)} ${String(canvas.height)}`}
          role="img"
          tabIndex={0}
          onKeyDown={(e) => {
            const offsets: Record<string, [number, number]> = {
              ArrowLeft: [-20, 0],
              ArrowRight: [20, 0],
              ArrowUp: [0, -20],
              ArrowDown: [0, 20],
            };
            if (e.key === 'Escape') {
              // ドラッグ中は矩形の取り消しだけ。そうでなければ選択を解除する。
              if (range.active()) range.cancel();
              else selectionStore.getState().clear();
              return;
            }
            const delta = offsets[e.key];
            if (delta !== undefined) {
              e.preventDefault();
              patch({
                viewport: {
                  ...view.viewport,
                  x: view.viewport.x + delta[0],
                  y: view.viewport.y + delta[1],
                },
              });
            }
          }}
          aria-label={t('graph.figure')}
          data-zoom={view.viewport.zoom}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            if (range.begin(e)) return;
            const p = point(e.clientX, e.clientY);
            const element = e.target instanceof Element ? e.target.closest('[data-id]') : null;
            const id =
              element?.closest('#graph-view-nodes') === null
                ? undefined
                : (element?.getAttribute('data-id') ?? undefined);
            const position = id === undefined ? undefined : positions.get(toNodeId(id));
            // 【なぜ】エッジも押して選べる。射影したエッジの根拠を見るため（FR-GR-04）。
            const edgeKey =
              id === undefined &&
              element?.closest(
                '#graph-view-edges, #graph-view-bundles, #graph-view-bundles-faded',
              ) != null
                ? (element.getAttribute('data-id') ?? undefined)
                : undefined;
            drag.current = {
              ...(id === undefined ? {} : { id: toNodeId(id) }),
              ...(edgeKey === undefined ? {} : { edgeKey }),
              x: p.x,
              y: p.y,
              px: position?.x ?? view.viewport.x,
              py: position?.y ?? view.viewport.y,
              moved: false,
            };
            svg.current?.setPointerCapture(e.pointerId);
            if (id !== undefined) interruptLayout();
          }}
          onPointerMove={(e) => {
            if (range.active()) {
              range.move(e);
              return;
            }
            const start = drag.current;
            if (start === null) return;
            const p = point(e.clientX, e.clientY);
            const dx = p.x - start.x;
            const dy = p.y - start.y;
            start.moved ||= Math.abs(dx) + Math.abs(dy) > 2;
            if (!start.moved) return;
            if (start.id !== undefined) setDragging(true);
            if (start.id === undefined)
              patch({
                viewport: {
                  ...(graphViewStore.getState().view ?? DEFAULT_GRAPH_VIEW).viewport,
                  x: start.px + dx,
                  y: start.py + dy,
                },
              });
            else
              patch({
                positions: (graphViewStore.getState().view ?? DEFAULT_GRAPH_VIEW).positions.map(
                  (position) =>
                    position.id === start.id
                      ? {
                          ...position,
                          x:
                            start.px +
                            dx /
                              (graphViewStore.getState().view ?? DEFAULT_GRAPH_VIEW).viewport.zoom,
                          y:
                            start.py +
                            dy /
                              (graphViewStore.getState().view ?? DEFAULT_GRAPH_VIEW).viewport.zoom,
                          fixed: true,
                        }
                      : position,
                ),
              });
          }}
          onPointerUp={(e) => {
            if (range.active()) {
              range.end(e);
              return;
            }
            const start = drag.current;
            drag.current = null;
            setDragging(false);
            if (start !== null && !start.moved) {
              if (start.edgeKey !== undefined && graph.hasEdge(start.edgeKey)) {
                // 選ぶのは元のエッジ ID。表の選択と同じ ID で持つ（D-40）。
                selectionStore
                  .getState()
                  .select({ edges: graph.getEdgeAttribute(start.edgeKey, 'edgeIds') });
              } else choose(start.id ?? '');
            }
            if (svg.current?.hasPointerCapture(e.pointerId))
              svg.current.releasePointerCapture(e.pointerId);
            resumeLayout();
          }}
          onLostPointerCapture={() => {
            range.cancel();
          }}
          onPointerCancel={() => {
            range.cancel();
            drag.current = null;
            setDragging(false);
            resumeLayout();
          }}
        >
          <g
            transform={`translate(${String(view.viewport.x - offset.x * stretch)} ${String(view.viewport.y - offset.y * stretch)}) scale(${String(stretch)})`}
            dangerouslySetInnerHTML={{ __html: inner }}
          />
          {/* 【なぜ】矩形は常に置き、フックが属性を直接書き換える（ドラッグ中に再描画しない）。
                色だけに頼らず破線で示し、操作の対象にはしない。 */}
          <rect
            ref={rangeRect}
            className="graph-range"
            visibility="hidden"
            data-testid="range-rect"
          />
        </svg>
      </div>
      <NoCoordinatesNote dataset={nodeData} graph={graph} view={view} />
      {graph.order === 0 && (
        <div className="view-center-note">
          <StatusMessage
            state={
              dataset.nodes.length === 0
                ? { kind: 'empty', message: t('graph.empty') }
                : {
                    kind: 'no-results',
                    message: t('graph.noNodes'),
                    // 【なぜ】エゴの中心が消えて 0 件なら、その理由を示す（一般の案内では原因が分からない。D-72）。
                    hint:
                      egoAbsent === undefined ? t('graph.noNodesHint') : egoNoteText(t, egoAbsent),
                  }
            }
          />
        </div>
      )}
      {active && <TimeFadeNote fade={timeFade} />}
      <div className="view-status" role="status">
        {busy ? (
          <StatusMessage
            announce={false}
            state={{ kind: 'loading', message: t('graph.computing') }}
          />
        ) : (
          // 【なぜ】件数は件数の行に 1 か所だけ見せる（P5）。計算が済んだことは読み上げにだけ伝える。
          <span className="visually-hidden">
            {t('graph.ready', { count: String(scene.nodes.length) })}
          </span>
        )}
      </div>
      <div className="view-status view-status-alert" role="alert">
        {error && (
          <StatusMessage announce={false} state={{ kind: 'error', message: t('graph.failed') }} />
        )}
      </div>
      <ZoomControls
        labels={{ in: t('graph.zoomIn'), out: t('graph.zoomOut'), fit: t('graph.fit') }}
        onZoomIn={() => {
          zoomBy(1.25);
        }}
        onZoomOut={() => {
          zoomBy(0.8);
        }}
        onFit={fit}
        disabled={{ zoom: zoomOff, fit: zoomOff }}
      />
      <SettingsSummary
        active={active}
        summary={summary}
        status={
          // 【なぜ】「表示」を開いている間は、束ねる計算の状態をパネルの中だけに出す（二重の読み上げを防ぐ）。
          displayOpen ? undefined : (
            <BundlingStatus
              view={bundlingView}
              enabled={bundlingSettings.enabled}
              controller={bundlingController}
            />
          )
        }
      />
      {displaySlot !== undefined && createPortal(settings, displaySlot)}
      {detailSlot !== undefined && detail !== null && createPortal(detail, detailSlot)}
    </section>
  );
}

/**
 * 配置の方法の名前（左下の要約に使う）。
 *
 * @param t - 翻訳の関数
 * @param layout - 配置の方法
 * @returns 名前
 */
function layoutName(t: ReturnType<typeof useT>, layout: GraphViewSettings['layout']): string {
  switch (layout) {
    case 'forceatlas2':
      return 'ForceAtlas2';
    case 'circular':
      return t('graph.circular');
    case 'fixed':
      return t('graph.fixed');
    case 'layered':
      return t('graph.layered');
    case 'geo':
      return t('graph.geo');
    default:
      return assertNever(layout, 'layout');
  }
}
