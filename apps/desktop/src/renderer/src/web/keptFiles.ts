/**
 * The files of a person's chats this browser keeps (lib/webKeep.ts): pages their bots made, as the bot wrote them, and
 * pictures as the chat shows them, in the same IndexedDB as the saved copies and under the account as they are
 * (`page:<account>:<computer>:<file>`), so they go with them (web/kept.ts `forgetKept`, apps/cloud pages/signedOut.ts).
 * A file stays only while the saved copy of its cloud mentions it: one in a chat that was deleted, or that the person
 * can't open any more, goes with the next copy. At most `KEPT_MAX` in all, the longest unseen out first.
 *
 * `page:<account>` lists them with their sizes. It is read and written in the files' own transaction, so two tabs can't
 * lose each other's.
 */
import type { KeptFile, WebKeep } from '../lib/webKeep';
import { storageIsMine } from './ownStorage';
import { kvChange, kvGet } from './webNative';

export const KEPT_MAX = 40 * 1024 * 1024;
/** one bigger than this isn't kept */
export const KEPT_ONE_MAX = 4 * 1024 * 1024;

type Listed = Record<string, { size: number; at: number }>;

const sizeOf = (d: KeptFile['data']): number => (typeof d === 'string' ? d.length * 2 : d.byteLength);

/** Which go so that the rest fits: the longest unseen first, never the one just kept. */
export function overflow(list: Listed, max: number, just?: string): string[] {
  let total = Object.values(list).reduce((n, f) => n + f.size, 0);
  const out: string[] = [];
  for (const [id, f] of Object.entries(list).sort(([, a], [, b]) => a.at - b.at)) {
    if (total <= max) break;
    if (id === just) continue;
    out.push(id);
    total -= f.size;
  }
  return out;
}

export class KeptFiles implements WebKeep {
  /** whose they are; null: nobody is known yet, or they are gone */
  account: string | null = null;
  private seen = new Set<string>();

  constructor(readonly frameUrl: (dark: boolean) => string) {}

  private change(edit: (list: Listed, prefix: string) => Record<string, KeptFile | undefined>): Promise<void> {
    const account = this.account;
    if (!account || !storageIsMine()) return Promise.resolve();
    const all = `page:${account}`;
    return kvChange<Listed>(all, (was) => {
      const list: Listed = { ...was };
      const files = edit(list, `${all}:`);
      return { [all]: Object.keys(list).length ? list : undefined, ...files };
    }).catch(() => undefined);
  }

  async read(computer: string, id: string): Promise<KeptFile | null> {
    if (!this.account || !storageIsMine()) return null;
    const name = `${computer}:${id}`;
    const f = await kvGet<KeptFile>(`page:${this.account}:${name}`).catch(() => undefined);
    if (!f || (typeof f.data !== 'string' && !(f.data instanceof Uint8Array)) || typeof f.type !== 'string') return null;
    // seen again: once a visit is enough to tell the old ones from the rest
    if (!this.seen.has(name)) {
      this.seen.add(name);
      void this.change((list) => { if (list[name]) list[name] = { ...list[name], at: Date.now() }; return {}; });
    }
    return f;
  }

  save(computer: string, id: string, file: KeptFile): Promise<void> {
    const size = sizeOf(file.data);
    if (!size || size > KEPT_ONE_MAX) return Promise.resolve();
    const name = `${computer}:${id}`;
    this.seen.add(name);
    return this.change((list, prefix) => {
      list[name] = { size, at: Date.now() };
      const files: Record<string, KeptFile | undefined> = { [prefix + name]: file };
      for (const gone of overflow(list, KEPT_MAX, name)) { delete list[gone]; files[prefix + gone] = undefined; }
      return files;
    });
  }

  private drop(which: (name: string) => boolean): Promise<void> {
    return this.change((list, prefix) => {
      const files: Record<string, undefined> = {};
      for (const name of Object.keys(list)) if (which(name)) { delete list[name]; files[prefix + name] = undefined; }
      return files;
    });
  }

  forget(computer: string, ids?: readonly string[]): Promise<void> {
    const of = `${computer}:`;
    return this.drop((name) => name.startsWith(of) && (!ids || ids.includes(name.slice(of.length))));
  }

  /** A computer's saved copy as just written: what it no longer mentions goes. */
  follow(computer: string, copy: string): Promise<void> {
    const of = `${computer}:`;
    return this.drop((name) => name.startsWith(of) && !copy.includes(name.slice(of.length)));
  }

  /** Only these computers are the person's still. */
  only(mine: (computer: string) => boolean): Promise<void> {
    return this.drop((name) => !mine(name.slice(0, name.lastIndexOf(':'))));
  }
}
