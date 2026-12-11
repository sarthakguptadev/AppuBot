import { describe, expect, it, vi } from 'vitest';
import { AGAIN_MS, HOLD_MS, quitHold } from './quitHold';

function setup() {
  vi.useFakeTimers();
  const d = { show: vi.fn(), hide: vi.fn(), quit: vi.fn(), setTimer: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimer: (t: ReturnType<typeof setTimeout>) => clearTimeout(t) };
  return { d, h: quitHold(d) };
}

describe('holding ⌘Q to quit', () => {
  it('shows the hint on the first press and quits once held long enough', () => {
    const { d, h } = setup();
    h.press();
    expect(d.show).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(HOLD_MS - 1);
    expect(d.quit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(d.quit).toHaveBeenCalledTimes(1);
    expect(d.hide).toHaveBeenCalledTimes(1);
    expect(h.state()).toBe('idle');
  });

  it('does not quit when let go early, and the hint goes a moment later', () => {
    const { d, h } = setup();
    h.press();
    vi.advanceTimersByTime(300);
    h.release();
    expect(d.hide).not.toHaveBeenCalled();
    vi.advanceTimersByTime(AGAIN_MS);
    expect(d.hide).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(HOLD_MS);
    expect(d.quit).not.toHaveBeenCalled();
    expect(h.state()).toBe('idle');
  });

  it('quits on a second press soon after letting go', () => {
    const { d, h } = setup();
    h.press();
    h.release();
    vi.advanceTimersByTime(AGAIN_MS - 1);
    h.press();
    expect(d.quit).toHaveBeenCalledTimes(1);
  });

  it('starts over on a second press after the hint went', () => {
    const { d, h } = setup();
    h.press();
    h.release();
    vi.advanceTimersByTime(AGAIN_MS);
    h.press();
    expect(d.quit).not.toHaveBeenCalled();
    expect(d.show).toHaveBeenCalledTimes(2);
    expect(h.state()).toBe('held');
  });

  it('a repeated press while held changes nothing, and losing focus cancels', () => {
    const { d, h } = setup();
    h.press();
    h.press();
    expect(d.show).toHaveBeenCalledTimes(1);
    h.cancel();
    expect(d.hide).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(HOLD_MS * 2);
    expect(d.quit).not.toHaveBeenCalled();
  });
});
