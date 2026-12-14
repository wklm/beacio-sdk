import { describe, expect, it } from 'vitest';
import { clampPercent } from '../src/units';

describe('clampPercent (lenient smart-constructor)', () => {
  it('passes an in-range value through unchanged', () => {
    expect(clampPercent(50)).toBe(50);
    expect(clampPercent(0)).toBe(0);
    expect(clampPercent(100)).toBe(100);
  });

  it('saturates a negative value to 0', () => {
    expect(clampPercent(-5)).toBe(0);
  });

  it('saturates a value above 100 down to 100', () => {
    expect(clampPercent(150)).toBe(100);
  });

  it('maps NaN to 0', () => {
    expect(clampPercent(Number.NaN)).toBe(0);
  });

  it('maps non-finite inputs to 0', () => {
    expect(clampPercent(Number.POSITIVE_INFINITY)).toBe(0);
    expect(clampPercent(Number.NEGATIVE_INFINITY)).toBe(0);
  });

  it('truncates a fractional input toward zero before clamping', () => {
    expect(clampPercent(50.9)).toBe(50);
  });

  it('never throws', () => {
    expect(() => clampPercent(-1)).not.toThrow();
    expect(() => clampPercent(99_999)).not.toThrow();
    expect(() => clampPercent(Number.NaN)).not.toThrow();
  });
});
