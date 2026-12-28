import { useState } from 'react';
// 【なぜ】LICENSE の全文と著作権表示は、ファイルそのものを `?raw` で読む。コピーを持つと食い違うため（D-25）。
import licenseText from '../../LICENSE?raw';
import { FONTS, LIBRARIES } from './libraries';
import { SAMPLES } from '../io/samples/catalog';
import { uiStore } from '../state';
import { useT, useUi } from './hooks';
import { ModalDialog } from './ModalDialog';
import { APP_VERSION } from './version';
import { Tabs } from './ui/Tabs';
import { tabElementId, tabPanelElementId } from './ui/tabIds';

/** Palladio のリポジトリ。 */
const PALLADIO_URL = 'https://github.com/humanitiesplusdesign/palladio';

/** 不具合の報告と要望の受付（GitHub の Issues）。 */
const FEEDBACK_URL = 'https://github.com/qsarkbir/Relata/issues';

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
 * 「Relata について」のダイアログ（FR-UI-05。UI 改善 第二弾 §6.7）。
 *
 * 内容ごとにタブに分ける（概要｜チュートリアル｜データと通信｜ライセンス｜ライブラリ・フォント）。
 * 概要の先頭には、アプリの名前・版・短い説明を置く（メニューの上端から移した副題）。
 * 狭い画面でタブが収まらないときは、選択式の欄に切り替える（CSS）。
 * 【なぜ】1 枚に並べると縦に長く、閉じるボタンを探してしまった（2026-12 の利用者の確認）。
 * 閉じるボタンは見出しの右（×）と、フッターの 2 か所に置く。
 * パネルは隠すだけで描いたまま残す（文字での探索や、どのタブにある文も読み上げで辿れるように）。
 *
 * @returns ダイアログ
 */
export function AboutDialog() {
  const t = useT();
  const [tab, setTab] = useState<AboutTab>('overview');
  const startDialogHidden = useUi((s) => s.startDialogHidden);
  const letters = SAMPLES.find((sample) => sample.id === 'letters');

  const panel = (id: AboutTab) => ({
    id: tabPanelElementId(PREFIX, id),
    role: 'tabpanel',
    'aria-labelledby': tabElementId(PREFIX, id),
    className: 'about-panel',
    hidden: tab !== id,
  });

  return (
    <ModalDialog id="about" title={t('about.title')} size="about" className="about-dialog">
      <div className="about-nav">
        <Tabs
          label={t('about.tabs')}
          idPrefix={PREFIX}
          tabs={ABOUT_TABS.map((id) => ({ id, label: t(`about.tab.${id}`) }))}
          selected={tab}
          onSelect={setTab}
        />
        {/* 【なぜ】狭い画面では 5 つのタブが 1 行に収まらないので、同じ選択を欄で出す（CSS で出し分ける）。 */}
        <label className="about-nav-select">
          <span className="visually-hidden">{t('about.tabs')}</span>
          <select
            value={tab}
            onChange={(e) => {
              const next = ABOUT_TABS.find((id) => id === e.currentTarget.value);
              if (next !== undefined) setTab(next);
            }}
          >
            {ABOUT_TABS.map((id) => (
              <option key={id} value={id}>
                {t(`about.tab.${id}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="about-body">
        <div {...panel('overview')}>
          <div className="about-hero">
            <p className="about-name">Relata</p>
            <p className="rl-muted rl-num">{t('about.version', { version: APP_VERSION })}</p>
            <p>{t('app.tagline')}</p>
          </div>
          {/* 【なぜ】メニューに「設定」が無いので、スタート画面の表示を戻す操作はここに置く（D-95）。
              狭い画面でもスクロールせずに見つかるよう、長い説明より前に出す。 */}
          <label className="rl-check about-start">
            <input
              type="checkbox"
              checked={!startDialogHidden}
              onChange={(e) => {
                uiStore.getState().setStartDialogHidden(!e.currentTarget.checked);
              }}
            />
            {t('about.startDialog')}
          </label>
          <p>
            <a href={FEEDBACK_URL} target="_blank" rel="noopener noreferrer">
              {t('about.feedback')}
            </a>
            {/* 【なぜ】GitHub の投稿は誰でも読める。未公開の史料のデータを貼ってしまうと取り消せない。 */}
            <span className="rl-muted about-feedback-note">{t('about.feedback.note')}</span>
          </p>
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
                <th scope="col">{t('about.fonts.usedIn')}</th>
                <th scope="col">{t('about.libraries.license')}</th>
                <th scope="col">{t('about.copyright')}</th>
              </tr>
            </thead>
            <tbody>
              {FONTS.map((font) => (
                <tr key={font.name}>
                  <td dir="ltr">{font.name}</td>
                  <td>
                    {font.usedIn
                      .map((place) => t(`about.fonts.${place}`))
                      .join(t('about.fonts.separator'))}
                  </td>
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
    </ModalDialog>
  );
}
