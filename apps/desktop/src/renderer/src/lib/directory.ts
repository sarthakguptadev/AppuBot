/**
 * The bot directory for New bot: its list (Browse bots) and one bot's file by its slug (Browse, a pasted link and
 * `appubot://directory/add`), fetched by main (`electron/directory.ts`). The list is kept here, so Browse shows the
 * last one at once and reads it again each time it opens. In the browser preview (no main) the dev fixture stands in.
 */
import { create } from 'zustand';
import { parseBotFile, parseDirectoryIndex, type BotFile, type DirectoryIndex } from '@appubot/protocol';
import { native } from './native';

const KEY = 'appubot.directory.index';
const MOCK = import.meta.env.VITE_APPUBOT_MOCK === '1';

function cached(): DirectoryIndex | null {
  try { const raw = localStorage.getItem(KEY); return raw ? parseDirectoryIndex(JSON.parse(raw)) : null; } catch { return null; }
}

interface DirectoryState {
  index: DirectoryIndex | null;
  loading: boolean;
  failed: boolean;
}
export const useDirectory = create<DirectoryState>()(() => ({ index: cached(), loading: false, failed: false }));

async function mockDirectory(): Promise<typeof import('../dev/mockDirectory')> {
  return import('../dev/mockDirectory');
}

/** Reads the list again (Browse opening, Try again); the last one stays on screen meanwhile. */
export async function refreshDirectory(): Promise<void> {
  if (useDirectory.getState().loading) return;
  useDirectory.setState({ loading: true, failed: false });
  try {
    const ask = native().directory;
    const index = ask ? await ask({ kind: 'index' }) : MOCK ? parseDirectoryIndex((await mockDirectory()).MOCK_DIRECTORY_INDEX) : null;
    if (!index) throw new Error('no directory here');
    useDirectory.setState({ index, loading: false });
    try { localStorage.setItem(KEY, JSON.stringify({ version: 1, ...index })); } catch { /* full or off */ }
  } catch {
    useDirectory.setState({ loading: false, failed: true });
  }
}

/** One directory bot's file, by its slug. */
export async function directoryBot(slug: string): Promise<BotFile> {
  const ask = native().directory;
  if (ask) return ask({ kind: 'bot', slug });
  if (MOCK) {
    const file = (await mockDirectory()).MOCK_DIRECTORY_FILES[slug];
    if (file) return parseBotFile(file);
  }
  throw new Error('no directory here');
}

/** Counts an add of a directory bot (anonymous; a failure changes nothing). */
export function countDirectoryAdd(slug: string): void {
  void native().directory?.({ kind: 'added', slug }).catch(() => undefined);
}
