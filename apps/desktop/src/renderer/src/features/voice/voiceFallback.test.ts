import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsSchema, type CallWith, type LiveCallStatus } from '@appubot/protocol';
import { setState } from '../../lib/store';
import { callMode, callOnDevice, endVoice, startVoice, useVoiceState } from './useVoiceConversation';
import { rpc } from '../../lib/gateway';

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
  afterEach(() => { endVoice(); setState({ settings: null }); vi.mocked(rpc).mockClear(); });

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

  const pick = (callWith?: CallWith, live?: boolean) => setState({ settings: SettingsSchema.parse({ voice: { ...(callWith ? { callWith } : {}), ...(live === undefined ? {} : { live }) } }) });
  const free: LiveCallStatus = { available: false, reason: 'Needs a paid ChatGPT plan', codexVersion: '0.174.0', voices: [] };

  it('follows Settings › Voice, and a computer from before by its live switch', () => {
    pick();
    expect(callMode()).toBe('auto');
    pick(undefined, false);
    expect(callMode()).toBe('device');
    pick('live', true);
    expect(callMode()).toBe('live');
    pick('device', false);
    expect(callMode()).toBe('device');
  });

  it('on this device: never asks for a live call', async () => {
    pick('device', false);
    status.now = { available: true, codexVersion: '0.174.0', voices: [] } satisfies LiveCallStatus;
    setState({ conn: 'connected' });
    startVoice('bot-1', null);
    await new Promise((r) => setTimeout(r, 20));
    expect(vi.mocked(rpc).mock.calls.some(([m]) => m === 'liveCall.status')).toBe(false);
    expect(useVoiceState.getState()).toMatchObject({ live: false, refused: false });
  });

  it('live call only: stops and says why instead of falling back, then this device on request', async () => {
    pick('live', true);
    status.now = free;
    setState({ conn: 'connected' });
    startVoice('bot-1', null);
    await until(() => useVoiceState.getState().refused);
    expect(useVoiceState.getState()).toMatchObject({ phase: 'error', error: 'Needs a paid ChatGPT plan', fallback: null, refused: true });
    callOnDevice();
    // this computer's own speech now (it has none in this test, so it stops there on its own message)
    expect(useVoiceState.getState()).toMatchObject({ live: false, refused: false, fallback: null });
    expect(useVoiceState.getState().error).not.toBe('Needs a paid ChatGPT plan');
  });

  it('live call only: says why even where Codex isn’t installed', async () => {
    pick('live', true);
    status.now = { available: false, reason: 'Install Codex', voices: [] } satisfies LiveCallStatus;
    setState({ conn: 'connected' });
    startVoice('bot-1', null);
    await until(() => useVoiceState.getState().refused);
    expect(useVoiceState.getState().error).toBe('Install Codex');
  });
});
