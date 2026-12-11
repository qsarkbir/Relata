import type { ReactNode } from 'react';
import { useStore } from 'zustand';
import { DEFAULT_GRAPH_OPTIONS } from '../../core/graph';
import { DEFAULT_FILTER_STATE, describeTimeFilter } from '../../core/filter';
import type { FilterDef } from '../../core/filter';
import { timeBoundText } from '../filter/timeText';
import type { Dataset, NodeTypeId } from '../../core/model';
import { assertNever } from '../../core/util/assertNever';
import {
  buildOptions,
  getVisibleResult,
  graphViewStore,
  selectCanRedo,
  selectCanUndo,
  selectFilterState,
  selectGraphOptions,
} from '../../state';
import { revealInPanel } from './reveal';
import { APPLIED_LIST_ID, FILTER_RULES_ID } from '../filter/AppliedList';
import { plainSummary } from '../filter/filterText';
import { TIME_SECTION_ID } from '../filter/TimeControl';
import { useData, useDisplay, useFilter, useT, useUi } from '../hooks';
import { getNumberFormat } from '../intl';
import { useGeoSource, useNetwork } from '../useNetwork';
import { Icon } from '../ui/icons';

/** 「表示」のタブの中の、ネットワークの構築の節の ID（構築のチップから移る先）。 */
export const BUILD_SECTION_ID = 'panel-build';

/** チップを 4 つまで出し、それより多ければ「ほか n 件」にまとめる（方針 §2）。 */
const MAX_CHIPS = 4;

/**
 * 件数（表示 / 全体）と、絞り込みの元に戻す・やり直す（方針 §3.2、§3.3）。
 *
 * 件数は FR-FL-09 と同じ `getVisibleResult` から読む（表示用の別の状態を作らない。filter-audit #2、#3）。
 * 変わったら読み上げる（`role="status"`）。図の下と左のパネルにあった件数は、ここ 1 か所にまとめた（P5）。
 *
 * @returns 件数の行。データが無いときは null
 */
export function CountsRow() {
  const t = useT();
  const locale = useUi((s) => s.locale);
  const dataset = useData((s) => s.dataset);
  const state = useFilter(selectFilterState);
  const canUndo = useFilter(selectCanUndo);
  const canRedo = useFilter(selectCanRedo);
  const undo = useFilter((s) => s.undo);
  const redo = useFilter((s) => s.redo);
  const network = useNetwork();
  const graphOptions = useStore(graphViewStore, selectGraphOptions);
  const geoSource = useGeoSource();
  if (dataset === null) return null;
  // 【なぜ】件数はエゴネットワークも反映した表示中の要素で数える（表・年表と同じ集合。D-72）。
  const { counts } = getVisibleResult(dataset, state, graphOptions, geoSource);
  const nf = getNumberFormat(locale);
  const projected = network?.projection.kind === 'applied' ? network.graph : null;
  return (
    <>
      <div className="panel-counts-row">
        <p className="panel-counts" role="status" aria-label={t('filter.counts.region')}>
          <span>
            {t('counts.nodes', {
              shown: nf.format(counts.nodes.shown),
              total: nf.format(counts.nodes.total),
            })}
          </span>
          <span aria-hidden="true"> · </span>
          <span>
            {t('counts.edges', {
              shown: nf.format(counts.edges.shown),
              total: nf.format(counts.edges.total),
            })}
          </span>
        </p>
        <button
          type="button"
          className="shell-icon-button shell-icon-button-sm"
          disabled={!canUndo}
          onClick={undo}
          aria-label={t('filter.undo')}
          title={`${t('filter.undo')}（${t('filter.shortcuts')}）`}
          aria-keyshortcuts="Control+Z Meta+Z"
        >
          <Icon name="undo" />
        </button>
        <button
          type="button"
          className="shell-icon-button shell-icon-button-sm"
          disabled={!canRedo}
          onClick={redo}
          aria-label={t('filter.redo')}
          title={`${t('filter.redo')}（${t('filter.shortcuts')}）`}
          aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y"
        >
          <Icon name="redo" />
        </button>
      </div>
      {/* 【なぜ】射影したときは、図と指標が使うグラフの大きさが件数と違う。その数を件数の下に添える。 */}
      {projected !== null && (
        <p className="panel-counts-note">
          {t('build.afterProjection', {
            nodes: nf.format(projected.order),
            edges: nf.format(projected.size),
          })}
        </p>
      )}
    </>
  );
}

/** チップ 1 つの中身。 */
interface ChipSpec {
  readonly key: string;
  readonly text: ReactNode;
  /** 読み上げの名前（文字だけ）。 */
  readonly plain: string;
  /** 押したときに開く場所。 */
  readonly open: () => void;
  /** ×で解除する。無ければ×を出さない。 */
  readonly remove?: () => void;
  /** 注意の印（射影の問題など）を付けるか。 */
  readonly warn?: boolean;
  /** 種類（フィルタか、規則・構築か）。 */
  readonly kind?: 'filter';
}

/**
 * 型の ID から、データの型の名前を引く。
 *
 * @param dataset - データセット
 * @param id - 型の ID
 * @returns 型の名前（無ければ ID）
 */
function typeLabel(dataset: Dataset, id: NodeTypeId): string {
  return dataset.nodeTypes.find((type) => type.id === id)?.label ?? id;
}

/**
 * 適用中の条件のチップ（方針 §3.2。FR-FL-08）。条件ごとに 1 つ出し、×で個別に解除できる。
 * 押すと左パネルの該当箇所を開く。4 つを超えたら「ほか n 件」にまとめ、押すと「絞り込み」を開く。
 * 2 つ以上あれば「すべて解除」を出す。
 *
 * - フィルタ: `FilterState.filters` をそのまま並べる（一覧と結果のずれを作らない。filter-audit #2、#3）。
 * - 規則（端の規則、孤立ノード）: 既定と違うときだけ。
 * - ネットワークの構築（射影、重み、自己ループ）: 既定と違うときだけ。射影の問題があれば注意の印を付ける。
 *
 * @returns チップの並び。データが無いときは null
 */
export function ConditionChips() {
  const t = useT();
  const locale = useUi((s) => s.locale);
  const dataset = useData((s) => s.dataset);
  const state = useFilter(selectFilterState);
  const remove = useFilter((s) => s.remove);
  const clearAll = useFilter((s) => s.clearAll);
  const setEdgeRule = useFilter((s) => s.setEdgeRule);
  const setShowIsolated = useFilter((s) => s.setShowIsolated);
  const calendar = useDisplay((s) => s.calendar);
  const options = useStore(graphViewStore, selectGraphOptions);
  const network = useNetwork();
  if (dataset === null) return null;
  const nf = getNumberFormat(locale);

  /**
   * チップの文。時間のフィルタは「時間（ノード）: 1495年（重なる）」の短い形（旧版の条件の行と同じ）。
   * ほかは一覧と同じ説明（`plainSummary`）。
   *
   * @param f - フィルタ
   * @returns チップの文
   */
  const chipText = (f: FilterDef): string => {
    if (f.kind !== 'time') return plainSummary(t, nf, dataset, f, calendar, network?.dataset);
    const d = describeTimeFilter(f, dataset, calendar);
    return t('conditions.time', {
      target: t(f.target === 'node' ? 'filter.target.node' : 'filter.target.edge'),
      range: `${timeBoundText(t, d)}${t('filter.time.matchWrap', {
        match: t(`filter.time.match.${d.match}`),
      })}`,
    });
  };
  const chips: ChipSpec[] = state.filters.map((f) => ({
    key: `filter:${String(f.id)}`,
    kind: 'filter',
    text: chipText(f),
    plain: chipText(f),
    open: () => {
      revealInPanel('filter', f.kind === 'time' ? TIME_SECTION_ID : APPLIED_LIST_ID);
    },
    remove: () => {
      remove(f.id);
    },
  }));
  // 【なぜ】既定と違うときだけ出す。既定のままの規則を並べると、効いている条件が埋もれる。
  if (state.edgeRule !== DEFAULT_FILTER_STATE.edgeRule) {
    const text = t('conditions.edgeRule', {
      value: t(
        state.edgeRule === 'both-ends' ? 'filter.edgeRule.bothEnds' : 'filter.edgeRule.eitherEnd',
      ),
    });
    chips.push({
      key: 'edgeRule',
      text,
      plain: text,
      open: () => {
        revealInPanel('filter', FILTER_RULES_ID);
      },
      remove: () => {
        setEdgeRule(DEFAULT_FILTER_STATE.edgeRule);
      },
    });
  }
  if (state.showIsolated !== DEFAULT_FILTER_STATE.showIsolated) {
    const text = t('filter.showIsolated');
    chips.push({
      key: 'isolated',
      text,
      plain: text,
      open: () => {
        revealInPanel('filter', FILTER_RULES_ID);
      },
      remove: () => {
        setShowIsolated(DEFAULT_FILTER_STATE.showIsolated);
      },
    });
  }
  // ネットワークの構築（実際に適用されている値だけ）。
  const openBuild = () => {
    revealInPanel('display', BUILD_SECTION_ID);
  };
  const status = network?.projection;
  if (status !== undefined) {
    switch (status.kind) {
      case 'none':
        break;
      case 'applied': {
        const plain = `${t('build.summary.projection')} ${typeLabel(dataset, status.options.target)} ← ${typeLabel(dataset, status.options.via)}`;
        chips.push({
          key: 'projection',
          text: (
            <>
              {t('build.summary.projection')} <bdi>{typeLabel(dataset, status.options.target)}</bdi>{' '}
              ← <bdi>{typeLabel(dataset, status.options.via)}</bdi>
            </>
          ),
          plain,
          open: openBuild,
          remove: () => {
            buildOptions.apply((current) => ({
              weight: current.weight,
              selfLoops: current.selfLoops,
            }));
          },
          warn: status.warnings.length > 0,
        });
        break;
      }
      case 'invalid': {
        const text = t('build.summary.projectionInvalid');
        chips.push({
          key: 'projection',
          text,
          plain: text,
          open: openBuild,
          remove: () => {
            buildOptions.apply((current) => ({
              weight: current.weight,
              selfLoops: current.selfLoops,
            }));
          },
          warn: true,
        });
        break;
      }
      default:
        assertNever(status);
    }
  }
  if (
    options.weight !== DEFAULT_GRAPH_OPTIONS.weight ||
    options.selfLoops !== DEFAULT_GRAPH_OPTIONS.selfLoops
  ) {
    const w = options.weight;
    const parts: string[] = [];
    if (w !== DEFAULT_GRAPH_OPTIONS.weight) {
      const name =
        typeof w === 'string'
          ? w === 'count'
            ? t('graph.count')
            : t('graph.weightValue')
          : (dataset.schema.find((a) => a.key === w.attr)?.label ?? w.attr);
      parts.push(`${t('build.summary.weight')} ${name}`);
    }
    if (options.selfLoops !== DEFAULT_GRAPH_OPTIONS.selfLoops)
      parts.push(t('build.summary.noLoops'));
    const text = parts.join(' · ');
    chips.push({
      key: 'aggregate',
      text,
      plain: text,
      open: openBuild,
      remove: () => {
        buildOptions.apply((current) => ({
          ...current,
          weight: DEFAULT_GRAPH_OPTIONS.weight,
          selfLoops: DEFAULT_GRAPH_OPTIONS.selfLoops,
        }));
      },
    });
  }

  if (chips.length === 0) return null;
  const shown = chips.length > MAX_CHIPS + 1 ? chips.slice(0, MAX_CHIPS) : chips;
  const rest = chips.length - shown.length;
  return (
    <section className="panel-chips" aria-labelledby="conditions-title">
      <h2 id="conditions-title" className="visually-hidden">
        {t('conditions.region')}
      </h2>
      {/* 【なぜ】ボタンの名前は見えている文字そのもの（WCAG 2.5.3）。押すと何が起きるかは説明として読む。 */}
      <span id="cond-chip-desc" className="visually-hidden">
        {t('conditions.chipOpen')}
      </span>
      <ul className="panel-chip-list">
        {shown.map((chip) => (
          <li
            key={chip.key}
            className="cond-chip"
            data-kind={chip.kind}
            data-warn={chip.warn === true ? 'true' : undefined}
          >
            <button
              type="button"
              className="cond-chip-body"
              title={chip.plain}
              aria-describedby="cond-chip-desc"
              onClick={chip.open}
            >
              {chip.warn === true && (
                <span className="cond-chip-warn" role="img" aria-label={t('conditions.warning')}>
                  <Icon name="warning" />
                </span>
              )}
              <span className="cond-chip-text">{chip.text}</span>
            </button>
            {chip.remove !== undefined && (
              <button
                type="button"
                className="cond-chip-x"
                aria-label={t('conditions.remove', { label: chip.plain })}
                title={t('conditions.remove', { label: chip.plain })}
                onClick={chip.remove}
              >
                <Icon name="close" />
              </button>
            )}
          </li>
        ))}
        {rest > 0 && (
          <li>
            <button
              type="button"
              className="cond-chip-more"
              onClick={() => {
                revealInPanel('filter', APPLIED_LIST_ID);
              }}
            >
              {t('conditions.more', { count: nf.format(rest) })}
            </button>
          </li>
        )}
        {chips.length >= 2 && state.filters.length > 0 && (
          <li>
            <button type="button" className="rl-link cond-chip-clear" onClick={clearAll}>
              {t('filter.clearAll')}
            </button>
          </li>
        )}
      </ul>
    </section>
  );
}
