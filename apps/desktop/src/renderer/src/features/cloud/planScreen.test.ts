// @vitest-environment happy-dom
/** The web app for someone with no plan where phones and the web come with one: who gets the screen, and which line it has for whom. */
import { afterEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MotionGlobalConfig } from 'motion/react';
import type { BrainStatus, CloudAccountView } from '@appubot/protocol';

vi.mock('../../lib/platform', async (real) => Object.defineProperty({ ...(await real<object>()) }, 'IS_WEB', { get: () => true, enumerable: true }));

import { useWebBrainStatus } from '../brain/webBrainStatus';
import { useCloud } from './cloudAccount';
import { useCloudLink } from './cloudClient';
import { PlanScreen, usePlanScreen } from './PlanScreen';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
MotionGlobalConfig.skipAnimations = true;
let root: Root | null = null;
const DAY = 86_400_000;
const Shown = () => (usePlanScreen() ? createElement(PlanScreen) : 'the app');
/** what the window says to someone the backend says `status` about, on their own cloud unless `team` */
const text = async (status: object, account: object = {}, team?: string) => {
  await act(async () => root?.unmount());
  useCloud.setState({ view: { signedIn: true, paired: false, brain: true, brainWire: true, account } as unknown as CloudAccountView });
  useCloudLink.setState({ computer: 'cloud', team });
  useWebBrainStatus.setState({ status: { enabled: true, plan: 'free', caps: { cloudEndsAt: null }, usage: null, home: null, ...status } as unknown as BrainStatus });
  const host = document.createElement('div');
  root = createRoot(host);
  await act(async () => root!.render(createElement(Shown)));
  return host.textContent;
};
const over = { reach: 'plan', caps: { cloudEndsAt: Date.now() - DAY } };
const LINE = 'AppuBot on your own computer is free.';
afterEach(async () => { await act(async () => root?.unmount()); root = null; });

it('names the free week to someone whose week ended and who never had a plan', async () => {
  expect(await text(over)).toContain(`Your free week has ended. ${LINE}`);
});

it('says nothing of a free week to someone whose paid plan ended, or who can’t have one', async () => {
  for (const said of [await text(over, { status: 'ended' }), await text({ reach: 'plan', week: 'none' })]) {
    expect(said).toContain('Phone and web come with a plan');
    expect(said).toContain(LINE);
    expect(said).not.toContain('free week');
  }
});

it('leaves the app to a week that runs or can start, to a shared plan’s cloud, and to everyone while the rule is off', async () => {
  expect(await text({ reach: 'plan', caps: { cloudEndsAt: Date.now() + DAY } })).toBe('the app');
  expect(await text({ reach: 'plan' })).toBe('the app');
  expect(await text({ reach: 'plan', week: 'none' }, {}, 'acc_shared')).toBe('the app');
  expect(await text({ caps: { cloudEndsAt: Date.now() - DAY } })).toBe('the app');
});
