import { useEffect, useRef, useState } from 'react';
import { SAMPLES, type Sample } from '../io/samples/catalog';
import type { MessageKey } from '../i18n';
import { dataStore, uiStore } from '../state';
import { ConfirmOpenDialog } from './ConfirmOpenDialog';
import { useData, useT, useUi } from './hooks';
import { ModalDialog } from './ModalDialog';
import { loadProjectText } from './projectLoad';
import { Icon } from './ui/icons';
import './samples.css';

/** 見本ごとの文言のキー（短い名前、日本語の説明、カードの上の札）。 */
interface SampleText {
  readonly name: MessageKey;
  readonly description: MessageKey;
  readonly badges: readonly MessageKey[];
}

// 【TS】`Record<Sample['id'], …>` は「見本の id のすべてをキーに持つ表」。見本を足して書き忘れると型エラーになる。
const TEXT: Readonly<Record<Sample['id'], SampleText>> = {
  maghrib: {
    name: 'sample.maghrib.name',
    description: 'sample.maghrib.description.ja',
    badges: ['sample.badge.real', 'sample.badge.map'],
  },
  letters: {
    name: 'sample.letters.name',
    description: 'sample.letters.description.ja',
    badges: ['sample.badge.tutorial', 'sample.badge.fictional'],
  },
};

/** {@link SampleGallery} の props。 */
interface SampleGalleryProps {
  /** 見出し「サンプルデータ」を出すか（ダイアログの中では、ダイアログの見出しがあるので出さない）。 */
  readonly heading?: boolean;
  /** 見本を開き終えたときに呼ぶ（ダイアログを閉じるため）。 */
  readonly onOpened?: () => void;
  /**
   * 読み込み中の見本の隣に「取り消す」を出すか。モーダルのダイアログの中で使うときは true にする
   * （画面の下の進行表示はダイアログの裏にあって押せないため）。
   */
  readonly inlineCancel?: boolean;
}

/**
 * 見本をカードで並べ、1 クリックで開く（FR-IN-09）。空の画面と、メニューの「サンプルを開く」のダイアログで使う。
 *
 * 見本は 2 つ。承認済みのマグリブの見本と、チュートリアル用の架空の書簡網（UC-3）。書簡網には、
 * 読み込みのウィザードの練習に使う 2 表（CSV）の保存のリンクも出す（同じサイトのファイルで、外部へは通信しない）。
 *
 * 【なぜ】データを開いた後でも見本を開けるようにする（2026-12 の利用者の確認）。そのときは、ファイルを開くときと
 * 同じく「今のデータを置き換えてよいか」を確かめる（D-33 (1)）。取得中に利用者が別のファイルを開いた場合は、
 * 遅れて届いた見本で上書きしない（取得を始めたときのデータと比べる）。一度に読み込む見本は 1 つだけ。
 *
 * @param props - 見出しの有無と、開き終えたときの処理
 * @returns 見本のカードの並び
 */
export function SampleGallery({
  heading = true,
  onOpened,
  inlineCancel = false,
}: SampleGalleryProps) {
  const t = useT();
  const locale = useUi((s) => s.locale);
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
  return (
    <section
      aria-labelledby={heading ? 'sample-title' : undefined}
      aria-label={heading ? undefined : t('sample.title')}
      className="samples"
    >
      {heading && <h3 id="sample-title">{t('sample.title')}</h3>}
      <div className="sample-grid">
        {SAMPLES.map((sample) => {
          const text = TEXT[sample.id];
          const name = t(text.name);
          const headingId = `sample-${sample.id}${heading ? '' : '-dialog'}`;
          return (
            <article key={sample.id} aria-labelledby={headingId} className="sample-card">
              <ul className="sample-badges" aria-label={t('sample.badges')}>
                {text.badges.map((badge) => (
                  <li key={badge} className="sample-badge" data-badge={badge}>
                    {t(badge)}
                  </li>
                ))}
              </ul>
              <h4 id={headingId}>{name}</h4>
              {/* 【なぜ】英題は承認済みの正式な題（D-28）。日本語の画面でも、そのまま小さく添える。 */}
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
              <div className="sample-actions">
                <button
                  type="button"
                  className="rl-primary"
                  disabled={loading !== null}
                  aria-label={t('sample.open', { name })}
                  onClick={() => {
                    if (hasData) setConfirm(sample);
                    else void open(sample);
                  }}
                >
                  {t('sample.openShort')}
                </button>
                {/* 【なぜ】見本のダイアログ（モーダル）の中から読み込むと、画面の下の進行表示の「取り消す」は
                    ダイアログの裏にあって押せない（モーダルの外は操作できない）。ダイアログの中では、
                    押したボタンの隣にも「取り消す」を出す（2026-12-12 のレビュー M-14）。 */}
                {inlineCancel && loading === sample.id && (
                  <button
                    type="button"
                    aria-label={t('tasks.cancelLabel', { label: t('sample.task') })}
                    onClick={() => {
                      abort.current?.abort();
                    }}
                  >
                    {t('tasks.cancel')}
                  </button>
                )}
              </div>
              <div role="alert">{failed === sample.id && <p>{t('sample.error')}</p>}</div>
            </article>
          );
        })}
      </div>
      <ConfirmOpenDialog
        fileName={confirm === null ? null : t(TEXT[confirm.id].name)}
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
    <ModalDialog id="samples" title={t('sample.dialog.title')} className="samples-dialog">
      <SampleGallery
        heading={false}
        inlineCancel
        onOpened={() => {
          uiStore.getState().setOpenDialog(null);
        }}
      />
    </ModalDialog>
  );
}
