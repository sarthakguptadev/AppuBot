/**
 * The brain's plan and usage in the web app (webBrainStatus.ts): shown only in a tab, for a brain account reached as
 * a gateway; read through the page's own reader; a failed read keeps what was read.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import type { BrainStatus } from '@appubot/protocol';
import { brainMeters } from '@appubot/chat-core';
import { loadWebBrainStatus, setWebBrainStatusSource, useWebBrainStatus, webBrainShown } from './webBrainStatus';

const NOW = 1_800_000_000_000;
const status: BrainStatus = {
  enabled: true, plan: 'free',
  caps: { messagesPerDay: 50, aiMessagesPerDay: 20, historyDays: 7, brainStorageBytes: 20_000_000, storageBytes: 200_000_000, versions: 1, uploadMaxBytes: 10_000_000, computer: { cpu: 2, memory: 4096 }, computerMsLeft: 35 * 60_000, cloudEndsAt: NOW + 4 * 86_400_000, channels: false },
  usage: { messagesToday: 12, aiMessagesToday: 8, storageBytes: 46_000_000, brainStorageBytes: 3_000_000, computerMsUsed: 25 * 60_000 },
  home: null,
} as BrainStatus;

beforeEach(() => { useWebBrainStatus.setState({ status: null }); });

describe('the brain’s plan meters in the web app', () => {
  it('shows in a tab for a brain account reached as a gateway, and nowhere else', () => {
    expect(webBrainShown(true, { signedIn: true, paired: false, brain: true, brainWire: true })).toBe(true);
    expect(webBrainShown(true, { signedIn: true, paired: false, brain: true })).toBe(false);
    expect(webBrainShown(false, { signedIn: true, paired: false, brain: true, brainWire: true })).toBe(false);
  });

  it('reads GET /v1/brain through the page’s reader, the meters come from it, and a failed read keeps what was read', async () => {
    let fail = false;
    setWebBrainStatusSource(async () => { if (fail) throw new Error('offline'); return status; });
    await loadWebBrainStatus();
    expect(useWebBrainStatus.getState().status?.plan).toBe('free');
    expect(brainMeters(useWebBrainStatus.getState().status, NOW).map((m) => m.id)).toContain('freeWeek');
    fail = true;
    await loadWebBrainStatus();
    expect(useWebBrainStatus.getState().status).toEqual(status);
  });
});
