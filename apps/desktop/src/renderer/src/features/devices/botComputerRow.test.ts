// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Bot } from '@appubot/protocol';

vi.mock('../../lib/platform', async (real) => ({ ...(await real<object>()), IS_WEB: false }));
const { useBotComputerRow } = await import('./BotComputer');
const { useWorkDevices } = await import('./deviceStore');
const { useCloud } = await import('../cloud/cloudAccount');
const { useCloudLink } = await import('../cloud/cloudClient');
const { useStore } = await import('../../lib/store');

let root: Root;
const shown = async (bot: Partial<Bot> = {}): Promise<boolean> => {
  let seen = false;
  const Probe = () => { seen = useBotComputerRow({ id: 'b1', ...bot } as Bot); return null; };
  root = createRoot(document.createElement('div'));
  await act(async () => root.render(createElement(Probe)));
  return seen;
};

beforeEach(() => {
  useCloud.setState({ view: { signedIn: true, paired: false, brain: true, brainWire: true } });
  useCloudLink.setState({ computer: 'cloud', team: undefined });
  useWorkDevices.setState({ supported: true, forBot: true, list: { devices: [] } as never, failed: false });
  useStore.setState({ person: null });
});
afterEach(async () => { await act(async () => root.unmount()); });

it('a cloud bot’s panel has the Computer row in the desktop app too', async () => {
  expect(await shown()).toBe(true);
});

it('a bot on this computer has none', async () => {
  useCloudLink.setState({ computer: 'local' });
  expect(await shown()).toBe(false);
});

it('nor where the cloud keeps no devices, or on someone else’s bot', async () => {
  expect(await shown({ memberId: 'someone' })).toBe(false);
  await act(async () => root.unmount());
  useWorkDevices.setState({ supported: false });
  expect(await shown()).toBe(false);
});
