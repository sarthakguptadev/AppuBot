import { describe, expect, it } from 'vitest';
import type { BrainStatus } from '@appubot/protocol';
import { brainDaysLeft, brainMeters, brainOffer } from './brainUsage';

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const MB = 1024 * 1024;

function free(o: { endsIn?: number; messages?: number; storage?: number; computerLeft?: number } = {}): BrainStatus {
  return {
    enabled: true, plan: 'free',
    caps: { messagesPerDay: 50, aiMessagesPerDay: 20, historyDays: 7, brainStorageBytes: 20 * MB, storageBytes: 200 * MB, versions: 1, uploadMaxBytes: 10 * MB, computer: { cpu: 2, memory: 4096 }, computerMsLeft: o.computerLeft ?? 35 * 60_000, cloudEndsAt: NOW + (o.endsIn ?? 4.5 * DAY), channels: false },
    usage: { messagesToday: o.messages ?? 10, aiMessagesToday: 3, storageBytes: o.storage ?? 40 * MB, brainStorageBytes: 0, computerMsUsed: 25 * 60_000 },
    home: null,
  };
}

describe('brainMeters', () => {
  it('a free plan: the week and storage; messages and computer time are never counted', () => {
    const m = brainMeters(free(), NOW);
    expect(m.map((x) => x.id)).toEqual(['freeWeek', 'storage']);
    expect(m.find((x) => x.id === 'storage')).toMatchObject({ left: 80, tone: 'ok' });
  });
  it('a paid plan has no week', () => {
    const s = free();
    s.plan = 'pro';
    s.caps = { ...s.caps!, cloudEndsAt: null, computerMsLeft: null, aiMessagesPerDay: null };
    expect(brainMeters(s, NOW).map((x) => x.id)).toEqual(['storage']);
  });
  it('nothing while the brain is off', () => {
    expect(brainMeters({ enabled: false, plan: null, caps: null, usage: null, home: null }, NOW)).toEqual([]);
  });
});

describe('brainOffer', () => {
  it('none mid-week with room left', () => {
    expect(brainOffer({ status: free() }, NOW)).toBeNull();
    expect(brainDaysLeft(free(), NOW)).toBe(5);
  });
  it('the week ending, then over', () => {
    expect(brainOffer({ status: free({ endsIn: 1.2 * DAY }) }, NOW)).toEqual({ kind: 'ending', daysLeft: 2 });
    expect(brainOffer({ status: free({ endsIn: -1 }) }, NOW)).toEqual({ kind: 'ended' });
    expect(brainOffer({ status: free(), error: 'free_ended' }, NOW)).toEqual({ kind: 'ended' });
  });
  it('a plan chosen since ends the notice about the week before it', () => {
    const notice = { v: 1, code: 'free_ended', at: NOW } as never;
    expect(brainOffer({ status: free(), notice }, NOW)).toEqual({ kind: 'ended' });
    expect(brainOffer({ status: { ...free(), plan: 'starter' }, notice, error: 'free_ended' }, NOW)).toBeNull();
  });
  it('a cap used up comes before the week ending', () => {
    expect(brainOffer({ status: free({ storage: 200 * MB, endsIn: DAY }) }, NOW)).toEqual({ kind: 'limit', limit: 'storage' });
    expect(brainOffer({ status: free({ messages: 50 }) }, NOW)).toBeNull();
  });
});
