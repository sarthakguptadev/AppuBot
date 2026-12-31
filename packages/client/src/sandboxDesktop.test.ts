/**
 * Open desktop on an account's computer on demand (sandboxDesktop.ts): its VNC link at once when it is ready; one
 * that isn't is started once and waited for; one that can't start says why; and the wait has an end.
 */
import { describe, expect, test } from 'vitest';
import type { SandboxStatus } from '@appubot/protocol';
import { SANDBOX_READY_WAIT_MS, sandboxDesktopLink } from './sandboxDesktop';

class NotReady extends Error {}
const screen = { desktop: 'wss://sbx.test/websockify?a37_token=t', live: 'wss://sbx.test/live?t=1', expiresAt: 60_000 };

function rig(phases: SandboxStatus['phase'][], o: { error?: SandboxStatus['error'] } = {}) {
  let now = 0;
  let i = 0;
  const calls: string[] = [];
  const current = (): SandboxStatus => ({ phase: phases[Math.min(i, phases.length - 1)]!, ...(o.error ? { error: o.error } : {}) });
  const run = () => sandboxDesktopLink({
    screen: async () => { calls.push('screen'); if (current().phase !== 'ready') throw new NotReady(); return screen; },
    start: async () => { calls.push('start'); i += 1; return current(); },
    status: async () => { calls.push('status'); i += 1; return current(); },
    notReady: (e) => e instanceof NotReady,
    refused: (code, message) => new Error(`${code}: ${message}`),
    sleep: async (ms) => { now += ms; },
    now: () => now,
  });
  return { run, calls };
}

describe('Open desktop on the computer on demand', () => {
  test('ready: its VNC link at once, nothing started', async () => {
    const r = rig(['ready']);
    expect(await r.run()).toEqual({ websocketUrl: screen.desktop, expiresAt: screen.expiresAt });
    expect(r.calls).toEqual(['screen']);
  });

  test('none: started once, then waited for while it is made and its home comes back', async () => {
    const r = rig(['none', 'starting', 'restoring', 'ready']);
    expect((await r.run()).websocketUrl).toBe(screen.desktop);
    expect(r.calls.filter((c) => c === 'start')).toHaveLength(1);
    // links are few an hour: one to learn it isn't ready, one once it is
    expect(r.calls.filter((c) => c === 'screen')).toHaveLength(2);
    expect(r.calls.at(-1)).toBe('screen');
  });

  test('one that can’t start says why (the plan’s computer time used up)', async () => {
    const r = rig(['none'], { error: { code: 'limit', message: 'This month’s computer time is used up.' } });
    await expect(r.run()).rejects.toThrow('limit: This month’s computer time is used up.');
  });

  test('the wait ends', async () => {
    const r = rig(['none', 'starting']);
    await expect(r.run()).rejects.toBeInstanceOf(NotReady);
    expect(r.calls.filter((c) => c === 'status').length).toBeGreaterThan(SANDBOX_READY_WAIT_MS / 2_000 - 2);
    expect(r.calls.filter((c) => c === 'screen')).toHaveLength(2);
  });
});
