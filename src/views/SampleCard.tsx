import { useEffect, useRef, useState } from 'react';
import { SAMPLES, type Sample } from '../io/samples/catalog';
import type { MessageKey } from '../i18n';
import { dataStore, uiStore } from '../state';
import { ConfirmOpenDialog } from './ConfirmOpenDialog';
import { useData, useT, useUi } from './hooks';
import { ModalDialog } from './ModalDialog';
import { loadProjectText } from './projectLoad';
import { Icon } from './ui/icons';
import { getNumberFormat } from './intl';
import './samples.css';

/** 見本ごとの文言のキー（短い名前、日本語の説明、1 行の補助情報、詳細の見出し）。 */
interface SampleText {
  readonly name: MessageKey;
  readonly description: MessageKey;
  readonly badges: readonly MessageKey[];
  readonly details: MessageKey;
}

// 【TS】`Record<Sample['id'], …>` は「見本の id のすべてをキーに持つ表」。見本を足して書き忘れると型エラーになる。
const TEXT: Readonly<Record<Sample['id'], SampleText>> = {
  maghrib: {
    name: 'sample.maghrib.name',
    description: 'sample.maghrib.description.ja',
    badges: ['sample.badge.real', 'sample.badge.map'],
    details: 'sample.details.source',
  },
  letters: {
    name: 'sample.letters.name',
    description: 'sample.letters.description.ja',
    badges: ['sample.badge.tutorial', 'sample.badge.fictional'],
    details: 'sample.details.tutorial',
  },
};

/** {@link SampleGallery} の props。 */
interface SampleGalleryProps {
  /** 見出し「サンプルデータ」を出すか（ダイアログの中では、ダイアログの見出しがあるので出さない）。 */
  readonly heading?: boolean;
  /** 見本を開き終えたときに呼ぶ（ダイアログを閉じるため）。 */
  readonly onOpened?: () => void;
}

/**
 * 見本を横長の一覧で並べ、1 クリックで開く（FR-IN-09。UI 改善 第二弾 §6.2）。空の画面と、
 * メニューの「サンプルを開く」のダイアログで使う。
 *
 * 見本は 2 つ。承認済みのマグリブの見本と、チュートリアル用の架空の書簡網（UC-3）。各行は、小さな図、
 * 1 行の補助情報（実在の史料か架空か、地図の有無）、名前、規模、「開く」。正式な英題、史料の説明、
 * 練習用の表（CSV）は「詳細」の中に畳む（研究に要る情報は消さない）。
 *
 * 【なぜ】データを開いた後でも見本を開けるようにする（2026-12 の利用者の確認）。そのときは、ファイルを開くときと
 * 同じく「今のデータを置き換えてよいか」を確かめる（D-33 (1)）。取得中に利用者が別のファイルを開いた場合は、
 * 遅れて届いた見本で上書きしない（取得を始めたときのデータと比べる）。一度に読み込む見本は 1 つだけ。
 *
 * @param props - 見出しの有無と、開き終えたときの処理
 * @returns 見本の一覧
 */
export function SampleGallery({ heading = true, onOpened }: SampleGalleryProps) {
  const t = useT();
  const locale = useUi((s) => s.locale);
  const nf = getNumberFormat(locale);
  const hasData = useData((s) => s.dataset !== null);
  // 読み込み中の見本の id。null なら読み込んでいない。
  const [loading, setLoading] = useState<Sample['id'] | null>(null);
  // 取得に失敗した見本の id。
  const [failed, setFailed] = useState<Sample['id'] | null>(null);
  // 置き換えの確認を待っている見本。
  const [confirm, setConfirm] = useState<Sample | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      abort.current?.abort();
    },
    [],
  );
  const open = async (sample: Sample): Promise<void> => {
    const controller = new AbortController();
    abort.current?.abort();
    abort.current = controller;
    const before = dataStore.getState().dataset;
    setLoading(sample.id);
    setFailed(null);
    const task = uiStore.getState().startTask({ key: 'sample.task' }, () => {
      controller.abort();
    });
    try {
      // サイトに同梱したデータだけを取得する。利用者のデータを送る通信は行わない。
      const response = await fetch(import.meta.env.BASE_URL + sample.path, {
        signal: controller.signal,
      });
      if (!response.ok) throw new Error('Sample is not available');
      const text = await response.text();
      if (controller.signal.aborted || dataStore.getState().dataset !== before) return;
      // 検査と反映は同期。上の確認の後に別ファイルの読み込みが割り込む await を挟まない。
      loadProjectText(text, 'file');
      onOpened?.();
    } catch {
      if (!controller.signal.aborted) setFailed(sample.id);
    } finally {
      uiStore.getState().endTask(task);
      setLoading(null);
    }
  };
  const start = (sample: Sample): void => {
    if (hasData) setConfirm(sample);
    else void open(sample);
  };
  return (
    <section
      aria-labelledby={heading ? 'sample-title' : undefined}
      aria-label={heading ? undefined : t('sample.title')}
      className="samples"
    >
      {heading && <h3 id="sample-title">{t('sample.title')}</h3>}
      <ul className="sample-list">
        {SAMPLES.map((sample) => {
          const text = TEXT[sample.id];
          const name = t(text.name);
          const headingId = `sample-${sample.id}${heading ? '' : '-dialog'}`;
          const busy = loading === sample.id;
          return (
            <li key={sample.id} aria-labelledby={headingId} className="sample-item">
              {/* 【なぜ】図は飾り（名前と規模を文字で示す）なので、読み上げでは飛ばす。 */}
              <img
                className="sample-thumb"
                src={import.meta.env.BASE_URL + sample.thumbnail}
                alt=""
                width={96}
                height={72}
                loading="lazy"
              />
              <div className="sample-main">
                {/* 架空のデータであることは、研究では取り違えると困るので、いつも 1 行目に示す。 */}
                <p className="sample-meta" aria-label={t('sample.badges')}>
                  {text.badges.map((badge, i) => (
                    <span
                      key={badge}
                      className={
                        badge === 'sample.badge.fictional' ? 'sample-fictional' : undefined
                      }
                    >
                      {i > 0 && ' · '}
                      {t(badge)}
                    </span>
                  ))}
                </p>
                <h4 id={headingId} className="sample-name">
                  {name}
                </h4>
                <p className="sample-size rl-num">
                  {t('menu.projectSize', {
                    nodes: nf.format(sample.size.nodes),
                    edges: nf.format(sample.size.edges),
                  })}
                </p>
                <details className="rl-disclosure sample-details">
                  <summary>{t(text.details)}</summary>
                  <div className="rl-disclosure-body">
                    {/* 【なぜ】英題は承認済みの正式な題（D-28）。日本語の画面でも、そのまま添える。 */}
                    <p lang="en" className="sample-subtitle">
                      {sample.title}
                    </p>
                    {locale === 'ja' ? (
                      <p lang="ja" className="sample-description">
                        {t(text.description)}
                      </p>
                    ) : (
                      <p lang="en" className="sample-description">
                        {sample.description}
                      </p>
                    )}
                    {'tables' in sample && (
                      // 【TS】`'tables' in sample` は型ガード。この分岐の中では、表を持つ見本だけに絞られる。
                      <div className="sample-tables">
                        <span>{t('sample.letters.tables')}</span>
                        <a href={import.meta.env.BASE_URL + sample.tables.persons} download>
                          <Icon name="download" />
                          {t('sample.letters.persons')}
                        </a>
                        <a href={import.meta.env.BASE_URL + sample.tables.letters} download>
                          <Icon name="download" />
                          {t('sample.letters.letters')}
                        </a>
                      </div>
                    )}
                  </div>
                </details>
                <div role="alert">
                  {failed === sample.id && (
                    <div className="sample-error">
                      <span>{t('sample.error')}</span>
                      <button
                        type="button"
                        className="rl-link"
                        onClick={() => {
                          start(sample);
                        }}
                      >
                        {t('sample.retry')}
                      </button>
                    </div>
                  )}
                </div>
              </div>
              <div className="sample-actions">
                {busy ? (
                  <>
                    <span className="sample-loading" role="status">
                      <Icon name="spinner" />
                      {t('sample.loading')}
                    </span>
                    {/* 【なぜ】ダイアログ（モーダル）の中から読み込むと、画面の下の進行表示はダイアログの裏に
                        あって押せない。押した行に「中止」を出す（2026-12-12 のレビュー M-14）。 */}
                    <button
                      type="button"
                      aria-label={t('tasks.cancelLabel', { label: t('sample.task') })}
                      onClick={() => {
                        abort.current?.abort();
                      }}
                    >
                      {t('tasks.cancel')}
                    </button>
                  </>
                ) : (
                  // 【なぜ】同格の選択肢が並ぶので、青い塗りにしない（§5.4）。
                  <button
                    type="button"
                    disabled={loading !== null}
                    aria-label={t('sample.open', { name })}
                    onClick={() => {
                      start(sample);
                    }}
                  >
                    {t('sample.openShort')}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <ConfirmOpenDialog
        target={confirm === null ? null : { name: t(TEXT[confirm.id].name), kind: 'sample' }}
        onConfirm={() => {
          const sample = confirm;
          setConfirm(null);
          if (sample !== null) void open(sample);
        }}
        onCancel={() => {
          setConfirm(null);
        }}
      />
    </section>
  );
}

/**
 * 空の画面の見本（FR-IN-09）。
 *
 * @returns 見本のカードの並び
 */
export function SampleCard() {
  return <SampleGallery />;
}

/**
 * メニューの「サンプルを開く…」のダイアログ（FR-IN-09）。データを開いた後でも見本を開ける。
 *
 * @returns ダイアログ
 */
export function SamplesDialog() {
  const t = useT();
  return (
    <ModalDialog
      id="samples"
      title={t('sample.dialog.title')}
      size="samples"
      className="samples-dialog"
      footer={null}
    >
      <SampleGallery
        heading={false}
        onOpened={() => {
          uiStore.getState().setOpenDialog(null);
        }}
      />
    </ModalDialog>
  );
}
