/**
 * The rules for changing the Library's folders, pure, so the page shows a change at once and the computer applies the
 * same one for good (`files.folderChange`). A change either applies whole or is refused with the reason. The page
 * keeps no placements (`placed` absent: file rules are the computer's to check); the computer passes them, and who
 * each file belongs to.
 */
import { LIBRARY_FOLDER_DEPTH, LIBRARY_FOLDER_NAME_MAX, LIBRARY_FOLDERS_MAX, LIBRARY_PLACED_MAX, type LibraryFolder, type LibraryFolderChange } from './library';

/** the folders in list order, and on the computer which folder each file is in (by item key) */
export interface FolderBook { folders: LibraryFolder[]; placed?: Record<string, string> }

/** a file any bot's folders take: a workflow's output */
export const ANY_BOT = '*';

/** what a change is checked against: the bots there are, and (on the computer) each file's bot, or ANY_BOT */
export interface FolderRules { bots: ReadonlySet<string>; botOf?: (key: string) => string | undefined }

export type FolderRefusal = 'name' | 'folders' | 'files' | 'depth' | 'bot' | 'folder' | 'file' | 'otherBot' | 'taken' | 'loop';

export class FolderChangeRefused extends Error {
  constructor(public readonly why: FolderRefusal) {
    super(`Folder change refused: ${why}`);
    this.name = 'FolderChangeRefused';
  }
}

const refuse = (why: FolderRefusal): never => { throw new FolderChangeRefused(why); };

/** how deep a folder sits: 1 at its bot's top (0 for none) */
export function folderLevel(folders: readonly LibraryFolder[], id: string | null): number {
  const byId = new Map(folders.map((f) => [f.id, f]));
  let n = 0;
  for (let f = id ? byId.get(id) : undefined; f && n <= LIBRARY_FOLDER_DEPTH; f = f.parentId ? byId.get(f.parentId) : undefined) n++;
  return n;
}

/** a folder and every folder inside it */
export function folderBranch(folders: readonly LibraryFolder[], id: string): Set<string> {
  const out = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const f of folders) if (f.parentId && out.has(f.parentId) && !out.has(f.id)) { out.add(f.id); grew = true; }
  }
  return out;
}

/** how many levels a folder's branch spans, itself included */
export function branchHeight(folders: readonly LibraryFolder[], id: string): number {
  const kids = folders.filter((f) => f.parentId === id);
  return 1 + (kids.length ? Math.max(...kids.map((k) => branchHeight(folders, k.id))) : 0);
}

const cleanName = (name: string): string => {
  const n = name.trim();
  if (!n || n.length > LIBRARY_FOLDER_NAME_MAX) refuse('name');
  return n;
};

/**
 * Folders as they should be, whatever was read: one of each id, a removed bot's left out, a folder whose parent is gone,
 * is itself or is another bot's moved to its bot's top, any deeper than allowed lifted to the deepest level, and files
 * placed in folders that aren't there let go.
 */
export function tidyFolders(book: FolderBook, bots: ReadonlySet<string>): FolderBook {
  const seen = new Set<string>();
  let folders = book.folders.filter((f) => bots.has(f.botId) && !seen.has(f.id) && !!seen.add(f.id));
  const byId = new Map(folders.map((f) => [f.id, f]));
  folders = folders.map((f) => {
    const p = f.parentId ? byId.get(f.parentId) : undefined;
    return f.parentId && (!p || p.id === f.id || p.botId !== f.botId) ? { ...f, parentId: null } : f;
  });
  // a loop or a chain too deep: the folder goes up to the deepest level its chain allows
  for (let pass = 0; pass < LIBRARY_FOLDER_DEPTH + 2; pass++) {
    const at = new Map(folders.map((f) => [f.id, f]));
    let changed = false;
    folders = folders.map((f) => {
      const chain: LibraryFolder[] = [];
      for (let x: LibraryFolder | undefined = f; x && chain.length <= LIBRARY_FOLDER_DEPTH; x = x.parentId ? at.get(x.parentId) : undefined) chain.push(x);
      if (chain.length <= LIBRARY_FOLDER_DEPTH) return f;
      changed = true;
      return { ...f, parentId: chain[LIBRARY_FOLDER_DEPTH - 1]?.parentId ?? null };
    });
    if (!changed) break;
  }
  if (!book.placed) return { folders };
  const ids = new Set(folders.map((f) => f.id));
  const placed = Object.fromEntries(Object.entries(book.placed).filter(([, id]) => ids.has(id)));
  return { folders, placed };
}

/** Applies one change: a new book, the same one when it changes nothing, or a refusal. */
export function changeFolders(book: FolderBook, change: LibraryFolderChange, rules: FolderRules): FolderBook {
  const { folders } = book;
  const byId = new Map(folders.map((f) => [f.id, f]));
  const has = (id: string) => byId.get(id) ?? refuse('folder');
  /** files into a folder (or out of any): checked where the files are known */
  const put = (placed: Record<string, string> | undefined, keys: readonly string[], folder: LibraryFolder | null): Record<string, string> | undefined => {
    if (!placed) return undefined;
    const next = { ...placed };
    for (const key of keys) {
      if (rules.botOf) {
        const bot = rules.botOf(key);
        if (!bot) refuse('file');
        if (folder && bot !== ANY_BOT && bot !== folder.botId) refuse('otherBot');
      }
      if (folder) next[key] = folder.id; else delete next[key];
    }
    if (Object.keys(next).length > LIBRARY_PLACED_MAX) refuse('files');
    return next;
  };
  switch (change.type) {
    case 'create': {
      const f = { ...change.folder, name: cleanName(change.folder.name) };
      if (byId.has(f.id)) refuse('taken');
      if (!rules.bots.has(f.botId)) refuse('bot');
      if (folders.length >= LIBRARY_FOLDERS_MAX) refuse('folders');
      if (f.parentId) {
        if (has(f.parentId).botId !== f.botId) refuse('otherBot');
        if (folderLevel(folders, f.parentId) >= LIBRARY_FOLDER_DEPTH) refuse('depth');
      }
      return { folders: [...folders, f], ...(book.placed ? { placed: put(book.placed, change.keys ?? [], f) } : {}) };
    }
    case 'rename': {
      const f = has(change.id);
      const name = cleanName(change.name);
      if (name === f.name) return book;
      return { ...book, folders: folders.map((x) => (x.id === f.id ? { ...x, name } : x)) };
    }
    case 'delete': {
      has(change.id);
      const gone = folderBranch(folders, change.id);
      return {
        folders: folders.filter((f) => !gone.has(f.id)),
        ...(book.placed ? { placed: Object.fromEntries(Object.entries(book.placed).filter(([, id]) => !gone.has(id))) } : {}),
      };
    }
    case 'move': {
      const f = has(change.id);
      const parent = change.parentId ? has(change.parentId) : null;
      if (parent && parent.botId !== f.botId) refuse('otherBot');
      if (parent && folderBranch(folders, f.id).has(parent.id)) refuse('loop');
      if (folderLevel(folders, parent?.id ?? null) + branchHeight(folders, f.id) > LIBRARY_FOLDER_DEPTH) refuse('depth');
      const before = change.before && change.before !== f.id ? byId.get(change.before) : undefined;
      const rest = folders.filter((x) => x.id !== f.id);
      const moved = { ...f, parentId: parent?.id ?? null };
      const at = before && before.parentId === moved.parentId && before.botId === f.botId ? rest.indexOf(before) : rest.length;
      const next = [...rest.slice(0, at), moved, ...rest.slice(at)];
      if (f.parentId === moved.parentId && next.every((x, i) => x.id === folders[i]?.id)) return book;
      return { ...book, folders: next };
    }
    case 'place': {
      const folder = change.folderId ? has(change.folderId) : null;
      if (book.placed && change.keys.every((k) => (book.placed![k] ?? null) === (folder?.id ?? null))) return book;
      return { ...book, placed: put(book.placed, change.keys, folder) };
    }
    case 'restore': {
      const back = change.folders.filter((x) => !byId.has(x.folder.id) && rules.bots.has(x.folder.botId)).sort((a, b) => a.at - b.at);
      if (!back.length) return book;
      if (folders.length + back.length > LIBRARY_FOLDERS_MAX) refuse('folders');
      const next = [...folders];
      for (const x of back) next.splice(Math.min(x.at, next.length), 0, x.folder);
      const tidy = tidyFolders({ folders: next }, rules.bots).folders;
      if (!book.placed) return { folders: tidy };
      const there = new Map(tidy.map((f) => [f.id, f]));
      const placed = { ...book.placed };
      for (const p of change.placed) {
        const f = p.folderId ? there.get(p.folderId) : undefined;
        if (!f || p.key in placed) continue;
        const bot = rules.botOf?.(p.key);
        if (rules.botOf && bot !== ANY_BOT && bot !== f.botId) continue;
        placed[p.key] = f.id;
      }
      if (Object.keys(placed).length > LIBRARY_PLACED_MAX) refuse('files');
      return { folders: tidy, placed };
    }
  }
}
