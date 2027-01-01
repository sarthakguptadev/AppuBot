// @vitest-environment happy-dom
/** The person's own cloud on screen after their free week ended: it says so, with the button that opens the plans, not that the cloud can't be reached. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MotionGlobalConfig } from 'motion/react';
import type { BrainStatus, CloudAccountView } from '@appubot/protocol';

vi.mock('../../lib/platform', async (real) => Object.defineProperty({ ...(await real<object>()) }, 'IS_WEB', { get: () => true, enumerable: true }));

import { getState, setState } from '../../lib/store';
import { useWebBrainStatus } from '../brain/webBrainStatus';
import { useCloud } from './cloudAccount';
import { useCloudLink } from './cloudClient';
import { CloudPane } from './CloudPane';
import { CloudSyncStrip } from './CloudSyncStrip';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
MotionGlobalConfig.skipAnimations = true;

const DAY = 86_400_000;
const REFUSED = 'Choose a plan to keep your bots running in the cloud.';
const status = (cloudEndsAt: number | null, plan = 'free'): BrainStatus => ({
  enabled: true, plan,
  caps: { messagesPerDay: null, aiMessagesPerDay: null, historyDays: 7, brainStorageBytes: 20_000_000, storageBytes: 200_000_000, versions: 1, uploadMaxBytes: 10_000_000, computer: { cpu: 2, memory: 4 }, computerMsLeft: null, cloudEndsAt, channels: true },
  usage: { messagesToday: 0, aiMessagesToday: 0, storageBytes: 0, brainStorageBytes: 0, computerMsUsed: 0 },
  home: null,
} as BrainStatus);

let root: Root | null = null;
let host: HTMLElement;
const show = async (what: typeof CloudPane | typeof CloudSyncStrip = CloudPane) => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); await act(async () => root!.render(createElement(what))); };
const button = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);

beforeEach(() => {
  useCloud.setState({ view: { signedIn: true, paired: false, brain: true, brainWire: true, readAt: Date.now() } as CloudAccountView });
  useCloudLink.setState({ computer: 'cloud', conn: 'unauthorized', error: REFUSED, ready: false, team: undefined });
  setState({ plans: null });
});
afterEach(async () => { await act(async () => root?.unmount()); root = null; host.remove(); });

it('says so, and its button opens the plans', async () => {
  useWebBrainStatus.setState({ status: status(Date.now() - DAY) });
  await show();
  expect(host.textContent).not.toContain('Can’t reach');
  expect(host.textContent).toContain('Your free week has ended');
  expect(host.textContent).toContain('Choose a plan to use AppuBot Cloud.');
  expect(host.textContent).not.toContain('keep your bots');
  expect(button('Try again')).toBeUndefined();
  await act(async () => button('Choose a plan')!.click());
  expect(getState().plans).toEqual({ kind: 'auto' });
});

it('over the saved copy the chat’s own notice says it, with no line on top that the cloud can’t be reached', async () => {
  useCloudLink.setState({ cached: true });
  useWebBrainStatus.setState({ status: status(Date.now() - DAY) });
  await show(CloudSyncStrip);
  expect(host.textContent).toBe('');
  await act(async () => useWebBrainStatus.setState({ status: status(Date.now() + 3 * DAY) }));
  expect(host.textContent).toContain('Can’t reach AppuBot Cloud');
  useCloudLink.setState({ cached: false });
});

it('any other refusal says that the cloud can’t be reached, as before', async () => {
  useWebBrainStatus.setState({ status: status(Date.now() + 3 * DAY) });
  useCloudLink.setState({ error: 'Sign in again.' });
  await show();
  expect(host.textContent).toContain('Can’t reach AppuBot Cloud');
  expect(button('Try again')).toBeDefined();
});

it('a shared plan’s cloud on screen says nothing of the person’s own week', async () => {
  useWebBrainStatus.setState({ status: status(Date.now() - DAY) });
  useCloudLink.setState({ team: 'acc_shared' });
  await show();
  expect(host.textContent).toContain('Can’t reach');
  expect(button('Choose a plan')).toBeUndefined();
});
