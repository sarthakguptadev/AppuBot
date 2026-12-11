/**
 * The Library's folders on this computer (`files.folders`, `files.folderChange`): a bot's files can be put in its
 * folders, nested up to LIBRARY_FOLDER_DEPTH deep, in the order they were made or put. Only the folders and which file
 * is in which are kept (library-folders.json, by the item's key); no file moves on disk. Changes follow the shared
 * rules (protocol `changeFolders`), so the page can show one before it lands. A removed bot's folders are left out,
 * and dropped with files gone from the Library the next time the folders are read. Every change tells the devices
 * (`library.folders`).
 */
import { changeFolders, FolderChangeRefused, tidyFolders, type LibraryFolderChange, type LibraryFolders, type LibraryPlacement, type MethodResult } from '@appubot/protocol';
import type { CoreCtx } from '../context';
import { RpcError } from '../util';

/** the folders of bots still here, and the files placed in them */
export interface LiveFolders { folders: LibraryFolders['folders']; byId: Map<string, LibraryFolders['folders'][number]>; placed: Map<string, string> }

export class LibraryFoldersService {
  constructor(private ctx: CoreCtx) {}

  private get kept() { return this.ctx.store.libraryFolders; }
  private bots(): Set<string> { return new Set(this.ctx.store.bots.get().map((b) => b.id)); }

  live(): LiveFolders {
    const { folders, placed } = tidyFolders(this.kept.get(), this.bots());
    return { folders, byId: new Map(folders.map((f) => [f.id, f])), placed: new Map(Object.entries(placed ?? {})) };
  }

  /** a folder and every folder inside it */
  subtree(id: string, folders = this.live().folders): Set<string> {
    const out = new Set([id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const f of folders) if (f.parentId && out.has(f.parentId) && !out.has(f.id)) { out.add(f.id); grew = true; }
    }
    return out;
  }

  list(): LibraryFolders {
    const live = this.live();
    const { stats, seen } = this.ctx.s.search.folderStats(live);
    const kept = this.kept.get();
    // files gone from the Library leave the folders they were in (once the index has read every chat); tidied folders are kept so
    const placed = seen ? Object.fromEntries([...live.placed].filter(([k]) => seen.has(k))) : Object.fromEntries(live.placed);
    if (live.folders.length !== kept.folders.length || Object.keys(placed).length !== Object.keys(kept.placed).length || live.folders.some((f, i) => f !== kept.folders[i])) {
      this.kept.update((v) => ({ ...v, folders: live.folders, placed }));
    }
    return { rev: this.kept.get().rev, folders: live.folders, stats: Object.fromEntries(live.folders.map((f) => [f.id, stats.get(f.id) ?? { count: 0, peek: [] }])) };
  }

  change(change: LibraryFolderChange): MethodResult<'files.folderChange'> {
    const live = this.live();
    const keys = change.type === 'place' ? change.keys : change.type === 'create' ? change.keys ?? [] : change.type === 'restore' ? change.placed.map((p) => p.key) : [];
    const bots = keys.length ? this.ctx.s.search.botsOf(keys) : new Map<string, string>();
    const before = { folders: live.folders, placed: Object.fromEntries(live.placed) };
    let after;
    try {
      after = changeFolders(before, change, { bots: this.bots(), botOf: (k) => bots.get(k) });
    } catch (e) {
      if (e instanceof FolderChangeRefused) throw new RpcError(e.why === 'folder' || e.why === 'file' || e.why === 'bot' ? 'not_found' : e.why === 'name' ? 'invalid_params' : 'limit', e.message, { why: e.why });
      throw e;
    }
    let dropped: LibraryPlacement[] | undefined;
    if (change.type === 'delete') {
      const gone = this.subtree(change.id, live.folders);
      dropped = [...live.placed].filter(([, f]) => gone.has(f)).map(([key, folderId]) => ({ key, folderId }));
    }
    if (after !== before) {
      this.kept.update((v) => ({ rev: v.rev + 1, folders: after.folders, placed: after.placed ?? v.placed }));
      this.ctx.bus.emit('library.folders', {});
    }
    return { ...this.list(), ...(dropped ? { dropped } : {}) };
  }
}
