// @vitest-environment happy-dom
/** A page a bot shows, on the web: framed from the cloud's own address with `allow-scripts` alone, and no copy of it asked for. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const calls = vi.hoisted(() => [] as [string, unknown][]);
vi.mock('../../lib/platform', async (real) => ({ ...(await real<object>()), IS_WEB: true }));
const { setActiveComputer, setCloudGateway } = await import('../../lib/gateway');
const { useCloudLink } = await import('../cloud/cloudClient');
const { cardPageUrl } = await import('../brain/brainWire');
const { usePageSrc } = await import('./PagePart');

const cloud = {
  state: 'connected', on: () => () => undefined,
  call: async (method: string, params: unknown) => { calls.push([method, params]); return { path: '/pages/file_p1?v=acc_1.acc_2.k-_9' }; },
  pageUrl: (path: string, dark: boolean) => cardPageUrl('https://site.test/app', path, dark),
};
let root: Root;
let src: string | null;
const Probe = ({ id }: { id: string }) => { src = usePageSrc({ id, name: 'p.html' }, true).src; return null; };
const show = () => act(async () => { root.render(createElement(Probe, { id: 'file_p1' })); });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setCloudGateway(cloud as never);
  setActiveComputer('cloud');
  root = createRoot(document.createElement('div'));
});
afterEach(async () => { await act(async () => { root.unmount(); }); setActiveComputer('local'); setCloudGateway(null); });

it('waits for the cloud to be connected, then loads from its address by the page’s own key', async () => {
  useCloudLink.setState({ computer: 'cloud', conn: 'connecting' });
  await show();
  expect([src, calls]).toEqual([null, []]);
  await act(async () => { useCloudLink.setState({ conn: 'connected' }); });
  expect(calls).toEqual([['files.pageView', { id: 'file_p1' }]]);
  expect(src).toBe('https://site.test/app/v1/brain/gw/pages/file_p1?v=acc_1.acc_2.k-_9&theme=dark');
});

it('has an address only for a page, never for a file', () => {
  for (const path of ['/files/f_1?v=k', '/pages/../files/f_1?v=k', '//evil.example/pages/x?v=k', '/pages/x', '/xpages/x?v=k', '/pages/x?v=k#y']) expect(cardPageUrl('https://site.test/app', path, true)).toBeNull();
});
