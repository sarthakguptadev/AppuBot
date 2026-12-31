import { describe, expect, it } from 'vitest';
import type { SandboxComputer } from '@appubot/protocol';
import { computerState, computerStep, computerText } from './sandboxComputers';

const now = 1_800_000_000_000;
const c = (o: Partial<SandboxComputer> = {}): SandboxComputer => ({ id: 'c1', size: '2x4', phase: 'ready', startedAt: now - 72 * 60_000, botId: 'b1', botName: 'Scout', credits: 1.42, ...o });

describe('a computer in the list', () => {
  it('says its bot, its time, its credits and its size', () => {
    expect(computerText(c(), now)).toEqual({ title: 'Scout', detail: '1h 12m · 1.42 credits · 4 GB / 2 vCPU', failed: false });
    expect(computerText(c({ size: '4x16', credits: 1, startedAt: now - 5_000 }), now).detail).toBe('1m · 1 credit · 16 GB / 4 vCPU');
  });
  it('tells a bot’s other computers from its first by their number', () => {
    expect([c(), c({ number: 1 }), c({ number: 2 }), c({ number: 3, phase: 'starting' })].map((x) => computerText(x, now).title)).toEqual(['Scout', 'Scout', 'Scout 2', 'Scout 3']);
  });
  it('leaves the credits out while they are off, and names one the person opened', () => {
    expect(computerText(c({ credits: undefined, botId: undefined, botName: undefined }), now)).toMatchObject({ title: 'Cloud computer', detail: '1h 12m · 4 GB / 2 vCPU' });
  });
  it('says what it is doing while it isn’t on, and why one didn’t start', () => {
    expect(computerText(c({ phase: 'starting' }), now).detail).toBe('Starting');
    expect(computerText(c({ phase: 'restoring' }), now).detail).toBe('Starting');
    expect([computerStep('ready'), computerStep('none'), computerStep(undefined)]).toEqual([undefined, undefined, undefined]);
    expect(computerText(c({ phase: 'saving' }), now).detail).toBe('Saving…');
    expect(computerText(c({ phase: 'none', error: { code: 'no_credits', message: 'You’re out of credits.' } }), now)).toEqual({ title: 'Scout', detail: 'You’re out of credits.', failed: true });
  });
  it('says in a word that one is starting or couldn’t start, and nothing else', () => {
    expect([computerState(c({ phase: 'starting' })), computerState(c({ phase: 'restoring' }))]).toEqual([{ text: 'Starting', failed: false }, { text: 'Starting', failed: false }]);
    expect(computerState(c({ phase: 'none', error: { code: 'failed', message: 'It didn’t start.' } }))).toEqual({ text: 'Couldn’t start', failed: true });
    expect([computerState(c()), computerState(c({ phase: 'saving' })), computerState({ phase: 'none' }), computerState(null)]).toEqual([undefined, undefined, undefined, undefined]);
  });
});
