import { describe, expect, it } from 'vitest';
import { SERVER_CHECK_FRESH_MS, SERVER_LATE_MS, SERVER_SLOW_MS, countBadge, serverSignal, unreadChats } from './serverSignal';

const NOW = 1_800_000_000_000;
const srv = (online: boolean, lastSeenAt?: number, extra: object = {}) => ({ server: { hostName: 'box', specs: { cpu: 2, memoryMb: 4096, diskGb: 40, os: 'Debian 12' }, online, ...(lastSeenAt !== undefined ? { lastSeenAt } : {}) }, ...extra });

describe('serverSignal', () => {
  it('reads the account: online, offline, and slow once a heartbeat was missed', () => {
    expect(serverSignal(srv(true, NOW - 30_000), { now: NOW, readAt: NOW })).toBe('online');
    expect(serverSignal(srv(true, NOW - SERVER_LATE_MS), { now: NOW, readAt: NOW })).toBe('online');
    expect(serverSignal(srv(true, NOW - SERVER_LATE_MS - 1), { now: NOW, readAt: NOW })).toBe('slow');
    expect(serverSignal(srv(false, NOW - 3_600_000), { now: NOW, readAt: NOW })).toBe('offline');
    expect(serverSignal(srv(true), { now: NOW, readAt: NOW })).toBe('online');
  });

  it('measures a heartbeat against when the account was read, not the clock now', () => {
    expect(serverSignal(srv(true, NOW - 60_000), { now: NOW + 10 * 60_000, readAt: NOW })).toBe('online');
    expect(serverSignal(srv(true, NOW - 60_000), { now: NOW + SERVER_LATE_MS })).toBe('slow');
  });

  it('has no dot for a paused server', () => {
    expect(serverSignal(srv(true, NOW, { status: 'on_hold' }), { now: NOW })).toBeNull();
    expect(serverSignal(srv(true, NOW, { computer: { state: 'suspended', noticeSeq: 0 } }), { now: NOW, check: { at: NOW, ok: false } })).toBeNull();
  });

  it('takes the app’s own check while it is fresh', () => {
    const readAt = NOW - 60_000;
    expect(serverSignal(srv(true, readAt), { now: NOW, readAt, check: { at: NOW - 1000, ok: false } })).toBe('offline');
    expect(serverSignal(srv(true, readAt), { now: NOW, readAt, check: { at: NOW - 1000, ok: true, ms: SERVER_SLOW_MS + 1 } })).toBe('slow');
    expect(serverSignal(srv(true, readAt), { now: NOW, readAt, check: { at: NOW - 1000, ok: true, ms: SERVER_SLOW_MS } })).toBe('online');
    // an answer beats an older read that said offline, and a late heartbeat
    expect(serverSignal(srv(false, readAt - 600_000), { now: NOW, readAt, check: { at: NOW - 1000, ok: true, ms: 200 } })).toBe('online');
    expect(serverSignal(srv(true, readAt - SERVER_LATE_MS - 1), { now: NOW, readAt, check: { at: NOW - 1000, ok: true, ms: 200 } })).toBe('online');
  });

  it('lets a later read that says offline overrule an answer, and a stale check lapse', () => {
    expect(serverSignal(srv(false, NOW - 600_000), { now: NOW, readAt: NOW, check: { at: NOW - 60_000, ok: true, ms: 200 } })).toBe('offline');
    expect(serverSignal(srv(true, NOW - 30_000), { now: NOW, readAt: NOW, check: { at: NOW - SERVER_CHECK_FRESH_MS, ok: false } })).toBe('online');
    expect(serverSignal(srv(true, NOW - 30_000), { now: NOW, readAt: NOW, check: { at: NOW - SERVER_CHECK_FRESH_MS + 1, ok: false } })).toBe('offline');
  });
});

describe('unreadChats and countBadge', () => {
  it('counts a computer’s chats with a reply not seen', () => {
    expect(unreadChats([{ id: 'a' }, { id: 'b' }, { id: 'c' }], { a: true, c: 'msg_1', z: true })).toBe(2);
    expect(unreadChats(undefined, { a: true })).toBe(0);
    expect(unreadChats([{ id: 'a' }], {})).toBe(0);
  });
  it('shows up to 9, then 9+', () => {
    expect(countBadge(0)).toBeNull();
    expect(countBadge(1)).toBe('1');
    expect(countBadge(9)).toBe('9');
    expect(countBadge(12)).toBe('9+');
  });
});
