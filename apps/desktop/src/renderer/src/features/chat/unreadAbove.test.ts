import { describe, expect, it } from 'vitest';
import { clearOfToasts, repliesFrom, unreadPlace } from './unreadAbove';

describe('unread replies above the view', () => {
  it('counts the replies from the first unread one on', () => {
    const list = [{ id: 'a', role: 'agent' as const }, { id: 'b', role: 'agent' as const }, { id: 'c', role: 'user' as const }, { id: 'd', role: 'agent' as const }];
    expect(repliesFrom(list, 'b')).toBe(2);
    expect(repliesFrom(list, 'd')).toBe(1);
    expect(repliesFrom(list, 'gone')).toBe(0);
  });

  it('goes under the toasts when it would run beside or behind them, and stays put otherwise', () => {
    const pill = { left: 520, right: 820, top: 72, bottom: 104 };
    expect(clearOfToasts(pill, null)).toBe(0);
    expect(clearOfToasts(pill, { left: 824, right: 1184, top: 64, bottom: 0 + 64 })).toBe(0);
    expect(clearOfToasts(pill, { left: 800, right: 1160, top: 64, bottom: 184 })).toBe(120);
    expect(clearOfToasts(pill, { left: 900, right: 1260, top: 64, bottom: 184 })).toBe(0);
    expect(clearOfToasts({ ...pill, top: 200, bottom: 232 }, { left: 800, right: 1160, top: 64, bottom: 184 })).toBe(0);
  });

  it('is above when scrolled past or not drawn, seen once its top is in view', () => {
    const view = { top: 100, bottom: 700 };
    expect(unreadPlace({ top: 40 }, view)).toBe('above');
    expect(unreadPlace(null, view)).toBe('above');
    expect(unreadPlace({ top: 100 }, view)).toBe('seen');
    expect(unreadPlace({ top: 650 }, view)).toBe('seen');
    expect(unreadPlace({ top: 900 }, view)).toBe('below');
  });
});
