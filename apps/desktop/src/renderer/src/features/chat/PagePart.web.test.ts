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
const { setWebKeep } = await import('../../lib/webKeep');
const { ASK_WAIT_MS, fillFrame, stillSrc, useNoPageFrame } = await import('../cloud/webPages');

const cloud = {
  state: 'connected', on: () => () => undefined,
  call: async (method: string, params: unknown) => { calls.push([method, params]); return { path: '/pages/file_p1?v=acc_1.acc_2.k-_9' }; },
  pageUrl: (path: string, dark: boolean) => cardPageUrl('https://site.test/app', path, dark),
};
let root: Root;
let src: string | null;
let html: string | undefined;
const Probe = ({ id }: { id: string }) => { ({ src, html } = usePageSrc({ id, name: 'p.html' }, true)); return null; };
const show = (id = 'file_p1') => act(async () => { root.render(createElement(Probe, { id })); });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setCloudGateway(cloud as never);
  setActiveComputer('cloud');
  root = createRoot(document.createElement('div'));
});
afterEach(async () => { await act(async () => { root.unmount(); }); setActiveComputer('local'); setCloudGateway(null); setWebKeep(null); });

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

/** a cloud whose files are read through `wireFetch`, and a browser that keeps some */
function keeping(files: Record<string, string>, answer: () => Response = () => new Response('<p>new</p>')) {
  const kept = new Map(Object.entries(files).map(([id, data]) => [id, { data, type: 'text/html', checkedAt: 0 }]));
  const fetched: string[] = [];
  setCloudGateway({ ...cloud, wireFetch: async (path: string) => { fetched.push(path); return answer(); } } as never);
  setWebKeep({
    read: async (_c, id) => kept.get(id) ?? null, save: async (_c, id, f) => { kept.set(id, f as never); }, forget: async () => undefined,
    frameUrl: (dark) => `https://site.test/app/v1/brain/gw/pages/frame?theme=${dark ? 'dark' : 'light'}`,
  });
  return { kept, fetched };
}

it('draws a kept page with the cloud refusing, and says so of one it never had instead of waiting', async () => {
  const k = keeping({ file_k1: '<p>tea</p>' });
  useCloudLink.setState({ computer: 'cloud', conn: 'unauthorized' });
  await show('file_k1');
  expect(html).toBe('<p>tea</p>');
  expect(src).toMatch(/^https:\/\/site\.test\/app\/v1\/brain\/gw\/pages\/frame\?theme=dark#file_k1\./);
  expect(stillSrc(src!)).toMatch(/theme=dark&still=1#file_k1\./);
  await show('file_k2');
  expect([src, k.fetched]).toEqual(['error', []]);
});

it('reads a kept page again behind it and changes it only when it did; a new one is read once and kept', async () => {
  const k = keeping({ file_k3: '<p>old</p>' });
  useCloudLink.setState({ computer: 'cloud', conn: 'connecting' });
  await show('file_k3');
  expect(html).toBe('<p>old</p>');
  await show('file_k4');
  expect(src).toBeNull();
  await act(async () => { useCloudLink.setState({ conn: 'connected' }); });
  expect([html, k.kept.get('file_k4')?.data]).toEqual(['<p>new</p>', '<p>new</p>']);
  expect(k.fetched).toEqual(['/files/file_k4?download=1']);
});

it('gives the page to its own frame as it asks, and goes back to the page’s address where the backend has no such document', async () => {
  vi.useFakeTimers();
  const frame = document.createElement('iframe');
  document.body.appendChild(frame);
  const given: unknown[] = [];
  const inside = { postMessage: (m: unknown) => given.push(m) };
  Object.defineProperty(frame, 'contentWindow', { value: inside });
  const ask = (source: unknown) => window.dispatchEvent(Object.assign(new Event('message'), { data: { appubotFrame: 'ready' }, source }));
  fillFrame(frame, { id: 'file_k5', html: '<p>x</p>' });
  ask({});
  expect(given).toEqual([]);
  // heard after its load, as Safari may have it
  frame.dispatchEvent(new Event('load'));
  ask(inside);
  ask(inside);
  vi.advanceTimersByTime(ASK_WAIT_MS);
  expect([given, useNoPageFrame.getState().missing]).toEqual([[{ appubotPage: 'file_k5', html: '<p>x</p>' }], false]);
  keeping({});
  calls.length = 0;
  useCloudLink.setState({ computer: 'cloud', conn: 'connected' });
  fillFrame(frame, { id: 'file_k5', html: '<p>x</p>' });
  await act(async () => { frame.dispatchEvent(new Event('load')); vi.advanceTimersByTime(ASK_WAIT_MS); });
  vi.useRealTimers();
  await show('file_k6');
  expect(src).toContain('/pages/file_p1?v=');
  useNoPageFrame.setState({ missing: false });
});
