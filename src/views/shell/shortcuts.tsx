import { Fragment } from 'react';
import type { MessageKey } from '../../i18n';
import { useT } from '../hooks';
import { ModalDialog } from '../ModalDialog';
import { Kbd } from '../ui/Kbd';
import { formatShortcut, isApplePlatform } from '../ui/shortcutFormat';

/**
 * 近道 1 つ。`keys` は押し方の候補（どれでもよい）で、候補ごとにキーの並びを持つ。
 * `Mod` は OS の修飾キー（Mac は ⌘、ほかは Ctrl）。
 */
interface Shortcut {
  readonly label: MessageKey;
  readonly keys: readonly (readonly string[])[];
  /** Mac で使う候補（Mac で押し方が違うときだけ）。 */
  readonly apple?: readonly (readonly string[])[];
}

/** 機能ごとのまとまり（UI 改善 第二弾 §6.6）。 */
const GROUPS: readonly { readonly title: MessageKey; readonly items: readonly Shortcut[] }[] = [
  {
    title: 'keys.group.search',
    items: [
      { label: 'keys.search', keys: [['/']] },
      { label: 'keys.searchMove', keys: [['↑', '↓']] },
      { label: 'keys.searchPick', keys: [['Enter']] },
      { label: 'keys.escape', keys: [['Esc']] },
      { label: 'keys.rangeSelect', keys: [['Shift', 'keys.drag']] },
    ],
  },
  {
    title: 'keys.group.view',
    items: [
      { label: 'keys.zoom', keys: [['+', '−']] },
      { label: 'keys.fit', keys: [['0']] },
      { label: 'keys.pan', keys: [['←', '→', '↑', '↓']] },
    ],
  },
  {
    title: 'keys.group.filter',
    items: [
      { label: 'keys.undo', keys: [['Mod', 'Z']] },
      {
        label: 'keys.redo',
        keys: [
          ['Mod', 'Y'],
          ['Mod', 'Shift', 'Z'],
        ],
        // 【なぜ】Mac では ⌘⇧Z がふつうのやり直しなので、それだけを出す（Ctrl+Y も効くが、Mac では使わない）。
        apple: [['Mod', 'Shift', 'Z']],
      },
    ],
  },
  {
    title: 'keys.group.project',
    items: [
      { label: 'keys.open', keys: [['Mod', 'O']] },
      { label: 'keys.save', keys: [['Mod', 'S']] },
    ],
  },
];

/**
 * キーボード操作の一覧のダイアログ（FR-UI-06。UI 改善 第二弾 §6.6）。メニューの「キーボード操作」から開く。
 *
 * 機能ごとに見出しで分け、操作の名前を左、キーを右に、キートップの形で並べる。修飾キーは OS に
 * 合わせる（Mac は ⌘）。
 *
 * @returns ダイアログ
 */
export function KeysDialog() {
  const t = useT();
  const apple = isApplePlatform();
  /**
   * キー 1 つの表示（`Mod` は OS の修飾キー、`keys.drag` は翻訳する）。
   * @param k - キー
   * @returns 表示の文字列
   */
  const keyName = (k: string): string =>
    k === 'Mod' || (k === 'Shift' && apple)
      ? formatShortcut(k, apple)
      : k === 'keys.drag'
        ? t('keys.drag')
        : k;
  return (
    <ModalDialog id="keys" title={t('keys.title')} size="md" className="keys-dialog">
      {GROUPS.map((group) => (
        <section key={group.title} className="keys-group" aria-labelledby={`keys-${group.title}`}>
          <h3 id={`keys-${group.title}`} className="rl-dialog-section-title">
            {t(group.title)}
          </h3>
          <dl className="keys-list">
            {group.items.map((item) => (
              <div key={item.label} className="keys-row">
                <dt>{t(item.label)}</dt>
                <dd>
                  {(apple ? (item.apple ?? item.keys) : item.keys).map((combo, i) => (
                    <Fragment key={combo.join('+')}>
                      {i > 0 && <span className="keys-or">/</span>}
                      <Kbd keys={combo.map(keyName)} />
                    </Fragment>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      <p className="rl-muted">{t('keys.note')}</p>
    </ModalDialog>
  );
}
