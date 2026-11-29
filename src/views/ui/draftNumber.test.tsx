import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  BUNDLING_VIEW_NUMBERS,
  DEFAULT_BUNDLING_VIEW,
  parseBundlingView,
} from '../../core/project';
import { parseDraftNumber } from './draftNumber';
import { DraftNumberInput } from './DraftNumberInput';

const eps = BUNDLING_VIEW_NUMBERS.epsilonRatio;
// 画面の ε の欄は百分率（%）で検査する。
const epsRule = { min: eps.min * 100, max: eps.max * 100 };

describe('束ねるの数の入力（途中の値）', () => {
  it('FR-VG-13: 「0.5」を打つ途中の「0」は確定しない（null）が、「0.5」は確定する', () => {
    expect(parseDraftNumber('0', epsRule)).toBeNull();
    expect(parseDraftNumber('0.', epsRule)).toBeNull();
    expect(parseDraftNumber('0.5', epsRule)).toBe(0.5);
  });
  it('FR-VG-13: 範囲の端を含み、外は null', () => {
    expect(parseDraftNumber('0.1', epsRule)).toBe(0.1);
    expect(parseDraftNumber('10', epsRule)).toBe(10);
    expect(parseDraftNumber('10.1', epsRule)).toBeNull();
    expect(parseDraftNumber('', epsRule)).toBeNull();
    expect(parseDraftNumber('abc', epsRule)).toBeNull();
  });
  it('FR-VG-13: 反復回数は整数だけ', () => {
    const rule = { ...BUNDLING_VIEW_NUMBERS.iterations, integer: true };
    expect(parseDraftNumber('100', rule)).toBe(100);
    expect(parseDraftNumber('1.5', rule)).toBeNull();
    expect(parseDraftNumber('501', rule)).toBeNull();
    expect(parseDraftNumber('0', rule)).toBeNull();
  });
  it('FR-VG-13: 百分率で確定した値を 100 で割っても、設定の検査を通る（端の値を含む）', () => {
    for (const percent of [0.1, 0.5, 1, 5, 10]) {
      const parsed = parseBundlingView({ ...DEFAULT_BUNDLING_VIEW, epsilonRatio: percent / 100 });
      expect(parsed.ok).toBe(true);
    }
  });
  it('FR-VG-13: 入力欄は確定した値の百分率を初期表示にする', () => {
    const html = renderToStaticMarkup(
      <DraftNumberInput
        min={epsRule.min}
        max={epsRule.max}
        value={0.005}
        format={(r) => String(Number((r * 100).toFixed(6)))}
        onCommit={() => undefined}
      />,
    );
    expect(html).toContain('value="0.5"');
  });
});
