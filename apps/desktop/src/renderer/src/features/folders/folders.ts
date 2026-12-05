/**
 * Roster folders: bots and groups filed under a name in the sidebar. A folder is named by what is in it (`Bot.folder`,
 * `Group.folder`), so it is the same on every device and goes away with its last member; there is nothing else to keep.
 * Which ones are folded away is this window's own (localStorage).
 */
import type { Bot, Group } from '@appubot/protocol';
import { updateBot } from '../../lib/actions';
import { getState } from '../../lib/store';
import { updateGroup } from '../groups/groups';

/** every folder with something in it, in name order */
export function folderNames(bots: readonly Bot[], groups: readonly Group[]): string[] {
  const names = new Set<string>();
  for (const b of bots) if (b.folder) names.add(b.folder);
  for (const g of groups) if (g.folder) names.add(g.folder);
  return [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }));
}

/** Files a bot in a folder ('' takes it out). */
export async function setBotFolder(bot: Bot, folder: string): Promise<void> {
  if ((bot.folder ?? '') === folder) return;
  await updateBot(bot, { folder });
}

/** Files a group in a folder ('' takes it out). */
export async function setGroupFolder(group: Group, folder: string): Promise<void> {
  if ((group.folder ?? '') === folder) return;
  await updateGroup(group.id, { folder });
}

/**
 * Saves a folder from its dialog: `name` holds exactly the picked bots and groups. Editing one (`prev`), what was in
 * it and isn't picked any more comes out, and a new name moves everything in it.
 */
export async function saveFolder(prev: string | undefined, name: string, botIds: ReadonlySet<string>, groupIds: ReadonlySet<string>): Promise<void> {
  const { bots, groups } = getState();
  const want = (id: string, now: string, picked: ReadonlySet<string>): string => (picked.has(id) ? name : prev !== undefined && now === prev ? '' : now);
  await Promise.all([
    ...bots.map((b) => setBotFolder(b, want(b.id, b.folder ?? '', botIds))),
    ...groups.map((g) => setGroupFolder(g, want(g.id, g.folder ?? '', groupIds))),
  ]);
}

/** Takes everything out of a folder: its bots and groups go back to the roster, so the folder goes away. */
export async function removeFolder(name: string): Promise<void> {
  const { bots, groups } = getState();
  await Promise.all([
    ...bots.filter((b) => b.folder === name).map((b) => setBotFolder(b, '')),
    ...groups.filter((g) => g.folder === name).map((g) => setGroupFolder(g, '')),
  ]);
}

const CLOSED_KEY = 'appubot.closedFolders';

/** the folders folded away in this window, kept across restarts */
export function loadClosedFolders(): ReadonlySet<string> {
  try {
    const v = JSON.parse(localStorage.getItem(CLOSED_KEY) ?? '[]') as unknown;
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

export function saveClosedFolders(closed: ReadonlySet<string>): void {
  try { localStorage.setItem(CLOSED_KEY, JSON.stringify([...closed])); } catch { /* full or off: folding just isn't kept */ }
}
