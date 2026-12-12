import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { matchIncludes, LOOSE_MATCH } from '../../core/text';
import type { NodeId } from '../../core/model';
import { toNodeId } from '../../core/model';
import { filterStore, selectionStore, uiStore } from '../../state';
import { textFilterId } from '../filter/filterIds';
import { useData, useSelection, useT, useUi } from '../hooks';
import { getNumberFormat } from '../intl';
import { useNetwork } from '../useNetwork';
import { Icon } from '../ui/icons';
import { AppMenu } from './AppMenu';
import { shellStore, useShell } from './shellStore';
import { isImeComposing } from '../ui/ime';

/** 候補に出すノードの最大件数（方針 §5）。多いと一覧が図を覆い、探すのも難しくなる。 */
export const MAX_SEARCH_RESULTS = 8;

/** 検索欄の input の ID（`/` の近道でフォーカスを移す先）。 */
export const SEARCH_INPUT_ID = 'shell-search-input';

/**
 * 左上の、メニューと検索欄を一体にした箱（方針 §2、§5。FR-UI-08）。グラフ・地図・データで共通。
 *
 * - 入力ごとに、今のグラフ（絞り込み・射影の後）のノードを名前と ID で照合し（FR-FL-12 のゆるい照合）、
 *   最大 8 件を候補に出す。候補の末尾に「『…』で絞り込む」を置く。
 * - 候補を選ぶと、そのノードを選び、見えているビューの中央へ移し、「詳細」を開く。
 * - 「絞り込む」を選ぶと、左の絞り込みの「ノードの検索語」と同じフィルタ（ゆるい照合）を加える。
 * - 選択中で入力が空のときは、選んだものの名前と ×（選択の解除）を出す（Google マップと同じ形）。
 * - キー: ↑↓ で候補、Enter で決定、Esc で候補を閉じる → もう一度 Esc で検索語を消す。
 *
 * 【なぜ】コンボボックスの作法（フォーカスは常に入力欄、選択中の行は `aria-activedescendant`）。
 *
 * @returns 検索の箱
 */
export function SearchBox() {
  const t = useT();
  const locale = useUi((s) => s.locale);
  const dataset = useData((s) => s.dataset);
  const network = useNetwork();
  const query = useShell((s) => s.query);
  const selectedNodes = useSelection((s) => s.nodes);
  const selectedEdges = useSelection((s) => s.edges);
  const listId = useId();
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(true);
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  const nf = getNumberFormat(locale);
  const graph = network?.graph ?? null;

  // 照合キーは core/text が作る（表記の揺れを吸収。元の表記は書き換えない）。
  const hits = useMemo(() => {
    if (graph === null || query.trim() === '') return [];
    return graph
      .nodes()
      .filter(
        (id) =>
          matchIncludes(graph.getNodeAttribute(id, 'label'), query, LOOSE_MATCH) ||
          matchIncludes(id, query, LOOSE_MATCH),
      );
  }, [graph, query]);
  const shown = hits.slice(0, MAX_SEARCH_RESULTS);
  const canFilter = dataset !== null && query.trim() !== '';
  // 候補の行: ノード（最大 8 件）と、末尾の「絞り込む」。
  const optionCount = shown.length + (canFilter ? 1 : 0);
  const expanded = query !== '' && open && optionCount > 0;
  const activeIndex = Math.min(active, Math.max(0, optionCount - 1));
  const optionId = (index: number) => `${listId}-${String(index)}`;

  useEffect(() => {
    if (!expanded) return;
    // 【なぜ】一覧の外を押したら閉じる。入力欄の中を押したときは閉じない。
    const onDown = (event: PointerEvent) => {
      if (event.target instanceof Node && root.current?.contains(event.target) !== true)
        setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('pointerdown', onDown);
    };
  }, [expanded]);

  const setQuery = (q: string) => {
    shellStore.getState().setQuery(q);
  };

  /**
   * 候補のノードを選ぶ: 選択し、見えているビューの中央へ移し、「詳細」を開く。
   *
   * @param id - ノードの ID
   */
  const pickNode = (id: NodeId) => {
    selectionStore.getState().select({ nodes: [id] });
    uiStore.getState().showPanelTab('detail', true);
    shellStore.getState().send({ kind: 'focus', id });
    setQuery('');
    setOpen(true);
  };
  /** 検索語を、ノードの検索語のフィルタ（ゆるい照合）として加える。 */
  const applyFilter = () => {
    const q = query.trim();
    if (q === '') return;
    filterStore
      .getState()
      .add({ id: textFilterId('node'), kind: 'text', target: 'node', query: q, matching: 'loose' });
    setQuery('');
    setOpen(true);
  };
  const choose = (index: number) => {
    const id = shown[index];
    if (id !== undefined) pickNode(toNodeId(id));
    else if (canFilter) applyFilter();
  };

  // 選択中で入力が空なら、選んだものの名前を出す。
  const firstNode = selectedNodes.values().next().value;
  const selectionText =
    selectedNodes.size === 1 && firstNode !== undefined
      ? graph?.hasNode(firstNode) === true
        ? graph.getNodeAttribute(firstNode, 'label')
        : (dataset?.nodes.find((n) => n.id === firstNode)?.label ?? firstNode)
      : selectedNodes.size > 1
        ? t('graph.selection.count', { count: nf.format(selectedNodes.size) })
        : selectedEdges.size > 0
          ? t('evidence.edgeCount', { count: nf.format(selectedEdges.size) })
          : null;
  const showSelection = selectionText !== null && query === '' && !focused;
  const status =
    query === ''
      ? ''
      : hits.length === 0
        ? t('graph.search.noResults')
        : t('graph.search.count', { count: nf.format(hits.length) });

  return (
    <div className="shell-search shell-float" ref={root}>
      <AppMenu />
      <div className="shell-search-field">
        <label htmlFor={SEARCH_INPUT_ID} className="visually-hidden">
          {t('graph.search')}
        </label>
        <input
          ref={input}
          id={SEARCH_INPUT_ID}
          type="search"
          dir="auto"
          role="combobox"
          autoComplete="off"
          placeholder={showSelection ? '' : t('search.placeholder')}
          disabled={dataset === null}
          aria-expanded={expanded}
          // 【なぜ】一覧を描いていないとき（閉じている）は、存在しない ID を指さない。
          aria-controls={expanded ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={expanded ? optionId(activeIndex) : undefined}
          aria-keyshortcuts="/"
          aria-describedby={showSelection ? `${listId}-selection` : undefined}
          value={query}
          onFocus={() => {
            setFocused(true);
            setOpen(true);
          }}
          onBlur={() => {
            setFocused(false);
          }}
          onChange={(e) => {
            setOpen(true);
            setActive(0);
            setQuery(e.currentTarget.value);
          }}
          onKeyDown={(e) => {
            // 【なぜ】IME の変換中の Enter・上下・Esc は変換の操作。検索や絞り込みに使わない（レビュー M-09）。
            if (isImeComposing(e)) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              if (optionCount === 0) return;
              e.preventDefault();
              setOpen(true);
              const step = e.key === 'ArrowDown' ? 1 : -1;
              setActive((activeIndex + step + optionCount) % optionCount);
            } else if (e.key === 'Enter') {
              if (expanded) {
                e.preventDefault();
                choose(activeIndex);
              }
            } else if (e.key === 'Escape') {
              if (query !== '') {
                e.stopPropagation();
                if (expanded) setOpen(false);
                else setQuery('');
              } else if (selectionText !== null) {
                // 【なぜ】候補も語も無いときの Esc は、選択の解除（方針 §5）。
                e.stopPropagation();
                selectionStore.getState().clear();
              }
            }
          }}
        />
        {showSelection && (
          <span className="shell-search-selection" id={`${listId}-selection`} aria-hidden="true">
            <bdi dir="auto">{selectionText}</bdi>
          </span>
        )}
      </div>
      {query !== '' ? (
        <button
          type="button"
          className="shell-icon-button shell-icon-button-sm"
          aria-label={t('search.clear')}
          title={t('search.clear')}
          onClick={() => {
            setQuery('');
            input.current?.focus();
          }}
        >
          <Icon name="close" />
        </button>
      ) : selectionText !== null ? (
        <button
          type="button"
          className="shell-icon-button shell-icon-button-sm"
          aria-label={t('graph.selection.clear')}
          title={t('graph.selection.clear')}
          onClick={() => {
            selectionStore.getState().clear();
          }}
        >
          <Icon name="close" />
        </button>
      ) : (
        <span className="shell-search-icon" aria-hidden="true">
          <kbd className="shell-kbd">/</kbd>
          <Icon name="search" />
        </span>
      )}
      <div className="visually-hidden" role="status">
        {status}
      </div>
      {expanded && (
        <ul className="shell-search-results graph-search-results" id={listId} role="listbox">
          {shown.map((id, index) => (
            <li
              key={id}
              id={optionId(index)}
              role="option"
              aria-selected={index === activeIndex}
              onMouseDown={(e) => {
                // 【なぜ】押してもフォーカスが入力欄から離れないようにする。
                e.preventDefault();
              }}
              onClick={() => {
                choose(index);
              }}
            >
              <Icon name="nodes" />
              <bdi>{graph?.getNodeAttribute(id, 'label') ?? id}</bdi>{' '}
              <bdi className="graph-search-id">{id}</bdi>
            </li>
          ))}
          {hits.length > shown.length && (
            <li role="presentation" className="shell-search-more">
              {t('graph.search.more', { count: hits.length - shown.length })}
            </li>
          )}
          {canFilter && (
            <li
              id={optionId(shown.length)}
              role="option"
              aria-selected={activeIndex === shown.length}
              className="shell-search-filter"
              onMouseDown={(e) => {
                e.preventDefault();
              }}
              onClick={() => {
                applyFilter();
              }}
            >
              <Icon name="filter" />
              <span>{t('search.applyFilter', { query: query.trim() })}</span>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
