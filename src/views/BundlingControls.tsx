/** グラフの「束ねる」の操作: 状態の文言（進行、取り消し、確認）と、設定の節（FR-VG-13、14）。 */
import { BUNDLING_VIEW_NUMBERS, BUNDLING_VIEW_STYLES, parseBundlingView } from '../core/project';
import type { BundlingViewSettings, BundlingViewStyle } from '../core/project';
import { BUNDLING_EDGE_WARNING_LIMIT } from '../render/bundling/settings';
import { assertNever } from '../core/util/assertNever';
import type { BundlingController, BundlingView } from '../state';
import { useT, useUi } from './hooks';
import { getNumberFormat } from './intl';
import { formatPercent } from './percent';
import { DraftNumberInput } from './ui/DraftNumberInput';
import { Field } from './ui/Field';

/** {@link BundlingStatus} の props。 */
interface StatusProps {
  readonly view: BundlingView;
  readonly enabled: boolean;
  readonly controller: BundlingController;
}

/**
 * 束ねる計算の状態の文言。計算中は進行と取り消し、確認待ちは「始める／やめる」を出す。
 * 計算中・中止・失敗のときも、図は束ねない図のまま（文言でそう伝える）。
 *
 * @param props - 計算の状態と、有効か
 * @returns 状態の表示。無効のときは null
 */
// 【TS】switch の `case 'running':` のように、判別共用体（`phase` で形が決まる型）を分岐で絞り込む。
export function BundlingStatus({ view, enabled, controller }: StatusProps) {
  const t = useT();
  const locale = useUi((s) => s.locale);
  const nf = getNumberFormat(locale);
  if (!enabled) return null;
  switch (view.phase) {
    case 'idle':
      return <p className="rl-status">{t('graph.bundle.status.idle')}</p>;
    case 'waiting':
      return (
        <p className="rl-status" role="status">
          {t('graph.bundle.status.waiting')}
        </p>
      );
    case 'running':
      return (
        <div className="graph-bundle-status" role="status">
          <p className="rl-status" data-kind="loading">
            {t('graph.bundle.status.running', { percent: formatPercent(locale, view.progress) })}
          </p>
          <progress
            max={1}
            value={view.progress}
            aria-label={t('graph.bundle.status.running', {
              percent: formatPercent(locale, view.progress),
            })}
          />
          <button
            type="button"
            onClick={() => {
              controller.cancel();
            }}
          >
            {/* 【なぜ】進行中の処理を止めるボタンは「中止」に揃える（D-84 (6)）。 */}
            {t('tasks.cancel')}
          </button>
        </div>
      );
    case 'confirm':
      return (
        <div className="graph-bundle-status" role="alert">
          <p className="rl-status" data-kind="error">
            {t('graph.bundle.status.confirm', {
              count: nf.format(view.edgeCount),
              limit: nf.format(BUNDLING_EDGE_WARNING_LIMIT),
            })}
          </p>
          <button
            type="button"
            onClick={() => {
              controller.confirm();
            }}
          >
            {t('graph.bundle.start')}
          </button>{' '}
          <button
            type="button"
            onClick={() => {
              controller.cancel();
            }}
          >
            {t('graph.bundle.cancel')}
          </button>
        </div>
      );
    case 'ready':
      return (
        <p className="rl-status" role="status">
          {t('graph.bundle.status.ready', { count: nf.format(view.edgeCount) })}
        </p>
      );
    case 'cancelled':
      return (
        <p className="rl-status" role="status">
          {t('graph.bundle.status.cancelled')}
        </p>
      );
    case 'error':
      return (
        <p className="rl-status" data-kind="error" role="alert">
          {t('graph.bundle.status.error', { reason: view.error ?? '' })}
        </p>
      );
    default:
      // 【TS】`assertNever` は、`phase` の全ての場合を上で処理したことを型で確かめる。段階を足して分岐を書き忘れると、型エラーになる。
      return assertNever(view.phase, 'BundlingPhase');
  }
}

/** {@link BundlingControls} の props。 */
interface ControlsProps {
  readonly settings: BundlingViewSettings;
  readonly view: BundlingView;
  readonly onChange: (next: BundlingViewSettings) => void;
  readonly controller: BundlingController;
}

/**
 * 「束ねる」の節の中身。有効・無効、強さ、描き方、「束ね直す」。
 *
 * 【なぜ】強さの変更は自動では計算しない（重いため）。「束ね直す」で始める（phase3-plan §4.1）。描き方の切り替えは
 * 計算し直さず、すぐ図に反映される。
 *
 * @param props - 設定、計算の状態、変更の通知
 * @returns 節の中身
 */
export function BundlingControls({ settings, view, onChange, controller }: ControlsProps) {
  const t = useT();
  const result = view.result;
  const stale =
    result !== null &&
    (result.strength !== settings.strength ||
      result.iterations !== settings.iterations ||
      result.epsilonRatio !== settings.epsilonRatio);
  const { iterations, epsilonRatio } = BUNDLING_VIEW_NUMBERS;
  return (
    <div className="graph-bundle-controls">
      {/* 【なぜ】有効・無効は、旧版では図のツールバーにあった。設定の節にまとめる（方針 §3.4）。 */}
      <Field label={t('graph.bundle.toggle')} inline>
        <input
          type="checkbox"
          checked={settings.enabled}
          onChange={(e) => {
            onChange({ ...settings, enabled: e.currentTarget.checked });
          }}
        />
      </Field>
      <Field label={t('graph.bundle.strength')}>
        <input
          type="range"
          min="0"
          max="1"
          step="0.05"
          value={settings.strength}
          disabled={!settings.enabled}
          onChange={(e) => {
            const value = e.currentTarget.valueAsNumber;
            if (Number.isFinite(value) && value >= 0 && value <= 1)
              onChange({ ...settings, strength: value });
          }}
        />
      </Field>
      <Field label={t('graph.bundle.iterations')}>
        <DraftNumberInput
          min={iterations.min}
          max={iterations.max}
          integer
          step="1"
          value={settings.iterations ?? iterations.defaultValue}
          disabled={!settings.enabled}
          onCommit={(value) => {
            const parsed = parseBundlingView({ ...settings, iterations: value });
            if (parsed.ok) onChange(parsed.value);
          }}
        />
      </Field>
      <Field label={t('graph.bundle.epsilon')}>
        {/* 【なぜ】画面は百分率（%）で入力し、設定は比率で持つ。検査も表示の単位（%）で行う。 */}
        <DraftNumberInput
          min={epsilonRatio.min * 100}
          max={epsilonRatio.max * 100}
          step="0.1"
          value={settings.epsilonRatio ?? epsilonRatio.defaultValue}
          format={(ratio) => String(Number((ratio * 100).toFixed(6)))}
          disabled={!settings.enabled}
          onCommit={(percent) => {
            const parsed = parseBundlingView({ ...settings, epsilonRatio: percent / 100 });
            if (parsed.ok) onChange(parsed.value);
          }}
        />
      </Field>
      <Field label={t('graph.bundle.style')}>
        <select
          aria-label={t('graph.bundle.style')}
          value={settings.style}
          onChange={(e) => {
            const value = BUNDLING_VIEW_STYLES.find((s) => s === e.currentTarget.value);
            if (value !== undefined)
              onChange({ ...settings, style: value satisfies BundlingViewStyle });
          }}
        >
          <option value="bands">{t('graph.bundle.style.bands')}</option>
          <option value="overlay">{t('graph.bundle.style.overlay')}</option>
        </select>
      </Field>
      <button
        type="button"
        disabled={!settings.enabled || view.phase === 'running'}
        onClick={() => {
          controller.rebundle();
        }}
      >
        {t('graph.bundle.rebundle')}
      </button>
      {stale && <p className="rl-status">{t('graph.bundle.stale')}</p>}
      <BundlingStatus view={view} enabled={settings.enabled} controller={controller} />
    </div>
  );
}

/**
 * 「束ねる」の節の説明（節の ⓘ のダイアログの本文。D-63 補足）。グラフと地図で共通。
 *
 * @returns 説明の段落
 */
export function BundlingInfo() {
  const t = useT();
  return (
    <>
      <p>{t('graph.bundle.toggleHint')}</p>
      <p>{t('graph.bundle.directionNote')}</p>
    </>
  );
}
