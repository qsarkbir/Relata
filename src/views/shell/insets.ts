import { useEffect, useState } from 'react';
import type { RefObject } from 'react';
import { useUi } from '../hooks';

/** 左パネルの幅（CSS ピクセル。tokens.css の --rl-panel-width と同じ）。 */
export const PANEL_WIDTH = 360;

/** 狭い画面の境（CSS ピクセル。これ未満ではパネルを下からのシートにする。NFR-06 補足）。 */
export const NARROW_WIDTH = 720;

/** 図の枠のうち、浮いた操作部に隠れる幅（上下左右、CSS ピクセル）。 */
export interface VisibleInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/**
 * 狭い画面（幅 720px 未満）かを返す。窓の大きさが変わると更新する。
 *
 * @returns 狭ければ true
 */
export function useNarrow(): boolean {
  const query = `(max-width: ${String(NARROW_WIDTH - 0.02)}px)`;
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(query).matches,
  );
  useEffect(() => {
    const list = window.matchMedia(query);
    const onChange = () => {
      setNarrow(list.matches);
    };
    list.addEventListener('change', onChange);
    return () => {
      list.removeEventListener('change', onChange);
    };
  }, [query]);
  return narrow;
}

/**
 * 図の「見える範囲」を、枠からの差し引きで返す（D-62）。全体表示と、選んだ対象へのフォーカスはこれを基準にする。
 *
 * 【なぜ】左パネルは図に重ねる（開閉で図の枠を変えない。方針 Q1）。そのため、全体表示を枠の全体で計算すると、
 * パネルの下に図の一部が隠れる。左は開いたパネルの幅、上は検索欄と右上の切り替え、下は左下の要約と右下の
 * ズームの分を除く（MapLibre の `padding` と、グラフの全体表示の余白に使う）。
 *
 * @returns 上下左右の差し引き（CSS ピクセル）
 */
export function useVisibleInsets(): VisibleInsets {
  const panelOpen = useUi((s) => s.panelOpen);
  const narrow = useNarrow();
  // 【なぜ】狭い画面ではパネルは下からのシート。図と時間の帯はシートの上で終わる（useSheetInset）ので、
  //   下は隠れない。上は検索の箱と、その下の切り替え・ズームの分。
  if (narrow) return { top: 110, right: 0, bottom: 8, left: 0 };
  return { top: 56, right: 0, bottom: 56, left: panelOpen ? PANEL_WIDTH : 0 };
}

/**
 * 狭い画面で、下からのシートの高さを CSS 変数 `--sheet-h` としてアプリの要素に書く（NFR-06 補足）。
 *
 * 【なぜ】シートは図の上に重ねて置くので、そのままでは画面の下端にある時間の帯（再生と年表）を覆い、
 * 押せなくなる（2026-12-03 の利用者の指摘。スマートフォン）。骨格（図と時間の帯）の下端をシートの上端に
 * そろえ、両方を操作できるようにする。シートの高さは開閉と中身で変わるので、ResizeObserver で測る。
 *
 * @param app - アプリの最上位の要素
 * @param active - 測るか（狭い画面で、データがあるときだけ）
 */
export function useSheetInset(app: RefObject<HTMLElement | null>, active: boolean): void {
  useEffect(() => {
    const el = app.current;
    if (el === null) return;
    const sheet = el.querySelector<HTMLElement>('.left-panel');
    if (!active || sheet === null) {
      el.style.removeProperty('--sheet-h');
      return;
    }
    const update = () => {
      el.style.setProperty(
        '--sheet-h',
        `${String(Math.round(sheet.getBoundingClientRect().height))}px`,
      );
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(sheet);
    return () => {
      observer.disconnect();
      el.style.removeProperty('--sheet-h');
    };
  }, [app, active]);
}
