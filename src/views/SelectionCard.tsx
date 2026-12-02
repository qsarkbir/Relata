import type { ReactNode, Ref } from 'react';
import type { RelataGraph } from '../core/graph';
import type { NodeId } from '../core/model';
import { toNodeId } from '../core/model';
import { useT } from './hooks';

/** {@link SelectionCard} の props。表示内容と Escape 後のフォーカスはビューが決める。 */
interface Props {
  readonly heading: string;
  readonly headingRef?: Ref<HTMLHeadingElement>;
  /** 見出しの下の一行（型、ID など）。 */
  readonly meta?: ReactNode;
  /** 見出しの前に置く印（ノードの色の見本など）。 */
  readonly marker?: ReactNode;
  readonly onEscape: () => void;
  readonly children: ReactNode;
}

/**
 * グラフと地図で共通の「詳細」の枠（左パネルの「詳細」のタブ。方針 §6、D-63）。
 *
 * 見出しは名前（`dir="auto"`、`bdi`。アラビア文字と転写を併記するデータは両方を出せる）。
 * Esc で選択を解除する。
 *
 * @param props - 見出し、補足の行、解除と、表示する内容
 * @returns 詳細の節
 */
export function SelectionCard({ heading, headingRef, meta, marker, onEscape, children }: Props) {
  const t = useT();
  return (
    <section
      className="detail-card"
      aria-label={t('graph.details')}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onEscape();
        }
      }}
    >
      <div className="detail-head">
        {marker}
        <div className="detail-head-text">
          <h3 ref={headingRef} tabIndex={-1} title={heading} dir="auto">
            <bdi>{heading}</bdi>
          </h3>
          {meta !== undefined && <p className="detail-meta">{meta}</p>}
        </div>
      </div>
      <div className="detail-body">{children}</div>
    </section>
  );
}

/**
 * グラフと地図で共通の、選んだノードに入る関係と出る関係の一覧（方針 §6）。名前を押すとそのノードを選ぶ。
 *
 * @param props - 現在のグラフ、そのグラフに含まれるノード、押したときの処理
 * @returns 入る関係と出る関係
 */
export function NodeNeighbors({
  graph,
  id,
  onPick,
}: {
  readonly graph: RelataGraph;
  readonly id: NodeId;
  readonly onPick?: (id: NodeId) => void;
}) {
  const t = useT();
  const item = (neighbor: string) => {
    const label = graph.getNodeAttribute(neighbor, 'label');
    return (
      <li key={neighbor}>
        {onPick === undefined ? (
          <bdi>{label}</bdi>
        ) : (
          <button
            type="button"
            className="detail-neighbor"
            title={t('graph.neighbor.pick', { label })}
            onClick={() => {
              onPick(toNodeId(neighbor));
            }}
          >
            <bdi>{label}</bdi>
          </button>
        )}
      </li>
    );
  };
  const ins = graph.inNeighbors(id);
  const outs = graph.outNeighbors(id);
  return (
    <div className="detail-neighbors">
      <h4>
        {t('graph.in')} <span className="detail-count">{ins.length}</span>
      </h4>
      <ul>{ins.map(item)}</ul>
      <h4>
        {t('graph.out')} <span className="detail-count">{outs.length}</span>
      </h4>
      <ul>{outs.map(item)}</ul>
    </div>
  );
}
