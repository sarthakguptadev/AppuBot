/**
 * The roster's folders, shared by the desktop sidebar and the phone: named groupings of bots and groups. A bot or
 * group carries the name of the folder it is filed in (`Bot.folder`, `Group.folder`), and the computer keeps the
 * folders' names in their order (`Settings.rosterFolders`), so a folder stays while empty. Names only members carry
 * (filed on another computer, or by an app from before the list was kept) still show, after the kept ones, by name.
 */
import { FOLDER_NAME_MAX } from '@appubot/protocol';

/** A folder's name as it is kept: one line, at most `FOLDER_NAME_MAX` characters; '' is none. */
export const cleanFolderName = (name: string): string => name.replace(/\s+/g, ' ').trim().slice(0, FOLDER_NAME_MAX).trim();

/** Two names for the same folder: the same letters, whatever their case. */
export const sameFolder = (a: string, b: string): boolean => a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;

/** The kept names, cleaned, each once (the first of two that are the same folder), none empty. */
export function keptFolders(names: readonly string[] | undefined): string[] {
  const out: string[] = [];
  for (const raw of names ?? []) {
    const name = cleanFolderName(raw);
    if (name && !out.some((n) => sameFolder(n, name))) out.push(name);
  }
  return out;
}

/** Every folder the roster shows, in order: the kept ones in theirs, then names only members carry, by name. */
export function folderOrder(kept: readonly string[] | undefined, filed: Iterable<string | undefined>): string[] {
  const out = keptFolders(kept);
  const extra: string[] = [];
  for (const raw of filed) {
    const name = raw ? cleanFolderName(raw) : '';
    if (name && !out.some((n) => sameFolder(n, name)) && !extra.some((n) => sameFolder(n, name))) extra.push(name);
  }
  return [...out, ...extra.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }))];
}

export interface FolderSection<B, G> { name: string; bots: B[]; groups: G[] }

/**
 * The roster's rows sorted into folders: each folder in `order` with the bots and groups filed in it (in their own
 * order), and the rest, in none. A row filed under a name not in `order` stays out of every folder.
 */
export function inFolders<B, G>(
  bots: readonly B[], groups: readonly G[], order: readonly string[],
  folderOf: { bot: (b: B) => string | undefined; group: (g: G) => string | undefined },
): { folders: FolderSection<B, G>[]; bots: B[]; groups: G[] } {
  const at = (name: string | undefined): number => (name ? order.findIndex((n) => sameFolder(n, cleanFolderName(name))) : -1);
  const folders = order.map((name): FolderSection<B, G> => ({ name, bots: [], groups: [] }));
  const loose: { bots: B[]; groups: G[] } = { bots: [], groups: [] };
  for (const b of bots) { const i = at(folderOf.bot(b)); (i < 0 ? loose.bots : folders[i]!.bots).push(b); }
  for (const g of groups) { const i = at(folderOf.group(g)); (i < 0 ? loose.groups : folders[i]!.groups).push(g); }
  return { folders, ...loose };
}

/** The folders' order with the one at `from` moved to slot `to` (before the folder at `to`; the length is the end). */
export function moveFolder(order: readonly string[], from: number, to: number): string[] {
  const out = [...order];
  const [name] = out.splice(from, 1);
  if (name === undefined) return out;
  out.splice(to > from ? to - 1 : to, 0, name);
  return out;
}
