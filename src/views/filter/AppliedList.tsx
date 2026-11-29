import type { ReactNode } from 'react';
import { assertNever } from '../../core/util/assertNever';
import { describeGeoFilter, describeTimeFilter } from '../../core/filter';
import type { FilterDef, FilterId, FilterIssue } from '../../core/filter';
import type { CalendarDisplay } from '../../core/time';
import type { Dataset } from '../../core/model';
import { useDisplay, useFilter, useT, useUi } from '../hooks';
import { getNumberFormat } from '../intl';
import { tRich } from '../richText';
import { categoryKeyText } from './labels';
import { timeBoundText } from './timeText';
import { geoBoundsText } from './geoText';
import type { Translate } from './labels';

/** 適用中のフィルタの一覧の要素の ID。「適用中の条件」の行から、ここへフォーカスを移す。 */
export const APPLIED_LIST_ID = 'applied-filters';

/** 表示の規則（エッジの条件、孤立ノード）の要素の ID。「適用中の条件」の行から移る。 */
export const FILTER_RULES_ID = 'filter-rules';

/** 適用中のフィルタの一覧の入力。 */
interface AppliedListProps {
  readonly dataset: Dataset;
  /** `FilterState.filters` そのもの。別の一覧を作らない（FR-FL-08）。 */
  readonly filters: readonly FilterDef[];
  readonly issues: readonly FilterIssue[];
  /** フィルタごとの、欠損のために除いた件数（`FilterResult.missingExcluded`。FR-FL-06）。 */
  readonly missingExcluded: ReadonlyMap<FilterId, number>;
}

/**
 * 適用中のフィルタの一覧（FR-FL-08）と、`checkFilterState` の問題の表示。
 *
 * 一覧は `FilterState.filters` をそのまま並べる。各行から個別に、上のボタンから一括で解除できる。
 * 数値・時間・地理の範囲の行には、欠損のために除いた件数を常に添える（FR-FL-06、FR-MP-04）。
 * 問題（存在しない属性や値）は、該当するフィルタの行に添える。
 *
 * @param props - データセット、フィルタ、問題、欠損で除いた件数
 * @returns 一覧の要素
 */
export function AppliedList({ dataset, filters, issues, missingExcluded }: AppliedListProps) {
  const t = useT();
  const locale = useUi((s) => s.locale);
  const remove = useFilter((s) => s.remove);
  const clearAll = useFilter((s) => s.clearAll);
  const nf = getNumberFormat(locale);
  // 【なぜ】暦は表示の設定。説明の文字だけが変わり、フィルタの値（JDN）は変わらない（D-45）。
  const calendar = useDisplay((s) => s.calendar);

  return (
    <section
      className="applied"
      id={APPLIED_LIST_ID}
      // 【なぜ】tabIndex={-1} は、Tab の順には入れず、プログラムからフォーカスだけ移せる指定。
      tabIndex={-1}
      aria-labelledby="applied-title"
    >
      <div className="applied-head">
        <h3 id="applied-title">{t('filter.applied')}</h3>
        <button type="button" disabled={filters.length === 0} onClick={clearAll}>
          {t('filter.clearAll')}
        </button>
      </div>
      {filters.length === 0 ? (
        <p className="hint">{t('filter.applied.none')}</p>
      ) : (
        <ul className="applied-list">
          {filters.map((f) => {
            const mine = issues.filter((i) => i.filterId === f.id);
            const label = plainSummary(t, nf, dataset, f, calendar);
            return (
              <li key={f.id}>
                <span className="applied-summary">
                  <span className="applied-target">{targetText(t, f)} </span>
                  {summary(t, nf, dataset, f, calendar)}
                  {(f.kind === 'range' || f.kind === 'time' || f.kind === 'geo') && (
                    <span className="applied-missing">
                      {' '}
                      {t(
                        f.missing === 'include'
                          ? 'filter.summary.missingIncluded'
                          : 'filter.summary.missingExcluded',
                        { count: nf.format(missingExcluded.get(f.id) ?? 0) },
                      )}
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  aria-label={t('filter.removeLabel', { label })}
                  onClick={() => {
                    remove(f.id);
                  }}
                >
                  {t('filter.remove')}
                </button>
                {mine.length > 0 && (
                  <ul className="issues" aria-label={t('filter.issues')}>
                    {mine.map((i, n) => (
                      <li key={n}>{issueText(t, i)}</li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// 【TS】数値の整形関数の型。`Intl.NumberFormat` のインスタンスから、必要な `format` だけを取り出した形。
type NumberFormatter = Pick<Intl.NumberFormat, 'format'>;

// 対象の語（ノード／エッジ）。ノード型のフィルタはノード専用。
function targetText(t: Translate, f: FilterDef): string {
  return t(
    f.kind === 'nodeType' || f.kind === 'nodeSet' || f.kind === 'geo' || f.target === 'node'
      ? 'filter.target.node'
      : 'filter.target.edge',
  );
}

function attrLabel(dataset: Dataset, target: 'node' | 'edge', key: string): string {
  return dataset.schema.find((d) => d.key === key && d.appliesTo === target)?.label ?? key;
}

// 範囲の端の説明（両端、片端、どちらも無し）。
function rangeText(t: Translate, nf: NumberFormatter, min?: number, max?: number): string {
  if (min !== undefined && max !== undefined) {
    return t('filter.summary.rangeBoth', { min: nf.format(min), max: nf.format(max) });
  }
  if (min !== undefined) return t('filter.summary.rangeMin', { min: nf.format(min) });
  if (max !== undefined) return t('filter.summary.rangeMax', { max: nf.format(max) });
  return '';
}

// 一覧の 1 行の説明（人名などは <bdi> で隔離した要素）。
// 【TS】`switch (f.kind)` の各 case の中では、TypeScript が f をその種類に絞り込む（判別共用体）。
//       `default` の `assertNever` は、種類を足して case を書き忘れたときに型エラーにする。
function summary(
  t: Translate,
  nf: NumberFormatter,
  dataset: Dataset,
  f: FilterDef,
  calendar: CalendarDisplay,
): ReactNode {
  switch (f.kind) {
    case 'category': {
      const def = dataset.schema.find((d) => d.key === f.attr && d.appliesTo === f.target);
      return (
        <>
          <bdi>{attrLabel(dataset, f.target, f.attr)}</bdi>:{' '}
          {f.include.map((k, i) => (
            <span key={i}>
              {i > 0 && ', '}
              <bdi>{categoryKeyText(t, k, def)}</bdi>
            </span>
          ))}
        </>
      );
    }
    case 'range':
      return (
        <>
          <bdi>{attrLabel(dataset, f.target, f.attr)}</bdi>: {rangeText(t, nf, f.min, f.max)}
        </>
      );
    case 'time': {
      // R6: 日付の出どころ（属性名は <bdi> で隔離）、期間（表示の暦で）、重なる／収まるを出す。
      const d = describeTimeFilter(f, dataset, calendar);
      return (
        <>
          {d.source.kind === 'span' ? (
            t('filter.time.source.span')
          ) : (
            <bdi>{d.source.label ?? d.source.attr}</bdi>
          )}
          : {timeBoundText(t, d)}
          {t('filter.time.matchWrap', { match: t(`filter.time.match.${d.match}`) })}
          {d.reversed && <> {t('filter.time.reversed')}</>}
        </>
      );
    }
    case 'text':
      return (
        <>
          {t('filter.search.title')}: <bdi>{f.query}</bdi> (
          {t(f.matching === 'loose' ? 'filter.summary.text.loose' : 'filter.summary.text.strict')})
        </>
      );
    case 'nodeType':
      return (
        <>
          {f.include.map((id, i) => (
            <span key={id}>
              {i > 0 && ', '}
              <bdi>{dataset.nodeTypes.find((nt) => nt.id === id)?.label ?? id}</bdi>
            </span>
          ))}
        </>
      );
    case 'nodeSet': {
      const pass = f.passTypes ?? [];
      if (pass.length === 0) return t('filter.summary.nodeSet', { count: f.include.length });
      // 【なぜ】型の名前は利用者の語なので <bdi> で隔離する（NFR-09）。
      return tRich(
        t,
        'filter.summary.nodeSetPass',
        { count: f.include.length },
        {
          types: pass
            .map((id) => dataset.nodeTypes.find((nt) => nt.id === id)?.label ?? id)
            .join(t('filter.summary.listSeparator')),
        },
      );
    }
    case 'certainty':
      return (
        <>
          {t('filter.certainty')}:{' '}
          {f.include.map((k) => t(`filter.certainty.${k}`)).join(t('filter.summary.listSeparator'))}
        </>
      );
    case 'geo': {
      const d = describeGeoFilter(f, dataset);
      const range = geoBoundsText(t, nf, f.bbox);
      const filteredTypes = d.coordinateTypes.filter(({ id }) => !d.passTypes.includes(id));
      const pass = d.passTypes.map(
        (id) => dataset.nodeTypes.find((nt) => nt.id === id)?.label ?? id,
      );
      return (
        <>
          {filteredTypes.length === 0
            ? range
            : tRich(
                t,
                'filter.summary.geoTypes',
                { range },
                {
                  types: filteredTypes
                    .map(({ label }) => label)
                    .join(t('filter.summary.listSeparator')),
                },
              )}
          {t('filter.summary.geoJoin')}
          {d.source.kind === 'geo'
            ? t('filter.summary.geoSourcePoint')
            : tRich(
                t,
                'filter.summary.geoSourceAttrs',
                {},
                {
                  lat: d.source.latLabel ?? d.source.lat,
                  lon: d.source.lonLabel ?? d.source.lon,
                },
              )}
          {pass.length > 0 && (
            <>
              {t('filter.summary.geoJoin')}
              {tRich(
                t,
                'filter.summary.geoPass',
                {},
                { types: pass.join(t('filter.summary.listSeparator')) },
              )}
            </>
          )}
        </>
      );
    }
    default:
      return assertNever(f, 'FilterDef');
  }
}

// ボタンの aria-label 用の、文字だけの説明。
function plainSummary(
  t: Translate,
  nf: NumberFormatter,
  dataset: Dataset,
  f: FilterDef,
  calendar: CalendarDisplay,
): string {
  switch (f.kind) {
    case 'category': {
      const def = dataset.schema.find((d) => d.key === f.attr && d.appliesTo === f.target);
      return `${targetText(t, f)} ${attrLabel(dataset, f.target, f.attr)}: ${f.include
        .map((k) => categoryKeyText(t, k, def))
        .join(t('filter.summary.listSeparator'))}`;
    }
    case 'range':
      return `${targetText(t, f)} ${attrLabel(dataset, f.target, f.attr)}: ${rangeText(t, nf, f.min, f.max)}`;
    case 'time': {
      const d = describeTimeFilter(f, dataset, calendar);
      const source =
        d.source.kind === 'span' ? t('filter.time.source.span') : (d.source.label ?? d.source.attr);
      return `${targetText(t, f)} ${source}: ${timeBoundText(t, d)}${t('filter.time.matchWrap', {
        match: t(`filter.time.match.${d.match}`),
      })}${d.reversed ? ` ${t('filter.time.reversed')}` : ''}`;
    }
    case 'text':
      return `${targetText(t, f)} ${t('filter.summary.text', { query: f.query })}`;
    case 'nodeType': {
      // 【なぜ】選んでいる型の名前も入れる。読み上げで、どの「解除」ボタンかを区別できるように。
      const names = f.include
        .map((id) => dataset.nodeTypes.find((nt) => nt.id === id)?.label ?? id)
        .join(t('filter.summary.listSeparator'));
      return `${targetText(t, f)} ${t('filter.nodeTypes')}: ${names}`;
    }
    case 'nodeSet': {
      const pass = (f.passTypes ?? []).map(
        (id) => dataset.nodeTypes.find((nt) => nt.id === id)?.label ?? id,
      );
      const text =
        pass.length === 0
          ? t('filter.summary.nodeSet', { count: f.include.length })
          : t('filter.summary.nodeSetPass', {
              count: f.include.length,
              types: pass.join(t('filter.summary.listSeparator')),
            });
      return `${targetText(t, f)} ${text}`;
    }
    case 'certainty':
      return `${targetText(t, f)} ${t('filter.certainty')}: ${f.include
        .map((k) => t(`filter.certainty.${k}`))
        .join(t('filter.summary.listSeparator'))}`;
    case 'geo': {
      // 【なぜ】見える文（summary）と同じ内容にする。読み上げで「どの解除か」を区別できるように、
      // 絞る対象の型と、通す型も含める（FR-MP-04）。
      const d = describeGeoFilter(f, dataset);
      const range = geoBoundsText(t, nf, f.bbox);
      const filteredTypes = d.coordinateTypes.filter(({ id }) => !d.passTypes.includes(id));
      const pass = d.passTypes.map(
        (id) => dataset.nodeTypes.find((nt) => nt.id === id)?.label ?? id,
      );
      const source =
        d.source.kind === 'geo'
          ? t('filter.summary.geoSourcePoint')
          : t('filter.summary.geoSourceAttrs', {
              lat: d.source.latLabel ?? d.source.lat,
              lon: d.source.lonLabel ?? d.source.lon,
            });
      const parts = [
        filteredTypes.length === 0
          ? range
          : t('filter.summary.geoTypes', {
              range,
              types: filteredTypes
                .map(({ label }) => label)
                .join(t('filter.summary.listSeparator')),
            }),
        source,
        ...(pass.length > 0
          ? [t('filter.summary.geoPass', { types: pass.join(t('filter.summary.listSeparator')) })]
          : []),
      ];
      return `${targetText(t, f)} ${parts.join(t('filter.summary.geoJoin'))}`;
    }
    default:
      return assertNever(f, 'FilterDef');
  }
}

// 問題の文。値は人名や地名などで向きが混ざりうるので、<bdi> で隔離する（NFR-09）。
function issueText(t: Translate, i: FilterIssue): ReactNode {
  switch (i.kind) {
    case 'unknown-attr':
      return t('filter.issue.unknown-attr');
    case 'unknown-node-type':
      return (
        <>
          {t('filter.issue.unknown-node-type')} <bdi>{i.nodeType}</bdi>
        </>
      );
    case 'unknown-category':
      return (
        <>
          {t('filter.issue.unknown-category')} <bdi>{categoryKeyText(t, i.key, undefined)}</bdi>
        </>
      );
    case 'reversed-range':
      return t('filter.issue.reversed-range');
    case 'attr-not-date':
      return t('filter.issue.attr-not-date');
    case 'unknown-node-id':
      return t('filter.issue.unknown-node-id');
    case 'time-unbounded':
      return t('filter.issue.time-unbounded');
    case 'attr-not-number':
      return t('filter.issue.attr-not-number');
    case 'geo-no-coordinates':
      return t('filter.issue.geo-no-coordinates');
    default:
      return assertNever(i, 'FilterIssue');
  }
}
