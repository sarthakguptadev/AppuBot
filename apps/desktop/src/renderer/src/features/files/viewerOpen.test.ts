// @vitest-environment happy-dom
/**
 * Opening a cloud computer's file: the viewer brings it over whatever its kind (the chat fetches only pictures, sound
 * and clips by itself), and one that can't come says so, with Try again.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { FileAttachment } from '@appubot/protocol';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const asked: string[] = [];
let answer: () => Response = () => new Response('');
vi.mock('../brain/brainWire', async (orig) => ({
  ...(await orig<typeof import('../brain/brainWire')>()),
  brainTransport: () => ({ fetch: async (path: string) => { asked.push(path); return answer(); } }),
}));
vi.mock('../cloud/cloudClient', async (orig) => ({
  ...(await orig<typeof import('../cloud/cloudClient')>()),
  cloudClientReady: async () => undefined,
}));
vi.mock('@appubot/chat-core', async (orig) => ({ ...(await orig<typeof import('@appubot/chat-core')>()), onBrain: () => true }));

import { useCloudLink } from '../cloud/cloudClient';
import { useSaid } from '../../lib/said';
import { ViewerBody, useViewer, viewerKind } from './FileViewer';

// the window's rules refuse a fetch of a blob: address, and so does this
vi.stubGlobal('fetch', async (u: string) => { throw new Error(`refused: ${u}`); });

let root: Root;
let host: HTMLDivElement;

function Opened({ file }: { file: FileAttachment }) {
  const v = useViewer(file);
  return createElement(ViewerBody, { f: file, kind: viewerKind(file)!, v, box: '' });
}
const file = (id: string, name: string, mimeType: string): FileAttachment => ({ id, name, mimeType, size: 12, url: `/files/${id}` });
const settle = () => act(async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); });
const open = async (f: FileAttachment) => { await act(async () => root.render(createElement(Opened, { file: f }))); await settle(); };

beforeEach(() => {
  asked.length = 0;
  useCloudLink.setState({ computer: 'cloud', team: undefined });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

it('shows a PDF', async () => {
  answer = () => new Response('%PDF-1.7');
  await open(file('f_pdf', 'report.pdf', 'application/pdf'));
  expect(asked).toEqual(['/files/f_pdf?download=1']);
  expect(host.querySelector('iframe')?.getAttribute('src')).toMatch(/^blob:/);
});

it('shows a text file’s words', async () => {
  answer = () => new Response('the ferry leaves at nine');
  await open(file('f_txt', 'notes.txt', 'text/plain'));
  expect(host.querySelector('pre')?.textContent).toBe('the ferry leaves at nine');
});

it('says when a file can’t come, and Try again brings it', async () => {
  answer = () => new Response('', { status: 500 });
  await open(file('f_bad', 'plan.txt', 'text/plain'));
  expect(host.textContent).toContain('plan.txt');
  expect(useSaid.getState().list).toEqual([]);
  answer = () => new Response('here now');
  await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Try again')!.click());
  await settle();
  expect(host.querySelector('pre')?.textContent).toBe('here now');
});
