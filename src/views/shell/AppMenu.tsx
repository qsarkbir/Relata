import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { LOCALES, LOCALE_NAMES, type Locale } from '../../i18n';
import { uiStore } from '../../state';
import { useData, useT, useUi } from '../hooks';
import { getNumberFormat } from '../intl';
import { Icon, type IconName } from '../ui/icons';
import { ariaShortcut, formatShortcut, isApplePlatform } from '../ui/shortcutFormat';

/** プロジェクトのファイルを選ぶ見えない input の ID（ProjectMenu が描く）。 */
export const PROJECT_FILE_INPUT_ID = 'project-file-input';

/** 言語のサブメニューを、ポインターを載せてから開くまでの時間（ミリ秒。§4「約 150ms 後に開く」）。 */
const HOVER_OPEN_MS = 150;
/**
 * 言語の項目から離れてから、サブメニューを閉じるまでの猶予（ミリ秒）。
 * 【なぜ】親から子へ斜めにポインターを動かすと、途中で下の項目（キーボード操作）を横切る。すぐ閉じると
 * 子にたどり着けないので、少し待ち、その間に子へ入れば閉じない（§4 の「斜めの移動」）。
 */
const HOVER_CLOSE_MS = 300;
/** 横に開くサブメニューの幅（px。§4「168〜200px」）と、親との間の空き。 */
const SUBMENU_WIDTH = 184;
const SUBMENU_GAP = 4;
/** メニューと子メニューを、画面の端から離す最小の空き（px）。 */
const VIEWPORT_MARGIN = 8;

/** 親メニューの項目を選ぶ式。子メニューの項目を含めないよう、直下の子だけを選ぶ。 */
// 【なぜ】以前は配下の menuitem をまとめて取っていた。子メニューを足すと親子のフォーカス移動が混ざるので、
//   親と子で別々に、それぞれの直下だけを数える（§4「実装上の注意」）。
const OWN_ITEMS =
  ':scope > [role^="menuitem"]:not([disabled]), :scope > [role="group"] > [role^="menuitem"]:not([disabled])';

/**
 * メニュー（≡）とその中身（UI 改善 第二弾 §3、§4。設計書 D-84）。
 *
 * 上端にプロジェクト名と規模、その下に 3 つのまとまり（読み込み／プロジェクトと書き出し／言語・
 * キーボード操作・Relata について）を区切り線で分けて並べる。言語は右に開くサブメニュー。
 * 横に開く余地が無い狭い画面では、同じメニューの中で言語の一覧に切り替える。
 *
 * 【なぜ】WAI-ARIA のメニューボタンの作法に従う。開くと最初の項目へフォーカスを移し、↑↓・Home・End で
 * 移り、Esc で閉じてボタンへ戻す（子メニューが開いていれば子だけを閉じる）。外を押せば両方を閉じる。
 * 項目を選んだら閉じ、フォーカスをボタンへ戻してからダイアログを開く（ダイアログを閉じると、
 * フォーカスがボタンへ戻る）。
 *
 * @returns メニューのボタンと、開いているときの中身
 */
export function AppMenu() {
  const t = useT();
  const locale = useUi((s) => s.locale);
  const dataset = useData((s) => s.dataset);
  const [open, setOpen] = useState(false);
  // 言語の一覧をどう出しているか。none: 出していない、side: 右に開いた、inline: メニューの中で切り替えた。
  const [sub, setSub] = useState<'none' | 'side' | 'inline'>('none');
  const [subTop, setSubTop] = useState(0);
  const button = useRef<HTMLButtonElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const subMenu = useRef<HTMLDivElement>(null);
  const langItem = useRef<HTMLButtonElement>(null);
  const timer = useRef<number | null>(null);
  // 開いた後、子メニューへフォーカスを移すか（キーボードやクリックで開いたとき）。
  const focusSub = useRef(false);
  const menuId = useId();
  const subId = useId();
  const nf = getNumberFormat(locale);
  const apple = isApplePlatform();

  const clearTimer = (): void => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };

  useEffect(() => {
    if (!open) return;
    // 開いたら最初の項目へ。
    menu.current?.querySelector<HTMLElement>(OWN_ITEMS)?.focus();
    const onDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (wrap.current?.contains(target) === true || button.current?.contains(target) === true)
        return;
      setOpen(false);
      setSub('none');
    };
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  // 子メニュー（またはメニューの中の言語の一覧）を開いたら、選択中の言語へフォーカスを移す。
  useEffect(() => {
    if (sub === 'none' || !focusSub.current) return;
    focusSub.current = false;
    const root = sub === 'side' ? subMenu.current : menu.current;
    const checked = root?.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]');
    (checked ?? root?.querySelector<HTMLElement>(OWN_ITEMS))?.focus();
  }, [sub]);

  useEffect(() => clearTimer, []);

  // メニューの高さを画面に収める。収まらなければメニューの中で縦に送る。
  // 【なぜ】横長の端末（高さ 360px など）では、メニューの下の項目が画面の外に出て選べなかった
  //   （PR #87 のレビュー）。描いた直後（描画の前）に測り、高さの上限を決める。
  useLayoutEffect(() => {
    if (!open) return;
    const fit = (): void => {
      const el = menu.current;
      if (el === null) return;
      const top = el.getBoundingClientRect().top;
      el.style.maxBlockSize = `${String(Math.max(120, window.innerHeight - top - VIEWPORT_MARGIN))}px`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => {
      window.removeEventListener('resize', fit);
    };
  }, [open]);

  // 横に開いた子メニューが画面の下端からはみ出すなら、上へずらす。ずらしても収まらなければ、
  // メニューの中で切り替える（§4「スマートフォン」と同じ出し方）。
  useLayoutEffect(() => {
    if (sub !== 'side') return;
    const el = subMenu.current;
    const box = wrap.current?.getBoundingClientRect();
    if (el === null || box === undefined) return;
    const rect = el.getBoundingClientRect();
    const overflow = rect.bottom - (window.innerHeight - VIEWPORT_MARGIN);
    if (overflow <= 0) return;
    const lifted = subTop - overflow;
    // 子メニューの上端を、画面の上端の空きより上に出さない。
    if (box.top + lifted < VIEWPORT_MARGIN) {
      // 【なぜ】切り替えた後も、子へフォーカスを移すかどうか（focusSub）はそのまま引き継ぐ。
      setSub('inline');
      return;
    }
    setSubTop(lifted);
  }, [sub, subTop]);

  /**
   * 言語の一覧を開く。右に余地があれば横に、無ければメニューの中で切り替える。
   *
   * @param focus - 開いた一覧へフォーカスを移すか
   */
  const openSub = (focus: boolean): void => {
    clearTimer();
    const item = langItem.current;
    const box = wrap.current?.getBoundingClientRect();
    // 【なぜ】右から左へ書く画面（将来のアラビア語など）では左に開く。開く側に幅が足りるかを確かめる。
    const rtl = wrap.current !== null && getComputedStyle(wrap.current).direction === 'rtl';
    const room =
      box === undefined
        ? 0
        : rtl
          ? box.left - SUBMENU_GAP
          : window.innerWidth - box.right - SUBMENU_GAP;
    focusSub.current = focus;
    if (room >= SUBMENU_WIDTH + 8 && item !== null && box !== undefined) {
      // 【なぜ】offsetTop ではなく画面上の位置で求める。メニューを縦に送っているときも、子を
      //   「言語」の項目の横に合わせるため。
      setSubTop(item.getBoundingClientRect().top - box.top - 4);
      setSub('side');
    } else setSub('inline');
  };

  /**
   * 子メニューへ入る（→ キーやクリック）。すでに横に開いていれば（ポインターで開いたときなど）、
   * 選択中の言語へ直接フォーカスを移す。
   *
   * 【なぜ】開いているときに openSub を呼んでも sub が変わらず、フォーカスを移す効果が動かない。
   *   ホバーで開いた後に → を押すと、フォーカスが親に残っていた（PR #87 のレビュー）。
   */
  const enterSub = (): void => {
    if (sub !== 'side') {
      openSub(true);
      return;
    }
    clearTimer();
    const root = subMenu.current;
    const checked = root?.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]');
    (checked ?? root?.querySelector<HTMLElement>(OWN_ITEMS))?.focus();
  };

  /**
   * 言語の一覧を閉じる。
   *
   * @param focusParent - 親の「言語」の項目へフォーカスを戻すか
   */
  const closeSub = (focusParent: boolean): void => {
    clearTimer();
    const wasSide = sub === 'side';
    setSub('none');
    if (!focusParent) return;
    // 【なぜ】横に開いていたときは「言語」の項目がすでにあるので、すぐに戻す（フォーカスが宙に浮く間に
    //   次のキーが届くと、どこにも効かない）。メニューの中で切り替えていたときは、描き直した後に戻す。
    if (wasSide) langItem.current?.focus();
    else
      requestAnimationFrame(() => {
        langItem.current?.focus();
      });
  };

  /**
   * メニューを閉じ、ボタンへフォーカスを戻してから操作を行う。
   *
   * @param run - 行う操作
   */
  const choose = (run: () => void) => {
    clearTimer();
    setOpen(false);
    setSub('none');
    button.current?.focus();
    run();
  };

  const closeAll = (focusButton: boolean): void => {
    clearTimer();
    setOpen(false);
    setSub('none');
    if (focusButton) button.current?.focus();
  };

  /**
   * ↑↓・Home・End で、その一覧の直下の項目の間を移る。
   *
   * @param root - 一覧の要素
   * @param key - 押したキー
   * @returns 扱ったら true
   */
  const moveFocus = (root: HTMLElement | null, key: string): boolean => {
    const items = Array.from(root?.querySelectorAll<HTMLElement>(OWN_ITEMS) ?? []);
    const index = items.findIndex((el) => el === document.activeElement);
    const go = (i: number) => {
      items[(i + items.length) % items.length]?.focus();
    };
    if (key === 'ArrowDown') go(index + 1);
    else if (key === 'ArrowUp') go(index - 1);
    else if (key === 'Home') go(0);
    else if (key === 'End') go(items.length - 1);
    else return false;
    return true;
  };

  /**
   * 「開く」向きの矢印か（左から右の画面では →）。
   *
   * @param key - 押したキー
   * @returns 開く向きなら true
   */
  const isForward = (key: string): boolean => {
    const rtl = wrap.current !== null && getComputedStyle(wrap.current).direction === 'rtl';
    return key === (rtl ? 'ArrowLeft' : 'ArrowRight');
  };
  const isBackward = (key: string): boolean => {
    const rtl = wrap.current !== null && getComputedStyle(wrap.current).direction === 'rtl';
    return key === (rtl ? 'ArrowRight' : 'ArrowLeft');
  };

  const onMenuKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (moveFocus(menu.current, e.key)) {
      // 親の中を動いたら、横に開いた子は閉じる（子のフォーカスは親と別に扱う）。
      if (sub === 'side') setSub('none');
    } else if (isForward(e.key) && document.activeElement === langItem.current) enterSub();
    else if (sub === 'inline' && (isBackward(e.key) || e.key === 'Escape')) closeSub(true);
    else if (e.key === 'Escape') closeAll(true);
    else if (e.key === 'Tab') {
      // 【なぜ】Tab でもメニューを閉じる（メニューの中に Tab で閉じ込めない作法）。既定の移動は止めない。
      closeAll(false);
      return;
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const onSubKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (moveFocus(subMenu.current, e.key)) {
      // 扱った
    } else if (isBackward(e.key) || e.key === 'Escape') closeSub(true);
    else if (e.key === 'Tab') {
      closeAll(false);
      return;
    } else return;
    e.preventDefault();
    // 【なぜ】子の Esc で親まで閉じないよう、親の処理へ伝えない（§4「子メニューから順に閉じる」）。
    e.stopPropagation();
  };

  /** 項目にポインターが載った。言語以外なら、横に開いた子を少し待ってから閉じる。 */
  const hoverOther = (): void => {
    if (sub !== 'side') return;
    clearTimer();
    timer.current = window.setTimeout(() => {
      setSub('none');
    }, HOVER_CLOSE_MS);
  };

  const item = (
    icon: IconName,
    label: string,
    run: () => void,
    shortcut?: string,
    disabled = false,
  ) => (
    <button
      type="button"
      role="menuitem"
      className="shell-menu-item"
      tabIndex={-1}
      disabled={disabled}
      aria-keyshortcuts={shortcut === undefined ? undefined : ariaShortcut(shortcut, apple)}
      onPointerEnter={hoverOther}
      onClick={() => {
        choose(run);
      }}
    >
      <Icon name={icon} />
      <span className="shell-menu-label">{label}</span>
      {shortcut !== undefined && (
        <span className="shell-menu-shortcut" aria-hidden="true">
          {formatShortcut(shortcut, apple)}
        </span>
      )}
    </button>
  );

  /**
   * 言語の選択肢（横の子メニューと、メニューの中の一覧で共通）。
   *
   * @returns 言語ごとの項目
   */
  const localeItems = (): ReactNode =>
    LOCALES.map((l: Locale) => (
      <button
        key={l}
        type="button"
        role="menuitemradio"
        aria-checked={l === locale}
        // 【なぜ】各言語の名前は、その言語自身の表記で書く（§4）。読み上げの言語も合わせる。
        lang={l}
        tabIndex={-1}
        className="shell-menu-item shell-menu-radio"
        onClick={() => {
          choose(() => {
            uiStore.getState().setLocale(l);
          });
        }}
      >
        <span className="shell-menu-label">{LOCALE_NAMES[l]}</span>
        {l === locale && <Icon name="check" />}
      </button>
    ));

  const title = dataset?.meta.title ?? '';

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
          setSub('none');
          setOpen((v) => !v);
        }}
      >
        <Icon name="menu" />
      </button>
      {open && (
        <div ref={wrap} className="shell-menu-wrap">
          <div
            ref={menu}
            id={menuId}
            role="menu"
            aria-label={t('menu.label')}
            className="shell-menu shell-float"
            onKeyDown={onMenuKeyDown}
            onScroll={() => {
              // 縦に送ると、横に開いた子が「言語」の項目からずれるので閉じる。
              if (sub === 'side') setSub('none');
            }}
          >
            {/* 【なぜ】上端はプロジェクト名と規模だけにする。アプリの副題は「Relata について」へ移した（§3.1）。 */}
            <div className="shell-menu-head" role="none">
              {dataset === null ? (
                <span className="shell-menu-title">{t('app.title')}</span>
              ) : (
                <>
                  {/* 長い名前は 1 行で末尾を省き、title で全文を見られるようにする。 */}
                  <span className="shell-menu-title" title={title} dir="auto">
                    {title}
                  </span>
                  <span className="shell-menu-size rl-num">
                    {t('menu.projectSize', {
                      nodes: nf.format(dataset.nodes.length),
                      edges: nf.format(dataset.edges.length),
                    })}
                  </span>
                </>
              )}
            </div>
            <div className="shell-menu-sep" role="separator" />
            {sub === 'inline' ? (
              <>
                {/* 狭い画面: 同じメニューの中で言語の一覧に切り替える（§4「スマートフォン」）。 */}
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  className="shell-menu-item shell-menu-back"
                  onClick={() => {
                    closeSub(true);
                  }}
                >
                  <Icon name="chevronLeft" />
                  <span className="shell-menu-label">{t('menu.back')}</span>
                </button>
                <div className="shell-menu-sep" role="separator" />
                <div role="group" aria-label={t('locale.label')} className="shell-menu-group">
                  {localeItems()}
                </div>
              </>
            ) : (
              <>
                {item('table', t('menu.import'), () => {
                  uiStore.getState().requestImport();
                })}
                {item('samples', t('menu.samples'), () => {
                  uiStore.getState().setOpenDialog('samples');
                })}
                <div className="shell-menu-sep" role="separator" />
                {/* 【なぜ】見本を開いた後、最初の画面への戻り方が分からないという試用者の意見による（FR-PJ-05）。
                    データが無いときは、すでに最初の画面なので押せない。 */}
                {item(
                  'plus',
                  t('menu.new'),
                  () => {
                    uiStore.getState().setOpenDialog('new');
                  },
                  undefined,
                  dataset === null,
                )}
                {item(
                  'folderOpen',
                  t('menu.openProject'),
                  () => {
                    document.getElementById(PROJECT_FILE_INPUT_ID)?.click();
                  },
                  'Mod+O',
                )}
                {item(
                  'download',
                  t('menu.save'),
                  () => {
                    uiStore.getState().setOpenDialog('save');
                  },
                  'Mod+S',
                )}
                {item(
                  'upload',
                  t('menu.export'),
                  () => {
                    uiStore.getState().setOpenDialog('export');
                  },
                  undefined,
                  dataset === null,
                )}
                <div className="shell-menu-sep" role="separator" />
                <button
                  ref={langItem}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  className="shell-menu-item"
                  aria-haspopup="menu"
                  aria-expanded={sub === 'side'}
                  aria-controls={sub === 'side' ? subId : undefined}
                  data-open={sub === 'side' ? 'true' : undefined}
                  onPointerEnter={() => {
                    if (sub === 'side') {
                      clearTimer();
                      return;
                    }
                    clearTimer();
                    timer.current = window.setTimeout(() => {
                      openSub(false);
                    }, HOVER_OPEN_MS);
                  }}
                  onPointerLeave={() => {
                    // 載せてすぐ離れたときは開かない。開いた後は hoverOther と子の pointerenter に任せる。
                    if (sub !== 'side') clearTimer();
                  }}
                  onClick={enterSub}
                >
                  <Icon name="globe" />
                  <span className="shell-menu-label">{t('locale.label')}</span>
                  <span className="shell-menu-chevron" aria-hidden="true">
                    <Icon name="chevronRight" />
                  </span>
                </button>
                {item('keyboard', t('menu.keys'), () => {
                  uiStore.getState().setOpenDialog('keys');
                })}
                {item('info', t('about.open'), () => {
                  uiStore.getState().setOpenDialog('about');
                })}
              </>
            )}
          </div>
          {sub === 'side' && (
            <div
              ref={subMenu}
              id={subId}
              role="menu"
              aria-label={t('locale.label')}
              className="shell-menu shell-submenu shell-float"
              style={{ insetBlockStart: subTop }}
              onKeyDown={onSubKeyDown}
              onPointerEnter={clearTimer}
            >
              {localeItems()}
            </div>
          )}
        </div>
      )}
    </>
  );
}
