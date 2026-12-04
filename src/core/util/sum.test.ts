import { describe, expect, it } from 'vitest';
import { orderIndependentSum } from './sum';

describe('orderIndependentSum', () => {
  it('NFR-08: 並びの順によらず、末尾の桁まで同じ和になる', () => {
    expect(orderIndependentSum([0.1, 0.2, 0.3])).toBe(orderIndependentSum([0.3, 0.2, 0.1]));
    expect(orderIndependentSum([0.3, 0.1, 0.2])).toBe(orderIndependentSum([0.2, 0.3, 0.1]));
  });

  it('NFR-08: 空なら 0、1 つならその値。引数の配列は並べ替えない', () => {
    expect(orderIndependentSum([])).toBe(0);
    expect(orderIndependentSum([2.5])).toBe(2.5);
    const values = [3, 1, 2];
    orderIndependentSum(values);
    expect(values).toEqual([3, 1, 2]);
  });
});
