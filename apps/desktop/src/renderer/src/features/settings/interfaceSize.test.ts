import { describe, expect, it } from 'vitest';
import { INTERFACE_SIZES, nearestSize } from './interfaceSize';

describe('interface size', () => {
  it('offers 67% to 200%, with 100% among them', () => {
    expect(INTERFACE_SIZES[0]).toBe(67);
    expect(INTERFACE_SIZES.at(-1)).toBe(200);
    expect(INTERFACE_SIZES).toContain(100);
  });

  it('shows the window zoom as the nearest size on the list', () => {
    expect(nearestSize(1)).toBe(100);
    expect(nearestSize(2 / 3)).toBe(67);
    expect(nearestSize(1.2)).toBe(125);
    expect(nearestSize(1.44)).toBe(150);
    expect(nearestSize(3)).toBe(200);
    expect(nearestSize(0.25)).toBe(67);
  });
});
