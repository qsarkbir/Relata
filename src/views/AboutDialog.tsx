import { useEffect, useRef, useState } from 'react';
// 【なぜ】LICENSE の全文と著作権表示は、ファイルそのものを `?raw` で読む。コピーを持つと食い違うため（D-25）。
import licenseText from '../../LICENSE?raw';
import { FONTS, LIBRARIES } from './libraries';
import { SAMPLES } from '../io/samples/catalog';
import { uiStore } from '../state';
import { useT, useUi } from './hooks';
import { Icon } from './ui/icons';
import { Tabs } from './ui/Tabs';
import { tabElementId, tabPanelElementId } from './ui/tabIds';

/** Palladio のリポジトリ。 */
const PALLADIO_URL = 'https://github.com/humanitiesplusdesign/palladio';

/** LICENSE の 'Copyright (c) …' で始まる行（著作権表示）。 */
const COPYRIGHT_LINES: readonly string[] = licenseText
  .split('\n')
  .map((l) => l.trim())
  .filter((l) => l.startsWith('Copyright'));

/** ダイアログのタブ。 */
const ABOUT_TABS = ['overview', 'tutorial', 'privacy', 'license', 'libraries'] as const;
// 【TS】`(typeof ABOUT_TABS)[number]` は、配列の要素の型（5 つの文字列のどれか）。
type AboutTab = (typeof ABOUT_TABS)[number];

/** タブとパネルを結ぶ ID の接頭辞。 */
const PREFIX = 'about';

/** チュートリアルの手順の文言のキー（順に並べる）。 */
const TUTORIAL_STEPS = [
  'about.tutorial.step1',
  'about.tutorial.step2',
  'about.tutorial.step3',
  'about.tutorial.step4',
  'about.tutorial.step5',
  'about.tutorial.step6',
] as const;

/**
 * 「このツールについて」のダイアログ（FR-UI-05）。
 *
 * 内容ごとにタブに分ける（概要｜チュートリアル｜データと通信｜ライセンス｜ライブラリ・フォント）。
 * 【なぜ】1 枚に並べると縦に長く、閉じるボタンを探してしまった（2026-12 の利用者の確認）。
 * 閉じるボタンは見出しの右（×）と、下の端に固定したボタンの 2 か所に置く。
 * パネルは隠すだけで描いたまま残す（文字での探索や、どのタブにある文も読み上げで辿れるように）。
 *
 * @returns `<dialog>` 要素
 */
// 【なぜ】ネイティブの <dialog> と showModal() を使う。Esc で閉じる、フォーカスを中に閉じ込める、
//       閉じたら元のボタンに戻す、が標準で働き、キーボードだけで操作できる（NFR-07）。
export function AboutDialog() {
  const t = useT();
  const open = useUi((s) => s.openDialog === 'about');
  const setOpenDialog = useUi((s) => s.setOpenDialog);
  // 【TS】`useRef<HTMLDialogElement>(null)` は、型引数で「中身は dialog 要素」と指定する。
  //       描画前は null なので、使う前に null を確かめる。
  const ref = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<AboutTab>('overview');
  const letters = SAMPLES.find((sample) => sample.id === 'letters');

  useEffect(() => {
    const d = ref.current;
    if (d === null) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const panel = (id: AboutTab) => ({
    id: tabPanelElementId(PREFIX, id),
    role: 'tabpanel',
    'aria-labelledby': tabElementId(PREFIX, id),
    className: 'about-panel',
    hidden: tab !== id,
  });

  return (
    <dialog
      ref={ref}
      className="about-dialog"
      aria-labelledby="about-title"
      onClose={(event) => {
        // 【なぜ】close イベントは遅れて届く。開き直した後の古い close では閉じない（ModalDialog と同じ）。
        //   チュートリアルから見本のダイアログへ移ったときは、もう別のダイアログが開いているので消さない。
        if (!event.currentTarget.open && uiStore.getState().openDialog === 'about')
          setOpenDialog(null);
      }}
    >
      <div className="about-head">
        <h2 id="about-title">{t('about.title')}</h2>
        <button
          type="button"
          className="shell-icon-button about-close-x"
          aria-label={t('about.close')}
          title={t('about.close')}
          onClick={() => {
            ref.current?.close();
          }}
        >
          <Icon name="close" />
        </button>
      </div>
      <Tabs
        label={t('about.tabs')}
        idPrefix={PREFIX}
        tabs={ABOUT_TABS.map((id) => ({ id, label: t(`about.tab.${id}`) }))}
        selected={tab}
        onSelect={setTab}
      />
      <div className="about-body">
        <div {...panel('overview')}>
          <p>{t('about.origin')}</p>
          <p>
            <a href={PALLADIO_URL} target="_blank" rel="noopener noreferrer">
              {t('about.palladioLink')}
            </a>
          </p>
          <p>{t('about.license')}</p>
          <p>{t('about.privacy')}</p>
        </div>
        <div {...panel('tutorial')}>
          <p>{t('about.tutorial.intro')}</p>
          <ol className="about-steps">
            {TUTORIAL_STEPS.map((key) => (
              <li key={key}>{t(key)}</li>
            ))}
          </ol>
          <p>
            <button
              type="button"
              className="rl-primary"
              onClick={() => {
                // 【なぜ】見本はデータを置き換えるので、見本のダイアログ（置き換えの確認付き）から開く。
                uiStore.getState().setOpenDialog('samples');
              }}
            >
              {t('about.tutorial.open')}
            </button>
          </p>
          {letters !== undefined && 'tables' in letters && (
            <p className="about-tables">
              {t('sample.letters.tables')}{' '}
              <a href={import.meta.env.BASE_URL + letters.tables.persons} download>
                {t('sample.letters.persons')}
              </a>{' '}
              <a href={import.meta.env.BASE_URL + letters.tables.letters} download>
                {t('sample.letters.letters')}
              </a>
            </p>
          )}
        </div>
        <div {...panel('privacy')}>
          <p>{t('about.privacy')}</p>
          <p data-testid="about-map-privacy">{t('about.mapPrivacy')}</p>
          <p>{t('about.mapSources')}</p>
          <p>{t('about.fonts.note')}</p>
        </div>
        <div {...panel('license')}>
          <p>{t('about.license')}</p>
          <h3>{t('about.copyright')}</h3>
          <ul dir="ltr">
            {COPYRIGHT_LINES.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <details>
            <summary>{t('about.licenseFull')}</summary>
            <pre dir="ltr" className="license-text">
              {licenseText}
            </pre>
          </details>
        </div>
        <div {...panel('libraries')}>
          <h3>{t('about.libraries')}</h3>
          <table>
            <thead>
              <tr>
                <th scope="col">{t('about.libraries.name')}</th>
                <th scope="col">{t('about.libraries.license')}</th>
              </tr>
            </thead>
            <tbody>
              {LIBRARIES.map((lib) => (
                <tr key={lib.name}>
                  <td dir="ltr">{lib.name}</td>
                  <td dir="ltr">{lib.license}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h3>{t('about.fonts')}</h3>
          <p>{t('about.fonts.note')}</p>
          <p>{t('about.harfbuzz')}</p>
          <table>
            <thead>
              <tr>
                <th scope="col">{t('about.libraries.name')}</th>
                <th scope="col">{t('about.libraries.license')}</th>
                <th scope="col">{t('about.copyright')}</th>
              </tr>
            </thead>
            <tbody>
              {FONTS.map((font) => (
                <tr key={font.name}>
                  <td dir="ltr">{font.name}</td>
                  <td dir="ltr">
                    <a
                      href={`${import.meta.env.BASE_URL}fonts/${font.licenseFile}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {font.license}
                    </a>
                  </td>
                  <td dir="ltr">{font.copyright}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <form method="dialog" className="about-foot">
        <button type="submit">{t('about.close')}</button>
      </form>
    </dialog>
  );
}
