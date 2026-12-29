// @vitest-environment happy-dom
/** How long Log in on the cloud waits for an agent's link before it says the login only asks on its own screen. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Provider } from '@appubot/protocol';

const wire = vi.hoisted(() => ({ on: undefined as ((event: string, payload: unknown) => void) | undefined, itself: false }));
vi.mock('../../lib/gateway', async (orig) => ({
  ...(await orig<typeof import('../../lib/gateway')>()),
  rpc: vi.fn(async (method: string, p: { id: string }) => (method === 'providers.deviceLogin.start' ? { id: p.id, state: 'starting', startedAt: Date.now() } : { ok: true })),
}));
vi.mock('./cloudClient', async (orig) => ({
  ...(await orig<typeof import('./cloudClient')>()),
  cloudClientIfAny: () => ({ onAny: (fn: typeof wire.on) => { wire.on = fn; return () => undefined; } }),
}));
vi.mock('../brain/brainSandbox', async (orig) => ({ ...(await orig<typeof import('../brain/brainSandbox')>()), useBrainComputer: () => wire.itself }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
for (const proto of [Element.prototype, HTMLElement.prototype]) delete (proto as { animate?: unknown }).animate;

const { CloudSignInDialog } = await import('./CloudAgentLogin');

const claude = { id: 'claude-code', name: 'Claude Code', builtin: true, authMethods: [], keysSaved: [] } as unknown as Provider;
const added = { id: 'kimi', name: 'Kimi', builtin: false, authMethods: [{ id: 'login', name: 'Log in', kind: 'terminal' }], keysSaved: [] } as unknown as Provider;

let root: Root;
let host: HTMLDivElement;
beforeEach(() => { vi.useFakeTimers(); host = document.body.appendChild(document.createElement('div')); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); });

const open = async (p: Provider, itself: boolean) => {
  wire.itself = itself;
  await act(async () => { root.render(createElement(CloudSignInDialog, { provider: p, onClose: () => undefined })); });
};
const after = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const givesUp = () => document.body.textContent!.includes('only asks on its own screen');

describe('waiting for an agent\u2019s sign-in link', () => {
  it('gives up after 20 seconds on a computer that is on', async () => {
    await open(claude, false);
    await after(19_000);
    expect(givesUp()).toBe(false);
    await after(2_000);
    expect(givesUp()).toBe(true);
  });

  it('goes on where a computer starts for it, until the link is there', async () => {
    await open(claude, true);
    await after(5 * 60_000);
    expect(givesUp()).toBe(false);
    expect(document.body.textContent).toContain('Asking Claude Code for a sign-in link');
    await act(async () => { wire.on!('provider.login', { id: 'claude-code', state: 'waiting', url: 'https://claude.ai/oauth/authorize?x=1', prompt: 'Paste the code the page shows', startedAt: Date.now() }); });
    expect(document.body.textContent).toContain('claude.ai/oauth/authorize');
  });

  it('gives an added agent, whose login may only ask on a screen, a minute there', async () => {
    await open(added, true);
    await after(59_000);
    expect(givesUp()).toBe(false);
    await after(2_000);
    expect(givesUp()).toBe(true);
  });
});
