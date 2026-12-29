/** On the web under a mouse only the small icons stand beside a message, the rest in the three dots' menu; elsewhere the row is as before. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Message } from '@appubot/protocol';

const build = vi.hoisted(() => ({ web: true }));
vi.mock('../../lib/platform', async (real) => Object.defineProperty({ ...(await real<object>()) }, 'IS_WEB', { get: () => build.web, enumerable: true }));
// its picker opens in a portal, which a render to a string can't draw
vi.mock('./Reactions', () => ({ ReactionButton: () => createElement('button', { 'aria-label': 'React' }) }));

const msg = { id: 'm1', threadId: 't1', role: 'assistant', status: 'complete', createdAt: 0, parts: [{ type: 'text', text: 'Saved.' }] } as unknown as Message;
const labels = async (props: object) => {
  vi.resetModules();
  const { MessageActions } = await import('./MessageActions');
  const html = renderToStaticMarkup(createElement(MessageActions, { text: 'Saved.', at: 0, side: 'right', ...props } as Parameters<typeof MessageActions>[0]));
  return { names: [...html.matchAll(/<button[^>]*aria-label="([^"]+)"/g)].map((m) => m[1]), time: html.includes('<time') };
};

describe('the icons beside a message', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('on the web under a mouse: react, reply and more on a reply, more on your own', async () => {
    build.web = true;
    expect(await labels({ msg, replied: true })).toEqual({ names: ['React', 'Reply', 'More'], time: false });
    // no words, nothing to quote
    expect(await labels({ msg, text: '', replied: true })).toEqual({ names: ['React', 'More'], time: false });
    expect(await labels({ sent: msg, side: 'left' })).toEqual({ names: ['More'], time: false });
  }, 30_000);

  it('a touch screen and the desktop app keep copy and the time in the row', async () => {
    build.web = true;
    vi.stubGlobal('window', { location: { search: '' }, matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }), addEventListener() {}, removeEventListener() {} });
    expect(await labels({ msg, replied: true })).toEqual({ names: ['React', 'Copy reply', 'More'], time: true });
    vi.unstubAllGlobals();
    build.web = false;
    expect(await labels({ sent: msg, side: 'left' })).toEqual({ names: ['Message info', 'Copy message'], time: true });
  }, 30_000);
});
