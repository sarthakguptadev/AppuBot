import { describe, expect, it } from 'vitest';
import { Copy, CreditCard, Globe, GripVertical, Palette, Search } from 'lucide';
import { mergeIconParts } from './iconParts';

describe('an icon’s shapes as one path', () => {
  it('joins a globe’s circle, meridian and equator, so a see-through colour lands once where they cross', () => {
    const globe = mergeIconParts(Globe);
    expect(globe).toHaveLength(1);
    expect(globe[0]!.d).toContain('a10 10 0 1 0 20 0');
    expect(globe[0]!.d).toContain('M2 12h20');
    expect(globe[0]!.fill).toBeUndefined();
  });

  it('draws the everyday icons in one path each', () => {
    for (const icon of [Search, Copy, CreditCard]) expect(mergeIconParts(icon)).toHaveLength(1);
  });

  it('writes a rectangle, a line and a polyline as paths', () => {
    expect(mergeIconParts([['rect', { x: '2', y: '5', width: '20', height: '14', rx: '2' }]])[0]!.d)
      .toBe('M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1 -2 2h-16a2 2 0 0 1 -2 -2v-10a2 2 0 0 1 2 -2Z');
    expect(mergeIconParts([['rect', { width: '4', height: '3' }]])[0]!.d).toBe('M0 0h4v3h-4Z');
    expect(mergeIconParts([['line', { x1: '1', y1: '2', x2: '3', y2: '4' }], ['polyline', { points: '1 2 3 4 5 6' }]])[0]!.d).toBe('M1 2L3 4 M1 2 3 4 5 6');
  });

  it('starts a path from its own place after another one', () => {
    expect(mergeIconParts([['path', { d: 'M9 9h2' }], ['path', { d: 'm3 4 5 6' }]])[0]!.d).toBe('M9 9h2 M0 0m3 4 5 6');
  });

  it('closes the middle of small circles, so a drag handle’s dots are solid at any size', () => {
    const grip = mergeIconParts(GripVertical);
    expect(grip).toHaveLength(1);
    expect(grip[0]!.d.match(/h\.01/g)).toHaveLength(6);
    expect(mergeIconParts([['circle', { cx: '12', cy: '12', r: '3' }]])[0]!.d).not.toContain('h.01');
  });

  it('keeps filled dots apart from the outline', () => {
    const palette = mergeIconParts(Palette);
    expect(palette).toHaveLength(2);
    expect(palette.filter((p) => p.fill)).toHaveLength(1);
  });
});
