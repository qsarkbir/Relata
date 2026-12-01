import { useEffect, useRef, useState } from 'react';
import { SAMPLES, type Sample } from '../io/samples/catalog';
import type { MessageKey } from '../i18n';
import { dataStore, uiStore } from '../state';
import { useT, useUi } from './hooks';
import { loadProjectText } from './projectLoad';

// 見本ごとの短い名前と、日本語の説明の文言のキー。
// 【TS】`Record<Sample['id'], …>` は「見本の id のすべてをキーに持つ表」。見本を足して書き忘れると型エラーになる。
const TEXT: Readonly<Record<Sample['id'], { name: MessageKey; description: MessageKey }>> = {
  maghrib: { name: 'sample.maghrib.name', description: 'sample.maghrib.description.ja' },
  letters: { name: 'sample.letters.name', description: 'sample.letters.description.ja' },
};

/**
 * 空の画面から見本を1クリックで開く（FR-IN-09）。
 *
 * 見本は 2 つ。承認済みのマグリブの見本と、チュートリアル用の架空の書簡網（UC-3）。書簡網には、
 * 読み込みのウィザードの練習に使う 2 表（CSV）の保存のリンクも出す（同じサイトのファイルで、外部へは通信しない）。
 *
 * 【なぜ】既存のプロジェクトがある画面には置かない。取得中に利用者がファイルを開いた場合も上書きしない。
 * 一度に読み込む見本は 1 つだけ（取得中は、どちらのボタンも押せない）。
 * @returns 題名・出典・読み込みボタン
 */
export function SampleCard() {
  const t = useT();
  const locale = useUi((s) => s.locale);
  const [loading, setLoading] = useState(false);
  // 取得に失敗した見本の id。
  const [failed, setFailed] = useState<Sample['id'] | null>(null);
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
    setLoading(true);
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
      if (controller.signal.aborted || dataStore.getState().dataset !== null) return;
      // 検査と反映は同期。上の確認の後に別ファイルの読み込みが割り込む await を挟まない。
      loadProjectText(text, 'file');
    } catch {
      if (!controller.signal.aborted) setFailed(sample.id);
    } finally {
      uiStore.getState().endTask(task);
      setLoading(false);
    }
  };
  return (
    <section aria-labelledby="sample-title" className="samples">
      <h3 id="sample-title">{t('sample.title')}</h3>
      {SAMPLES.map((sample) => {
        const name = t(TEXT[sample.id].name);
        const headingId = `sample-${sample.id}`;
        return (
          <article key={sample.id} aria-labelledby={headingId}>
            <h4 id={headingId}>{name}</h4>
            <p lang="en">{sample.title}</p>
            <p lang="en">{sample.description}</p>
            {locale === 'ja' && <p lang="ja">{t(TEXT[sample.id].description)}</p>}
            {'tables' in sample && (
              // 【TS】`'tables' in sample` は型ガード。この分岐の中では、表を持つ見本だけに絞られる。
              <div>
                <p>{t('sample.letters.tables')}</p>
                <ul>
                  <li>
                    <a href={import.meta.env.BASE_URL + sample.tables.persons} download>
                      {t('sample.letters.persons')}
                    </a>
                  </li>
                  <li>
                    <a href={import.meta.env.BASE_URL + sample.tables.letters} download>
                      {t('sample.letters.letters')}
                    </a>
                  </li>
                </ul>
              </div>
            )}
            <button
              type="button"
              disabled={loading}
              onClick={() => {
                void open(sample);
              }}
            >
              {t('sample.open', { name })}
            </button>
            <div role="alert">{failed === sample.id && <p>{t('sample.error')}</p>}</div>
          </article>
        );
      })}
    </section>
  );
}
