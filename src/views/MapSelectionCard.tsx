import { useEffect, useMemo, useState } from 'react';
import { useGeoSource, useGraphOptions, useNetwork, useNetworkDataset } from './useNetwork';
import type { MapEngine } from '../map';
import type { RelataGraph } from '../core/graph';
import type { GeoBBox, GeoSource } from '../core/geo';
import { toNodeId, type Dataset, type EdgeId, type NodeId, type NodeTypeId } from '../core/model';
import { detailHistoryStore, getVisibleResult, selectFilterState } from '../state';
import { useFilter, useT } from './hooks';
import { NeighborEvidence, OriginalEdgeRecords, SelectedEdges } from './ProjectionEvidence';
import { NodeNeighbors, SelectionCard } from './SelectionCard';
import { PlaceMembers } from './GroupingNotice';
import { isPlaceNodeId } from '../core/graph';
import { RangeSelectSummary } from './RangeSelectSummary';
import { EgoControl } from './EgoControl';
import { egoDirectionAvailable } from './egoDirection';
import { MapAreaSummary } from './MapAreaSummary';

/** {@link MapSelectionCard} の props。地図と表で同じ元の ID の選択を読む。 */
interface Props {
  readonly dataset: Dataset;
  readonly graph: RelataGraph;
  readonly selected: ReadonlySet<NodeId>;
  readonly selectedEdges: ReadonlySet<EdgeId>;
  readonly edgeKeys: readonly string[];
  readonly placed: Pick<ReadonlySet<NodeId>, 'has'>;
  readonly area: GeoBBox | null;
  readonly source: GeoSource;
  readonly subscribePlaybackVisibility: MapEngine['onPlaybackVisibility'];
  readonly viaType?: NodeTypeId;
  readonly heading: string;
  readonly onEscape: () => void;
}

function sameIds<T>(before: readonly T[], after: readonly T[]): boolean {
  return before.length === after.length && before.every((id, i) => id === after[i]);
}

/**
 * 地図で選んだ人・場所と関係の詳細（FR-TB-02、D-40、phase3-plan §3.1）。
 * 地図に載せられない選択も残し、フィルタ、グラフの設定、座標の不足を区別する。
 *
 * @param props - 元のデータ、現在のグラフと座標、ビューで共通の選択、カードの状態
 * @returns 選んだものの詳細
 */
export function MapSelectionCard({
  dataset,
  graph,
  selected,
  selectedEdges,
  edgeKeys,
  placed,
  area,
  source,
  subscribePlaybackVisibility,
  viaType,
  heading,
  onEscape,
}: Props) {
  const t = useT();
  const [outside, setOutside] = useState<{ nodes: readonly NodeId[]; edges: readonly string[] }>({
    nodes: [],
    edges: [],
  });
  useEffect(
    () =>
      subscribePlaybackVisibility((visibility) => {
        // 地図のフレームに合わせる。出入りで薄くなった関係も濃さが残っている間は時刻の内側とする。
        const nodes = [...selected].filter((id) => visibility?.fadedNodes.has(id) === true);
        const edges = edgeKeys.filter((key) => visibility?.opacity.get(key) === 0);
        setOutside((previous) =>
          sameIds(previous.nodes, nodes) && sameIds(previous.edges, edges)
            ? previous
            : { nodes, edges },
        );
      }),
    [selected, edgeKeys, subscribePlaybackVisibility],
  );
  const filters = useFilter(selectFilterState);
  const graphOptions = useGraphOptions();
  const geoSource = useGeoSource();
  const filtered = getVisibleResult(dataset, filters, graphOptions, geoSource);
  const labels = useMemo(
    () => new Map(dataset.nodes.map((node) => [node.id, node.label])),
    [dataset],
  );
  const records = useMemo(() => new Map(dataset.edges.map((edge) => [edge.id, edge])), [dataset]);
  const network = useNetwork();
  const grouping = network?.grouping;
  const nodeData = useNetworkDataset(network) ?? dataset;
  // 【なぜ】地点でまとめたときの地点は元のデータに無いので、名前は地点のデータから引く（D-73）。
  //   エゴなどで図から外れた地点も、ID ではなく名前で示す（PR #78 のレビュー）。
  const labelOf = (id: NodeId): string =>
    labels.get(id) ??
    nodeData.nodes.find((n) => n.id === id)?.label ??
    (graph.hasNode(id) ? graph.getNodeAttribute(id, 'label') : id);
  const endpointsPlaced = (key: string): boolean =>
    placed.has(toNodeId(graph.source(key))) && placed.has(toNodeId(graph.target(key)));

  const represented = new Set(edgeKeys.flatMap((key) => graph.getEdgeAttribute(key, 'edgeIds')));
  const originalOnly = Array.from(selectedEdges).filter((id) => !represented.has(id));
  const withoutCoordinates = new Set<EdgeId>();
  // 一部の元エッジだけを選んでも集約エッジ全体は強調しない（D-40）。元の詳細と、地図に出ない理由は残す。
  if (originalOnly.length > 0) {
    const originals = new Set(originalOnly);
    const drawable = new Set<EdgeId>();
    graph.forEachEdge((key, attrs) => {
      for (const id of attrs.edgeIds) {
        if (!originals.has(id)) continue;
        if (endpointsPlaced(key)) drawable.add(id);
        else withoutCoordinates.add(id);
      }
    });
    for (const id of drawable) withoutCoordinates.delete(id);
  }

  const nodeNote = (id: NodeId): string | undefined => {
    if (placed.has(id)) return outside.nodes.includes(id) ? t('map.playback.outside') : undefined;
    if (!isPlaceNodeId(id) && !filtered.nodeIds.has(id)) return t('map.selection.nodeFiltered');
    if (!graph.hasNode(id)) return t('graph.selection.hidden');
    return t('map.selection.nodeCoordinates');
  };
  const originalEdgeNote = (id: EdgeId): string => {
    if (!filtered.edgeIds.has(id)) return t('map.selection.edgeFiltered');
    if (withoutCoordinates.has(id)) return t('map.selection.edgeCoordinates');
    return t('evidence.edgeHidden');
  };
  const nodeId = selected.size === 1 ? selected.values().next().value : undefined;
  const note = nodeId === undefined ? undefined : nodeNote(nodeId);
  return (
    <SelectionCard heading={heading} onEscape={onEscape}>
      {area !== null && <MapAreaSummary bbox={area} source={source} viaType={viaType} />}
      {nodeId !== undefined && (
        <>
          <p>
            <bdi>{nodeId}</bdi>
          </p>
          {note !== undefined && <p className="graph-card-hidden">{note}</p>}
        </>
      )}
      {selected.size > 0 && (
        <RangeSelectSummary
          ids={selected}
          nodeLabel={labelOf}
          isVisible={(id) => graph.hasNode(id)}
          unavailableLabel={nodeNote}
          passTypes={viaType === undefined ? [] : [viaType]}
          // 【なぜ】ここで引くのは射影の仲介の型（組織など）なので、元のデータの型から引く（地点のデータには無い）。
          typeLabel={(id) => dataset.nodeTypes.find((type) => type.id === id)?.label ?? id}
          {...(grouping?.kind === 'applied'
            ? { expand: (id: NodeId) => grouping.result.groups.get(id)?.members ?? [id] }
            : {})}
        />
      )}
      {edgeKeys.length > 0 && (
        <SelectedEdges
          graph={graph}
          edgeKeys={edgeKeys}
          records={records}
          edgeNote={(key) => {
            if (!endpointsPlaced(key)) return t('map.selection.edgeCoordinates');
            return outside.edges.includes(key) ? t('map.playback.outside') : undefined;
          }}
        />
      )}
      {originalOnly.length > 0 && (
        <section aria-label={t('evidence.edgeRecords')}>
          <h4>{t('evidence.edgeRecords')}</h4>
          <OriginalEdgeRecords
            ids={originalOnly}
            records={records}
            labelOf={labelOf}
            noteOf={originalEdgeNote}
          />
        </section>
      )}
      {nodeId !== undefined && graph.hasNode(nodeId) && (
        <>
          <EgoControl
            center={nodeId}
            directed={egoDirectionAvailable(dataset, viaType !== undefined)}
          />
          {grouping !== undefined && <PlaceMembers status={grouping} nodeId={nodeId} />}
          {(viaType !== undefined || grouping?.kind === 'applied') && (
            <NeighborEvidence graph={graph} nodeId={nodeId} />
          )}
          <NodeNeighbors
            graph={graph}
            id={nodeId}
            onPick={(id) => {
              // 【なぜ】グラフの詳細と同じく、押すとそのノードへ移り、「戻る」で前の対象へ戻れる（T4-05、方針 §6）。
              detailHistoryStore.getState().goToNeighbor(id);
            }}
          />
        </>
      )}
    </SelectionCard>
  );
}
