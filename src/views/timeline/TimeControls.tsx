import { useMemo } from 'react';
import type { ReactNode } from 'react';
import {
  TIME_MODES,
  TIME_SPEEDS,
  TIME_WINDOW_YEARS,
  binIndexOfTime,
  describeDayRange,
  isTimeMode,
  isTimeSpeed,
  isTimeWindowYears,
} from '../../core/time';
import type { TimeMode } from '../../core/time';
import type { MessageKey } from '../../i18n';
import { getPlaybackAxis, getTimeAxis, selectFilterState, timeStore } from '../../state';
import { useData, useDisplay, useFilter, useT, useTime, useTimelineView } from '../hooks';
import { renderingsText } from '../filter/timeText';
import { timePeriodText } from '../timeFade';
import { InfoTip } from '../ui/InfoTip';
import { Icon } from '../ui/icons';
import './timeline.css';

// 【TS】`satisfies Record<TimeMode, MessageKey>` は、方式（TimeMode）をすべて含むことを検査する。
//       方式を足して文言を書き忘れると、型エラーになる。
const MODE_LABEL = {
  cumulative: 'time.mode.cumulative',
  window: 'time.mode.window',
} as const satisfies Record<TimeMode, MessageKey>;

/** {@link TimeControls} の props。 */
interface TimeControlsProps {
  /**
   * `compact`: 時間の帯を畳んだときの 1 行（再生・時点・スクラバー・前後のコマ）。
   * `full`: 帯を広げたとき。速度・表示方式・窓の幅・時刻を解除も出す（方針 §3.7）。
   */
  readonly variant?: 'compact' | 'full';
  /** 時点の表示とスクラバーの間に置くもの（帯を広げたときの「年表｜時点ごとの指標」）。 */
  readonly middle?: ReactNode;
}

/**
 * 時間の再生の操作（FR-TM-02、FR-TM-03、D-38、R-17）。時間の帯に置く（D-49 改訂）。
 *
 * 再生、一時停止、コマ送り（前後）、時刻のつまみ、速度、方式（累積／移動窓）、窓の幅、時刻の解除。
 * すべて `timeStore` の操作を呼ぶだけで、この部品は時計も写しも持たない（時計は `app/playbackClock.ts`）。
 * 再生は表示だけを変える（R-17）。時刻で絞り込むときは年表で範囲を選ぶことを、画面に書く。
 *
 * キーボード: すべて Tab で届くボタン、選択、つまみ（矢印キーで区切りを 1 つずつ）。再生中かどうかは
 * ボタンの名前（再生／一時停止）で伝え、時刻は文字でも出す（色だけに頼らない）。
 *
 * @param props - 畳んだ 1 行か、広げた帯か
 * @returns 再生の操作の要素
 */
export function TimeControls({ variant = 'full', middle }: TimeControlsProps) {
  const t = useT();
  const dataset = useData((s) => s.dataset);
  const timeline = useTimelineView((s) => s.timeline);
  const display = useDisplay((s) => s.calendar);
  const at = useTime((s) => s.at);
  const mode = useTime((s) => s.mode);
  const windowYears = useTime((s) => s.windowYears);
  const speed = useTime((s) => s.speed);
  const playing = useTime((s) => s.playing);
  const filters = useFilter(selectFilterState);
  // 【なぜ】範囲を選んでいるときは、つまみとコマ送りもその範囲に限る（時計と同じ軸。FR-TM-02）。
  const axis = useMemo(
    () => (dataset === null ? null : getPlaybackAxis(dataset, timeline, display, filters)),
    [dataset, timeline, display, filters],
  );
  const restricted =
    axis !== null && dataset !== null && getTimeAxis(dataset, timeline, display) !== axis;
  const store = timeStore.getState();
  const disabled = axis === null;
  const text = timePeriodText(t, display, { at, mode, windowYears, speed });
  const binIndex = axis === null || at === null ? -1 : binIndexOfTime(at, axis);
  // 時刻の文の欄の幅を決める、最も長くなりうる文（軸の両端を、両方の表示方式で書いたものと「未設定」）。
  // 【なぜ】文の長さで欄の幅が変わると、隣のつまみの幅も変わり、同じ時刻でもつまみの位置が動いて見える
  //   （2026-12-25 の利用者の指摘。D-90）。先に幅を取っておけば、再生中も方式を変えても動かない。
  const stateSizers = useMemo(() => {
    const texts = [t('time.none')];
    for (const bin of [axis?.bins[0], axis?.bins.at(-1)]) {
      if (bin === undefined) continue;
      for (const m of TIME_MODES)
        texts.push(timePeriodText(t, display, { at: bin.latest, mode: m, windowYears, speed }));
    }
    return [...new Set(texts)];
  }, [t, display, axis, windowYears, speed]);
  const full = variant === 'full';
  // 軸の両端の年（表示の暦）。スクラバーの両側に小さく出す。
  const ends =
    axis === null
      ? null
      : renderingsText(
          t,
          describeDayRange({ earliest: axis.min, latest: axis.max }, display, 'year'),
        );
  const [from, to] = ends === null ? ['', ''] : splitRange(ends);
  const settingsText = [
    t(MODE_LABEL[mode]),
    mode === 'window' ? t('time.window.option', { n: String(windowYears) }) : null,
    t('time.speed.option', { n: String(speed) }),
    t(`calendar.display.${display}`),
  ]
    .filter((x) => x !== null)
    .join(' · ');

  const select = (
    label: string,
    value: string,
    onChange: (v: string) => void,
    options: readonly (readonly [string, string])[],
    off = false,
  ) => (
    <label className="time-inline">
      <span>{label}</span>
      <select
        value={value}
        disabled={off}
        onChange={(e) => {
          onChange(e.currentTarget.value);
        }}
      >
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div
      className="time-controls"
      role="group"
      aria-label={t('time.controls')}
      data-variant={variant}
    >
      <button
        type="button"
        className="shell-icon-button"
        aria-label={t('time.stepBack')}
        title={t('time.stepBack')}
        disabled={disabled}
        onClick={() => {
          store.step(-1);
        }}
      >
        <Icon name="stepBack" />
      </button>
      <button
        type="button"
        className="shell-icon-button time-play"
        aria-label={playing ? t('time.pause') : t('time.play')}
        title={playing ? t('time.pause') : t('time.play')}
        disabled={disabled}
        onClick={store.toggle}
      >
        <Icon name={playing ? 'pause' : 'play'} />
      </button>
      <button
        type="button"
        className="shell-icon-button"
        aria-label={t('time.stepForward')}
        title={t('time.stepForward')}
        disabled={disabled}
        onClick={() => {
          store.step(1);
        }}
      >
        <Icon name="stepForward" />
      </button>
      {/* 【なぜ】時刻の文字は操作と同じ行に置く（行を増やさない。D-49）。 */}
      <span className="time-state-box">
        <strong className="time-state" data-testid="time-state" dir="auto">
          <bdi>{text === '' ? t('time.none') : text}</bdi>
        </strong>
        {stateSizers.map((s) => (
          <span key={s} className="time-state time-state-sizer" aria-hidden="true">
            {s}
          </span>
        ))}
      </span>
      {middle}
      {!full && (
        <span className="time-end" aria-hidden="true" dir="auto">
          {from}
        </span>
      )}
      <label className={full ? 'time-slider' : 'time-slider time-slider-grow'}>
        <span className={full ? undefined : 'visually-hidden'}>{t('time.slider')}</span>
        <input
          type="range"
          // 【なぜ】最小を -1 にし、時刻が未設定のときのつまみを -1（「未設定」）に置く。0 に置くと、
          //   先頭の区切りを選ぶ操作が「値が変わらない」ため効かない。矢印キーの右で先頭の区切りへ、
          //   左で未設定へ戻る。
          min={-1}
          max={Math.max(0, (axis?.bins.length ?? 1) - 1)}
          step={1}
          value={binIndex}
          disabled={disabled}
          aria-valuetext={text === '' ? t('time.none') : text}
          onChange={(e) => {
            const i = Number(e.currentTarget.value);
            if (i < 0) {
              store.clear();
              return;
            }
            const bin = axis?.bins[i];
            if (bin !== undefined) store.seek(bin.latest);
          }}
        />
      </label>
      {!full && (
        <>
          <span className="time-end" aria-hidden="true" dir="auto">
            {to}
          </span>
          <span className="time-settings-text hint">{settingsText}</span>
        </>
      )}
      {full && (
        <>
          {select(
            t('time.mode'),
            mode,
            (v) => {
              if (isTimeMode(v)) store.setMode(v);
            },
            TIME_MODES.map((m) => [m, t(MODE_LABEL[m])] as const),
          )}
          {/* 【なぜ】窓の幅は、累積では使わないが、消さずに押せない欄として残す。出たり消えたりすると、
              つまみの幅が変わるため（D-90）。 */}
          {select(
            t('time.window'),
            String(windowYears),
            (v) => {
              const n = Number(v);
              if (isTimeWindowYears(n)) store.setWindowYears(n);
            },
            TIME_WINDOW_YEARS.map(
              (w) => [String(w), t('time.window.option', { n: String(w) })] as const,
            ),
            mode !== 'window',
          )}
          {select(
            t('time.speed'),
            String(speed),
            (v) => {
              const n = Number(v);
              if (isTimeSpeed(n)) store.setSpeed(n);
            },
            TIME_SPEEDS.map(
              (sp) => [String(sp), t('time.speed.option', { n: String(sp) })] as const,
            ),
          )}
          <button type="button" disabled={at === null} onClick={store.clear}>
            {t('time.clear')}
          </button>
        </>
      )}
      {/* 【なぜ】状態を表す文（再生できない理由、再生が選んだ範囲に限られること）は、時刻の横に短く残す
          （D-38、R-17: 画面にこの違いを書く）。変わらない説明だけを (i) に入れる。 */}
      {(axis === null || restricted) && (
        <span className="hint time-note" data-testid="time-note">
          {axis === null ? t('time.noAxis') : t('time.noteRestricted', { range: ends ?? '' })}
        </span>
      )}
      <InfoTip topic={t('time.info.topic')}>
        <p data-testid="time-note-info">{t('time.noteShort')}</p>
        <p>{t('time.note.mode')}</p>
        <p>{t('time.note')}</p>
        <p>{t('time.note.range')}</p>
      </InfoTip>
    </div>
  );
}

/**
 * 「1450〜1500 年」のような範囲の文を、両端に分ける（スクラバーの両側に置くため）。
 *
 * 【なぜ】範囲の文は暦の表示（併記など）で形が変わる。区切りの記号（〜、–）で分けられないときは、
 * 全体を左に置く。
 *
 * @param text - 範囲の文
 * @returns 始めと終わり
 */
function splitRange(text: string): readonly [string, string] {
  const m = /^(.*?)\s*[〜~–—-]\s*(.*)$/u.exec(text);
  return m === null ? [text, ''] : [m[1] ?? text, m[2] ?? ''];
}
