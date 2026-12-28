// @vitest-environment happy-dom
/** About you is its owner's to read and write: someone else on a shared plan has the page without it, and nothing is asked for it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const on = vi.hoisted(() => ({ role: 'owner' as 'owner' | 'full' | 'limited' | null, wire: true, rpc: vi.fn(async (_m: string): Promise<unknown> => ({ about: '- Name is Rohan', path: '' })) }));
vi.mock('../../../lib/gateway', async (real) => ({
  ...(await real<object>()), rpc: on.rpc, activeComputer: () => 'cloud', connectionRole: () => on.role, gateway: () => (on.wire ? { wireFetch: fetch } : {}),
}));
const { useCloudLink } = await import('../../cloud/cloudClient');
const { InstructionsSection } = await import('./Instructions');
const { settingRows } = await import('../settingsSearch');

let root: Root;
let host: HTMLDivElement;
const show = async () => { await act(async () => { root.render(createElement(InstructionsSection)); }); };
const found = () => settingRows().some((r) => r.label === 'About you');
const asked = () => on.rpc.mock.calls.filter(([m]) => m === 'user.about.get').length;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  on.rpc.mockClear();
  Object.assign(on, { role: 'owner', wire: true });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });

describe('Settings › Instructions', () => {
  it('has About you for the plan’s owner, and for everyone on a computer of its own', async () => {
    await show();
    expect(host.textContent).toContain('About you');
    Object.assign(on, { role: 'full', wire: false });
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await show();
    expect(host.textContent).toContain('About you');
    expect(asked()).toBe(2);
    expect(found()).toBe(true);
  });

  it('leaves it out for others on a shared plan, also once their connection says who they are', async () => {
    on.role = null;
    await show();
    on.role = 'full';
    await act(async () => { useCloudLink.setState({ conn: 'connected' }); });
    expect(host.textContent).not.toContain('About you');
    on.rpc.mockClear();
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await show();
    expect(asked()).toBe(0);
    expect(found()).toBe(false);
  });
});
