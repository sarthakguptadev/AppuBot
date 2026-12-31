/**
 * The morning digest (Settings › General › Daily digest): once a day, at the first check after 9 in the morning, one
 * notification with how many chats need the person and how many bots finished something in the last day (chat-core
 * `todayItems`). Nothing goes out on a day with nothing to say, or with the switch off.
 */
import { join } from 'node:path';
import { todayCounts, todayItems } from '@appubot/chat-core';
import type { CoreCtx } from '../context';
import { mayUse, onTeam, personFor, seesChat, type Caller } from '../memberAccess';
import { JsonFile } from '../store';
import { t } from '../i18n';

/** the hour of the morning it goes out from */
export const DIGEST_HOUR = 9;
const CHECK_MS = 10 * 60_000;
/** the first look after launch: past 9, a computer that was asleep then catches up */
const FIRST_CHECK_MS = 60_000;

const dayOf = (d: Date): string => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

export class TodayDigestService {
  private file: JsonFile<{ lastDay?: string }>;
  private timers: NodeJS.Timeout[] = [];

  constructor(private ctx: CoreCtx) {
    this.file = new JsonFile<{ lastDay?: string }>(join(ctx.paths.dataDir, 'digest.json'), () => ({}), 150, ctx.log);
  }

  start(): void {
    if (this.timers.length) return;
    const first = setTimeout(() => this.check(), FIRST_CHECK_MS);
    const every = setInterval(() => this.check(), CHECK_MS);
    first.unref?.();
    every.unref?.();
    this.timers = [first, every];
  }

  stop(): void {
    for (const x of this.timers) clearTimeout(x);
    this.timers = [];
  }

  /** sends today's digest when it is due; whether it did */
  check(now = new Date()): boolean {
    if (!this.ctx.s.settings.get().notifications.digest || now.getHours() < DIGEST_HOUR) return false;
    const day = dayOf(now);
    if (this.file.get().lastDay === day) return false;
    this.file.set({ lastDay: day });
    if (!onTeam(this.ctx)) return this.send(now);
    // a computer several people use: each person's own
    const people: Caller[] = [{ role: 'owner', account: true }, ...this.ctx.s.devices.members().map((m) => ({ role: 'full', member: m.id }))];
    return people.map((who) => this.send(now, who)).some(Boolean);
  }

  /** the digest of what `who` sees (everything with nobody named), to them; whether there was anything to say */
  private send(now: Date, who?: Caller): boolean {
    const threads = this.ctx.store.threads.list();
    const items = todayItems({
      threads: who ? threads.filter((x) => seesChat(this.ctx, x, who)) : threads,
      routines: this.ctx.s.routines.list().filter((r) => { const b = who && this.ctx.s.bots.get(r.botId); return !who || (!!b && mayUse(b, who)); }),
      waiting: new Set(this.ctx.s.chat.listPermissions().map((p) => p.threadId)),
      now: now.getTime(),
    });
    const c = todayCounts(items);
    if (!c.needs && !c.done) return false;
    const person = who ? personFor(who) : undefined;
    this.ctx.s.notifications.notify({ title: t('today.digest.title'), body: t('today.digest.body', { needs: c.needs, done: c.done }), ...(person !== undefined ? { person } : {}) });
    return true;
  }
}
