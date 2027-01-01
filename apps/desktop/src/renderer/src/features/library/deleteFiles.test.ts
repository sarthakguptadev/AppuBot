// @vitest-environment happy-dom
/**
 * Deleting files in the Library: they are off the page and out of the counts before the computer answers, stay off
 * whatever is read meanwhile, and one it refuses is back in its place with why.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MotionGlobalConfig } from 'motion/react';

MotionGlobalConfig.skipAnimations = true;
const rpc = vi.hoisted(() => vi.fn(async (_m: string, _p?: Record<string, unknown>): Promise<unknown> => undefined));
vi.mock('../../lib/gateway', async (real) => ({ ...(await real<object>()), rpc }));

const { setState } = await import('../../lib/store');
const { resetSaid, useSaid } = await import('../../lib/said');
const { LibraryView } = await import('./LibraryView');

const file = (n: string) => ({ key: `k_${n}`, kind: 'file', from: 'you', part: 0, threadId: 't1', messageId: `m_${n}`, botId: 'b1', createdAt: 5, file: { id: `file_${n}`, name: `${n}.txt`, mimeType: 'text/plain', url: `/f/${n}`, createdAt: 5, size: 5 } });
const settle = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const names = () => ['one', 'two', 'three'].filter((n) => document.querySelector(`[data-lib-key="k_${n}"]`));
const counted = () => document.querySelector('.lib-files')?.textContent?.match(/All(\d+)/)?.[1];
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].filter((b) => b.textContent === text || b.getAttribute('aria-label') === text).at(-1)!;

let answers: ((ok: boolean) => void)[];
let held: unknown;
let root: Root;
let host: HTMLDivElement;
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  answers = [];
  held = { folders: [], stats: {} };
  resetSaid();
  rpc.mockImplementation(async (m, p) => {
    if (m === 'files.library') return { items: ['one', 'two', 'three'].map(file), counts: { document: 3 } };
    if (m === 'files.places') return { total: 3, recent: 3, bots: [] };
    if (m === 'files.folders') return held;
    if (m === 'files.delete') return new Promise((ok, no) => { answers.push((yes) => (yes ? ok({ deleted: (p as { ids: string[] }).ids }) : no(new Error('It is in use')))); });
    return undefined;
  });
  setState({ conn: 'connected', bots: [], mainPage: 'library', modal: null, remembered: {} } as never);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(LibraryView)); });
  await settle(250);
  // the list needs no width to lay its rows out
  await act(async () => { button('List').click(); });
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });

describe('deleting picked files', () => {
  it('takes them off the page at once, and puts back only the one the computer refuses', async () => {
    expect(names()).toEqual(['one', 'two', 'three']);
    await act(async () => { button('Select').click(); });
    await act(async () => { button('Select all').click(); });
    await act(async () => { button('Delete').click(); });
    await settle();
    await act(async () => { button('Delete').click(); });
    expect([names(), counted()]).toEqual([[], undefined]);
    expect(rpc.mock.calls.filter(([m]) => m === 'files.delete')).toHaveLength(1);
    await act(async () => { answers[0]!(true); });
    await act(async () => { answers[1]!(false); });
    await act(async () => { answers[2]!(true); });
    await settle();
    expect([names(), counted()]).toEqual([['two'], '1']);
    expect(useSaid.getState().list.at(-1)).toMatchObject({ title: '1 file couldn’t be deleted', body: 'It is in use' });
  });
  it('a folder that held one counts it no more, without leaving the page', async () => {
    const folder = { id: 'fld_1', botId: 'b1', parentId: null, name: 'Receipts', createdAt: 1 };
    held = { rev: 1, folders: [folder], stats: { fld_1: { count: 1, peek: [] } } };
    await act(async () => { root.unmount(); });
    setState({ bots: [{ id: 'b1', name: 'Bo' }] } as never);
    root = createRoot(host);
    await act(async () => { root.render(createElement(LibraryView)); });
    await settle(250);
    expect(host.textContent).toContain('Receipts1 file');
    await act(async () => { button('List').click(); });
    await act(async () => { button('Select').click(); });
    await act(async () => { button('Select all').click(); });
    await act(async () => { button('Delete').click(); });
    await settle();
    await act(async () => { button('Delete').click(); });
    held = { rev: 1, folders: [folder], stats: {} };
    await act(async () => { answers[0]!(true); });
    await settle();
    expect(host.textContent).toContain('ReceiptsEmpty');
  });
});

it('New folder: Enter in Find a bot picks the first one found', async () => {
  await act(async () => { root.unmount(); });
  held = { rev: 1, folders: [], stats: {} };
  setState({ bots: [{ id: 'b0', name: 'Ada' }, { id: 'b1', name: 'Bo' }] } as never);
  root = createRoot(host);
  await act(async () => { root.render(createElement(LibraryView)); });
  await settle(250);
  await act(async () => { button('New folder').click(); });
  await settle();
  const find = document.querySelector<HTMLInputElement>('input[aria-label="Find a bot"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(find, 'bo'); find.dispatchEvent(new Event('input', { bubbles: true })); });
  rpc.mockClear();
  await act(async () => { find.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
  await settle();
  expect(rpc.mock.calls.filter(([m]) => m === 'files.folderChange').map(([, p]) => p)).toMatchObject([{ change: { type: 'create', folder: { botId: 'b1' } } }]);
});
