// @vitest-environment happy-dom
/** The free week's card on Usage: the plan read before the week started is read again while the page shows, and not for ever. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { BrainStatus } from '@appubot/protocol';

const build = vi.hoisted(() => ({ web: false }));
const plan = vi.hoisted(() => ({ endsAt: null as number | null, name: 'free', reads: 0 }));
const status = (): BrainStatus => ({
  enabled: true, plan: plan.name,
  caps: { messagesPerDay: 50, aiMessagesPerDay: 20, historyDays: 7, brainStorageBytes: 20_000_000, storageBytes: 200_000_000, versions: 1, uploadMaxBytes: 10_000_000, computer: { cpu: 2, memory: 4096 }, computerMsLeft: null, cloudEndsAt: plan.endsAt, channels: false },
  usage: { messagesToday: 0, aiMessagesToday: 0, storageBytes: 0, brainStorageBytes: 0, computerMsUsed: 0 },
  home: null,
} as BrainStatus);
const view = () => ({ on: true, link: 'connected', status: status(), bots: [], chats: [], tasks: [], turns: {} });

vi.mock('../../lib/platform', async (real) => Object.defineProperty({ ...(await real<object>()) }, 'IS_WEB', { get: () => build.web, enumerable: true }));
vi.mock('../../lib/gateway', async (real) => ({
  ...(await real<object>()),
  localGateway: () => ({
    onAny: () => () => undefined,
    call: async (method: string, p: { refresh?: boolean }) => {
      if (method !== 'brain.view') throw new Error(method);
      if (p.refresh) plan.reads++;
      return view();
    },
  }),
}));

import { useBrain } from '../brain/brainStore';
import { setWebBrainStatusSource, useWebBrainStatus } from '../brain/webBrainStatus';
import { useCloud } from '../cloud/cloudAccount';
import { useUsageCards } from './UsageCards';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let ids: string[] = [];
function Page() { ids = useUsageCards(undefined).cards.map((c) => c.id); return null; }
const open = async () => { root = createRoot(document.createElement('div')); await act(async () => root!.render(createElement(Page))); };
const close = async () => { await act(async () => root?.unmount()); root = null; };
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const weekShown = () => ids.some((id) => /week/i.test(id));

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(plan, { endsAt: null, name: 'free', reads: 0 });
  setWebBrainStatusSource(async () => { plan.reads++; return status(); });
  useCloud.setState({ view: { signedIn: true, paired: false, brain: true, brainWire: true } });
});
afterEach(async () => { await close(); vi.useRealTimers(); });

it('the desktop app: a plan bought since the last read shows as Usage opens', async () => {
  build.web = false;
  plan.endsAt = Date.now() + 7 * 86_400_000;
  useBrain.setState({ view: view() as never });
  Object.assign(plan, { name: 'starter', endsAt: null });
  await open();
  expect(weekShown()).toBe(false);
});

for (const web of [true, false]) {
  const where = web ? 'the web app' : 'the desktop app';
  const begin = () => { build.web = web; if (web) useWebBrainStatus.setState({ status: status() }); else useBrain.setState({ view: view() as never }); };

  it(`${where}: a week that starts just after the plan was read shows within moments`, async () => {
    begin();
    await open();
    expect(weekShown()).toBe(false);
    plan.endsAt = Date.now() + 7 * 86_400_000;
    await pass(10_000);
    expect(weekShown()).toBe(true);
    const { reads } = plan;
    await pass(120_000);
    expect(plan.reads).toBe(reads);
  });

  it(`${where}: a week that never starts is asked for a few times, then no more until the page opens again`, async () => {
    begin();
    await open();
    await pass(60_000);
    const { reads } = plan;
    expect(reads).toBeGreaterThan(0);
    expect(reads).toBeLessThanOrEqual(4);
    await pass(180_000);
    expect(plan.reads).toBe(reads);
    await close();
    await open();
    await pass(10_000);
    expect(plan.reads).toBeGreaterThan(reads);
  });

  it(`${where}: a paid plan, which has no end date either, isn’t read again`, async () => {
    plan.name = 'pro';
    begin();
    await open();
    const { reads } = plan;
    await pass(120_000);
    expect(plan.reads).toBe(reads);
  });
}
