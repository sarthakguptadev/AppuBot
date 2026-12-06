/**
 * The bot directory at https://appu.bot/directory, read from the main process (no window CSP or CORS in the way) with
 * chat-core's `directory.ts`: its list for New bot's Browse tab and one bot's file by its slug (Browse, a pasted link
 * and `appubot://directory/add?slug=…`), each checked against the protocol's schema before the window sees it.
 */
import { ipcMain, net } from 'electron';
import { countDirectoryAdd, fetchDirectoryBot, fetchDirectoryIndex, type DirectoryFetch } from '@appubot/chat-core';
import type { BotFile } from '@appubot/protocol';

export { countDirectoryAdd, fetchDirectoryBot, fetchDirectoryIndex, siteText } from '@appubot/chat-core';

const fetchFn: DirectoryFetch = (url, init) => net.fetch(url, init);

export type DirectoryRequest = { kind: 'index' } | { kind: 'bot'; slug: string } | { kind: 'added'; slug: string };

export function registerDirectoryIpc(): void {
  ipcMain.handle('appubot:directory', async (_e, req: DirectoryRequest) => {
    if (req?.kind === 'index') return fetchDirectoryIndex(fetchFn);
    if (req?.kind === 'bot') return fetchDirectoryBot(fetchFn, String(req.slug));
    if (req?.kind === 'added') { void countDirectoryAdd(fetchFn, String(req.slug)); return null; }
    throw new Error('unknown request');
  });
}

/** The directory bot an `appubot://directory/add` link names, fetched and checked for New bot's preview. */
export function directoryBotForLink(slug: string): Promise<BotFile> {
  return fetchDirectoryBot(fetchFn, slug);
}
