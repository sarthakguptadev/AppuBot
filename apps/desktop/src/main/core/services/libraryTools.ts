/**
 * A bot's Library folders tools (protocol `agent.library.*`): it reads its own folders and the files in them, and makes,
 * names, moves and deletes folders and puts its files in them, by folder path ("Trips/Goa") and file key. It only ever
 * reaches its own folders and files; another bot's stay out of sight. Changes go through the folders service, so the
 * page shows them at once. Each answer is in words for the bot.
 */
import { ANY_BOT, LIBRARY_FOLDER_DEPTH, LIBRARY_MOVE_MAX, newId, type LibraryFolder, type LibraryFolderChange, type LibraryItem, type MethodParams, type MethodResult } from '@appubot/protocol';
import type { AgentContext } from '../auth';
import type { CoreCtx } from '../context';
import { RpcError } from '../util';

/** files listed in an answer, at most (per folder, and in no folder) */
const LISTED = 200;

/** why a change was refused, for the bot */
const WHY: Record<string, string> = {
  name: 'A folder name must be 1 to 80 characters.',
  folders: 'The Library holds 500 folders at most.',
  files: 'Too many files are in folders already.',
  depth: 'Folders nest 5 levels deep at most.',
  folder: 'That folder is gone.',
  file: 'A file key is not in the Library (library_folders shows yours).',
  otherBot: 'Only your own files go in your folders.',
  loop: 'A folder can\'t go inside itself or a folder in it.',
  taken: 'A folder by that name is there already.',
};

const levels = (path: string): string[] => path.split('/').map((x) => x.trim()).filter(Boolean);
const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;

export class LibraryTools {
  constructor(private ctx: CoreCtx) {}

  private mine(a: AgentContext): LibraryFolder[] {
    return this.ctx.s.libraryFolders.live().folders.filter((f) => f.botId === a.botId);
  }

  /** a folder's path from its bot's top */
  private pathOf(folders: readonly LibraryFolder[], f: LibraryFolder): string {
    const out = [f.name];
    for (let p = f.parentId; p && out.length <= LIBRARY_FOLDER_DEPTH;) {
      const up = folders.find((x) => x.id === p);
      if (!up) break;
      out.unshift(up.name);
      p = up.parentId;
    }
    return out.join('/');
  }

  /** the folder at a path, or undefined */
  private find(folders: readonly LibraryFolder[], botId: string, path: string): LibraryFolder | undefined {
    let at: LibraryFolder | undefined;
    for (const name of levels(path)) {
      at = folders.find((f) => f.botId === botId && f.parentId === (at?.id ?? null) && same(f.name, name));
      if (!at) return undefined;
    }
    return at;
  }

  private need(folders: readonly LibraryFolder[], a: AgentContext, path: string | undefined, what: string): LibraryFolder {
    if (!path || !levels(path).length) throw new RpcError('invalid_params', `${what} needs folder.`);
    const f = this.find(folders, a.botId, path);
    if (!f) throw new RpcError('not_found', `No folder "${levels(path).join('/')}". library_folders shows yours.`);
    return f;
  }

  private files(a: AgentContext, where: { folderId?: string; unsorted?: boolean }): LibraryItem[] {
    return this.ctx.s.search.library({ limit: LISTED, botId: a.botId, ...where }).items.filter((i) => i.file);
  }

  private line(i: LibraryItem): string { return `  - ${i.key}: ${i.file?.name ?? i.link?.name ?? i.kind}`; }

  folders(a: AgentContext, p: MethodParams<'agent.library.folders'>): MethodResult<'agent.library.folders'> {
    const folders = this.mine(a);
    const { stats } = this.ctx.s.search.folderStats(this.ctx.s.libraryFolders.live());
    const show = p.folder ? [this.need(folders, a, p.folder, 'Listing one')] : folders;
    const out: string[] = [];
    if (!folders.length) out.push('You have no Library folders yet.');
    for (const f of show) {
      const inside = this.files(a, { folderId: f.id }).filter((i) => i.folderId === f.id);
      const n = stats.get(f.id)?.count ?? 0;
      out.push(`${this.pathOf(folders, f)}/ (${n} file${n === 1 ? '' : 's'}, counting the folders in it)`);
      out.push(...inside.map((i) => this.line(i)));
    }
    if (!p.folder) {
      const loose = this.files(a, { unsorted: true });
      out.push(loose.length ? `In no folder${loose.length >= LISTED ? ` (the newest ${LISTED})` : ''}:` : 'Every file is in a folder.');
      out.push(...loose.map((i) => this.line(i)));
    }
    return { text: out.join('\n') };
  }

  organize(a: AgentContext, p: MethodParams<'agent.library.organize'>): MethodResult<'agent.library.organize'> {
    const svc = this.ctx.s.libraryFolders;
    const run = (c: LibraryFolderChange) => {
      try { return svc.change(c); } catch (e) {
        const why = e instanceof RpcError ? (e.data as { why?: string } | undefined)?.why : undefined;
        throw why && WHY[why] ? new RpcError(e instanceof RpcError ? e.code : 'invalid_params', WHY[why]!) : e;
      }
    };
    /** a path's folders, made where missing: the last one */
    const make = (path: string): { folder: LibraryFolder; made: number } => {
      let parent: LibraryFolder | undefined;
      let made = 0;
      for (const name of levels(path)) {
        const folders = this.mine(a);
        const found = folders.find((f) => f.parentId === (parent?.id ?? null) && same(f.name, name));
        if (found) { parent = found; continue; }
        const folder = { id: newId('fld'), botId: a.botId, parentId: parent?.id ?? null, name, createdAt: Date.now() };
        run({ type: 'create', folder });
        parent = folder;
        made += 1;
      }
      if (!parent) throw new RpcError('invalid_params', 'The folder path is empty.');
      return { folder: parent, made };
    };
    /** files to place, checked before any folder is made for them */
    const mineOnly = (keys: string[] | undefined) => {
      if (!keys?.length) return;
      const bots = this.ctx.s.search.botsOf(keys);
      if (keys.some((k) => !bots.has(k))) throw new RpcError('not_found', WHY.file!);
      // a workflow's output is the bot's once it is in one of the bot's folders
      const { placed, byId } = this.ctx.s.libraryFolders.live();
      const held = (k: string) => bots.get(k) === a.botId || (bots.get(k) === ANY_BOT && byId.get(placed.get(k) ?? '')?.botId === a.botId);
      if (!keys.every(held)) throw new RpcError('invalid_params', WHY.otherBot!);
    };
    const place = (keys: string[] | undefined, folderId: string | null): number => {
      if (!keys?.length) return 0;
      run({ type: 'place', keys: keys.slice(0, LIBRARY_MOVE_MAX), folderId });
      return keys.length;
    };
    const folders = this.mine(a);
    switch (p.action) {
      case 'create': {
        if (!p.folder) throw new RpcError('invalid_params', 'create needs folder.');
        mineOnly(p.files);
        const { folder, made } = make(p.folder);
        const n = place(p.files, folder.id);
        const path = this.pathOf(this.mine(a), folder);
        return { text: `${made ? `Made ${path}` : `${path} was already there`}${n ? `, and put ${n} file${n === 1 ? '' : 's'} in it` : ''}.` };
      }
      case 'rename': {
        const f = this.need(folders, a, p.folder, 'rename');
        if (!p.name) throw new RpcError('invalid_params', 'rename needs name.');
        const taken = folders.find((x) => x.parentId === f.parentId && x.id !== f.id && same(x.name, p.name!));
        if (taken) throw new RpcError('invalid_params', `There is a folder named "${taken.name}" there already.`);
        const was = this.pathOf(folders, f);
        run({ type: 'rename', id: f.id, name: p.name });
        return { text: `Renamed ${was} to ${this.pathOf(this.mine(a), { ...f, name: p.name.trim() })}.` };
      }
      case 'move': {
        const f = this.need(folders, a, p.folder, 'move');
        const to = p.to ? this.need(folders, a, p.to, 'move to') : null;
        run({ type: 'move', id: f.id, parentId: to?.id ?? null });
        return { text: `Moved ${f.name} to ${to ? this.pathOf(folders, to) : 'the top'}.` };
      }
      case 'delete': {
        const f = this.need(folders, a, p.folder, 'delete');
        const { dropped } = run({ type: 'delete', id: f.id });
        const gone = svc.subtree(f.id, folders).size;
        const n = dropped?.length ?? 0;
        return { text: `Deleted ${this.pathOf(folders, f)}${gone > 1 ? ` and ${gone - 1} folder${gone === 2 ? '' : 's'} in it` : ''}. ${n} file${n === 1 ? '' : 's'} now in no folder; nothing changed on disk.` };
      }
      case 'place': {
        if (!p.files?.length) throw new RpcError('invalid_params', 'place needs files.');
        mineOnly(p.files);
        if (!p.to) { const n = place(p.files, null); return { text: `Took ${n} file${n === 1 ? '' : 's'} out of the folders they were in.` }; }
        const { folder } = make(p.to);
        const n = place(p.files, folder.id);
        return { text: `Put ${n} file${n === 1 ? '' : 's'} in ${this.pathOf(this.mine(a), folder)}.` };
      }
    }
  }
}
