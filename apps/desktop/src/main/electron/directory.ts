/**
 * The bot directory at https://appu.bot/directory, read from the main process (no window CSP or CORS in the way) with
 * chat-core's `directory.ts`: the Marketplace's lists of bots and skills and one bot's file by its slug (the Marketplace
 * and a pasted link), each checked against the protocol's schema before the window sees it.
 */
import { ipcMain, net } from 'electron';
import { countDirectoryAdd, fetchDirectoryBot, fetchDirectoryIndex, fetchSkillsIndex, type DirectoryFetch } from '@appubot/chat-core';

export { countDirectoryAdd, fetchDirectoryBot, fetchDirectoryIndex, siteText } from '@appubot/chat-core';

const fetchFn: DirectoryFetch = (url, init) => net.fetch(url, init);

export type DirectoryRequest = { kind: 'index' } | { kind: 'skills' } | { kind: 'bot'; slug: string } | { kind: 'added'; slug: string };

export function registerDirectoryIpc(): void {
  ipcMain.handle('appubot:directory', async (_e, req: DirectoryRequest) => {
    if (req?.kind === 'index') return fetchDirectoryIndex(fetchFn);
    if (req?.kind === 'skills') return fetchSkillsIndex(fetchFn);
    if (req?.kind === 'bot') return fetchDirectoryBot(fetchFn, String(req.slug));
    if (req?.kind === 'added') { void countDirectoryAdd(fetchFn, String(req.slug)); return null; }
    throw new Error('unknown request');
  });
}
