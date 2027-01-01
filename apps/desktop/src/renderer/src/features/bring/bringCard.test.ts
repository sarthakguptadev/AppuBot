/** What the card says after the bots went by themselves, and that nothing is said twice. */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/i18n', async (real) => ({ ...(await real<object>()), machineParams: () => ({ machine: 'Mac' }) }));
const { resultWords } = await import('./BringCard');
const { worthTelling } = await import('./auto');

const item = (name: string, o: object = {}) => ({ key: `bot:${name}`, kind: 'bot', id: name, name, status: 'done', part: 1, quiet: [], ...o }) as never;
const stays = { status: 'stays', why: 'Telegram can’t be connected in the cloud yet' };

describe('the card', () => {
  it('all of them there: one line, and nothing to open', () => {
    expect(resultWords({ items: [item('Ada'), item('Bo')], paused: [] })).toEqual({ title: 'Your bots are all in', lines: ['The originals are kept on this Mac, switched off.'], more: false });
    // one at work goes once it is done: not all of them yet
    expect(resultWords({ items: [item('Ada'), item('Bo', { status: 'waiting', later: true, why: 'Bo is in the middle of something' })], paused: [] })).toEqual({ title: '1 of 2 bots are in', lines: ['Bo is in the middle of something'], more: true });
  });
  it('says what stays, and what needs them', () => {
    expect(resultWords({ items: [item('Ada', { agent: { id: 'codex', name: 'Codex' } }), item('Bo', stays)], paused: [] })).toEqual({ title: '1 of 2 bots are in', lines: ['Ada needs Codex signed in', 'Bo stays on this Mac'], more: true });
    expect(resultWords({ items: [item('Bo', stays)], paused: [] })).toEqual({ title: 'Bo stays on this Mac', lines: ['Telegram can’t be connected in the cloud yet'], more: false });
  });
  it('tells of one that stays once, until the reason changes', () => {
    const r = { items: [item('Bo', stays)], paused: [] };
    expect(worthTelling(r, [])).toBe(true);
    expect(worthTelling(r, [`bot:Bo:${stays.why}`])).toBe(false);
    expect(worthTelling({ items: [item('Bo', { ...stays, why: 'Your cloud storage is full' })], paused: [] }, [`bot:Bo:${stays.why}`])).toBe(true);
    expect(worthTelling({ items: [item('Bo', { status: 'waiting', later: true })], paused: [] }, [])).toBe(false);
  });
});
