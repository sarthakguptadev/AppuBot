import { describe, expect, it } from 'vitest';
import { edgesOf, fadeMask, fadeStyle } from './scrollEdges';

describe('scroll fades', () => {
  it('fades whichever end has more to scroll to', () => {
    expect(edgesOf({ scrollTop: 0, scrollHeight: 400, clientHeight: 400 })).toEqual({ top: false, bottom: false });
    expect(edgesOf({ scrollTop: 0, scrollHeight: 900, clientHeight: 400 })).toEqual({ top: false, bottom: true });
    expect(edgesOf({ scrollTop: 200, scrollHeight: 900, clientHeight: 400 })).toEqual({ top: true, bottom: true });
    expect(edgesOf({ scrollTop: 500, scrollHeight: 900, clientHeight: 400 })).toEqual({ top: true, bottom: false });
    // fractional sizes at the very end
    expect(edgesOf({ scrollTop: 499.5, scrollHeight: 900, clientHeight: 400 })).toEqual({ top: true, bottom: false });
  });

  it('masks only the ends that fade', () => {
    expect(fadeMask({ top: false, bottom: false })).toBeUndefined();
    expect(fadeMask({ top: false, bottom: true })).toBe('linear-gradient(to bottom, #000 0, #000 calc(100% - 18px), transparent 100%)');
    expect(fadeMask({ top: true, bottom: false }, 12)).toBe('linear-gradient(to bottom, transparent 0, #000 12px, #000 100%)');
    expect(fadeStyle({ top: false, bottom: false })).toEqual({});
    expect(fadeStyle({ top: true, bottom: true }).WebkitMaskImage).toContain('transparent 100%');
  });
});
