/**
 * The Marketplace's lists at appu.bot: its bots (the directory) and its skills, and one bot's file by its slug, fetched
 * by main on the desktop (`electron/directory.ts`) and from this host on the web (`web/webNative.ts`). Each list is
 * kept here, so the page shows the last one at once and reads it again each time it opens; the bots and skills start
 * from the lists shipped with the app. In the browser preview (no
 * main) the dev fixture stands in.
 */
import { create } from 'zustand';
import { bundledBotFile, newerDirectoryIndex, newerSkillsIndex, parseBotFile, parseDirectoryIndex, parseSkillsIndex, type BotFile, type DirectoryIndex, type SkillsIndex } from '@appubot/protocol';
import { native } from './native';

const MOCK = import.meta.env.VITE_APPUBOT_MOCK === '1';

async function mockDirectory(): Promise<typeof import('../dev/mockDirectory')> {
  return import('../dev/mockDirectory');
}

interface ListState<T> {
  index: T | null;
  loading: boolean;
  failed: boolean;
  /** a read since the app started has answered (or failed): until then the list is the kept or shipped one */
  read: boolean;
}

/**
 * One list: its store, kept in localStorage, and how to read it again. `over` puts a list read (or kept, or none) over
 * one shipped with the app, so the page has that one before, or without, the site.
 */
function list<T>(key: string, parse: (raw: unknown) => T, ask: () => Promise<T | null>, over: (read: T | null) => T | null = (read) => read) {
  const cached = (): T | null => {
    try { const raw = localStorage.getItem(key); return raw ? parse(JSON.parse(raw)) : null; } catch { return null; }
  };
  const store = create<ListState<T>>()(() => ({ index: over(cached()), loading: false, failed: false, read: false }));
  const refresh = async (): Promise<void> => {
    if (store.getState().loading) return;
    store.setState({ loading: true, failed: false });
    try {
      const index = await ask();
      if (!index) throw new Error('no Marketplace here');
      store.setState({ index: over(index), loading: false, read: true });
      try { localStorage.setItem(key, JSON.stringify({ version: 1, ...index })); } catch { /* full or off */ }
    } catch {
      store.setState({ loading: false, failed: true, read: true });
    }
  };
  return { store, refresh };
}

// the bots shipped with the app until (or without) the site's list, the same way
const bots = list<DirectoryIndex>('appubot.directory.index', parseDirectoryIndex, async () => {
  const ask = native().directory;
  if (ask) return ask({ kind: 'index' });
  return MOCK ? parseDirectoryIndex((await mockDirectory()).MOCK_DIRECTORY_INDEX) : null;
}, MOCK ? undefined : newerDirectoryIndex);
// the skills shipped with the app until (or without) the site's list: Skills never waits on the network
const skills = list<SkillsIndex>('appubot.marketplace.skills', parseSkillsIndex, async () => {
  const ask = native().directory;
  if (ask) return ask({ kind: 'skills' });
  return MOCK ? parseSkillsIndex((await mockDirectory()).MOCK_SKILLS_INDEX) : null;
}, MOCK ? undefined : newerSkillsIndex);

/** the directory's bots */
export const useDirectory = bots.store;
/** Reads the bots again (the Marketplace opening, Try again); the last list stays on screen meanwhile. */
export const refreshDirectory = bots.refresh;
/** the Marketplace's skills */
export const useSkillsIndex = skills.store;
export const refreshSkills = skills.refresh;

/** One directory bot's file, by its slug: the site's, else the one shipped with the app. */
export async function directoryBot(slug: string): Promise<BotFile> {
  const ask = native().directory;
  if (ask) {
    try {
      return await ask({ kind: 'bot', slug });
    } catch (e) {
      const shipped = bundledBotFile(slug);
      if (shipped) return shipped;
      throw e;
    }
  }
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
