// @vitest-environment happy-dom
/** Billing opened before the account has been read: its cards come once it has, in the same window. */
import { afterEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

vi.mock('../../lib/gateway', async (orig) => ({ ...(await orig<typeof import('../../lib/gateway')>()), localGateway: () => ({ call: async () => null }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
for (const proto of [Element.prototype, HTMLElement.prototype]) delete (proto as { animate?: unknown }).animate;

const { mockCloudView } = await import('../../dev/mockCloud');
const { useCloud } = await import('../cloud/cloudAccount');
const { BillingView } = await import('./Billing');

let root: Root | undefined;
afterEach(() => { act(() => root?.unmount()); document.body.innerHTML = ''; });

it('draws the plan once the account is read', async () => {
  const host = document.body.appendChild(document.createElement('div'));
  useCloud.setState({ view: null });
  root = createRoot(host);
  await act(async () => root!.render(createElement(BillingView)));
  await act(async () => useCloud.setState({ view: { ...mockCloudView('running'), teams: [] } }));
  expect(host.textContent).toContain('Your plan');
});
