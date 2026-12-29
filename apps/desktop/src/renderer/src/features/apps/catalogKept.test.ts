// @vitest-environment happy-dom
/** The Marketplace's apps after a reload: the list last read from this cloud computer at once, read again behind it. */
import { expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('../../lib/gateway', async (real) => ({ ...(await real<object>()), rpc, activeComputer: () => 'cloud' }));

const { getState, setState } = await import('../../lib/store');
const { clearCatalogCache, useCatalog } = await import('./appsData');
type List = ReturnType<typeof useCatalog>;

const page = (...slugs: string[]) => ({ toolkits: slugs.map((slug) => ({ slug, name: slug })), categories: [], total: slugs.length });
let list: List;
const open = async (q: Parameters<typeof useCatalog>[0]) => {
  const root = createRoot(document.createElement('div'));
  const Probe = () => { list = useCatalog(q); return null; };
  await act(async () => { root.render(createElement(Probe)); });
  return () => act(async () => { root.unmount(); });
};

it('shows the kept list before the connection, then the new one; a search is not kept', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setState({ conn: 'connected' } as never);
  rpc.mockResolvedValueOnce(page('gmail', 'slack'));
  let close = await open({ limit: 60 });
  expect(list.toolkits.map((a) => a.slug)).toEqual(['gmail', 'slack']);
  await close();
  rpc.mockResolvedValueOnce(page('notion'));
  close = await open({ limit: 60, search: 'not' });
  await close();
  expect(Object.keys(getState().remembered)).toEqual(['apps:60']);

  clearCatalogCache();
  setState({ conn: 'connecting' } as never);
  let answer!: (v: unknown) => void;
  rpc.mockReturnValueOnce(new Promise((ok) => { answer = ok; }));
  close = await open({ limit: 60 });
  expect(list.loading).toBe(false);
  expect(list.toolkits.map((a) => a.slug)).toEqual(['gmail', 'slack']);
  await act(async () => { setState({ conn: 'connected' } as never); });
  expect(list.loading).toBe(false);
  await act(async () => { answer(page('gmail')); });
  expect(list.toolkits.map((a) => a.slug)).toEqual(['gmail']);
  await close();
});
