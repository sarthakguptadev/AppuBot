import { describe, expect, it } from 'vitest';
import { EARLY_PAUSE_MS, HELD_QUIET_MS, NOTHING_SAID_MS, TalkTurn, noiseOnly, talkKeysHeld, type TalkPort } from './talkTurn';

const RATE = 16_000;
const ms = (n: number) => Math.round((n / 1000) * RATE);

/** speech-like bursts (a 220 Hz tone with a syllable-rate swell) over faint noise */
function recording(plan: [kind: 'say' | 'quiet', ms: number][]): Int16Array {
  const pcm = new Int16Array(plan.reduce((n, [, d]) => n + ms(d), 0));
  let seed = 7;
  const noise = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed / 0x7fffffff - 0.5) * 20; };
  let at = 0;
  for (const [kind, d] of plan) {
    for (let i = 0; i < ms(d); i++) {
      const t = i / RATE;
      const swell = 0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * t);
      pcm[at + i] = Math.round(noise() + (kind === 'say' ? 6000 * swell * Math.sin(2 * Math.PI * 220 * t) : 0));
    }
    at += ms(d);
  }
  return pcm;
}

function setup(words: string[] = ['scroll down'], o: { early?: boolean; maxMs?: number } = {}) {
  const calls: string[] = [];
  const heard: number[] = [];
  const port: TalkPort & { started: string[] } = {
    started: [],
    listen: (phase, text) => calls.push(text ? `${phase}:${text}` : phase),
    start: async (text) => { port.started.push(text); calls.push(`start:${text}`); },
  };
  let n = 0;
  const turn = new TalkTurn({
    hear: async (pcm) => { heard.push(pcm.length); return words[Math.min(n++, words.length - 1)]!; },
    session: port, early: o.early ?? true, careful: false, maxMs: o.maxMs ?? 120_000,
  });
  /** feeds it as the mic does, 20 ms at a time */
  const feed = (pcm: Int16Array) => { for (let i = 0; i < pcm.length; i += 320) turn.push(pcm.subarray(i, i + 320)); };
  return { turn, port, calls, heard, feed };
}

const settle = () => new Promise((done) => setTimeout(done, 0));

describe('a push-to-talk turn', () => {
  it('sends nothing to the session before the key comes up but the words so far', async () => {
    const h = setup(['open notes and', 'make a list']);
    h.feed(recording([['quiet', 200], ['say', 1200], ['quiet', 400], ['say', 900]]));
    await settle();
    expect(h.port.started).toEqual([]);
    expect(h.calls).toEqual(['start', 'partial:open notes and']);
    expect(h.heard.length).toBeGreaterThan(0);
    expect(await h.turn.release()).toBe('open notes and make a list');
    expect(h.port.started).toEqual(['open notes and make a list']);
  });

  it('hears the last phrase in a pause before the key comes up, and uses it when nothing audible followed', async () => {
    const h = setup(['scroll down']);
    h.feed(recording([['quiet', 200], ['say', 600], ['quiet', EARLY_PAUSE_MS + 60]]));
    expect(h.heard).toHaveLength(1);
    expect(await h.turn.release()).toBe('scroll down');
    expect(h.turn.usedEarly).toBe(true);
    expect(h.heard).toHaveLength(1);
  });

  it('throws the early words away when speech follows, and hears the rest with it', async () => {
    const h = setup(['scroll', 'scroll down a lot']);
    h.feed(recording([['quiet', 200], ['say', 400], ['quiet', 280], ['say', 500], ['quiet', 60]]));
    expect(h.heard).toHaveLength(1);
    expect(await h.turn.release()).toBe('scroll down a lot');
    expect(h.turn.usedEarly).toBe(false);
    expect(h.heard).toHaveLength(2);
    expect(h.port.started).toEqual(['scroll down a lot']);
  });

  it('hears nothing early when speech is heard by a service, only at the end', async () => {
    const h = setup(['scroll down'], { early: false });
    h.feed(recording([['quiet', 200], ['say', 400], ['quiet', 280]]));
    expect(h.heard).toHaveLength(0);
    expect(await h.turn.release()).toBe('scroll down');
    expect(h.heard).toHaveLength(1);
  });

  it('never sends silence to be heard, and starts nothing', async () => {
    const h = setup();
    h.feed(recording([['quiet', 2000]]));
    expect(await h.turn.release()).toBe('');
    expect(h.heard).toHaveLength(0);
    expect(h.calls).toEqual(['start', 'end']);
  });

  it.each(['[coughs]', '(music)', 'Hmm.', 'uh um', '*sigh*', 'Thank you.', '♪♪'])('%s plans nothing', async (said) => {
    const h = setup([said]);
    h.feed(recording([['quiet', 200], ['say', 500], ['quiet', 100]]));
    expect(await h.turn.release()).toBe('');
    expect(h.port.started).toEqual([]);
    expect(h.calls.at(-1)).toBe('end');
  });

  it('a tap ends once the speech is over, a held key only when it comes up, and every turn at its cap', () => {
    const h = setup();
    h.feed(recording([['quiet', 200], ['say', 600], ['quiet', 500]]));
    expect(h.turn.over(false)).toBe(false);
    h.feed(recording([['quiet', 1200]]));
    expect(h.turn.over(false)).toBe(true);
    expect(h.turn.over(true)).toBe(false);
    const quiet = setup();
    quiet.feed(recording([['quiet', 3000]]));
    expect(quiet.turn.over(false)).toBe(false);
    quiet.feed(recording([['quiet', 5100]]));
    expect(quiet.turn.over(false)).toBe(true);
    const capped = setup([], { maxMs: 1000 });
    capped.feed(recording([['say', 1020]]));
    expect(capped.turn.over(true)).toBe(true);
  });

  it('a held turn whose keys are never seen coming up still ends: on a long quiet after speech, or with nothing said', () => {
    const h = setup();
    h.feed(recording([['quiet', 200], ['say', 600], ['quiet', HELD_QUIET_MS - 300]]));
    expect(h.turn.over(true)).toBe(false);
    h.feed(recording([['quiet', 600]]));
    expect(h.turn.over(true)).toBe(true);
    const quiet = setup();
    quiet.feed(recording([['quiet', NOTHING_SAID_MS + 100]]));
    expect(quiet.turn.over(true)).toBe(true);
  });

  it('a held turn whose keys are watched ends only when they come up, however long the quiet, or at its cap', () => {
    const h = setup();
    h.feed(recording([['quiet', 200], ['say', 600], ['quiet', HELD_QUIET_MS + 3000]]));
    expect(h.turn.over(true, true)).toBe(false);
    expect(h.turn.over(true, false)).toBe(true);
    const quiet = setup();
    quiet.feed(recording([['quiet', NOTHING_SAID_MS + 100]]));
    expect(quiet.turn.over(true, true)).toBe(false);
    const capped = setup([], { maxMs: 1000 });
    capped.feed(recording([['quiet', 1020]]));
    expect(capped.turn.over(true, true)).toBe(true);
  });

  it('knows a talk key is held while all its modifiers are', () => {
    expect(talkKeysHeld('Control+Shift+Space', ['control', 'shift'])).toBe(true);
    expect(talkKeysHeld('Control+Shift+Space', ['shift'])).toBe(false);
    expect(talkKeysHeld('Control+Shift+Space', [])).toBe(false);
    expect(talkKeysHeld('Command+Shift+Space', ['command', 'shift', 'fn'])).toBe(true);
    expect(talkKeysHeld('Alt+Space', ['alt'])).toBe(true);
    expect(talkKeysHeld('Option+Space', ['control'])).toBe(false);
    expect(talkKeysHeld('CommandOrControl+Space', ['command'])).toBe(true);
    expect(talkKeysHeld('F5', [])).toBeNull();
  });

  it('a cancelled turn sends nothing', async () => {
    const h = setup();
    h.feed(recording([['quiet', 200], ['say', 600]]));
    h.turn.cancel();
    expect(await h.turn.release()).toBe('');
    expect(h.port.started).toEqual([]);
    expect(h.calls).toEqual(['start', 'end']);
  });
});

describe('noise only', () => {
  it('keeps real words, a stop word included', () => {
    for (const t of ['stop', 'stop stop stop', 'scroll down', 'रुको', 'ok']) expect(noiseOnly(t), t).toBe(false);
  });
});
