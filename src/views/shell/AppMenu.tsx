import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { LOCALES, LOCALE_NAMES } from '../../i18n';
import { uiStore } from '../../state';
import { useData, useT, useUi } from '../hooks';
import { getNumberFormat } from '../intl';
import { Icon } from '../ui/icons';

/** プロジェクトのファイルを選ぶ見えない input の ID（ProjectMenu が描く）。 */
export const PROJECT_FILE_INPUT_ID = 'project-file-input';

/**
 * メニュー（≡）とその中身（方針 §3.1）。常設のアプリバーの代わりに、読み込み・開く・保存・書き出し・
 * 言語・キーボード操作・このツールについて をまとめる。
 *
 * 【なぜ】WAI-ARIA のメニューボタンの作法に従う。開くと最初の項目へフォーカスを移し、↑↓・Home・End で
 * 移り、Esc で閉じてボタンへ戻す。外を押しても閉じる。項目を選んだら閉じ、フォーカスをボタンへ戻して
 * からダイアログを開く（ダイアログを閉じると、フォーカスがボタンへ戻る）。
 *
 * @returns メニューのボタンと、開いているときの中身
 */
export function AppMenu() {
  const t = useT();
  const locale = useUi((s) => s.locale);
  const dataset = useData((s) => s.dataset);
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const nf = getNumberFormat(locale);

  useEffect(() => {
    if (!open) return;
    // 開いたら最初の項目へ。
    menu.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus();
    const onDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (menu.current?.contains(target) === true || button.current?.contains(target) === true)
        return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  /**
   * メニューを閉じ、ボタンへフォーカスを戻してから操作を行う。
   *
   * @param run - 行う操作
   */
  const choose = (run: () => void) => {
    setOpen(false);
    button.current?.focus();
    run();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(
      menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])') ?? [],
    );
    const index = items.findIndex((el) => el === document.activeElement);
    const go = (i: number) => {
      items[(i + items.length) % items.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(index + 1);
    else if (e.key === 'ArrowUp') go(index - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(items.length - 1);
    else if (e.key === 'Escape' || e.key === 'Tab') {
      // 【なぜ】Tab でもメニューを閉じる（メニューの中に Tab で閉じ込めない作法）。
      setOpen(false);
      if (e.key === 'Escape') button.current?.focus();
      if (e.key === 'Tab') return;
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const item = (label: string, run: () => void, shortcut?: string, disabled = false) => (
    <button
      type="button"
      role="menuitem"
      className="shell-menu-item"
      tabIndex={-1}
      disabled={disabled}
      aria-keyshortcuts={shortcut?.replace('Ctrl', 'Control')}
      onClick={() => {
        choose(run);
      }}
    >
      <span>{label}</span>
      {shortcut !== undefined && <kbd className="shell-kbd">{shortcut}</kbd>}
    </button>
  );

  return (
    <>
      <button
        ref={button}
        type="button"
        className="shell-icon-button"
        aria-label={t('menu.open')}
        title={t('menu.open')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => {
          setOpen((v) => !v);
        }}
      >
        <Icon name="menu" />
      </button>
      {open && (
        <div
          ref={menu}
          id={menuId}
          role="menu"
          aria-label={t('menu.label')}
          className="shell-menu shell-float"
          onKeyDown={onKeyDown}
        >
          <div className="shell-menu-head" role="none">
            <span className="shell-menu-title">{t('app.title')}</span>
            <span className="shell-menu-tagline">{t('app.tagline')}</span>
            {dataset !== null && (
              <span className="shell-menu-project">
                <bdi>{dataset.meta.title}</bdi> ·{' '}
                {t('menu.projectSize', {
                  nodes: nf.format(dataset.nodes.length),
                  edges: nf.format(dataset.edges.length),
                })}
              </span>
            )}
          </div>
          {item(t('menu.import'), () => {
            uiStore.getState().requestImport();
          })}
          {item(t('menu.samples'), () => {
            uiStore.getState().setOpenDialog('samples');
          })}
          {item(
            t('menu.openProject'),
            () => {
              document.getElementById(PROJECT_FILE_INPUT_ID)?.click();
            },
            'Ctrl+O',
          )}
          {item(
            t('menu.save'),
            () => {
              uiStore.getState().setOpenDialog('save');
            },
            'Ctrl+S',
          )}
          {item(
            t('menu.export'),
            () => {
              uiStore.getState().setOpenDialog('export');
            },
            undefined,
            dataset === null,
          )}
          <div className="shell-menu-sep" role="separator" />
          <div role="group" aria-label={t('locale.label')} className="shell-menu-group">
            <span className="shell-menu-group-label" aria-hidden="true">
              {t('locale.label')}
            </span>
            {LOCALES.map((l) => (
              <button
                key={l}
                type="button"
                role="menuitemradio"
                aria-checked={l === locale}
                lang={l}
                tabIndex={-1}
                className="shell-menu-item shell-menu-radio"
                onClick={() => {
                  choose(() => {
                    uiStore.getState().setLocale(l);
                  });
                }}
              >
                <span>{LOCALE_NAMES[l]}</span>
                {l === locale && <Icon name="check" />}
              </button>
            ))}
          </div>
          <div className="shell-menu-sep" role="separator" />
          {item(t('menu.keys'), () => {
            uiStore.getState().setOpenDialog('keys');
          })}
          {item(t('about.open'), () => {
            uiStore.getState().setOpenDialog('about');
          })}
        </div>
      )}
    </>
  );
}
