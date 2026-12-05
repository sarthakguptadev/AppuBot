import { describe, expect, it } from 'vitest';
import { closedBots, setBotOpen, shownFromRow, threadShown } from './openBots';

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

  it('stay closed when a bot row opens its chat', () => {
    const launched = threadShown(closedBots(), 'thr_a', 'bot_a');
    const fromRow = shownFromRow(launched, 'thr_b');
    expect(threadShown(fromRow, 'thr_b', 'bot_b').open.size).toBe(0);
  });

  it('still open for a thread opened elsewhere after a row click', () => {
    let s = threadShown(closedBots(), 'thr_a', 'bot_a');
    s = threadShown(shownFromRow(s, 'thr_b'), 'thr_b', 'bot_b');
    expect([...threadShown(s, 'thr_c', 'bot_c').open]).toEqual(['bot_c']);
  });

  it('keep an open bot open when its row is clicked', () => {
    let s = setBotOpen(threadShown(closedBots(), 'thr_a', 'bot_a'), 'bot_b', true);
    s = threadShown(shownFromRow(s, 'thr_b'), 'thr_b', 'bot_b');
    expect([...s.open]).toEqual(['bot_b']);
  });

  it('open and close by hand', () => {
    const open = setBotOpen(closedBots(), 'bot_a', true);
    expect([...open.open]).toEqual(['bot_a']);
    expect(setBotOpen(open, 'bot_a', true)).toBe(open);
    expect(setBotOpen(open, 'bot_a', false).open.size).toBe(0);
  });
});
