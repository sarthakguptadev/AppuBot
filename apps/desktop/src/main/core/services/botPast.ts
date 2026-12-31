/**
 * What a computer several people use must still know once a bot is gone (`<dataDir>/bots-past.json`): whose each deleted
 * bot was, whether it was shared, and the bots each group had before. A group or workflow with a private bot stays its
 * person's that way after the bot is deleted or leaves (memberAccess.ts). Kept on a cloud computer from the start, so
 * it is there when a second person joins; a Mac keeps nothing.
 */
import { basename, join } from 'node:path';
import type { Bot } from '@appubot/protocol';
import type { CoreCtx } from '../context';
import { onTeam } from '../memberAccess';
import { publicDoor } from '../mode';
import { JsonFile } from '../store';
import { errMsg } from '../util';

export const BOTS_PAST_FILE = 'bots-past.json';

/** a deleted bot: its person (`Bot.memberId`), whether it was shared, and its folder's name */
export interface PastBot { memberId?: string; shared?: boolean; dir: string }
/** `groups`: the bots a group had that are no longer in it. `read`: the groups from before were read once */
export interface BotsPast { bots: Record<string, PastBot>; groups: Record<string, string[]>; read?: boolean }

export function asBotsPast(raw: unknown): BotsPast {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<BotsPast>;
  const obj = <T>(v: T | undefined): T => (v && typeof v === 'object' ? v : {} as T);
  return { bots: obj(r.bots), groups: obj(r.groups), ...(r.read ? { read: true } : {}) };
}

export class BotPastService {
  private file: JsonFile<BotsPast>;

  constructor(private ctx: CoreCtx) {
    this.file = new JsonFile<BotsPast>(join(ctx.paths.dataDir, BOTS_PAST_FILE), () => ({ bots: {}, groups: {} }), 150, ctx.log, asBotsPast);
  }

  private get kept(): boolean { return publicDoor(this.ctx.deps); }

  /** Once, for what is from before this was kept: every bot that wrote in a group and is no longer in it. */
  start(): void {
    if (!this.kept || this.file.get().read) return;
    const groups: Record<string, string[]> = { ...this.file.get().groups };
    for (const g of this.ctx.s.groups.list()) {
      try {
        const left = this.ctx.s.groups.writers(g.id).filter((id) => !g.botIds.includes(id));
        if (left.length) groups[g.id] = [...new Set([...(groups[g.id] ?? []), ...left])];
      } catch (e) { this.ctx.log.warn(`bots past: could not read group ${g.id}`, errMsg(e)); }
    }
    // commands a chat borrowed before it was asked whose they are (`ThreadsService.lentCommands`)
    if (onTeam(this.ctx)) this.ctx.s.threads.dropLentCommands();
    this.file.update((f) => ({ ...f, groups, read: true }));
  }

  bot(id: string): PastBot | undefined { return this.file.get().bots[id]; }
  /** the deleted bots whose folder was `dir` */
  ofFolder(dir: string): PastBot[] { return Object.values(this.file.get().bots).filter((b) => b.dir === dir); }
  inGroup(groupId: string): string[] { return this.file.get().groups[groupId] ?? []; }

  deleted(bot: Bot): void {
    if (!this.kept) return;
    const past: PastBot = { ...(bot.memberId ? { memberId: bot.memberId } : {}), ...(bot.shared ? { shared: true } : {}), dir: basename(bot.workspace) };
    this.file.update((f) => ({ ...f, bots: { ...f.bots, [bot.id]: past } }));
    this.file.flush();
  }

  leftGroup(groupId: string, botIds: string[]): void {
    if (!this.kept || !botIds.length) return;
    this.file.update((f) => ({ ...f, groups: { ...f.groups, [groupId]: [...new Set([...(f.groups[groupId] ?? []), ...botIds])] } }));
    this.file.flush();
  }

  forgetGroup(groupId: string): void {
    if (!(groupId in this.file.get().groups)) return;
    this.file.update((f) => ({ ...f, groups: Object.fromEntries(Object.entries(f.groups).filter(([id]) => id !== groupId)) }));
  }

  stop(): void { this.file.flush(); }
}
