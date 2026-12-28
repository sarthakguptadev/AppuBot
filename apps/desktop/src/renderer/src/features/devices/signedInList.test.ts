import { describe, expect, it } from 'vitest';
import type { Device } from '@appubot/protocol';
import { logoOf, longAgo, placeText, signedInHere } from './signedInList';

const NOW = Date.parse('2026-12-28T12:00:00Z');
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const device = (id: string, o: Partial<Device> = {}): Device => ({ id, name: 'Safari on Mac', platform: 'web', role: 'owner', pairedAt: NOW - 9 * DAY, lastSeenAt: NOW - DAY, online: false, ...o });

describe('where a person is signed in', () => {
  it('puts this one first, then those open, then the ones seen last, and leaves out other people’s', () => {
    const list = [device('old', { lastSeenAt: NOW - 5 * DAY }), device('open', { online: true }), device('theirs', { mine: false, online: true }), device('self', { lastSeenAt: NOW - 8 * DAY }), device('new', { mine: true })];
    expect(signedInHere(list, 'self').map((d) => d.id)).toEqual(['self', 'open', 'new', 'old']);
  });

  it('has a logo by the browser it said, else by the name an older page gave it', () => {
    expect(logoOf(device('a', { browser: { name: 'Brave' } }))).toBe('brave');
    expect(logoOf(device('b'))).toBe('safari');
    expect(logoOf(device('c', { name: 'Studio', browser: { name: 'Chrome', version: '143' } }))).toBe('chrome');
    expect(logoOf(device('d', { name: 'Browser on Linux' }))).toBeNull();
    expect(logoOf(device('e', { name: 'Samsung Internet on Android', browser: { name: 'Samsung Internet' } }))).toBeNull();
  });

  it('says the place in the person’s language, a city that is its country once', () => {
    expect(placeText({ city: 'Bengaluru', country: 'IN' }, 'en')).toBe('Bengaluru, India');
    expect(placeText({ city: 'Köln', country: 'DE' }, 'de')).toBe('Köln, Deutschland');
    expect(placeText({ city: 'Singapore', country: 'SG' }, 'en')).toBe('Singapore');
    expect(placeText({ country: 'IN' }, 'en')).toBe('India');
    expect(placeText({ country: '?' }, 'en')).toBe('');
    expect(placeText(undefined, 'en')).toBe('');
  });

  it('says how long ago in words, and the date after a month', () => {
    expect(longAgo(NOW - 5000, NOW, 'en')).toBe('1 minute ago');
    expect(longAgo(NOW - 3 * 60 * MIN, NOW, 'en')).toBe('3 hours ago');
    expect(longAgo(NOW - 5 * DAY, NOW, 'en')).toBe('5 days ago');
    expect(longAgo(Date.parse('2026-10-05T12:00:00Z'), NOW, 'en')).toBe('Oct 5');
    expect(longAgo(Date.parse('2025-10-05T12:00:00Z'), NOW, 'en')).toBe('Oct 5, 2025');
  });
});
