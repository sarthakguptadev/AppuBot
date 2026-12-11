// The Library's folders, pure: the tree of a bot's folders, a folder's path and depth, what a move menu lists, which
// folders show as tiles, and moves split into batches. The page (LibraryView.tsx) keeps them; its tests share these.
import { LIBRARY_FOLDER_DEPTH, LIBRARY_FOLDERS_MAX, LIBRARY_MOVE_MAX, type LibraryFolder, type LibraryFolderStats } from '@appubot/protocol';

/** a folder as the page has it: with its count, its newest file's time and its newest few files */
export type FolderInfo = LibraryFolder & LibraryFolderStats;

/** folders on the everything place, at most (those with the newest files) */
export const TOP_TILES = 12;

/** a bot's folders at its top (`parentId` null) or inside one, in list order (as made, or as moved) */
export function childrenOf<F extends LibraryFolder>(folders: readonly F[], botId: string, parentId: string | null): F[] {
  return folders.filter((f) => f.botId === botId && f.parentId === parentId);
}

/** a folder and those it is in, from its bot's top down to it */
export function pathOf<F extends LibraryFolder>(byId: ReadonlyMap<string, F>, id: string): F[] {
  const out: F[] = [];
  for (let f = byId.get(id); f && out.length <= LIBRARY_FOLDER_DEPTH; f = f.parentId ? byId.get(f.parentId) : undefined) out.unshift(f);
  return out;
}

/** how deep a folder is: 1 at its bot's top */
export const depthOf = (byId: ReadonlyMap<string, LibraryFolder>, id: string): number => pathOf(byId, id).length;

/** whether a folder can hold folders (null: a bot's top), counting the limit on how many there are */
export function canNest(folders: readonly LibraryFolder[], byId: ReadonlyMap<string, LibraryFolder>, id: string | null): boolean {
  return folders.length < LIBRARY_FOLDERS_MAX && (id === null || depthOf(byId, id) < LIBRARY_FOLDER_DEPTH);
}

/** a folder and every folder inside it */
export function subtreeOf(folders: readonly LibraryFolder[], id: string): Set<string> {
  const out = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const f of folders) if (f.parentId && out.has(f.parentId) && !out.has(f.id)) { out.add(f.id); grew = true; }
  }
  return out;
}

/** a bot's folders as a move menu lists them: each under the one it is in, with how deep it sits (0 at the top) */
export function treeOf<F extends LibraryFolder>(folders: readonly F[], botId: string): { folder: F; level: number }[] {
  const out: { folder: F; level: number }[] = [];
  const walk = (parentId: string | null, level: number) => {
    for (const f of childrenOf(folders, botId, parentId)) {
      out.push({ folder: f, level });
      if (level < LIBRARY_FOLDER_DEPTH) walk(f.id, level + 1);
    }
  };
  walk(null, 0);
  return out;
}

/**
 * The folders shown as tiles above a place's files: a bot's top folders, a folder's own, or on the everything place
 * every bot's top folders, those with the newest files first (TOP_TILES of them). The search narrows them by name;
 * `keep` (one being named) always shows.
 */
export function tilesFor<F extends FolderInfo>(folders: readonly F[], place: { kind: string; botId?: string; folderId?: string }, query = '', keep?: string): F[] {
  const q = query.trim().toLowerCase();
  const named = (f: F) => !q || f.id === keep || f.name.toLowerCase().includes(q);
  if (place.kind === 'bot' && place.botId) return childrenOf(folders, place.botId, null).filter(named);
  if (place.kind === 'folder' && place.botId && place.folderId) return childrenOf(folders, place.botId, place.folderId).filter(named);
  if (place.kind === 'all') {
    const top = folders.map((f, n) => ({ f, n })).filter(({ f }) => f.parentId === null && named(f))
      .sort((a, b) => (b.f.latest ?? 0) - (a.f.latest ?? 0) || a.n - b.n)
      .map(({ f }) => f);
    const shown = top.slice(0, TOP_TILES);
    const kept = keep ? top.find((f) => f.id === keep) : undefined;
    return kept && !shown.includes(kept) ? [...shown, kept] : shown;
  }
  return [];
}

/** a name free among a folder's siblings: the name, else with 2, 3… after it */
export function freeName(siblings: readonly { name: string }[], name: string): string {
  const taken = new Set(siblings.map((s) => s.name.toLowerCase()));
  let out = name;
  for (let n = 2; taken.has(out.toLowerCase()); n++) out = `${name} ${n}`;
  return out;
}

/** a big move in pieces the computer takes at once */
export function batches<T>(list: readonly T[], size = LIBRARY_MOVE_MAX): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
