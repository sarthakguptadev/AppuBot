import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LiveCallStatus } from '@appubot/protocol';
import { setState } from '../../lib/store';
import { endVoice, startVoice, useVoiceState } from './useVoiceConversation';

const status = vi.hoisted(() => ({ now: null as unknown }));
vi.mock('../../lib/gateway', async (actual) => ({
  ...(await actual<typeof import('../../lib/gateway')>()),
  rpc: vi.fn(async (method: string) => (method === 'liveCall.status' ? status.now : undefined)),
}));
vi.mock('./silero', () => ({ preloadVad: () => undefined, loadVad: async () => null }));

const until = async (fn: () => boolean) => {
  for (let i = 0; i < 100 && !fn(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(fn()).toBe(true);
};

describe('voice mode when a live call can’t start', () => {
  vi.stubGlobal('RTCPeerConnection', class {});
  afterEach(() => endVoice());

  it('goes on with this computer’s speech and says why until the first words', async () => {
    status.now = { available: false, reason: 'Needs a paid ChatGPT plan', codexVersion: '0.174.0', voices: [] } satisfies LiveCallStatus;
    setState({ conn: 'connected' });
    startVoice('bot-1', null);
    await until(() => useVoiceState.getState().fallback !== null);
    expect(useVoiceState.getState()).toMatchObject({ live: false, fallback: 'Needs a paid ChatGPT plan' });
    useVoiceState.setState({ heard: 'What is on today?' });
    expect(useVoiceState.getState().fallback).toBeNull();
  });

  it('says nothing where Codex isn’t installed', async () => {
    status.now = { available: false, reason: 'Install Codex', voices: [] } satisfies LiveCallStatus;
    setState({ conn: 'connected' });
    startVoice('bot-1', null);
    await until(() => !useVoiceState.getState().live);
    expect(useVoiceState.getState().fallback).toBeNull();
  });
});
