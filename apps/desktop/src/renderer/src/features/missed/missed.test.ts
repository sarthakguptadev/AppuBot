/** The missed routine's card: to whom, how often, and words that are true. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrainStatus, CloudAccountView, MissedRun } from '@appubot/protocol';
import { missedOffer, missedToSay, missedWords, putAway, useMissedSeen } from './missed';

const DAY = 86_400_000;
const NOW = new Date(2027, 0, 4, 12, 0).getTime();
const at = (h: number, m = 0, d = 4) => new Date(2027, 0, d, h, m).getTime();
const view = (o: Record<string, unknown> = {}) => ({ signedIn: true, paired: false, brain: true, brainWire: true, account: { id: 'acc', email: 'a@b.c', status: 'active' }, ...o }) as unknown as CloudAccountView;
const week = (cloudEndsAt: number | null, o: Partial<BrainStatus> = {}) => ({ plan: 'free', caps: { cloudEndsAt }, ...o }) as unknown as BrainStatus;
const run = (o: Partial<MissedRun> = {}): MissedRun => ({ routineId: 'r', botId: 'b', name: 'Morning trips', at: at(9), found: at(11, 39), why: 'off', ...o });

describe('what it offers', () => {
  it('the free week to someone who never had it, their bots to one whose week goes on, the plans after it', () => {
    expect(missedOffer(view(), week(null), NOW)).toBe('start');
    expect(missedOffer(view(), week(NOW + DAY), NOW)).toBe('bring');
    expect(missedOffer(view(), week(NOW - DAY), NOW)).toBe('plans');
    expect(missedOffer(view(), week(null, { week: 'none' }), NOW)).toBe('plans');
  });
  it('nothing on a plan, one on hold, or a team’s', () => {
    const plan = (status: string) => view({ account: { id: 'acc', email: 'a@b.c', status: status === 'on_hold' ? 'on_hold' : 'active', subscription: { status, plan: 'pro' } } });
    expect(missedOffer(plan('active'), week(null, { plan: 'pro' }), NOW)).toBeNull();
    expect(missedOffer(plan('on_hold'), week(null), NOW)).toBeNull();
    expect(missedOffer(view({ teams: [{ team: { id: 't' } }] }), week(null), NOW)).toBeNull();
  });
  it('nothing where the account has no new cloud, is signed out, or isn’t read yet', () => {
    expect(missedOffer(view({ brain: undefined, brainWire: undefined }), week(null), NOW)).toBeNull();
    expect(missedOffer(view({ brain: false }), week(null), NOW)).toBeNull();
    expect(missedOffer(null, week(null), NOW)).toBeNull();
    expect(missedOffer(view(), null, NOW)).toBeNull();
  });
});

describe('how often', () => {
  const kept = new Map<string, string>();
  beforeEach(() => { kept.clear(); vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } }); useMissedSeen.setState({ at: 0, never: undefined }); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('once a day, however many more are missed', () => {
    expect(missedToSay([run()], { at: 0 }, NOW)).toHaveLength(1);
    expect(missedToSay([run({ found: NOW - 1 })], { at: at(8) }, NOW)).toEqual([]);
    expect(missedToSay([run()], { at: at(20, 0, 3) }, NOW)).toHaveLength(1);
  });
  it('not what was said already, nor old news', () => {
    expect(missedToSay([run({ found: at(19, 0, 3) })], { at: at(20, 0, 3) }, NOW)).toEqual([]);
    expect(missedToSay([run({ found: NOW - DAY })], { at: 0 }, NOW)).toEqual([]);
    expect(missedToSay(undefined, { at: 0 }, NOW)).toEqual([]);
  });
  it('never again once told so', () => {
    putAway(true);
    expect(useMissedSeen.getState().never).toBe(true);
    expect(JSON.parse(kept.get('appubot.missedRoutines')!)).toMatchObject({ never: true });
    expect(missedToSay([run({ found: Date.now() + 9 * DAY })], useMissedSeen.getState(), Date.now() + 9 * DAY + 1)).toEqual([]);
  });
});

describe('its words', () => {
  const words = (...r: MissedRun[]) => missedWords(r, NOW);
  it('names the routine, its time and why', () => {
    expect(words(run()).title).toBe('Morning trips didn’t run');
    expect(words(run()).line).toMatch(/^9:00.* · Your computer was off$/);
    expect(words(run({ why: 'closed' })).line).toMatch(/ · AppuBot was closed$/);
    // another day's says so
    expect(words(run({ at: at(9, 0, 2) })).line).toMatch(/^Sat/);
  });
  it('says late of one that ran after all', () => {
    const w = words(run({ ranAt: at(11, 40), why: 'asleep' }));
    expect(w.title).toMatch(/^Morning trips ran late at 11:40/);
    expect(w.line).toMatch(/^9:00.* · Your computer was asleep$/);
  });
  it('counts several, those that did not run first, with a reason true of all', () => {
    const [a, b, c] = [run({ routineId: 'a' }), run({ routineId: 'b', why: 'closed' }), run({ routineId: 'c', why: 'asleep', ranAt: NOW })];
    expect(words(a, a)).toEqual({ title: '2 routines didn’t run', line: 'Your computer was off' });
    expect(words(a, b, c)).toEqual({ title: '2 routines didn’t run', line: 'AppuBot was closed' });
    expect(words(c, c)).toEqual({ title: '2 routines ran late', line: 'Your computer was asleep' });
    expect(words(c, { ...b, ranAt: NOW }).line).toBe('');
  });
});
