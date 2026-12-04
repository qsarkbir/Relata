import { useId, useState } from 'react';
import {
  EGO_DEPTHS,
  EGO_DIRECTIONS,
  type EgoDepth,
  type EgoDirection,
  type FilterDef,
} from '../core/filter';
import type { NodeId } from '../core/model';
import { filterStore, selectFilterState } from '../state';
import { EGO_FILTER_ID } from './filter/filterIds';
import { InfoTip } from './ui/InfoTip';
import { useFilter, useT } from './hooks';
import { Field } from './ui/Field';

// 【TS】`Extract` で判別共用体から `ego` の要素の型だけを取り出す。
type EgoDef = Extract<FilterDef, { kind: 'ego' }>;

/**
 * 段数の値（select の文字列）を、型の上の段数に直す。
 *
 * @param v - select の値
 * @returns 段数。1〜3 でなければ undefined
 */
// 【TS】`find` の結果は `EgoDepth | undefined`。`Number(v)` を直接 `as EgoDepth` にせず、
//       一覧から探すことで、型アサーションを使わずに絞り込める。
function toDepth(v: string): EgoDepth | undefined {
  return EGO_DEPTHS.find((d) => String(d) === v);
}

function toDirection(v: string): EgoDirection | undefined {
  return EGO_DIRECTIONS.find((d) => d === v);
}

/**
 * 「詳細」タブの、選んだノードを中心にエゴネットワークを抜き出す操作（FR-GR-06、D-72）。
 *
 * 段数（1〜3）と、有向のエッジがあるときは向きを選び、ボタンで `ego` のフィルタを足す。
 * 押すと、既にあるエゴ（保存ファイルから来た別の ID のものも）を 1 つに置き換える（`setEgo`。PR #70 の C-03）。
 * 別のノードで押すと中心が移る。
 * 適用中の条件と同じ内容なら、履歴を積まないようボタンを押せなくする。
 *
 * @param props - 次の項目
 *  - center: 中心にするノードの ID
 *  - directed: 今のグラフ（構築・射影の後）で向きが意味を持つか。false なら向きの欄を出さない
 * @returns 操作の節
 */
export function EgoControl({
  center,
  directed,
}: {
  readonly center: NodeId;
  readonly directed: boolean;
}) {
  const t = useT();
  // 【なぜ】グラフと地図の詳細の両方に同時に描かれる（隠れたビューも残る）ので、見出しの ID を固定しない（PR #70 の C-05）。
  const titleId = useId();
  const current = useFilter((s) => selectFilterState(s).filters.find(isEgo));
  // 【なぜ】エゴが 2 つ以上あれば、押すと 1 つにまとまって表示が変わるので、同じ条件でも押せるようにする。
  const single = useFilter((s) => selectFilterState(s).filters.filter(isEgo).length <= 1);
  // 【なぜ】適用中のエゴがあれば、その段数と向きを初めの値にする（中心を移すとき、同じ段数で続けて見られる）。
  const [depth, setDepth] = useState<EgoDepth>(current?.depth ?? 1);
  const [direction, setDirection] = useState<EgoDirection>(current?.direction ?? 'both');
  // 【なぜ】適用中のエゴが変わったら（元に戻す・やり直す、プロジェクトを開く、など）、欄をその値にそろえる。
  //   useState の初期値は最初の表示でしか使われないので、そのままだと欄と実際の条件が食い違う（PR #70 の M-01）。
  //   効果（useEffect）ではなく描画の中で前の値と比べて直す。効果だと、食い違った欄が一度描かれてしまうため
  //   （React の「props が変わったときに state を調整する」書き方）。エゴが解除されたときは、欄の値を残す。
  const [seen, setSeen] = useState(current);
  if (seen !== current) {
    setSeen(current);
    if (current !== undefined) {
      setDepth(current.depth);
      setDirection(current.direction);
    }
  }
  // 【なぜ】向きの欄を出さないときは両方の向きにする。無向のグラフに `out` が残ると、効かない条件がチップに出るため。
  const dir: EgoDirection = directed ? direction : 'both';
  const applied =
    single && current?.center === center && current.depth === depth && current.direction === dir;
  return (
    <section className="detail-ego" aria-labelledby={titleId}>
      <div className="detail-ego-head">
        <h4 id={titleId}>{t('ego.title')}</h4>
        <InfoTip topic={t('ego.title')}>
          <p>{t('ego.info')}</p>
        </InfoTip>
      </div>
      <div className="detail-ego-fields">
        <Field label={t('ego.depth')}>
          <select
            value={String(depth)}
            onChange={(e) => {
              const v = toDepth(e.currentTarget.value);
              if (v !== undefined) setDepth(v);
            }}
          >
            {EGO_DEPTHS.map((d) => (
              <option key={d} value={String(d)}>
                {t('ego.depthOption', { depth: d })}
              </option>
            ))}
          </select>
        </Field>
        {directed && (
          <Field label={t('ego.direction')}>
            <select
              value={direction}
              onChange={(e) => {
                const v = toDirection(e.currentTarget.value);
                if (v !== undefined) setDirection(v);
              }}
            >
              {EGO_DIRECTIONS.map((d) => (
                <option key={d} value={d}>
                  {t(`filter.ego.direction.${d}`)}
                </option>
              ))}
            </select>
          </Field>
        )}
      </div>
      <button
        type="button"
        disabled={applied}
        onClick={() => {
          filterStore.getState().setEgo({
            id: EGO_FILTER_ID,
            kind: 'ego',
            center,
            depth,
            direction: dir,
          });
        }}
      >
        {t(applied ? 'ego.applied' : 'ego.apply')}
      </button>
    </section>
  );
}

// エゴのフィルタか。【なぜ】ID を問わない。保存ファイルから来た別の ID のエゴも、欄に映して置き換える（PR #70 の C-03）。
function isEgo(f: FilterDef): f is EgoDef {
  return f.kind === 'ego';
}
