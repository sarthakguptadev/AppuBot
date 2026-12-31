/** When Bring your bots is offered by itself, and that it is once. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudAccountView } from '@appubot/protocol';
import { getState, setState } from '../../lib/store';
import { mayBring } from '../cloud/oneList';
import { bringOffered, offerBring } from './offer';

const DAY = 86_400_000;
const view = (o: Record<string, unknown> = {}) => ({ signedIn: true, paired: false, brain: true, brainWire: true, account: { id: 'acc', email: 'a@b.c', status: 'active' }, ...o }) as unknown as CloudAccountView;

describe('this computer’s bots can go to the cloud', () => {
  it('while the free week goes on, not before it began and not after', () => {
    expect(mayBring(view(), Date.now() + DAY)).toBe(true);
    expect(mayBring(view(), null)).toBe(false);
    expect(mayBring(view(), Date.now() - DAY)).toBe(false);
  });
  it('on a plan that runs', () => {
    const plan = (status: string) => view({ account: { id: 'acc', email: 'a@b.c', status: status === 'on_hold' ? 'on_hold' : 'active', subscription: { status, plan: 'pro' } }, ...(status === 'on_hold' ? { brain: undefined } : {}) });
    expect(mayBring(plan('active'), null)).toBe(true);
    expect(mayBring(plan('on_hold'), null)).toBe(false);
  });
  it('never where the account has no new cloud', () => {
    expect(mayBring(view({ brain: undefined, brainWire: undefined }), Date.now() + DAY)).toBe(false);
    expect(mayBring(null, Date.now() + DAY)).toBe(false);
  });
});

describe('the offer', () => {
  const kept = new Map<string, string>();
  beforeEach(() => { kept.clear(); vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } }); setState({ modal: null }); });
  afterEach(() => { vi.unstubAllGlobals(); setState({ modal: null }); });

  it('opens once', () => {
    expect(bringOffered()).toBe(false);
    offerBring();
    expect(getState().modal).toEqual({ kind: 'bring-bots' });
    setState({ modal: null });
    offerBring();
    expect(getState().modal).toBeNull();
  });
});
