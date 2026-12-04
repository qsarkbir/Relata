import { useStore } from 'zustand';
import {
  COMMUNITY_RESOLUTION_MAX,
  COMMUNITY_RESOLUTION_MIN,
  DEFAULT_COMMUNITY_OPTIONS,
  isCommunityOptions,
} from '../../core/metrics/types';
import type { MetricsResult } from '../../core/metrics';
import { metricsSettingsStore, selectCommunityOptions } from '../../state';
import { useT, useUi } from '../hooks';
import { getNumberFormat } from '../intl';
import { DraftNumberInput } from '../ui/DraftNumberInput';
import { Field } from '../ui/Field';
import { InfoTip } from '../ui/InfoTip';

/** 種の上限（32 ビットの符号なし整数。レイアウトの種と同じ範囲）。 */
const SEED_MAX = 0xffffffff;

/** {@link CommunitySection} の props。 */
interface CommunitySectionProps {
  /** 今の入力に対する指標の結果。計算中は null。 */
  readonly result: MetricsResult | null;
  /** 計算を待っているか計算中なら true（要約に「計算中」を出す）。 */
  readonly busy: boolean;
}

/**
 * 指標タブの節「コミュニティ」（FR-MT-06、D-71、フェーズ 4 実装方針 §3）。
 *
 * Louvain 法の解像度と乱数の種を変えられる。変えると、コミュニティだけを計算し直す（他の指標は
 * 同じグラフなので計算し直さない。`metricsController`）。モジュラリティとコミュニティの数は、全体の指標の
 * 欄にも出る。図の色は「表示」→「ノードの色」→「コミュニティ」で選ぶ。
 *
 * 【なぜ】設定は保存するストア（`metricsSettingsStore`。`view.metrics`）に置く。同じファイルから同じ分割と色が
 * 得られるようにするため（NFR-08）。
 *
 * @param props - 指標の結果と、計算中かどうか
 * @returns 節の要素
 */
export function CommunitySection({ result, busy }: CommunitySectionProps) {
  const t = useT();
  const locale = useUi((s) => s.locale);
  const community = useStore(metricsSettingsStore, selectCommunityOptions);
  const nf = getNumberFormat(locale);
  const count = result?.global.communityCount;
  const modularity = result?.global.modularity;
  // 【なぜ】検査は core の関数（保存ファイルの読み込みと同じ規則）で行い、正しい組だけを確定する。
  const commit = (next: { resolution: number; seed: number }): void => {
    if (isCommunityOptions(next)) metricsSettingsStore.getState().setCommunity(next);
  };
  return (
    <section aria-labelledby="metrics-community-title" className="metrics-community">
      <h3 id="metrics-community-title">
        {t('metrics.community.title')}
        <InfoTip topic={t('metrics.community.title')}>
          <p>{t('metrics.community.info.method')}</p>
          <p>{t('metrics.community.info.numbers')}</p>
          <p>{t('metrics.community.info.directed')}</p>
          <p>{t('metrics.community.info.resolution')}</p>
          <p>{t('metrics.community.info.seed')}</p>
          <p>{t('metrics.community.info.color')}</p>
        </InfoTip>
      </h3>
      <p className="metrics-community-summary" data-testid="metrics-community-summary">
        {count?.ok === true && modularity !== undefined
          ? t('metrics.community.summary', {
              count: nf.format(count.value),
              modularity: modularity.ok
                ? new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(
                    modularity.value,
                  )
                : t('metrics.failure.notDefined'),
            })
          : // 【なぜ】中止や失敗で結果が無いときは「計算中」と出さない（指標パネルの上に理由が出る）。
            busy
            ? t('metrics.community.pending')
            : t('metrics.failure.notDefined')}
      </p>
      <div className="metrics-community-fields">
        <Field label={t('metrics.community.resolution')}>
          <DraftNumberInput
            min={COMMUNITY_RESOLUTION_MIN}
            max={COMMUNITY_RESOLUTION_MAX}
            step="0.1"
            value={community.resolution}
            onCommit={(resolution) => {
              commit({ ...community, resolution });
            }}
          />
        </Field>
        <Field label={t('metrics.community.seed')}>
          <DraftNumberInput
            min={0}
            max={SEED_MAX}
            integer
            step="1"
            value={community.seed}
            onCommit={(seed) => {
              commit({ ...community, seed });
            }}
          />
        </Field>
      </div>
      <div className="metrics-actions">
        <button
          type="button"
          onClick={() => {
            // 【なぜ】別の種で試し、分割がどれほど安定しているかを確かめられるようにする（Louvain 法は
            // 乱数で結果が少し変わる）。上限を超えたら 0 に戻す。
            commit({ ...community, seed: community.seed >= SEED_MAX ? 0 : community.seed + 1 });
          }}
        >
          {t('metrics.community.nextSeed')}
        </button>
        <button
          type="button"
          disabled={
            community.resolution === DEFAULT_COMMUNITY_OPTIONS.resolution &&
            community.seed === DEFAULT_COMMUNITY_OPTIONS.seed
          }
          onClick={() => {
            commit(DEFAULT_COMMUNITY_OPTIONS);
          }}
        >
          {t('metrics.community.reset')}
        </button>
      </div>
      <p className="hint">{t('metrics.community.colorHint')}</p>
    </section>
  );
}
