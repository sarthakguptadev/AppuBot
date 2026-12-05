import { describe, expect, it, vi } from 'vitest';
import type { LiveCallStatus } from '@appubot/protocol';
import { setState } from '../../lib/store';
import { LiveSession, LiveUnavailable, liveRefusal, nextCaption } from './liveCall';

const status = vi.hoisted(() => ({ now: null as unknown }));
vi.mock('../../lib/gateway', async (actual) => ({
  ...(await actual<typeof import('../../lib/gateway')>()),
  rpc: vi.fn(async (method: string) => (method === 'liveCall.status' ? status.now : undefined)),
}));

describe('nextCaption', () => {
  it('adds up words as they come and takes the whole line when it ends', () => {
    let c = { text: '', final: true };
    c = nextCaption(c, { text: 'What is ', final: false });
    c = nextCaption(c, { text: 'on today', final: false });
    expect(c).toEqual({ text: 'What is on today', final: false });
    c = nextCaption(c, { text: ' What is on today? ', final: true });
    expect(c).toEqual({ text: 'What is on today?', final: true });
  });

  it('starts a new line after a finished one', () => {
    expect(nextCaption({ text: 'Done.', final: true }, { text: 'Next', final: false })).toEqual({ text: 'Next', final: false });
  });
});

describe('why a live call fell back', () => {
  const free: LiveCallStatus = { available: false, reason: 'Needs a paid ChatGPT plan', codexVersion: '0.174.0', voices: [] };

  it('says why when Codex is here but can’t carry the call', () => {
    expect(liveRefusal(free)).toMatchObject({ message: 'Needs a paid ChatGPT plan', quiet: false });
    expect(liveRefusal({ ...free, reason: 'Sign in to Codex' })).toMatchObject({ message: 'Sign in to Codex', quiet: false });
  });

  it('stays quiet without Codex, or on a computer without live calls', () => {
    expect(liveRefusal({ available: false, reason: 'Install Codex', voices: [] }).quiet).toBe(true);
    expect(liveRefusal(null).quiet).toBe(true);
  });

  it('a call on the free plan stops before the microphone, with the reason', async () => {
    status.now = free;
    setState({ conn: 'connected' });
    const call = new LiveSession('bot-1', null);
    const err = await call.start().catch((e: unknown) => e);
    call.end();
    expect(err).toBeInstanceOf(LiveUnavailable);
    expect(err).toMatchObject({ message: 'Needs a paid ChatGPT plan', quiet: false });
  });
});
