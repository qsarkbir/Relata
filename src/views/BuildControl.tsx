import { useId } from 'react';
import { useStore } from 'zustand';
import { PROJECTION_METHODS } from '../core/graph';
import type { GraphOptions, ProjectionMethod } from '../core/graph';
import type { Dataset, NodeTypeId } from '../core/model';
import { buildOptions, graphViewStore, selectGraphOptions } from '../state';
import type { MessageKey } from '../i18n';
import { useData, useT, useUi } from './hooks';
import { useNetwork } from './useNetwork';
import { useCurrentMetrics } from './metrics/useCurrentMetrics';
import { Field } from './ui/Field';
import { IconButton } from './ui/icons';
import { InfoTip } from './ui/InfoTip';
import { ProjectionIssues } from './ProjectionNotice';
import { GroupingSummary } from './GroupingNotice';

// 【TS】`Record<ProjectionMethod, MessageKey>` は、方式の全部をキーに持つ表。方式を足して書き忘れると型エラーになる。
const METHOD_NAMES: Record<ProjectionMethod, MessageKey> = {
  shared: 'build.projection.method.shared',
  newman: 'build.projection.method.newman',
  jaccard: 'build.projection.method.jaccard',
};
const METHOD_HELP: Record<ProjectionMethod, MessageKey> = {
  shared: 'build.projection.help.shared',
  newman: 'build.projection.help.newman',
  jaccard: 'build.projection.help.jaccard',
};

/**
 * 「表示」のタブの「構築」の節の中身（FR-GR-01〜05。方針 §3.2、§3.8）。
 *
 * 設定の変更は即時に反映され（指標と配置を計算し直す）、`buildOptions` を通して元に戻せる。
 * 構築の履歴は絞り込みの履歴と別（D-39 補足）なので、この節の中の Ctrl/⌘+Z・Y は構築の取り消しにする。
 *
 * @returns 構築の設定。データが無いときは null
 */
export function BuildSettings() {
  const dataset = useData((s) => s.dataset);
  const options = useStore(graphViewStore, selectGraphOptions);
  const titleId = useId();
  if (dataset === null) return null;
  return (
    <div
      className="build-settings"
      role="group"
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        // 【なぜ】節の中の Ctrl+Z は構築の取り消し（絞り込みの履歴と混ぜない。D-39 補足）。
        if ((event.ctrlKey || event.metaKey) && !event.altKey) {
          const key = event.key.toLowerCase();
          if (key === 'z' || (key === 'y' && event.ctrlKey && !event.shiftKey)) {
            event.preventDefault();
            event.stopPropagation();
            if (key === 'y' || event.shiftKey) buildOptions.redo();
            else buildOptions.undo();
          }
        }
      }}
    >
      <BuildPanelBody dataset={dataset} options={options} titleId={titleId} />
    </div>
  );
}

/** {@link BuildPanelBody} の props。 */
interface BodyProps {
  readonly dataset: Dataset;
  readonly options: GraphOptions;
  readonly titleId: string;
}

/**
 * パネルの中身。重みの集約、自己ループ、射影の設定。
 *
 * @param props - データ、今の設定、見出しの ID
 * @returns 中身
 */
function BuildPanelBody({ dataset, options, titleId }: BodyProps) {
  const t = useT();
  const network = useNetwork();
  const metrics = useCurrentMetrics();
  const past = useStore(buildOptions.history, (s) => s.past.length);
  const future = useStore(buildOptions.history, (s) => s.future.length);
  const types = dataset.nodeTypes;
  const projection = options.projection;
  const canProject = types.length >= 2;
  const projecting = projection !== undefined;
  // 【なぜ】進行は、指標の計算と、配置の計算（uiStore の進行表示に載る）の両方を見る。
  const layoutBusy = useUi((s) => s.tasks.some((task) => task.label.key === 'graph.layoutTask'));
  const busy = metrics.phase === 'waiting' || metrics.phase === 'running' || layoutBusy;
  // 【なぜ】射影が実際に効いているとき（applied）だけ、重みと自己ループを無効にする。射影の設定があっても
  // 無効（型が無いなど）なら、これらの設定は使われているので触れるようにする。
  const projectionApplied = network?.projection.kind === 'applied';

  // 【TS】`GraphOptions['projection']` は「射影の設定」の型（任意項目なので undefined を含む）。`NonNullable` で
  //       undefined を除き、`Partial` で「変えたい項目だけ」を渡せるようにする。
  const setProjection = (next: Partial<NonNullable<GraphOptions['projection']>> | null) => {
    buildOptions.apply((current) => {
      // 【なぜ】射影の設定だけを変える。地点でまとめる設定（groupBy）は残す。
      const base: GraphOptions = {
        weight: current.weight,
        selfLoops: current.selfLoops,
        ...(current.groupBy === undefined ? {} : { groupBy: current.groupBy }),
      };
      if (next === null) return base;
      const first = types[0];
      const second = types[1];
      const from =
        current.projection ??
        (first && second
          ? { target: first.id, via: second.id, method: 'shared' as const } // `as const` で、method を string ではなくリテラル型 'shared' に保つ
          : undefined);
      if (from === undefined) return current;
      const merged = { ...from, ...next };
      // 【なぜ】射影先と仲介を同じ型にできない。片方を変えて重なったら、もう片方を元の値と入れ替える。
      if (merged.target === merged.via) {
        if (next.target !== undefined) merged.via = from.target;
        else merged.target = from.via;
      }
      return { ...base, projection: merged };
    });
  };
  const typeOptions = (current: NodeTypeId) => (
    <>
      {types.map((type) => (
        <option key={type.id} value={type.id} dir="auto">
          {type.label}
        </option>
      ))}
      {!types.some((type) => type.id === current) && (
        <option value={current} dir="auto">
          {t('build.projection.unknownType', { id: current })}
        </option>
      )}
    </>
  );
  const toNodeType = (value: string): NodeTypeId | undefined =>
    types.find((type) => type.id === value)?.id;

  // 地点でまとめる（FR-EX-09、D-73）。選択欄の値は '' ＝まとめない、'geo' ＝座標、'attr:キー' ＝属性。
  const groupBy = options.groupBy;
  const grouped = network?.grouping.kind === 'applied';
  const groupValue =
    groupBy === undefined ? '' : groupBy.kind === 'geo' ? 'geo' : 'attr:' + groupBy.attr;
  // 【なぜ】日付の属性は地点にならないので選択肢に出さない。同じキーの定義が型ごとにあれば 1 つにする。
  const placeAttrs = dataset.schema.filter(
    (a, i, all) =>
      a.appliesTo === 'node' &&
      a.valueType !== 'date' &&
      all.findIndex((b) => b.appliesTo === 'node' && b.key === a.key) === i,
  );
  const setGroupBy = (value: string) => {
    buildOptions.apply((current) => {
      // 【なぜ】groupBy だけを除いた設定を作り直す（他の項目はそのまま。射影も残す）。
      const rest: GraphOptions = {
        weight: current.weight,
        selfLoops: current.selfLoops,
        ...(current.projection === undefined ? {} : { projection: current.projection }),
      };
      if (value === '') return rest;
      if (value === 'geo') return { ...rest, groupBy: { kind: 'geo' } };
      return { ...rest, groupBy: { kind: 'attr', attr: value.slice(5) } };
    });
  };

  return (
    <>
      <div className="build-panel-head">
        <h4 id={titleId} className="visually-hidden">
          {t('build.title')}
        </h4>
        <IconButton
          icon="undo"
          label={t('build.undo')}
          disabled={past === 0}
          onClick={() => {
            buildOptions.undo();
          }}
        />
        <IconButton
          icon="redo"
          label={t('build.redo')}
          disabled={future === 0}
          onClick={() => {
            buildOptions.redo();
          }}
        />
      </div>
      <div role="status" className="build-progress">
        {busy && (
          <>
            <progress aria-label={t('build.progress.running')} />
            <span>{t('build.progress.running')}</span>
          </>
        )}
      </div>

      <fieldset className="build-group">
        <legend>{t('build.section.aggregate')}</legend>
        <Field label={t('graph.weight')}>
          <select
            aria-label={t('graph.weight')}
            disabled={projectionApplied}
            value={
              typeof options.weight === 'string' ? options.weight : 'attr:' + options.weight.attr
            }
            onChange={(e) => {
              const value = e.currentTarget.value;
              buildOptions.apply((current) => ({
                ...current,
                weight: value === 'count' || value === 'weight' ? value : { attr: value.slice(5) },
              }));
            }}
          >
            <option value="weight">{t('graph.weightValue')}</option>
            <option value="count">{t('graph.count')}</option>
            {dataset.schema
              .filter((a) => a.appliesTo === 'edge' && a.valueType === 'number')
              .map((a) => (
                <option key={a.key} value={'attr:' + a.key} dir="auto">
                  {a.label}
                </option>
              ))}
          </select>
        </Field>
        <Field label={t('graph.selfLoops')} inline>
          <input
            type="checkbox"
            // 【なぜ】射影しても、地点でまとめるときは同じ地点の中の関係（自己ループ）にこの設定が効く。
            disabled={projectionApplied && !grouped}
            checked={options.selfLoops}
            onChange={(e) => {
              const checked = e.currentTarget.checked;
              buildOptions.apply((current) => ({ ...current, selfLoops: checked }));
            }}
          />
        </Field>
        {projectionApplied && <p className="rl-section-note">{t('build.aggregateIgnored')}</p>}
      </fieldset>

      <fieldset className="build-group">
        <legend>
          {t('build.section.projection')}
          {/* 【なぜ】射影と各方式の説明は、常に出さず ⓘ のダイアログにまとめる（D-63 補足、2026-12 の確認）。 */}
          <InfoTip topic={t('build.section.projection')}>
            <p>{t('build.projection.info.needs')}</p>
            <p>{t('build.projection.hint')}</p>
            <dl>
              {PROJECTION_METHODS.map((method) => (
                <div key={method}>
                  <dt>{t(METHOD_NAMES[method])}</dt>
                  <dd>{t(METHOD_HELP[method])}</dd>
                </div>
              ))}
            </dl>
          </InfoTip>
        </legend>
        <Field label={t('build.projection.enable')} inline>
          <input
            type="checkbox"
            // 型が足りなくても、すでに射影の設定があるときは外せるようにする（抜け出せなくならないように）。
            disabled={!canProject && !projecting}
            checked={projecting}
            onChange={(e) => {
              setProjection(e.currentTarget.checked ? {} : null);
            }}
          />
        </Field>
        {!canProject && (
          <p className="rl-section-note">
            {t('build.projection.unavailableShort', { count: String(types.length) })}
          </p>
        )}
        {projection !== undefined && (
          <>
            <Field label={t('build.projection.target')}>
              <select
                aria-label={t('build.projection.target')}
                value={projection.target}
                onChange={(e) => {
                  const id = toNodeType(e.currentTarget.value);
                  if (id !== undefined) setProjection({ target: id });
                }}
              >
                {typeOptions(projection.target)}
              </select>
            </Field>
            <Field label={t('build.projection.via')}>
              <select
                aria-label={t('build.projection.via')}
                value={projection.via}
                onChange={(e) => {
                  const id = toNodeType(e.currentTarget.value);
                  if (id !== undefined) setProjection({ via: id });
                }}
              >
                {typeOptions(projection.via)}
              </select>
            </Field>
            <Field label={t('build.projection.method')}>
              <select
                aria-label={t('build.projection.method')}
                value={projection.method}
                onChange={(e) => {
                  const method = PROJECTION_METHODS.find((m) => m === e.currentTarget.value);
                  if (method !== undefined) setProjection({ method });
                }}
              >
                {PROJECTION_METHODS.map((method) => (
                  <option key={method} value={method}>
                    {t(METHOD_NAMES[method])}
                  </option>
                ))}
              </select>
            </Field>
          </>
        )}
        {network !== null && <ProjectionIssues status={network.projection} />}
      </fieldset>

      <fieldset className="build-group">
        <legend>
          {t('build.section.group')}
          <InfoTip topic={t('build.section.group')}>
            <p>{t('build.group.info')}</p>
            <p>{t('build.group.infoAttr')}</p>
            <p>{t('build.group.infoOrder')}</p>
            <p>{t('build.group.infoTime')}</p>
          </InfoTip>
        </legend>
        <Field label={t('build.group.by')}>
          <select
            aria-label={t('build.group.by')}
            value={groupValue}
            onChange={(e) => {
              setGroupBy(e.currentTarget.value);
            }}
          >
            <option value="">{t('build.group.none')}</option>
            <option value="geo">{t('build.group.byGeo')}</option>
            {placeAttrs.map((a) => (
              <option key={a.key} value={'attr:' + a.key} dir="auto">
                {a.label}
              </option>
            ))}
            {groupBy?.kind === 'attr' && !placeAttrs.some((a) => a.key === groupBy.attr) && (
              <option value={groupValue} dir="auto">
                {t('build.group.unknownAttr', { attr: groupBy.attr })}
              </option>
            )}
          </select>
        </Field>
        {network !== null && <GroupingSummary status={network.grouping} />}
      </fieldset>
    </>
  );
}
