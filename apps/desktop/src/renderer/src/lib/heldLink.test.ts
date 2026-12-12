import { describe, expect, it, vi } from 'vitest';
import { followHeld, followWhenReady } from './heldLink';

describe('a link that comes mid-setup', () => {
  it('is followed at once when the app is ready', () => {
    const go = vi.fn();
    followWhenReady(() => true, go);
    expect(go).toHaveBeenCalledTimes(1);
  });

  it('is held until setup is done, then followed once', () => {
    const go = vi.fn();
    followWhenReady(() => false, go);
    expect(go).not.toHaveBeenCalled();
    followHeld();
    followHeld();
    expect(go).toHaveBeenCalledTimes(1);
  });

  it('keeps only the last one', () => {
    const first = vi.fn();
    const last = vi.fn();
    followWhenReady(() => false, first);
    followWhenReady(() => false, last);
    followHeld();
    expect(first).not.toHaveBeenCalled();
    expect(last).toHaveBeenCalledTimes(1);
  });
});
