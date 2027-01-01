// The Library's folders as the page keeps them. Each change shows at once (the shared rules, protocol changeFolders)
// and goes to the computer in order, one after another; while any is on its way, what the computer reads back is held,
// so the page never flickers back. If the computer refuses one, everything after it is dropped, the folders go back to
// what the computer last said, and a toast says so. Moves and deletes say so in a toast with Undo. The side panel, the
// tiles and the files' menus reach all this through FoldersContext.
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { LIBRARY_MOVE_MAX, changeFolders, newId, type LibraryFolderChange, type LibraryFolders, type LibraryItem, type MethodResult } from '@appubot/protocol';
import { activeComputer, errorMessage, rpc } from '../../lib/gateway';
import { onLibraryFolders } from '../../lib/events';
import { useDeletedFiles } from '../../lib/deletedFiles';
import { remember } from '../../lib/remembered';
import { getState, pushToast, useStore } from '../../lib/store';
import { pushDone } from '../../lib/done';
import { t, tn } from '../../lib/i18n';
import { batches, childrenOf, freeName, subtreeOf, type FolderInfo } from './folders';
import { botName } from './botNames';

/** a folder's name field: in the side panel or on its tile; `fresh` for one just made */
export interface Naming { id: string; where: 'side' | 'tile'; fresh: boolean }

export interface FolderOps {
  /** in order; null while they load */
  list: FolderInfo[] | null;
  byId: Map<string, FolderInfo>;
  naming: Naming | null;
  /**
   * A new folder for a bot (at its top, or inside one) with a free default name, its name field open where `where`
   * says; `files` go in it, and a toast says so once it is named. The new folder's id.
   */
  create(botId: string, parentId: string | null, where: Naming['where'], files?: LibraryItem[]): string | null;
  rename(id: string, where: Naming['where']): void;
  /** the name field closed: the name typed (kept when empty or unchanged), or null for Esc */
  named(id: string, name: string | null): void;
  remove(id: string): void;
  /** files into a folder of the bot they came from, or out of any (null) */
  move(files: LibraryItem[], folderId: string | null): void;
  /**
   * A folder into another of its bot's (or its top: null), before a sibling (null: last). Into a new place it says so
   * in a toast with Undo (back where it was); between siblings it just moves.
   */
  relocate(id: string, parentId: string | null, before?: string | null): void;
  /** the page moved on: an open name field keeps what it has */
  settle(): void;
}

export const FoldersContext = createContext<FolderOps | null>(null);
export const useFolderOps = (): FolderOps | null => useContext(FoldersContext);

/** files or a folder went somewhere else: said, with the way back */
function sayMoved(title: string, undo: () => void): void {
  pushDone({ level: 'success', title, actions: [{ label: t('library.undo'), onClick: undo }] }, undo);
}

type Snapshot = LibraryFolders;
const EMPTY: Snapshot = { rev: 0, folders: [], stats: {} };
const FOLDERS_KEY = 'library:folders';

export function useFolders(o: {
  connected: boolean;
  /** files changed folder on the page (each key's new folder, or null) */
  onMoved: (to: Map<string, string | null>) => void;
  /** folders deleted (the page leaves one it is in) */
  onGone: (ids: Set<string>, botId: string) => void;
  /** the places' counts are read again */
  onChanged: () => void;
}): FolderOps {
  // as last read from this computer, until it answers
  const [kept] = useState(() => { const v = getState().remembered[FOLDERS_KEY]?.value as Partial<Snapshot> | undefined; return v && Array.isArray(v.folders) && v.stats ? v as Snapshot : null; });
  const [shown, setShownState] = useState<Snapshot | null>(kept);
  const [naming, setNaming] = useState<Naming | null>(null);
  const live = useRef(o);
  live.current = o;
  const bots = useStore((s) => s.bots);
  const botIds = useRef(new Set<string>());
  botIds.current = new Set(bots.map((b) => b.id));
  /** what the computer last said, the changes on the way, which run they belong to, the queue */
  const q = useRef({ host: kept, shown: kept, pending: 0, run: 0, chain: Promise.resolve() as Promise<void>, reading: false });
  const show = (s: Snapshot | null) => { q.current.shown = s; setShownState(s); };
  /** files a new folder was made for: its toast waits for the name */
  const made = useRef(new Map<string, { files: LibraryItem[]; from: Map<string, string | null> }>());
  const namingRef = useRef(naming);
  namingRef.current = naming;

  const enqueue = (job: () => Promise<void>) => {
    const run = q.current.run;
    q.current.chain = q.current.chain.then(() => (run === q.current.run ? job() : undefined));
  };
  const read = () => {
    if (q.current.reading) return;
    q.current.reading = true;
    const run = q.current.run;
    enqueue(async () => {
      q.current.reading = false;
      const from = activeComputer();
      try {
        const r = await rpc('files.folders', {});
        if (run !== q.current.run) return;
        q.current.host = r;
        if (from !== 'local') remember(FOLDERS_KEY, r, from);
        if (q.current.pending === 0) show(r);
      } catch {
        if (run === q.current.run && !q.current.shown) show(EMPTY);
      }
    });
  };
  const fail = (e: unknown) => {
    q.current.run += 1;
    q.current.pending = 0;
    q.current.reading = false;
    show(q.current.host);
    pushToast({ level: 'error', title: t('library.folders.failed'), body: errorMessage(e) });
    read();
    live.current.onChanged();
  };
  /** one change: shown now, sent after those before it; `then` once the computer has it, `undo` if it refuses */
  const change = (c: LibraryFolderChange, then?: (r: MethodResult<'files.folderChange'>) => void, undo?: () => void): boolean => {
    const base = q.current.shown;
    if (!base) return false;
    const book = { folders: base.folders };
    let next;
    try {
      next = changeFolders(book, c, { bots: botIds.current });
    } catch (e) {
      pushToast({ level: 'error', title: t('library.folders.failed'), body: errorMessage(e) });
      return false;
    }
    // a change that changes nothing is not sent (files are only moved by the page where they aren't already)
    if (next === book && c.type !== 'place') return true;
    if (next.folders !== base.folders) {
      const stats = { ...base.stats };
      if (c.type === 'create') stats[c.folder.id] = { count: c.keys?.length ?? 0, peek: [] };
      show({ ...base, folders: next.folders, stats });
    }
    q.current.pending += 1;
    const run = q.current.run;
    enqueue(async () => {
      try {
        const r = await rpc('files.folderChange', { change: c });
        if (run !== q.current.run) return;
        q.current.pending -= 1;
        q.current.host = r;
        if (q.current.pending === 0) show(r);
        then?.(r);
      } catch (e) {
        if (run !== q.current.run) return;
        undo?.();
        fail(e);
      }
    });
    return true;
  };

  useEffect(() => {
    if (!o.connected) return;
    read();
    return onLibraryFolders(() => { read(); live.current.onChanged(); });
  }, [o.connected]); // eslint-disable-line react-hooks/exhaustive-deps

  // a file deleted, here or elsewhere: the folder it was in counts one less
  const deleted = useDeletedFiles((s) => s.files);
  const counted = useRef(deleted);
  useEffect(() => {
    if (counted.current === deleted) return;
    counted.current = deleted;
    if (live.current.connected) read();
  }, [deleted]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = useMemo(() => shown?.folders.map((f) => ({ ...f, count: 0, peek: [], ...shown.stats[f.id] })) ?? null, [shown]);
  const byId = useMemo(() => new Map((list ?? []).map((f) => [f.id, f])), [list]);

  /** files back where they were (each to its own folder, or out of any) */
  const putBack = (files: LibraryItem[], from: Map<string, string | null>) => {
    live.current.onMoved(from);
    const groups = new Map<string | null, string[]>();
    for (const i of files) {
      const to = from.get(i.key) ?? null;
      groups.set(to, [...(groups.get(to) ?? []), i.key]);
    }
    for (const [folderId, keys] of groups) {
      const there = folderId && q.current.shown?.folders.some((f) => f.id === folderId) ? folderId : null;
      for (const b of batches(keys)) change({ type: 'place', keys: b, folderId: there });
    }
  };

  /** the toast for files that went into a new folder, with Undo (they go back and the folder goes) */
  const toastMade = (id: string) => {
    const m = made.current.get(id);
    made.current.delete(id);
    if (!m) return;
    const name = q.current.shown?.folders.find((f) => f.id === id)?.name ?? '';
    sayMoved(tn('library.moved', m.files.length, { folder: name }), () => {
      const f = q.current.shown?.folders.find((x) => x.id === id);
      if (f) { change({ type: 'delete', id }); live.current.onGone(new Set([id]), f.botId); }
      putBack(m.files, m.from);
    });
  };
  /** an open name field ends, keeping its name; a waiting toast shows */
  const settle = () => {
    const n = namingRef.current;
    if (n) { setNaming(null); toastMade(n.id); }
  };

  const moveFiles = (all: LibraryItem[], folderId: string | null) => {
    const files = all.filter((i) => (i.folderId ?? null) !== folderId);
    if (!files.length) return;
    const from = new Map(files.map((i) => [i.key, i.folderId ?? null]));
    live.current.onMoved(new Map(files.map((i) => [i.key, folderId])));
    const parts = batches(files.map((i) => i.key));
    let left = parts.length;
    for (const keys of parts) {
      change({ type: 'place', keys, folderId }, () => {
        left -= 1;
        if (left) return;
        live.current.onChanged();
        const name = folderId ? q.current.shown?.folders.find((f) => f.id === folderId)?.name ?? '' : '';
        sayMoved(folderId ? tn('library.moved', files.length, { folder: name }) : tn('library.takenOut', files.length), () => putBack(files, from));
      }, () => live.current.onMoved(from));
    }
  };

  return {
    list,
    byId,
    naming,
    create(botId, parentId, where, files) {
      settle();
      const base = q.current.shown;
      if (!base) return null;
      const id = newId('fld');
      const folder = { id, botId, parentId, name: freeName(childrenOf(base.folders, botId, parentId), t('library.folder.new')), createdAt: Date.now() };
      const keys = files?.map((i) => i.key) ?? [];
      const from = new Map((files ?? []).map((i) => [i.key, i.folderId ?? null]));
      if (files?.length) live.current.onMoved(new Map(files.map((i) => [i.key, id])));
      const ok = change({ type: 'create', folder, keys: keys.slice(0, LIBRARY_MOVE_MAX) }, () => live.current.onChanged(), files?.length ? () => live.current.onMoved(from) : undefined);
      if (!ok) return null;
      for (const b of batches(keys.slice(LIBRARY_MOVE_MAX))) change({ type: 'place', keys: b, folderId: id });
      if (files?.length) made.current.set(id, { files, from });
      setNaming({ id, where, fresh: true });
      return id;
    },
    rename(id, where) { settle(); setNaming({ id, where, fresh: false }); },
    named(id, name) {
      const n = namingRef.current;
      if (n?.id === id) setNaming(null);
      const f = q.current.shown?.folders.find((x) => x.id === id);
      if (!f) return;
      // Esc on an empty folder just made: it goes again (one made to hold files stays, under its first name)
      if (name === null && n?.fresh && !made.current.has(id)) { change({ type: 'delete', id }); return; }
      const next = name?.trim().slice(0, 80) ?? '';
      if (next && next !== f.name) change({ type: 'rename', id, name: next });
      toastMade(id);
    },
    remove(id) {
      settle();
      const base = q.current.shown;
      const f = base?.folders.find((x) => x.id === id);
      if (!base || !f) return;
      const ids = subtreeOf(base.folders, id);
      const gone = base.folders.flatMap((x, at) => (ids.has(x.id) ? [{ folder: x, at }] : []));
      const bot = botName(bots, f.botId);
      live.current.onGone(ids, f.botId);
      change({ type: 'delete', id }, (r) => {
        live.current.onChanged();
        sayMoved(t('library.folder.deleted', { name: f.name, bot }), () => {
          live.current.onMoved(new Map((r.dropped ?? []).map((p) => [p.key, p.folderId])));
          change({ type: 'restore', folders: gone, placed: r.dropped ?? [] }, () => live.current.onChanged());
        });
      });
    },
    move(files, folderId) { if (files.length) moveFiles(files, folderId); },
    relocate(id, parentId, before) {
      settle();
      const base = q.current.shown;
      const f = base?.folders.find((x) => x.id === id);
      if (!base || !f) return;
      const siblings = childrenOf(base.folders, f.botId, f.parentId);
      const next = siblings[siblings.indexOf(f) + 1]?.id ?? null;
      const from = f.parentId;
      const ok = change({ type: 'move', id, parentId, ...(before ? { before } : {}) });
      if (!ok || from === parentId) return;
      const place = parentId ? q.current.shown?.folders.find((x) => x.id === parentId)?.name ?? '' : botName(bots, f.botId);
      sayMoved(t('library.folder.moved', { name: f.name, place }), () => {
        const back = next && q.current.shown?.folders.some((x) => x.id === next && x.parentId === from) ? next : undefined;
        change({ type: 'move', id, parentId: from, ...(back ? { before: back } : {}) });
      });
    },
    settle,
  };
}
