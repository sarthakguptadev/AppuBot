import type { LimitWindow, Provider, ProviderLimits } from '@appubot/protocol';
import { describe, expect, it } from 'vitest';
import { RING_NEAR_USED, RING_OUT_USED, usageRing, usageRings } from './UsageRings';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const win = (id: string, usedPercent: number, extra: Partial<LimitWindow> = {}): LimitWindow =>
  ({ id, label: id, minutes: 300, usedPercent, resetsAt: NOW + HOUR, scope: { kind: 'all' }, ...extra });
const lim = (windows: LimitWindow[], extra: Partial<ProviderLimits> = {}): ProviderLimits =>
  ({ providerId: 'claude-code', status: 'ok', windows, updatedAt: NOW, source: 'claude', ...extra });

describe('usageRing', () => {
  it('shows how much of the tightest window is used', () => {
    const r = usageRing(lim([win('five_hour', 38), win('seven_day', 61)]), NOW)!;
    expect(r.used).toBe(61);
    expect(r.window.id).toBe('seven_day');
    expect(r.tone).toBe('ok');
  });

  it('turns amber from 80% used and red from 95%', () => {
    expect([RING_NEAR_USED, RING_OUT_USED]).toEqual([80, 95]);
    expect(usageRing(lim([win('w', 79)]), NOW)!.tone).toBe('ok');
    expect(usageRing(lim([win('w', 80)]), NOW)!.tone).toBe('near');
    expect(usageRing(lim([win('w', 94)]), NOW)!.tone).toBe('near');
    expect(usageRing(lim([win('w', 95)]), NOW)!.tone).toBe('out');
  });

  it('is full and red once limited, amber when the agent carries on billed', () => {
    expect(usageRing(lim([win('w', 100)]), NOW)).toMatchObject({ used: 100, tone: 'out' });
    expect(usageRing(lim([win('w', 40, { status: 'rejected' })]), NOW)).toMatchObject({ used: 100, tone: 'out' });
    expect(usageRing(lim([win('w', 10)], { spendLimitReached: true }), NOW)).toMatchObject({ used: 100, tone: 'out' });
    expect(usageRing(lim([win('w', 100)], { extra: { enabled: true } }), NOW)).toMatchObject({ used: 100, tone: 'near' });
    expect(usageRing(lim([win('w', 100)], { source: 'codex', credits: true }), NOW)).toMatchObject({ used: 100, tone: 'near' });
  });

  it('is amber when the agent itself warns', () => {
    expect(usageRing(lim([win('w', 50, { status: 'warning' })]), NOW)!.tone).toBe('near');
  });

  it('reads a window whose reset has passed as empty', () => {
    expect(usageRing(lim([win('w', 100, { resetsAt: NOW - 1, status: 'rejected' })]), NOW)).toMatchObject({ used: 0, tone: 'ok' });
    expect(usageRing(lim([win('w', 70, { resetsAt: NOW - 1, status: 'warning' })]), NOW)).toMatchObject({ used: 0, tone: 'ok' });
  });

  it("leaves a single model's own cap to the tooltip when a window counts all the models", () => {
    const r = usageRing(lim([win('five_hour', 30), win('model:opus', 100, { scope: { kind: 'family', families: ['opus'] }, status: 'rejected' })]), NOW)!;
    expect(r).toMatchObject({ used: 30, tone: 'ok' });
    const codex = usageRing(lim([win('codex:primary', 20, { scope: { kind: 'rest' } }), win('spark', 100, { scope: { kind: 'models', slugs: ['spark'] } })]), NOW)!;
    expect(codex.used).toBe(20);
  });

  it('takes the tightest of every window when none counts all the models', () => {
    const named = (id: string, used: number) => win(id, used, { scope: { kind: 'names', names: [id] } });
    expect(usageRing(lim([named('gemini', 10), named('claude', 88)]), NOW)).toMatchObject({ used: 88, tone: 'near' });
  });

  it('rounds and keeps the value within 0..100', () => {
    expect(usageRing(lim([win('w', 12.4)]), NOW)!.used).toBe(12);
    expect(usageRing(lim([win('w', 0)]), NOW)!.used).toBe(0);
    expect(usageRing(lim([win('w', 140)]), NOW)!.used).toBe(100);
  });

  it('has nothing for an agent signed out, on an API key, or without numbers', () => {
    expect(usageRing(undefined, NOW)).toBeUndefined();
    expect(usageRing(lim([win('w', 10)], { status: 'signed_out' }), NOW)).toBeUndefined();
    expect(usageRing(lim([], { status: 'unavailable' }), NOW)).toBeUndefined();
    expect(usageRing(lim([]), NOW)).toBeUndefined();
    expect(usageRing(lim([win('w', 10)], { status: 'error' }), NOW)).toMatchObject({ used: 10 });
  });
});

describe('usageRings', () => {
  const agent = (id: string, extra: Partial<Provider> = {}): Provider => ({ id, name: id, enabled: true, auth: { state: 'logged_in', checkedAt: NOW }, ...extra } as Provider);

  it("keeps the agents' order and shows only signed-in agents that are on and have numbers", () => {
    const providers = [agent('codex'), agent('claude-code'), agent('grok', { auth: { state: 'logged_out', checkedAt: NOW } }), agent('cursor', { enabled: false }), agent('opencode'), agent('kimi')];
    const limits = [
      lim([win('w', 50)]),
      lim([win('w', 90)], { providerId: 'codex', source: 'codex' }),
      lim([win('w', 10)], { providerId: 'grok', source: 'grok' }),
      lim([win('w', 10)], { providerId: 'cursor', source: 'cursor' }),
      lim([], { providerId: 'opencode', status: 'unavailable', source: 'opencode-go' }),
    ];
    expect(usageRings(limits, providers, NOW).map((r) => [r.provider.id, r.ring.used, r.ring.tone])).toEqual([['codex', 90, 'near'], ['claude-code', 50, 'ok']]);
  });

  it('is empty when no agent has numbers', () => {
    expect(usageRings([], [agent('claude-code')], NOW)).toEqual([]);
  });
});
