import { useState } from 'react';
import type { NodeId } from '../core/model';
import { assertNever } from '../core/util/assertNever';
import type { GroupingStatus } from '../state';
import { useData, useT, useUi } from './hooks';
import { getNumberFormat } from './intl';
import { tRich } from './richText';

/** 除いたノード・食い違う地点の名前を、畳まずに先に見せる件数。 */
const PREVIEW = 20;

/** {@link GroupingSummary} の props。 */
interface GroupingSummaryProps {
  /** まとめの状態（`getNetwork` の結果）。 */
  readonly status: GroupingStatus;
}

/**
 * 地点でまとめた結果の要約と、使えない理由を文で示す（FR-EX-09、D-73。色だけで伝えない。NFR-07）。
 *
 * - まとめた地点の数と、元のノードの数。
 * - 地点の無いノードは除き、件数と名前を示す（黙って落とさない。FR-MP-05 と同じ考え方）。
 * - 属性でまとめて座標が食い違った地点は、最も多い座標を使ったことと、その地点の名前を示す。
 * - 同じ地点の中の関係はエッジにせず、件数を示す（PR #78 の決定、案 A）。
 * - 「孤立ノードを表示しない」で隠した地点（他の地点との関係が無い地点）の数と、その元のノードの数を示す。
 *
 * 地点の名前・ノードの名前・属性名は利用者の値なので、`<bdi>` で隔離する（NFR-09）。
 *
 * @param props - まとめの状態
 * @returns 要約。まとめていなければ null
 */
export function GroupingSummary({ status }: GroupingSummaryProps) {
  const t = useT();
  const dataset = useData((s) => s.dataset);
  const nf = getNumberFormat(useUi((s) => s.locale));
  if (dataset === null) return null;
  switch (status.kind) {
    case 'none':
      return null;
    case 'invalid': {
      const options = status.options;
      return (
        <ul className="build-issues" role="status">
          <li>
            {status.issue === 'unknownAttr' && options.kind === 'attr'
              ? tRich(t, 'build.group.issue.unknownAttr', {}, { attr: options.attr })
              : t('build.group.issue.noPlaces')}
          </li>
        </ul>
      );
    }
    case 'applied': {
      const { groups, excluded } = status.result;
      const members = [...groups.values()].reduce((sum, g) => sum + g.members.length, 0);
      const multiple = excluded.filter((x) => x.reason === 'multiple').length;
      const conflicts = [...groups.values()].filter((g) => g.conflictingPoints > 0);
      const nodeLabel = new Map(dataset.nodes.map((n) => [n.id, n.label]));
      const labelOf = (id: NodeId) => nodeLabel.get(id) ?? id;
      const hidden = status.result.hiddenIsolated;
      const hiddenMembers = hidden.reduce((sum, g) => sum + g.members.length, 0);
      // 【なぜ】隠した地点の中の関係も数える（線にしない関係の総数を示すため）。
      const internal = [...groups.values(), ...hidden].reduce(
        (sum, g) => sum + g.internal.count,
        0,
      );
      return (
        <div className="build-group-summary" role="status" data-testid="grouping-summary">
          <p>
            {t('build.group.applied', {
              places: nf.format(groups.size),
              members: nf.format(members),
            })}
          </p>
          {internal > 0 && <p>{t('build.group.internal', { count: nf.format(internal) })}</p>}
          {hidden.length > 0 && (
            <p>
              {t('build.group.hiddenIsolated', {
                places: nf.format(hidden.length),
                members: nf.format(hiddenMembers),
              })}
            </p>
          )}
          {excluded.length > 0 && (
            <>
              <p>
                {t('build.group.excluded', { count: nf.format(excluded.length) })}
                {multiple > 0 && (
                  <> {t('build.group.excludedMultiple', { count: nf.format(multiple) })}</>
                )}
              </p>
              <details>
                <summary>{t('build.group.excludedList')}</summary>
                <ul className="build-group-list">
                  {excluded.slice(0, PREVIEW).map((x) => (
                    <li key={x.id}>
                      <bdi>{labelOf(x.id)}</bdi>
                    </li>
                  ))}
                  {excluded.length > PREVIEW && (
                    <li>
                      {t('build.group.more', { count: nf.format(excluded.length - PREVIEW) })}
                    </li>
                  )}
                </ul>
              </details>
            </>
          )}
          {conflicts.length > 0 && (
            <>
              <p>{t('build.group.conflicts', { count: nf.format(conflicts.length) })}</p>
              <ul className="build-group-list">
                {conflicts.slice(0, PREVIEW).map((g) => (
                  <li key={g.id}>
                    {tRich(
                      t,
                      'build.group.conflictItem',
                      { count: nf.format(g.conflictingPoints) },
                      { label: g.label },
                    )}
                  </li>
                ))}
                {conflicts.length > PREVIEW && (
                  <li>{t('build.group.more', { count: nf.format(conflicts.length - PREVIEW) })}</li>
                )}
              </ul>
            </>
          )}
        </div>
      );
    }
    default:
      return assertNever(status);
  }
}

/** 地点の元のノードを、畳まずに先に見せる件数。 */
const MEMBERS_PREVIEW = 10;

/** {@link PlaceMembers} の props。 */
interface PlaceMembersProps {
  /** まとめの状態（`getNetwork` の結果）。 */
  readonly status: GroupingStatus;
  /** 選択中のノード（地点）の ID。 */
  readonly nodeId: NodeId;
}

/**
 * 地点を選んだとき、まとめた元のノードの一覧と数を示す（FR-EX-09、D-73）。
 *
 * 【なぜ】まとめた地点は元のデータに無いので、どの人物・地名から来たかをたどれるようにする
 *   （射影の根拠の一覧と同じ考え方。FR-GR-04）。同名異人を見分けられるよう、名前の後に ID を添える。
 *
 * @param props - まとめの状態と、選択中の地点
 * @returns 一覧。地点でなければ null
 */
export function PlaceMembers({ status, nodeId }: PlaceMembersProps) {
  const t = useT();
  const dataset = useData((s) => s.dataset);
  const nf = getNumberFormat(useUi((s) => s.locale));
  // 【なぜ】「ほか n 件を表示」は地点ごとの状態。別の地点を選び直したら畳んだ状態に戻すため、
  //   開いた地点の ID を持つ（真偽値だと、前の地点で開いたまま次の地点の全件が出る。PR #78 のレビュー）。
  const [expandedFor, setExpandedFor] = useState<NodeId | null>(null);
  const expanded = expandedFor === nodeId;
  if (dataset === null || status.kind !== 'applied') return null;
  const group = status.result.groups.get(nodeId);
  if (group === undefined) return null;
  const byId = new Map(dataset.nodes.map((n) => [n.id, n]));
  const shown = expanded ? group.members : group.members.slice(0, MEMBERS_PREVIEW);
  const internal = group.internal;
  return (
    <section
      className="evidence"
      aria-label={t('evidence.members', { count: nf.format(group.members.length) })}
    >
      <h4>{t('evidence.members', { count: nf.format(group.members.length) })}</h4>
      <ul className="evidence-members" data-testid="place-members">
        {shown.map((id) => {
          const node = byId.get(id);
          const type = dataset.nodeTypes.find((nt) => nt.id === node?.type)?.label;
          return (
            <li key={id}>
              <bdi>{node?.label ?? id}</bdi>{' '}
              <span className="detail-id">
                (<bdi>{id}</bdi>
                {type !== undefined && (
                  <>
                    {' · '}
                    <bdi>{type}</bdi>
                  </>
                )}
                )
              </span>
            </li>
          );
        })}
      </ul>
      {group.members.length > MEMBERS_PREVIEW && !expanded && (
        <button
          type="button"
          onClick={() => {
            setExpandedFor(nodeId);
          }}
        >
          {t('evidence.membersMore', {
            count: nf.format(group.members.length - MEMBERS_PREVIEW),
          })}
        </button>
      )}
      {/* 【なぜ】同じ地点の中の関係は線にしない代わりに、件数・重み・根拠の元のエッジ ID をここに示す
          （PR #78 の決定、案 A）。根拠を黙って落とさない。 */}
      <p data-testid="place-internal">
        {internal.count === 0
          ? t('evidence.internalNone')
          : t('evidence.internal', {
              count: nf.format(internal.count),
              weight: nf.format(internal.weight),
            })}
      </p>
      {internal.edgeIds.length > 0 && (
        <details>
          <summary>
            {t('evidence.internalEdges', { count: nf.format(internal.edgeIds.length) })}
          </summary>
          <ul className="evidence-members">
            {internal.edgeIds.slice(0, MEMBERS_PREVIEW * 2).map((id) => (
              <li key={id}>
                <bdi>{id}</bdi>
              </li>
            ))}
            {internal.edgeIds.length > MEMBERS_PREVIEW * 2 && (
              <li>
                {t('build.group.more', {
                  count: nf.format(internal.edgeIds.length - MEMBERS_PREVIEW * 2),
                })}
              </li>
            )}
          </ul>
        </details>
      )}
    </section>
  );
}
