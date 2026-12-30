/**
 * The sidebar's folders (chat-core `rosterFolders.ts`): filing a bot or group in one, and making, renaming and
 * removing them. The folders' names and order are kept on the computer on screen (`Settings.rosterFolders`); each bot
 * and group carries its own folder's name on its own computer, so a row under All is filed where it lives
 * (features/cloud/awayActions.ts). Which folders are folded is this window's alone.
 */
import type { Bot, Group, MethodName } from '@appubot/protocol';
import { cleanFolderName, keptFolders, sameFolder } from '@appubot/chat-core';
import { updateBot } from '../../lib/actions';
import { updateSettings } from '../../lib/choices';
import { getState, pushToast } from '../../lib/store';
import { t } from '../../lib/i18n';
import { localGateway } from '../../lib/gateway';
import { updateGroup } from '../groups/groups';
import { actOn } from '../cloud/awayActions';
import { MAC } from '../cloud/rosters';
import { watchCall } from '../cloud/watchList';

/** a bot's or group's row as the sidebar lists it: its computer, and whether that one is on screen */
export type FiledRow = { key: string; here: boolean } & ({ bot: Bot } | { group: Group });

/** the folders kept on the computer on screen, in their order */
export const keptHere = (): string[] => keptFolders(getState().settings?.rosterFolders);

async function keep(names: readonly string[]): Promise<void> {
  const now = keptHere();
  if (now.length === names.length && now.every((n, i) => n === names[i])) return;
  await updateSettings({ rosterFolders: [...names] });
}

/** A change on a row's own computer: the one on screen's through the store; another's at once where its link reaches, else there. */
async function fileRow(row: FiledRow, folder: string): Promise<void> {
  const name = 'bot' in row ? row.bot.name : row.group.name;
  if (row.here) {
    if ('bot' in row) await updateBot(row.bot, { folder }, { errorTitle: t('folders.error.move', { name }) });
    else await updateGroup(row.group.id, { folder });
    return;
  }
  const [method, params]: [MethodName, object] = 'bot' in row ? ['bots.update', { id: row.bot.id, patch: { folder } }] : ['groups.update', { id: row.group.id, patch: { folder } }];
  const sent = row.key === MAC ? localGateway().call(method, params as never) : watchCall(row.key, method, params as never);
  if (sent) { await sent.catch(() => pushToast({ title: t('folders.error.move', { name }), level: 'error' })); return; }
  await actOn(row.key, 'bot' in row ? { botId: row.bot.id } : { groupId: row.group.id }, () => fileRow({ ...row, here: true }, folder));
}

/** Files a row in `folder` ('' takes it out); a folder it goes into is kept, so it outlives its members. */
export async function moveToFolder(row: FiledRow, folder: string): Promise<void> {
  const name = cleanFolderName(folder);
  const kept = keptHere();
  if (name && !kept.some((n) => sameFolder(n, name))) await keep([...kept, name]);
  await fileRow(row, name);
}

/** Makes a folder (kept even while empty), last in the list, and files `row` in it when one is given. */
/** A new folder (with `row` filed in it, which may go into one there already); false when one of that name is there. */
export async function newFolder(name: string, row?: FiledRow): Promise<boolean> {
  const clean = cleanFolderName(name);
  if (!clean) return true;
  if (row) { await moveToFolder(row, clean); return true; }
  const kept = keptHere();
  if (kept.some((n) => sameFolder(n, clean))) return false;
  await keep([...kept, clean]);
  return true;
}

/** Renames a folder where it is in the list; everything filed in it follows. */
export async function renameFolder(from: string, to: string, rows: readonly FiledRow[]): Promise<void> {
  const clean = cleanFolderName(to);
  if (!clean || clean === from) return;
  const kept = keptHere();
  const at = kept.findIndex((n) => sameFolder(n, from));
  await keep(at < 0 ? [...kept, clean] : kept.map((n, i) => (i === at ? clean : n)).filter((n, i) => i === at || !sameFolder(n, clean)));
  await Promise.all(rows.filter((r) => inFolder(r, from)).map((r) => fileRow(r, clean)));
}

/** Removes a folder: what was in it goes back to the list, and its name is dropped. */
export async function removeFolder(name: string, rows: readonly FiledRow[]): Promise<void> {
  // together: its heading doesn't wait for the computers its rows are on
  await Promise.all([...rows.filter((r) => inFolder(r, name)).map((r) => fileRow(r, '')), keep(keptHere().filter((n) => !sameFolder(n, name)))]);
}

/** Puts the folders in this order (the sidebar's drag). */
export async function orderFolders(names: readonly string[]): Promise<void> {
  await keep(keptFolders(names));
}

export function inFolder(row: FiledRow, name: string): boolean {
  const f = 'bot' in row ? row.bot.folder : row.group.folder;
  return !!f && sameFolder(cleanFolderName(f), name);
}

const FOLDED_KEY = 'appubot.foldedFolders';

/** the folders folded away in this window, kept across restarts */
export function loadFolded(): ReadonlySet<string> {
  try {
    const v = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? '[]') as unknown;
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

export function saveFolded(folded: ReadonlySet<string>): void {
  try { localStorage.setItem(FOLDED_KEY, JSON.stringify([...folded])); } catch { /* storage off: folding just isn't kept */ }
}
