import { useEffect, useState } from 'react';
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
  // 【なぜ】狭い画面ではパネルは下からのシート（窓の高さの 45% まで）なので、左ではなく下が隠れる。
  //   上は検索の箱と、その下の切り替え・ズームの分。
  if (narrow)
    return {
      top: 110,
      right: 0,
      bottom: typeof window === 'undefined' ? 0 : Math.round(window.innerHeight * 0.45),
      left: 0,
    };
  return { top: 56, right: 0, bottom: 56, left: panelOpen ? PANEL_WIDTH : 0 };
}
