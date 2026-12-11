import type { LimitWindow, Provider, ProviderLimits } from '@appubot/protocol';
import { describe, expect, it } from 'vitest';
import { agentTexts, countdownParts, fitRings, ringSlots, toneOf, usageRing, usageRings, windowName, type RingEntry } from './usageRingModel';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const win = (id: string, usedPercent: number, extra: Partial<LimitWindow> = {}): LimitWindow =>
  ({ id, label: id, minutes: 300, usedPercent, resetsAt: NOW + HOUR, scope: { kind: 'all' }, ...extra });
const lim = (windows: LimitWindow[], extra: Partial<ProviderLimits> = {}): ProviderLimits =>
  ({ providerId: 'claude-code', status: 'ok', windows, updatedAt: NOW, source: 'claude', ...extra });

describe('usageRing', () => {
  it('draws what is left of the longer window outside and the shorter inside', () => {
    const r = usageRing(lim([win('5h', 20), win('week', 70, { minutes: 10_080, resetsAt: NOW + 5 * 24 * HOUR })]), NOW)!;
    expect(r.arcs.map((a) => [a.window.id, a.left, a.tone])).toEqual([['week', 30, 'ok'], ['5h', 80, 'ok']]);
    expect(r.least).toBe(30);
  });

  it('is green from 30% left, amber under it and red under 10%', () => {
    expect([toneOf(30), toneOf(29), toneOf(10), toneOf(9), toneOf(0)]).toEqual(['ok', 'low', 'low', 'out', 'out']);
  });

  it('has nothing left of a used-up window, or of every window past a spend limit', () => {
    expect(usageRing(lim([win('w', 100)]), NOW)!.arcs[0]!.left).toBe(0);
    expect(usageRing(lim([win('w', 40, { status: 'rejected' })]), NOW)!.arcs[0]!.left).toBe(0);
    expect(usageRing(lim([win('w', 10)], { spendLimitReached: true }), NOW)!.arcs[0]!.left).toBe(0);
  });

  it('reads a window whose reset has passed as full', () => {
    expect(usageRing(lim([win('w', 90, { resetsAt: NOW - 1 })]), NOW)!.arcs[0]!.left).toBe(100);
  });

  it("puts the pace mark at the share of the window's time still to come", () => {
    expect(usageRing(lim([win('w', 10, { resetsAt: NOW + 150 * 60_000 })]), NOW)!.arcs[0]!.timeLeft).toBeCloseTo(0.5);
    expect(usageRing(lim([win('w', 10, { minutes: undefined })]), NOW)!.arcs[0]!.timeLeft).toBeUndefined();
  });

  it("leaves a single model's own cap to the card when a window counts all the models", () => {
    const r = usageRing(lim([win('all', 10), win('opus', 95, { scope: { kind: 'family', families: ['opus'] } })]), NOW)!;
    expect(r.arcs.map((a) => a.window.id)).toEqual(['all']);
  });

  it('shows a model held on a limit the meters don’t show as used up, and the meters again once it’s over', () => {
    const held = win('held:opus', 100, { minutes: undefined, status: 'rejected', scope: { kind: 'models', slugs: ['opus'] } });
    expect(usageRing(lim([win('5h', 20), held]), NOW)!.arcs.map((a) => [a.window.id, a.left, a.tone])).toEqual([['held:opus', 0, 'out']]);
    expect(usageRing(lim([win('5h', 20), { ...held, status: undefined, usedPercent: 40 }]), NOW)!.arcs.map((a) => a.window.id)).toEqual(['5h']);
  });

  it('is a dashed circle when the read failed with no numbers, and nothing signed out, on a key or without numbers', () => {
    expect(usageRing(lim([], { status: 'error' }), NOW)).toEqual({ arcs: [], failed: true, least: 100 });
    expect(usageRing(lim([win('w', 1)], { status: 'signed_out' }), NOW)).toBeUndefined();
    expect(usageRing(lim([], { status: 'unavailable' }), NOW)).toBeUndefined();
    expect(usageRing(lim([]), NOW)).toBeUndefined();
    expect(usageRing(undefined, NOW)).toBeUndefined();
  });
});

const agent = (id: string, extra: Partial<Provider> = {}): Provider => ({ id, name: id, enabled: true, auth: { state: 'logged_in', checkedAt: NOW }, ...extra } as Provider);

describe('usageRings', () => {
  it("keeps the agents' order and shows only signed-in accounts that are on and have numbers", () => {
    const providers = [agent('codex'), agent('claude-code'), agent('grok', { auth: { state: 'logged_out', checkedAt: NOW } }), agent('cursor', { enabled: false }), agent('opencode'), agent('kimi')];
    const limits = [
      lim([win('w', 50)]),
      lim([win('w', 90)], { providerId: 'codex', source: 'codex' }),
      lim([win('w', 10)], { providerId: 'grok', source: 'grok' }),
      lim([win('w', 10)], { providerId: 'cursor', source: 'cursor' }),
      lim([], { providerId: 'opencode', status: 'unavailable', source: 'opencode-go' }),
      lim([], { providerId: 'kimi', status: 'error', source: 'kimi' }),
    ];
    expect(usageRings(limits, providers, NOW).map((r) => [r.key, r.ring.least, r.ring.failed])).toEqual([['codex', 10, false], ['claude-code', 50, false], ['kimi', 100, true]]);
  });
});

describe('fitRings', () => {
  const entry = (key: string, least: number, failed = false): RingEntry =>
    ({ key, accounts: [{ provider: agent(key), limits: lim([], { providerId: key }) }], ring: { arcs: [], failed, least } });
  const rings = [entry('claude-code', 80), entry('claude-code@work', 5), entry('codex', 40), entry('grok', 60), entry('kimi', 0, true)];

  it('shows every ring when they fit', () => {
    expect(fitRings(rings, 5).shown).toHaveLength(5);
    expect(fitRings(rings, 5).hidden).toEqual([]);
  });

  it("folds an agent's accounts into the one with the most left, listing them all", () => {
    const { shown, hidden } = fitRings(rings, 4);
    expect(shown.map((r) => r.key)).toEqual(['claude-code', 'codex', 'grok', 'kimi']);
    expect(shown[0]!.accounts.map((a) => a.provider.id)).toEqual(['claude-code', 'claude-code@work']);
    expect(hidden).toEqual([]);
  });

  it('then keeps the rings with the least left and puts the rest behind "+N"', () => {
    const { shown, hidden } = fitRings(rings, 3);
    expect(shown.map((r) => r.key)).toEqual(['codex', 'grok']);
    expect(hidden.map((r) => r.key)).toEqual(['claude-code', 'kimi']);
    expect(fitRings(rings, 0).shown).toHaveLength(0);
    expect(fitRings(rings, 0).hidden).toHaveLength(4);
  });

  it('counts the slots a rail has room for', () => {
    expect(ringSlots(undefined)).toBe(5);
    expect(ringSlots(10)).toBe(1);
    expect(ringSlots(36 + 12)).toBe(1);
    expect(ringSlots(5 * 42 - 6 + 12)).toBe(5);
  });
});

describe('the card', () => {
  it('names a window from its length', () => {
    expect([300, 301, 1440, 10_080, 43_200, 40_320].map((m) => windowName(m).kind)).toEqual(['5h', '5h', 'day', 'week', 'month', 'month']);
    expect(windowName(120)).toEqual({ kind: 'hours', count: 2 });
    expect(windowName(45)).toEqual({ kind: 'minutes', count: 45 });
    expect(windowName(undefined)).toEqual({ kind: 'limit' });
  });

  it('counts down to the next minute, nothing once passed', () => {
    expect(countdownParts(13 * 60_000 + 1)).toEqual({ d: 0, h: 0, m: 14 });
    expect(countdownParts(2 * HOUR + 14 * 60_000)).toEqual({ d: 0, h: 2, m: 14 });
    expect(countdownParts(4 * 24 * HOUR + 6 * HOUR)).toEqual({ d: 4, h: 6, m: 0 });
    expect(countdownParts(0)).toBeUndefined();
  });
});

describe('agentTexts', () => {
  it('lists the custom agents that answered a usage command, on and signed in, in the agents’ order', () => {
    const agent = (id: string, extra: Partial<Provider> = {}) => ({ id, name: id, usageCommand: '/usage', enabled: true, ...extra }) as Provider;
    const said = (providerId: string, text?: string): ProviderLimits => ({ providerId, status: 'ok', windows: [], ...(text !== undefined ? { text } : {}), updatedAt: NOW, source: 'none' });
    const providers = [agent('b'), agent('a'), agent('off', { enabled: false }), agent('quiet'), agent('plain', { usageCommand: undefined })];
    const limits = [said('a', 'A: 3 of 10'), said('b', ' B \n'), said('off', 'x'), said('quiet', ''), said('plain', 'y')];
    expect(agentTexts(limits, providers).map((x) => [x.provider.id, x.text])).toEqual([['b', 'B'], ['a', 'A: 3 of 10']]);
  });
});
