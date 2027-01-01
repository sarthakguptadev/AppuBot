import { describe, expect, it } from 'vitest';
import type { CloudAccountView } from '@appubot/protocol';
import type { ComputerEntry } from './computers';
import { botsHome, listedBots, mayBring, mayBringBack, oneListOn, oneListPlaces, oneListed, plansTakeBots } from './oneList';

const mac = (o: Partial<ComputerEntry> = {}) => ({ key: 'local', kind: 'local', name: 'This Mac', current: false, pending: false, ...o }) as ComputerEntry;
const cloud = (o: Partial<ComputerEntry> = {}) => ({ key: 'cloud', kind: 'cloud', name: 'AppuBot Cloud', current: true, pending: false, ...o }) as ComputerEntry;
const NEW = { signedIn: true, brain: true, brainWire: true } as unknown as CloudAccountView;

describe('the bot this computer made by itself', () => {
  const starter: { id: string; starter?: boolean } = { id: 'a', starter: true };
  const mine: typeof starter = { id: 'b' };
  it('is left out where the person’s bots are the account’s, and shown where they are here', () => {
    expect(listedBots(mac(), [starter, mine], 'account')).toEqual([mine]);
    expect(listedBots(mac(), [starter, mine], 'here')).toEqual([starter, mine]);
    expect(listedBots(cloud(), [starter], 'account')).toEqual([starter]);
  });
});

describe('one list of bots', () => {
  it('is never on for an account whose backend doesn’t say it has the new cloud', () => {
    expect(oneListOn(null)).toBe(false);
    expect(oneListOn({ signedIn: true } as CloudAccountView)).toBe(false);
    expect(botsHome({ signedIn: true } as CloudAccountView, Date.now())).toBe('here');
  });
  it('is on where the account has the new cloud and still one of today’s computers, and off where it only has that computer', () => {
    const computer = { state: 'running', computer: { id: 'vm' }, noticeSeq: 0 };
    const paid = { id: 'acc', status: 'active', subscription: { status: 'active', plan: 'pro' } };
    const both = { ...NEW, account: paid, computer } as unknown as CloudAccountView;
    expect(oneListOn(both)).toBe(true);
    expect(botsHome(both, null)).toBe('account');
    expect(mayBring(both, null)).toBe(true);
    expect(oneListed(both, [mac(), cloud()], { home: 'account', botsHere: false }).map((c) => c.key)).toEqual(['cloud']);
    // no computers button, unless a server of theirs is a place apart
    expect(oneListPlaces(both, [mac(), cloud()])).toEqual([]);
    expect(oneListPlaces(both, [mac(), cloud(), cloud({ key: 'server:x', team: 's:x', server: 'online', current: false })]).map((c) => c.key)).toEqual(['cloud', 'server:x']);
    const only = { signedIn: true, account: paid, computer } as unknown as CloudAccountView;
    expect(oneListOn(only)).toBe(false);
    expect(botsHome(only, null)).toBe('here');
    expect(mayBring(only, null)).toBe(false);
  });
  it('a plan of their own takes the bots of this computer by itself, not one that is running out, nor the free week', () => {
    const on = (sub: object | undefined, o: object = {}) => plansTakeBots({ ...NEW, account: { id: 'acc', status: 'active', ...(sub ? { subscription: sub } : {}) }, ...o } as unknown as CloudAccountView);
    expect(on({ status: 'active', plan: 'pro' })).toBe(true);
    expect(on({ status: 'active', plan: 'pro', cancelAtPeriodEnd: true })).toBe(false);
    expect(on({ status: 'on_hold', plan: 'pro' })).toBe(false);
    expect(on(undefined)).toBe(false);
    expect(on({ status: 'active', plan: 'pro' }, { brain: undefined })).toBe(false);
  });
  it('has this computer only while it holds bots of the person’s own', () => {
    const keys = (botsHere: boolean, home: 'account' | 'here') => oneListed(NEW, [mac(), cloud()], { home, botsHere }).map((c) => c.key);
    expect(keys(false, 'here')).toContain('local');
    expect(keys(true, 'account')).toContain('local');
    expect(keys(false, 'account')).not.toContain('local');
  });
});

describe('the way back to this computer', () => {
  const NOW = 1_800_000_000_000;
  const DAY = 86_400_000;
  const week = { ...NEW, account: { id: 'acc' } } as unknown as CloudAccountView;
  const paid = { ...NEW, account: { id: 'acc', subscription: { status: 'active' } } } as unknown as CloudAccountView;
  const held = { signedIn: true, brainHeld: true, computer: { state: 'none' }, account: { id: 'acc', status: 'on_hold', subscription: { status: 'on_hold' } } } as unknown as CloudAccountView;
  const ends = (at: number, keptUntil?: number) => ({ caps: { cloudEndsAt: at }, ...(keptUntil ? { keptUntil } : {}) }) as never;

  it('is there in the free week, and after it only while the cloud still has the bots', () => {
    expect(mayBringBack(week, ends(NOW + DAY), '', NOW)).toBe(true);
    expect(mayBringBack(week, ends(NOW - DAY, NOW + 1000), '', NOW)).toBe(true);
    expect(mayBringBack(week, ends(NOW - DAY), '', NOW)).toBe(false);
  });
  it('is there for a plan on hold, never for one that runs or a week not begun', () => {
    expect(mayBringBack(held, null, '', NOW)).toBe(true);
    expect(mayBringBack(paid, null, '', NOW)).toBe(false);
    expect(mayBringBack(week, { caps: null } as never, '', NOW)).toBe(false);
  });
  it('is never there on a backend without the new cloud', () => {
    expect(mayBringBack({ ...held, brainHeld: undefined }, null, '', NOW)).toBe(false);
    expect(mayBringBack({ signedIn: true, account: { id: 'acc' }, computer: { state: 'running' } } as unknown as CloudAccountView, ends(NOW + DAY), '', NOW)).toBe(false);
  });
  it('once they are back they live here, until a plan runs the cloud or another account signs in', () => {
    expect(botsHome(week, NOW + DAY, 'acc')).toBe('here');
    expect(mayBringBack(week, ends(NOW + DAY), 'acc', NOW)).toBe(false);
    expect(botsHome(paid, null, 'acc')).toBe('account');
    expect(botsHome(week, NOW + DAY, 'someone else')).toBe('account');
  });
});
