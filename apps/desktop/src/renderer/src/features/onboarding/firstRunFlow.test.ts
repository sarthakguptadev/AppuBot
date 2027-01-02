import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CloudAccountView, CloudCatalog, Message } from '@appubot/protocol';
import { LOCALES, setLocale, t } from '@appubot/chat-core';
import { mockCloudView } from '../../dev/mockCloud';
import { cloudFirst, entryOf, newHere, rememberCloudFirst, rememberedCloudFirst, savedFirstStep, saveFirstStep, saysCloudFirst } from './firstRunFlow';
import { answered } from './HeardCard';

const kept = new Map<string, string>();
const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } };
const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
beforeEach(() => { kept.clear(); Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage }); });
afterEach(() => { if (before) Object.defineProperty(globalThis, 'localStorage', before); else Reflect.deleteProperty(globalThis, 'localStorage'); setLocale('en'); });

const TODAY: CloudCatalog = { plans: [], asOf: 0, trialDays: 3, requireSignIn: false };
const NEW: CloudCatalog = { ...TODAY, freeCloud: { days: 7, credits: 1, aiCredits: 2 } } as CloudCatalog;
const out = (catalog?: CloudCatalog): CloudAccountView => ({ signedIn: false, paired: false, ...(catalog ? { catalog } : {}) });
const own = (v: Partial<CloudAccountView> = {}): CloudAccountView => ({ signedIn: true, paired: false, readAt: 200, brain: true, brainWire: true, ...v }) as CloudAccountView;

describe('which first run shows', () => {
  it('today’s setup on a backend whose catalog has no cloud of its own, whatever was remembered', () => {
    expect(saysCloudFirst(out(TODAY))).toBe(false);
    expect(cloudFirst(out(TODAY), null)).toBe(false);
    expect(cloudFirst(out(TODAY), true)).toBe(false);
    // signed in there too: an account with a computer of the plan's
    expect(cloudFirst({ ...mockCloudView('running'), catalog: TODAY }, null)).toBe(false);
  });

  it('the cloud first where the catalog has it, or the account’s bots live there', () => {
    expect(cloudFirst(out(NEW), null)).toBe(true);
    expect(cloudFirst(out(NEW), false)).toBe(true);
    expect(cloudFirst(own(), null)).toBe(true);
  });

  it('with no answer, what the last catalog said; never heard from, the cloud first', () => {
    expect(rememberedCloudFirst()).toBeNull();
    expect(cloudFirst(null, rememberedCloudFirst())).toBe(true);
    expect(cloudFirst(out(), rememberedCloudFirst())).toBe(true);
    rememberCloudFirst(true);
    expect(cloudFirst(out(), rememberedCloudFirst())).toBe(true);
    rememberCloudFirst(false);
    expect(cloudFirst(out(), rememberedCloudFirst())).toBe(false);
  });

  it('goes on where it was after a relaunch, and forgets it once done', () => {
    expect(savedFirstStep()).toBe('welcome');
    saveFirstStep('local');
    expect(savedFirstStep()).toBe('local');
    saveFirstStep(null);
    expect(savedFirstStep()).toBe('welcome');
  });
});

describe('this computer picked, and signed in', () => {
  const status = (endsAt: number | null, plan = 'free') => ({ plan, caps: { cloudEndsAt: endsAt } }) as unknown as Parameters<typeof newHere>[1];
  it('stays for a new person, and waits for the account to say', () => {
    expect(newHere(own(), null)).toBeNull();
    expect(newHere(own(), status(null))).toBe(true);
  });
  it('goes to the bots of someone whose week has begun, or with a plan', () => {
    expect(newHere(own(), status(500))).toBe(false);
    expect(newHere(own(), status(null, 'pro'))).toBe(false);
  });
});

describe('where a sign-in goes', () => {
  it('straight onto the bots that live in the cloud, new or not', () => {
    expect(entryOf(own(), 100)).toEqual({ to: 'open' });
  });
  it('waits for the account’s own read, which a sign-in answers before', () => {
    expect(entryOf({ signedIn: true, paired: false } as CloudAccountView, 100)).toEqual({ to: 'wait' });
    expect(entryOf({ signedIn: true, paired: false, readAt: 90 } as CloudAccountView, 100)).toEqual({ to: 'wait' });
  });
  it('to the setup’s own screens for an account with none there: a computer being made, plans to pick', () => {
    for (const s of ['provisioning', 'no-plan'] as const) expect(entryOf({ ...mockCloudView(s), readAt: 200 }, 100)).toEqual({ to: 'setup' });
  });
  it('to its computer for an account that has one', () => {
    const { teams: _teams, ...v } = mockCloudView('running');
    expect(entryOf({ ...v, readAt: 200, ...(v.account ? { account: { ...v.account, teams: [] } } : {}) }, 100)).toEqual({ to: 'open' });
  });
});

describe('where they heard of AppuBot', () => {
  const chat = (...msgs: Partial<Message>[]) => ({ convo: { t: { ids: msgs.map((_, i) => String(i)), byId: Object.fromEntries(msgs.map((m, i) => [String(i), m])) } } }) as never;
  it('is asked only once a bot has answered something the person wrote', () => {
    expect(answered(chat({ role: 'agent', status: 'complete' }))).toBe(false);
    expect(answered(chat({ role: 'agent', status: 'complete' }, { role: 'user', via: 'desktop' }))).toBe(false);
    expect(answered(chat({ role: 'user', via: 'desktop' }, { role: 'agent', status: 'streaming' }))).toBe(false);
    expect(answered(chat({ role: 'user', via: 'desktop' }, { role: 'agent', status: 'complete' }))).toBe(true);
  });
});

describe('its words', () => {
  const machines = { mac: 'machine.mac', pc: 'machine.pc', computer: 'machine.computer' } as const;
  it('name the machine this is, in every language: a Mac is never "this computer"', () => {
    for (const { code } of LOCALES) {
      setLocale(code);
      for (const key of ['onboarding.first.local', 'onboarding.first.localOnly'] as const) {
        const said = Object.values(machines).map((m) => t(key, { machine: t(m) }));
        expect(said.every((s) => !s.includes('{'))).toBe(true);
        expect(said[0], `${code} ${key}`).toContain(t('machine.mac'));
        expect(said[0], `${code} ${key}`).not.toContain(t('machine.computer'));
      }
    }
  });
});
