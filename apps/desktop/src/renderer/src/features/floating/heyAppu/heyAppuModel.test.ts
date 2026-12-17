import { describe, expect, it } from 'vitest';
import { HeyAppuRunStatus, heyAppuIdle, type HeyAppuState, type HeyAppuStep } from '@appubot/protocol';
import { en } from '@appubot/chat-core';
import { islandSize, islandState } from '../glanceModel';
import { ANNOUNCE_MS, Announcer, countdown, expired, hold, left, orbOf, pillAnswer, resultLook, sessionShows, shareLeft, stopBlindShows, visibleSteps, withTalk } from './heyAppuModel';

const notch = { notchWidth: 185, notchHeight: 32, band: 37, virtual: false };
const on = (patch: Partial<HeyAppuState>): HeyAppuState => ({ ...heyAppuIdle(true), ...patch });

describe('the session on the island', () => {
  it('shows while a run goes or its end shows, never while off or at rest', () => {
    expect(sessionShows(null)).toBe(false);
    expect(sessionShows(heyAppuIdle(true))).toBe(false);
    expect(sessionShows({ ...heyAppuIdle(false), status: 'working' })).toBe(false);
    for (const status of ['listening', 'heard', 'thinking', 'working', 'asking', 'answer', 'handed-off', 'paused', 'done', 'error'] as const) {
      expect(sessionShows(on({ status })), status).toBe(true);
    }
  });

  it('shows listening the moment the talk key opens the microphone, before main hears of it', () => {
    expect(withTalk(heyAppuIdle(true), 'opening')?.status).toBe('listening');
    expect(sessionShows(withTalk(heyAppuIdle(true), 'listening'))).toBe(true);
    const ended = withTalk(on({ status: 'done', result: { status: 'done' }, request: { text: 'scroll down', origin: 'voice' } as HeyAppuState['request'] }), 'listening');
    expect(ended?.result).toBeUndefined();
    expect(ended?.request).toBeUndefined();
    expect(ended?.heard).toBe('');
    // at rest, a run going, or off: main's state as it is
    expect(withTalk(heyAppuIdle(true), 'idle')?.status).toBe('idle');
    expect(withTalk(heyAppuIdle(true), 'hearing')?.status).toBe('idle');
    expect(withTalk(on({ status: 'working' }), 'listening')?.status).toBe('working');
    expect(withTalk(heyAppuIdle(false), 'listening')?.status).toBe('idle');
    expect(withTalk(null, 'listening')).toBeNull();
  });

  it('says Esc can’t stop it while the stop can’t see the window, until the run ends', () => {
    expect(stopBlindShows(on({ status: 'working' }))).toBe(false);
    expect(stopBlindShows(on({ status: 'working', stopBlind: 'elevated' }))).toBe(true);
    expect(stopBlindShows(on({ status: 'thinking', stopBlind: 'no-global-input' }))).toBe(true);
    /* a run refused for it says so in its result already */
    expect(stopBlindShows(on({ status: 'error', stopBlind: 'no-global-input', result: { status: 'denied', message: "Esc can't stop Hey Appu here" } }))).toBe(false);
    expect(en['heyAppu.stopBlind']).toBe('Esc can’t stop Hey Appu here');
  });

  it('outranks every bot: asks and news wait for the run to end', () => {
    expect(islandState({ bots: true, heyAppu: true, session: true, open: false, awake: true })).toBe('session');
    expect(islandState({ bots: true, heyAppu: true, session: true, open: true, awake: true })).toBe('session');
    expect(islandState({ bots: true, heyAppu: true, session: false, open: false, awake: true })).toBe('awake');
    expect(islandState({ bots: true, heyAppu: false, session: false, open: true, awake: false })).toBe('open');
  });

  it('rests in the housing with Hey Appu on and no bots, and shows nothing with neither', () => {
    expect(islandState({ bots: false, heyAppu: true, session: false, open: false, awake: false })).toBe('rest');
    expect(islandState({ bots: false, heyAppu: true, session: false, open: true, awake: false })).toBe('open');
    expect(islandState({ bots: false, heyAppu: false, session: false, open: true, awake: true })).toBe('none');
  });

  it('is the open panel’s size, its height the content’s', () => {
    expect(islandSize(notch, 'session', { content: 120 })).toEqual(islandSize(notch, 'open', { content: 120 }));
    expect(islandSize(notch, 'session', { content: 120 })).toEqual({ width: 432, height: 157 });
  });

  it('lights the band by status, with the mic while listening', () => {
    expect(orbOf('listening')).toBeNull();
    expect(orbOf('working')).toBe('working');
    expect(orbOf('asking')).toBe('waiting');
    expect(orbOf('paused')).toBe('waiting');
    expect(orbOf('answer')).toBe('done');
    expect(orbOf('error')).toBe('stopped');
    expect(orbOf('done', 'done')).toBe('done');
    expect(orbOf('done', 'stopped')).toBe('stopped');
    expect(orbOf('error', 'stuck')).toBe('stopped');
    expect(orbOf('handed-off', 'handed-off')).toBe('done');
  });
});

describe('steps and results', () => {
  const step = (n: number): HeyAppuStep => ({ cmdId: `c${n}`, label: `Step ${n}`, verb: 'click', state: 'done', at: n });
  it('lists the last four, newest last, and counts the rest', () => {
    expect(visibleSteps([step(1), step(2)])).toEqual({ shown: [step(1), step(2)], earlier: 0 });
    const many = visibleSteps([1, 2, 3, 4, 5, 6].map(step));
    expect(many.shown.map((s) => s.cmdId)).toEqual(['c3', 'c4', 'c5', 'c6']);
    expect(many.earlier).toBe(2);
  });

  it('has words for every way a run ends, in English', () => {
    for (const status of HeyAppuRunStatus.options) {
      const look = resultLook(status);
      expect(look.key in en, status).toBe(true);
    }
    expect(resultLook('done').tone).toBe('ok');
    expect(resultLook('stopped').tone).toBe('quiet');
    expect(resultLook('stuck').tone).toBe('fail');
  });
});

describe('the confirm pill’s countdown', () => {
  it('runs out after its seconds, and running out is No', () => {
    let c = countdown(3, 1_000);
    expect(left(c, 1_000)).toBe(3_000);
    expect(shareLeft(c, 2_500)).toBe(0.5);
    expect(expired(c, 3_999)).toBe(false);
    expect(expired(c, 4_000)).toBe(true);
    c = hold(c, false, 4_000);
    expect(pillAnswer({ shown: 'p1', pill: 'p1', answer: 'timeout' })).toEqual({ confirmId: 'p1', allow: false });
  });

  it('holds while the pointer is on it, and gives the held time back', () => {
    let c = countdown(3, 0);
    c = hold(c, true, 1_000);
    expect(left(c, 1_000)).toBe(2_000);
    expect(left(c, 60_000)).toBe(2_000);
    expect(expired(c, 60_000)).toBe(false);
    c = hold(c, false, 60_000);
    expect(left(c, 60_000)).toBe(2_000);
    expect(expired(c, 61_999)).toBe(false);
    expect(expired(c, 62_000)).toBe(true);
  });

  it('a second hold or release changes nothing', () => {
    const c = hold(countdown(3, 0), true, 500);
    expect(hold(c, true, 900)).toBe(c);
    const r = hold(c, false, 900);
    expect(hold(r, false, 1_200)).toBe(r);
  });

  it('sends nothing for a pill a change of state took away, or that another replaced', () => {
    expect(pillAnswer({ shown: undefined, pill: 'p1', answer: 'allow' })).toBeNull();
    expect(pillAnswer({ shown: 'p2', pill: 'p1', answer: 'allow' })).toBeNull();
    expect(pillAnswer({ shown: 'p2', pill: 'p1', answer: 'timeout' })).toBeNull();
    expect(pillAnswer({ shown: 'p1', pill: 'p1', answer: 'allow' })).toEqual({ confirmId: 'p1', allow: true });
    expect(pillAnswer({ shown: 'p1', pill: 'p1', answer: 'deny' })).toEqual({ confirmId: 'p1', allow: false });
  });
});

describe('screen-reader announcements', () => {
  it('says one at most every 1.5 s, the newest waiting one', () => {
    const a = new Announcer();
    expect(a.say('Click “Search”', false, 0)).toBe('Click “Search”');
    expect(a.say('Type “Goa”', false, 200)).toBeNull();
    expect(a.say('Press Return', false, 400)).toBeNull();
    expect(a.wait(400)).toBe(ANNOUNCE_MS - 400);
    expect(a.next(ANNOUNCE_MS - 1)).toBeNull();
    expect(a.next(ANNOUNCE_MS)).toBe('Press Return');
    expect(a.wait(ANNOUNCE_MS)).toBeNull();
  });

  it('puts a confirmation ahead: a later ordinary one never replaces it', () => {
    const a = new Announcer();
    a.say('Click “Message”', false, 0);
    expect(a.say('Click “Send”?', true, 300)).toBeNull();
    expect(a.say('Paused', false, 600)).toBeNull();
    expect(a.next(ANNOUNCE_MS)).toBe('Click “Send”?');
  });
});
