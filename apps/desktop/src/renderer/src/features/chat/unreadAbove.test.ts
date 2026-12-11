import { describe, expect, it } from 'vitest';
import { repliesFrom, unreadPlace } from './unreadAbove';

describe('unread replies above the view', () => {
  it('counts the replies from the first unread one on', () => {
    const list = [{ id: 'a', role: 'agent' as const }, { id: 'b', role: 'agent' as const }, { id: 'c', role: 'user' as const }, { id: 'd', role: 'agent' as const }];
    expect(repliesFrom(list, 'b')).toBe(2);
    expect(repliesFrom(list, 'd')).toBe(1);
    expect(repliesFrom(list, 'gone')).toBe(0);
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
