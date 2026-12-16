import { describe, expect, it } from 'vitest';
import { imageOpenLabel } from './imageLabel';

describe('imageOpenLabel', () => {
  it('leaves a single picture as Open image', () => {
    expect(imageOpenLabel(1)).toBe('Open image');
    expect(imageOpenLabel(1, 0)).toBe('Open image');
  });

  it('numbers each picture when a message has several', () => {
    expect(imageOpenLabel(3, 0)).toBe('Open image 1 of 3');
    expect(imageOpenLabel(3, 1)).toBe('Open image 2 of 3');
    expect(imageOpenLabel(3, 2)).toBe('Open image 3 of 3');
  });
});
