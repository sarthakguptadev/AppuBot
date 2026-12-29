// @vitest-environment happy-dom
/**
 * The Library with no files: Share a file picks files and opens the chat of the bot last open with them in its message
 * box, not sent; nothing happens when the dialog is cancelled; with no bots it opens New bot.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { BotSchema } from '@appubot/protocol';

const rpc = vi.hoisted(() => vi.fn(async (_method: string): Promise<unknown> => undefined));
vi.mock('../../lib/gateway', async (real) => ({ ...(await real<object>()), rpc }));
vi.mock('../cloud/remoteFiles', async (real) => ({ ...(await real<object>()), useRemoteComputer: () => ({}) }));

const { getState, setState } = await import('../../lib/store');
const { Composer } = await import('../chat/Composer');
const { takeFiles } = await import('../chat/DropZone');
const { LibraryStart } = await import('./LibraryStart');

const bot = (id: string, name: string) => BotSchema.parse({ id, slug: id, name, providerId: 'claude-code', workspace: '/w', createdAt: 1, updatedAt: 1 });
const file = new File(['hi'], 'notes.txt', { type: 'text/plain' });

let root: Root;
let host: HTMLDivElement;
let picker: HTMLInputElement | null;
const show = async (bots: unknown[], selectedBotId: string | null) => {
  setState({ bots, selectedBotId, threads: [], selectedThreadId: null, selectedGroupId: null, mainPage: 'library', modal: null } as never);
  await act(async () => { root.render(createElement(LibraryStart)); });
};
const press = async () => { await act(async () => { host.querySelector<HTMLButtonElement>('.empty-page button')!.click(); }); };
/** the system's dialog, answered with `files` */
const answer = async (files: File[]) => {
  Object.defineProperty(picker!, 'files', { value: files });
  await act(async () => { picker!.dispatchEvent(new Event('change')); });
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  rpc.mockClear();
  picker = null;
  vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) { picker = this; });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.restoreAllMocks();
});

describe('the Library with no files', () => {
  it("puts the picked files in the message box of the bot last open, not sent", async () => {
    await show([bot('b1', 'Appu'), bot('b2', 'Ledger')], 'b2');
    await press();
    expect(picker?.type).toBe('file');
    expect(getState().mainPage).toBe('library');
    await answer([file]);
    expect(getState().selectedBotId).toBe('b2');
    expect(getState().mainPage).toBeNull();
    await act(async () => { root.render(createElement(Composer, { bot: bot('b2', 'Ledger'), draftKey: 'bot:b2', onSend: async () => true } as never)); });
    expect(host.textContent).toContain('notes.txt');
    expect(rpc.mock.calls.some(([m]) => m === 'chat.send')).toBe(false);
    expect(takeFiles('bot:b2')).toEqual([]);
  });

  it('stays when the dialog is cancelled', async () => {
    await show([bot('b1', 'Appu')], 'b1');
    await press();
    await answer([]);
    expect(getState().mainPage).toBe('library');
    expect(takeFiles('bot:b1')).toEqual([]);
  });

  it('offers a new bot when there is none', async () => {
    await show([], null);
    expect(host.querySelector('.empty-page button')!.textContent).toBe('New bot');
    await press();
    expect(getState().modal).toEqual({ kind: 'new-bot' });
  });
});
