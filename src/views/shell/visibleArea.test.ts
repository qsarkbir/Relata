import { describe, expect, it } from 'vitest';
import { visibleArea } from './visibleArea';

describe('visibleArea（NFR-06、FR-VG-11）', () => {
  it('NFR-06: 十分に広い枠では、操作部の分をそのまま差し引く', () => {
    expect(
      visibleArea({ width: 1000, height: 600 }, { top: 56, right: 0, bottom: 56, left: 360 }),
    ).toEqual({ x: 360, y: 56, width: 640, height: 488 });
  });

  it('NFR-06: 低い枠では枠の全体に戻さず、足りない分だけ上の差し引きを減らす', () => {
    expect(
      visibleArea({ width: 320, height: 150 }, { top: 110, right: 0, bottom: 8, left: 0 }),
    ).toEqual({ x: 0, y: 62, width: 320, height: 80 });
  });

  it('NFR-06: 最小の大きさより小さな枠では、枠の全体を使う', () => {
    expect(
      visibleArea({ width: 100, height: 60 }, { top: 110, right: 0, bottom: 8, left: 0 }),
    ).toEqual({ x: 0, y: 0, width: 100, height: 60 });
  });
});
