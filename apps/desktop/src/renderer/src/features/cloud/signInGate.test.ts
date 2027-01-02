// @vitest-environment happy-dom
/** The sign-in screen for someone who already uses the app: when it comes, and what it says. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MotionGlobalConfig } from 'motion/react';
import type { CloudAccountView } from '@appubot/protocol';

MotionGlobalConfig.skipAnimations = true;
const run = vi.hoisted(() => ({ id: 'run1' }));
const asked = vi.hoisted(() => [] as string[]);
vi.mock('../../lib/gateway', async (real) => ({
  ...(await real<object>()),
  localRun: () => run.id,
  localGateway: () => ({ call: async (m: string) => { asked.push(m); return m === 'cloudAccount.status' ? { signedIn: false, paired: false } : { ok: true }; } }),
}));
const { setState } = await import('../../lib/store');
const { useCloud } = await import('./cloudAccount');
const { staysHere, useSignInGate } = await import('./signInFirst');
const { SignInGate } = await import('./SignInGate');

const catalog = { plans: [], asOf: 0, requireSignIn: true };
const view = (v: Partial<CloudAccountView> | null) => act(async () => { useCloud.setState({ supported: true, view: v && { signedIn: false, paired: false, ...v } as CloudAccountView }); });
let root: Root;
let host: HTMLDivElement;
let gate: string;
const Window = ({ onboarded }: { onboarded: boolean }) => { gate = useSignInGate(true, onboarded); return gate === 'sign-in' ? createElement(SignInGate) : null; };
const open = async (onboarded = true) => { root = createRoot(host); await act(async () => { root.render(createElement(Window, { onboarded })); }); };
const close = () => act(async () => { root.unmount(); });
const restart = async (id: string) => { await close(); run.id = id; useCloud.setState({ view: null }); await open(); };
const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(text));

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  run.id = `run${Math.random()}`;
  asked.length = 0;
  setState({ settings: { onboarded: true }, bots: [{ id: 'b1', name: 'Bo' }] } as never);
  useCloud.setState({ view: null, supported: true, loading: false, busy: {} });
  host = document.body.appendChild(document.createElement('div'));
});
afterEach(async () => { await close(); host.remove(); });

describe('someone with bots here, signed out', () => {
  it('goes on with what is open when sign-in becomes required, and is asked the next time the app starts', async () => {
    await open();
    expect(gate).toBe('open');
    await view({ catalog });
    expect(gate).toBe('open');
    // the window closed and opened again is the same run
    await close();
    await open();
    expect(gate).toBe('open');
    await restart('run-next');
    expect(gate).toBe('wait');
    await view({ catalog });
    expect(gate).toBe('sign-in');
    expect(host.textContent).toContain('Your bots and chats are on this computer and stay there.');
    expect(button('Sign in')).toBeTruthy();
    expect(button('Contact us')).toBeTruthy();
  });

  it('someone who picked this computer in the first run is never asked, also after signing in and out', async () => {
    staysHere(true);
    await view({ catalog });
    await open();
    expect(gate).toBe('open');
    await view({ signedIn: true, catalog });
    await view({ catalog });
    expect(gate).toBe('open');
    await restart('run-next');
    await view({ catalog });
    expect(gate).toBe('open');
    staysHere(false);
  });

  it('logging out asks at once; a session that ended by itself doesn’t', async () => {
    await view({ signedIn: true, catalog });
    await open();
    await view({ catalog, error: 'Your AppuBot session ended.' });
    expect(gate).toBe('open');
    await view({ signedIn: true, catalog });
    await view({ catalog });
    expect(gate).toBe('sign-in');
  });

  it('with the cloud out of reach: says so, tries again, and lets them on for this run', async () => {
    localStorage.setItem('appubot:signInRequired', '1');
    await view({});
    await open();
    expect(gate).toBe('sign-in');
    expect(host.textContent).toContain('Can’t reach AppuBot Cloud');
    expect(button('Create account')).toBeUndefined();
    await act(async () => { button('Try again')!.click(); });
    expect(asked).toEqual(['cloudAccount.status']);
    await act(async () => { button('Go on without signing in')!.click(); });
    expect(gate).toBe('open');
    await restart('run-after');
    await view({ catalog });
    expect(gate).toBe('sign-in');
  });
});

it('a new install is asked at once, and not told about bots it doesn’t have', async () => {
  setState({ settings: { onboarded: false }, bots: [] } as never);
  await open(false);
  expect(gate).toBe('wait');
  await view({ catalog });
  expect(gate).toBe('sign-in');
  expect(host.textContent).not.toContain('stay there');
});
