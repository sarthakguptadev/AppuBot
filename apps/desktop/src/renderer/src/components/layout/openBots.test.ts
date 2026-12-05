import { describe, expect, it } from 'vitest';
import { closedBots, setBotOpen, threadShown } from './openBots';

describe('the bots open in the sidebar', () => {
  it('are all closed when the app opens', () => {
    expect(closedBots().open.size).toBe(0);
  });

  it('stay closed for the thread the app opens on', () => {
    expect(threadShown(closedBots(), 'thr_a', 'bot_a').open.size).toBe(0);
    expect(threadShown(closedBots(), null, undefined).open.size).toBe(0);
  });

  it('open the bot of a thread opened after launch', () => {
    const launched = threadShown(closedBots(), 'thr_a', 'bot_a');
    expect([...threadShown(launched, 'thr_b', 'bot_b').open]).toEqual(['bot_b']);
  });

  it('open the bot of the first thread when the app opened on none', () => {
    const launched = threadShown(closedBots(), null, undefined);
    expect([...threadShown(launched, 'thr_a', 'bot_a').open]).toEqual(['bot_a']);
  });

  it('keep a bot closed by hand while its thread stays on screen', () => {
    let s = threadShown(threadShown(closedBots(), 'thr_a', 'bot_a'), 'thr_b', 'bot_b');
    s = setBotOpen(s, 'bot_b', false);
    expect(threadShown(s, 'thr_b', 'bot_b').open.size).toBe(0);
  });

  it('open and close by hand', () => {
    const open = setBotOpen(closedBots(), 'bot_a', true);
    expect([...open.open]).toEqual(['bot_a']);
    expect(setBotOpen(open, 'bot_a', true)).toBe(open);
    expect(setBotOpen(open, 'bot_a', false).open.size).toBe(0);
  });
});
