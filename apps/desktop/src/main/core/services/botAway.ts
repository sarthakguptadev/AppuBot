/**
 * This computer's bots that went to the account's cloud (Bring your bots; protocol `BotAwaySchema`). The window carries
 * each one; what is kept here is who may run it, on disk before anything depends on it, so that a routine, a messenger or
 * a turn has one place whatever stops in between:
 *
 * - silent here first (`hold`), then packed, carried and unpacked there with its routines off. Nothing of it runs there,
 *   so a move nobody goes on with (`BOT_AWAY_LEASE_MS`, this app started again) ends here: it works as before, and what
 *   its time came for meanwhile runs now.
 * - `switch` is the one step it turns on: once that is on disk it is the cloud's, and it stays silent here for good. What
 *   is left (its routines on there) is finished whenever the window next reaches the cloud.
 * - then it is a backup: kept whole, left out of every list, until it is taken back (`back`).
 *
 * Back to this computer (`take`, `takeRooms`, then `home`): the account's bots are unpacked here silent and unlisted, the
 * window silences the ones there, and `home` is the one step it turns on, for all of them at once. What had stayed here
 * joins them again: files that didn't fit, and the messengers' sign-ins.
 *
 * Silent is `resting` (memberAccess.ts), as a removed member's bot is: routines, workflows, Telegram and the other
 * messengers, dashboard refreshes, groups and turns all ask it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { z } from 'zod';
import { BOT_AWAY_LEASE_MS, BotAwaySchema, GROUP_MESSAGES_MAX, GROUP_RESTORE_CHATS_MAX, GroupMessageSchema, GroupSchema, WorkflowSchema, groupChats, newId, type BotAway, type EventName, type MethodName, type MethodParams, type MethodResult, type Routine, type Snapshot } from '@appubot/protocol';
import type { CoreCtx } from '../context';
import { JsonFile } from '../store';
import { t } from '../i18n';
import { RpcError, errMsg, notFound } from '../util';
import { lastDueOf } from './routines';

type Item = { id?: string; botId?: string; groupId?: string };

export class BotAwayService {
  private file: JsonFile<BotAway[]>;
  private leases = new Map<string, ReturnType<typeof setTimeout>>();
  /** what a restart let go: its missed routines run once those have started */
  private freed: BotAway[] = [];
  leaseMs = BOT_AWAY_LEASE_MS;

  constructor(private ctx: CoreCtx) {
    this.file = new JsonFile<BotAway[]>(join(ctx.store.dataDir, 'bots-away.json'), () => [], 150, ctx.log, (raw) => (Array.isArray(raw) ? raw : []).flatMap((r: unknown) => {
      const p = BotAwaySchema.safeParse(r);
      return p.success ? [p.data] : [];
    }));
    // nobody carries a bot across a restart of this app
    this.freed = this.list().filter((a) => a.state === 'moving');
    if (this.freed.length) this.file.update((l) => l.flatMap((a) => (a.state !== 'moving' ? [a] : a.trying ? [{ ...a, state: 'left' as const }] : [])));
    this.file.flush();
  }

  list(): BotAway[] { return this.file.get(); }
  private find(id: string): BotAway | undefined { return this.list().find((a) => a.id === id); }

  /** it does nothing here: on its way, or gone */
  silent(id: string): boolean { const a = this.find(id); return !!a && a.state !== 'left' && a.state !== 'back'; }
  /** the lists leave it out */
  hidden(id: string | undefined): boolean { const a = id ? this.find(id) : undefined; return a?.state === 'switching' || a?.state === 'away' || a?.state === 'coming'; }

  /** The routines have started: those of a move the restart ended run what they missed. */
  start(): void {
    for (const a of this.list()) if (a.state === 'coming' && a.half) void this.discard(a).catch((e) => this.ctx.log.warn('half a bot could not be removed', errMsg(e)));
    for (const a of this.freed.splice(0)) this.catchUp(a);
    try { this.mendGroups(); } catch (e) { this.ctx.log.warn('groups could not be looked over', errMsg(e)); }
  }

  /**
   * From before groups kept their bots on the way (2027.101.1 and .2): one that stayed here while its bot went and came
   * back still names the one that went. The two are the same bot by its name and when its chats began.
   */
  private mendGroups(): void {
    const s = this.ctx.s;
    const chats = (id: string): number[] => s.threads.list({ botId: id, limit: 100_000 }).filter((x) => x.source !== 'group').map((x) => x.createdAt);
    const as = new Map<string, string>();
    for (const a of this.list()) {
      const went = a.state === 'away' ? s.bots.get(a.id) : undefined;
      if (!went) continue;
      const began = new Set(chats(a.id));
      const now = s.bots.list().filter((b) => b.name === went.name && b.createdAt > went.createdAt && !['coming', 'moving'].includes(this.find(b.id)?.state ?? '') && chats(b.id).some((at) => began.has(at)));
      if (now.length) as.set(a.id, now.reduce((x, y) => (y.createdAt > x.createdAt ? y : x)).id);
    }
    this.swap(as);
    for (const a of this.list()) if (a.state === 'away' && !a.without && this.stayed(a.id).length) this.put({ ...a, without: this.stayed(a.id) });
  }
  /** Bots that came back as new ones (old id to new), in the groups and workflows that had stayed here. */
  private swap(as: ReadonlyMap<string, string>): void {
    const s = this.ctx.s;
    if (!as.size) return;
    for (const g of s.groups.list()) if (!this.silent(g.id)) s.groups.swapBots(g.id, as);
    for (const w of s.workflows.list()) {
      if (this.silent(w.id) || !w.nodes.some((n) => 'botId' in n && n.botId && as.has(n.botId))) continue;
      try { s.workflows.update(w.id, { nodes: w.nodes.map((n) => ('botId' in n && n.botId && as.has(n.botId) ? { ...n, botId: as.get(n.botId)! } : n)) }); }
      catch (e) { this.ctx.log.warn('a workflow could not take its bot back', errMsg(e)); }
    }
  }
  /** the bots of a group that are this computer's still */
  private stayed(groupId: string): string[] {
    return (this.ctx.s.groups.list().find((g) => g.id === groupId)?.botIds ?? []).filter((id) => !this.silent(id) && !!this.ctx.s.bots.get(id));
  }

  async hold(p: MethodParams<'bots.away.hold'>): Promise<BotAway> {
    const had = this.find(p.id);
    if (had?.state === 'switching' || had?.state === 'away') return had;
    const bot = this.ctx.s.bots.require(p.id);
    if (had?.state === 'moving') {
      const next = p.trying ? this.put({ ...had, trying: p.trying }) : had;
      this.lease(p.id);
      return next;
    }
    const s = this.ctx.s;
    if (s.threads.list({ limit: 100_000 }).some((x) => x.botId === bot.id && (s.chat.hasWork(x.id) || x.goal?.status === 'active'))) throw new RpcError('conflict', t('main.away.busy', { name: bot.name }), { busy: true });
    const channels = s.channels.all().filter((c) => c.enabled && !!c.token && s.channels.botIdOf(c) === bot.id);
    // one that answers as "the first bot" stays this bot's, or it would answer as the next one
    for (const c of channels) if (!c.botId) s.channels.save(c.id, { botId: bot.id }, false);
    this.ctx.store.channels.flush();
    const a = this.put({
      id: bot.id, name: bot.name, state: 'moving', account: p.account, at: Date.now(), ...(p.trying ?? had?.trying ? { trying: p.trying ?? had?.trying } : {}),
      routines: s.routines.list().filter((r) => r.botId === bot.id && r.enabled).map((r) => ({ name: r.name, schedule: r.schedule, ...(r.once != null ? { once: r.once } : {}), ...(s.routines.waiting(r.id) ? { owed: true } : {}) })),
      channels: [
        ...channels.map((c) => ({ id: c.id, kind: 'telegram', ...(c.botUsername ? { handle: c.botUsername } : {}) })),
        ...s.messengers.list().filter((m) => m.botId === bot.id && m.enabled && m.signedIn).map((m) => ({ id: m.id, kind: m.kind })),
      ],
    });
    this.lease(p.id);
    await this.follow();
    return a;
  }

  switch(p: MethodParams<'bots.away.switch'>): BotAway {
    const a = this.find(p.id);
    if ((a?.state === 'switching' || a?.state === 'away') && a.to === p.to) return a;
    if (a?.state !== 'moving') throw new RpcError('conflict', t('main.away.ended'));
    const now = Date.now();
    const mine = this.ctx.s.routines.list().filter((r) => r.botId === p.id && r.enabled);
    const owed = (r: BotAway['routines'][number]): boolean => r.owed === true || mine.some((m) => m.name === r.name && m.schedule === r.schedule && this.due(m, a.at, now));
    const { trying: _, ...rest } = a;
    const next: BotAway = { ...rest, state: 'switching', to: p.to, routines: a.routines.map((r) => (owed(r) ? { ...r, owed: true } : r)) };
    try { this.put(next); } catch (e) {
      // not on disk: a restart would run it here, so it isn't the cloud's
      this.file.update((l) => l.map((x) => (x.id === a.id ? a : x)));
      throw e;
    }
    this.endLease(p.id);
    this.outOfSight(next);
    return next;
  }

  done(p: MethodParams<'bots.away.done'>): BotAway {
    const a = this.find(p.id);
    if (a) {
      // a group said again: one that had stayed has joined it there
      if (a.state === 'away') return a.without ? this.put({ ...a, without: a.without.filter((id) => !this.silent(id)) }) : a;
      if (a.state !== 'switching') throw new RpcError('conflict', t('main.away.ended'));
      return this.put({ ...a, state: 'away' });
    }
    // a group or a workflow: nothing of it runs without its bots, so it goes in one step
    const name = this.ctx.s.groups.list().find((g) => g.id === p.id)?.name ?? this.ctx.s.workflows.list().find((w) => w.id === p.id)?.name;
    if (name === undefined) throw notFound('Bot', p.id);
    const next = this.put({ id: p.id, name, state: 'away', account: p.account, to: p.to, at: Date.now(), routines: [], channels: [], without: this.stayed(p.id) });
    this.outOfSight(next);
    return next;
  }

  async release(p: MethodParams<'bots.away.release'>): Promise<{ ok: true }> {
    const a = this.find(p.id);
    if (!a) return { ok: true };
    if (a.state === 'switching' || a.state === 'away') throw new RpcError('conflict', t('main.away.ended'));
    if (a.state === 'coming') { await this.discard(a); return { ok: true }; }
    if (a.state === 'back') { this.drop(p.id); return { ok: true }; }
    this.endLease(p.id);
    if (a.trying && !p.clean) this.put({ ...a, state: 'left' });
    else this.drop(p.id);
    if (a.state === 'moving') { await this.follow(); this.catchUp(a); }
    return { ok: true };
  }

  signIn(p: MethodParams<'bots.away.signIn'>): MethodResult<'bots.away.signIn'> {
    const s = this.ctx.s;
    const a = this.find(p.id);
    if (a?.state !== 'away' || !a.channels.some((c) => c.id === p.channel)) throw new RpcError('not_found', t('main.messengers.notFound'));
    // two places on one sign-in would each take some of its messages
    if (s.channels.listening().includes(p.channel) || s.messengers.listening().includes(p.channel)) throw new RpcError('conflict', t('main.away.listening'));
    const c = s.channels.stored(p.channel);
    if (c) return { kind: 'telegram', ...(c.token ? { tokens: { token: c.token } } : {}), allowed: c.allowedUsers.map((id) => ({ id })) };
    const m = s.messengers.stored(p.channel);
    if (!m) throw new RpcError('not_found', t('main.messengers.notFound'));
    const typed = m.kind === 'slack' || m.kind === 'discord';
    return { kind: m.kind, ...(typed && m.tokens ? { tokens: { ...m.tokens } } : {}), allowed: m.allowed };
  }

  async back(p: MethodParams<'bots.away.back'>): Promise<{ ok: true }> {
    const a = this.find(p.id);
    if (!a || a.state === 'left' || a.state === 'back') return { ok: true };
    if (a.state !== 'away') throw new RpcError('conflict', t('main.away.ended'));
    this.drop(p.id);
    // the rooms and workflows it was in, once all of their bots are here again
    const here = (ids: string[]) => ids.every((id) => !this.silent(id));
    for (const g of this.ctx.s.groups.list()) if (this.silent(g.id) && here(g.botIds)) this.drop(g.id);
    for (const w of this.ctx.s.workflows.list()) if (this.silent(w.id) && here(w.nodes.flatMap((n) => ('botId' in n && n.botId ? [n.botId] : [])))) this.drop(w.id);
    this.inSight(a);
    await this.follow();
    return { ok: true };
  }

  /* ------------------------------------------------------------ back from the cloud */

  async take(p: MethodParams<'bots.away.take'>): Promise<BotAway> {
    const had = this.list().find((a) => a.from === p.from && a.account === p.account && this.ctx.s.bots.get(a.id));
    if (had && !had.half) return had;
    if (had) await this.discard(had);
    if (this.list().some((a) => a.state === 'coming' && !a.half)) throw new RpcError('conflict', t('main.away.ended'));
    const id = newId('bot');
    this.put({ id, name: '', state: 'coming', half: true, account: p.account, from: p.from, at: Date.now(), routines: [], channels: [] });
    try {
      const { bot, manifest } = await this.ctx.s.botBundle.import({ fileId: p.fileId, id });
      this.flush();
      return this.put({ id, name: bot.name, state: 'coming', half: true, account: p.account, from: p.from, at: manifest.exportedAt, routines: [], channels: manifest.telegram ? [{ id: 'telegram', kind: 'telegram', handle: manifest.telegram.handle }] : [] });
    } catch (e) {
      this.drop(id);
      throw e;
    }
  }

  /** Every one taken is whole and the ones there are about to go silent: from here on it is finished, not undone. */
  private decide(account: string): void {
    this.file.update((l) => l.map(({ half, ...a }) => (half && a.account === account && a.name ? a : { ...a, ...(half ? { half } : {}) })));
    this.file.flush();
  }

  async takeRooms(p: MethodParams<'bots.away.takeRooms'>): Promise<BotAway[]> {
    const s = this.ctx.s;
    const zip = s.botBundle.scratchZip(p.fileId);
    const read = <T>(name: string, schema: z.ZodType<T>): T[] => { const b = zip.read(name); const l: unknown = b ? JSON.parse(b.toString('utf8')) : []; return (Array.isArray(l) ? l : []).flatMap((x) => { const r = schema.safeParse(x); return r.success ? [r.data] : []; }); };
    const taken = this.list().filter((a) => a.account === p.account && a.state === 'coming' && a.name);
    const here = new Map(taken.filter((a) => s.bots.get(a.id)).map((a) => [a.from!, a.id]));
    const out: BotAway[] = [];
    // when they were packed by the cloud's clock, as its bots say it: this computer's own may be wrong
    const at = Math.max(0, ...taken.map((a) => a.at)) || Date.now();
    const note = (from: string, name: string, id: string): void => { const a = this.put({ id, name, state: 'coming', half: true, account: p.account, from, at, routines: [], channels: [] }); out.push(a); this.outOfSight(a); };
    for (const g of read('groups.json', GroupSchema)) {
      const botIds = g.botIds.flatMap((id) => here.get(id) ?? []);
      if (!botIds.length) continue;
      const lead = g.leadId ? here.get(g.leadId) : undefined;
      const made = s.groups.create({ name: g.name, botIds, ...(lead ? { leadId: lead } : {}) });
      note(g.id, g.name, made.id);
      const chats = groupChats(g).map((c) => ({
        fromId: c.id, title: c.title, createdAt: c.createdAt,
        messages: read(`groups/${c.id === g.id ? g.id : `${g.id}.${c.id}`}.json`, GroupMessageSchema).slice(-GROUP_MESSAGES_MAX).map((m) => ({
          from: { ...m.from, ...(m.from.botId ? { botId: here.get(m.from.botId) } : {}) }, text: m.text, mentions: m.mentions.flatMap((id) => here.get(id) ?? []), hop: m.hop, createdAt: m.createdAt,
        })),
      }));
      if (chats.length) s.groups.restore({ id: made.id, fromId: g.id, chats: chats.slice(-GROUP_RESTORE_CHATS_MAX) });
      const model = g.providerId && s.providers.list().some((x) => x.id === g.providerId) ? { providerId: g.providerId, ...(g.modelId ? { modelId: g.modelId } : {}), ...(g.effort ? { effort: g.effort } : {}) } : {};
      if (g.pinned || g.folder || g.providerId) s.groups.update(made.id, { ...(g.pinned ? { pinned: true } : {}), ...(g.folder ? { folder: g.folder } : {}), ...model });
    }
    for (const w of read('workflows.json', WorkflowSchema)) {
      // a step a newer app made has its bot changed too, and is kept as it is
      let whole = true;
      const nodes = JSON.parse(JSON.stringify(w.nodes), (k, v: unknown) => { if (k !== 'botId' || typeof v !== 'string') return v; const id = here.get(v); if (!id) whole = false; return id ?? v; }) as typeof w.nodes;
      if (!whole) continue;
      const made = s.workflows.create({ name: w.name, enabled: false, nodes, edges: w.edges, groups: w.groups, annotations: w.annotations, strokes: w.strokes }, { whole: true });
      note(w.id, w.name, made.id);
      if (w.enabled) s.workflows.update(made.id, { enabled: true });
    }
    this.flush();
    return out;
  }

  async home(p: MethodParams<'bots.away.home'>): Promise<BotAway[]> {
    const s = this.ctx.s;
    if (p.decide) { this.decide(p.account); return this.list().filter((a) => a.state === 'coming' && a.account === p.account); }
    const since = p.since ?? Date.now();
    const coming = this.list().filter((a) => a.state === 'coming' && !a.half && a.account === p.account);
    const went = (a: BotAway): BotAway | undefined => this.list().find((x) => x.state === 'away' && x.to === a.from);
    // a group that stayed has its bots again, and one that comes back has those that stayed
    const as = new Map(coming.flatMap((a) => { const x = went(a); return x && s.bots.get(x.id) && s.bots.get(a.id) ? [[x.id, a.id] as const] : []; }));
    this.swap(as);
    for (const a of coming) {
      const g = s.groups.list().find((x) => x.id === a.id);
      const x = g && went(a);
      const join = (x?.without ?? []).flatMap((id) => as.get(id) ?? (s.bots.get(id) && !this.silent(id) ? [id] : [])).filter((id) => !g!.botIds.includes(id));
      if (!join.length) continue;
      const lead = s.groups.require(x!.id).leadId;
      s.groups.update(a.id, { botIds: [...g!.botIds, ...join], ...(lead && join.includes(as.get(lead) ?? lead) ? { leadId: as.get(lead) ?? lead } : {}) });
      this.put({ ...x!, without: [] });
    }
    for (const a of coming) {
      // the one it was before it went: its folder's files that stayed here, and the messengers it answered on
      const before = this.list().find((x) => x.state === 'away' && x.to === a.from && s.bots.get(x.id));
      const bot = s.bots.get(a.id);
      if (!before || !bot) continue;
      s.botBundle.fillFolder(s.bots.require(before.id).workspace, bot.workspace);
      for (const c of before.channels) {
        if (c.kind === 'telegram' && s.channels.stored(c.id)) s.channels.save(c.id, { botId: a.id }, false);
        else this.ctx.store.messengers.update((l) => l.map((m) => (m.id === c.id ? { ...m, botId: a.id } : m)));
      }
      this.put({ ...before, channels: [] });
      this.file.update((l) => l.map((x) => (x.id === a.id ? { ...x, channels: before.channels } : x)));
    }
    this.flush();
    // all of it in one step on disk: a bot isn't here without its groups
    const ids = new Set(coming.map((a) => a.id));
    this.file.update((l) => l.map((a) => (ids.has(a.id) ? { ...a, state: 'back' as const } : a)));
    this.file.flush();
    const back = this.list().filter((a) => ids.has(a.id));
    for (const a of back) if (s.bots.get(a.id)) this.inSight(a);
    for (const g of s.groups.list()) if (ids.has(g.id)) this.ctx.bus.emit('group.updated', g);
    for (const w of s.workflows.list()) if (ids.has(w.id)) this.ctx.bus.emit('workflow.updated', w);
    await this.follow();
    for (const a of back) this.catchUp({ ...a, at: since });
    return back;
  }

  /** What was taken goes: not whole, or not wanted after all. */
  private async discard(a: BotAway): Promise<void> {
    const s = this.ctx.s;
    if (s.bots.get(a.id)) await s.bots.delete(a.id, true);
    else if (s.groups.list().some((g) => g.id === a.id)) s.groups.delete(a.id);
    else if (s.workflows.list().some((w) => w.id === a.id)) s.workflows.delete(a.id);
    this.flush();
    this.drop(a.id);
  }

  shutdown(): void {
    for (const x of this.leases.values()) clearTimeout(x);
    this.leases.clear();
    this.file.flush();
  }

  /* ------------------------------------------------------------ keeping it */

  /** Kept on disk before it is answered: what the cloud does next rests on it. */
  private put(a: BotAway): BotAway {
    this.file.update((l) => [...l.filter((x) => x.id !== a.id), a]);
    this.file.flush();
    let kept = false;
    try { kept = (JSON.parse(readFileSync(this.file.path, 'utf8')) as BotAway[]).some((x) => x.id === a.id && x.state === a.state); } catch { /* it isn't there */ }
    if (!kept) throw new RpcError('internal', t('main.away.notKept'));
    return a;
  }
  /** Everything a taken bot, group or workflow is made of, on disk now: the cloud's one goes next. */
  private flush(): void {
    this.ctx.store.flush();
    this.ctx.s.groups.flush();
    this.ctx.s.workflows.flush();
  }
  private drop(id: string): void {
    this.file.update((l) => l.filter((x) => x.id !== id));
    this.file.flush();
  }

  private lease(id: string): void {
    this.endLease(id);
    const timer = setTimeout(() => { void this.release({ id }).catch((e) => this.ctx.log.warn('a bot’s move could not be ended', errMsg(e))); }, this.leaseMs);
    timer.unref?.();
    this.leases.set(id, timer);
  }
  private endLease(id: string): void {
    clearTimeout(this.leases.get(id));
    this.leases.delete(id);
  }

  /* ------------------------------------------------------------ silent and back */

  /** What runs on its own follows who may run: routines, workflows, and the messengers' connections (gone once this ends). */
  private async follow(): Promise<void> {
    this.ctx.s.routines.peopleChanged();
    this.ctx.s.workflows.peopleChanged();
    await this.ctx.s.channels.peopleChanged();
  }

  /** its time came between `from` and `now`, and it didn't run */
  private due(r: Routine, from: number, now: number): boolean {
    const last = lastDueOf(r, now);
    return last !== null && last >= from && (r.lastRunAt ?? 0) < last;
  }

  /** It is this computer's again: what its time came for meanwhile, once each. */
  private catchUp(a: BotAway): void {
    const now = Date.now();
    for (const r of this.ctx.s.routines.list()) {
      if (r.botId !== a.id || !r.enabled) continue;
      const owed = a.routines.some((x) => x.owed && x.name === r.name && x.schedule === r.schedule);
      if (owed || this.due(r, a.at, now)) this.ctx.s.routines.due(r.id);
    }
  }

  /* ------------------------------------------------------------ in the lists or not */

  private outOfSight(a: BotAway): void {
    const s = this.ctx.s;
    const events: { event: EventName; payload: unknown }[] = s.bots.get(a.id)
      ? [{ event: 'bot.deleted', payload: { id: a.id } }, ...a.channels.map((c) => ({ event: (c.kind === 'telegram' ? 'channel.removed' : 'messenger.removed') as EventName, payload: { id: c.id } }))]
      : [{ event: s.groups.list().some((g) => g.id === a.id) ? 'group.removed' : 'workflow.deleted', payload: { id: a.id } }];
    this.ctx.gateway.tellWindows?.(events);
  }

  private inSight(a: BotAway): void {
    const s = this.ctx.s;
    const bus = this.ctx.bus;
    bus.emit('bot.updated', s.bots.require(a.id));
    for (const th of s.threads.list({ botId: a.id, limit: 200 })) bus.emit('thread.updated', th);
    for (const r of s.routines.list()) if (r.botId === a.id) bus.emit('routine.updated', r);
    for (const c of s.channels.list()) if (c.botId === a.id) bus.emit('channel.updated', c);
    for (const m of s.messengers.list()) if (m.botId === a.id) bus.emit('messenger.updated', m);
    for (const g of s.groups.list()) if (g.botIds.includes(a.id) && !this.hidden(g.id)) bus.emit('group.updated', g);
    for (const w of s.workflows.list()) if (!this.hidden(w.id)) bus.emit('workflow.updated', w);
  }

  private shown = (x: Item): boolean => !this.hidden(x.id) && !this.hidden(x.botId) && !this.hidden(x.groupId);

  /** A list as the windows get it: without the backups. */
  result(method: MethodName, result: unknown): unknown {
    if (!this.list().length || !result) return result;
    if (Array.isArray(result)) return LISTS.has(method) ? result.filter(this.shown) : result;
    const key = method === 'search.messages' ? 'hits' : method === 'files.library' ? 'items' : undefined;
    const items = key ? (result as Record<string, unknown>)[key] : undefined;
    return key && Array.isArray(items) ? { ...result, [key]: items.filter(this.shown) } : result;
  }

  snapshot(snap: Snapshot): Snapshot {
    if (!this.list().length) return snap;
    const f = <T>(l: T[]): T[] => l.filter((x) => this.shown(x as Item));
    return {
      ...snap, bots: f(snap.bots), threads: f(snap.threads), routines: f(snap.routines), channels: f(snap.channels), skills: f(snap.skills),
      ...(snap.groups ? { groups: f(snap.groups) } : {}), ...(snap.messengers ? { messengers: f(snap.messengers) } : {}),
    };
  }

  /** a backup's own change (Settings applied to every bot, a tidy at start) says nothing */
  showsEvent(event: EventName, payload: unknown): boolean {
    return !this.list().length || !event.endsWith('.updated') || !payload || typeof payload !== 'object' || this.shown(payload as Item);
  }
}

const LISTS: ReadonlySet<MethodName> = new Set<MethodName>(['bots.list', 'threads.list', 'routines.list', 'routines.runs', 'groups.list', 'channels.list', 'messengers.list', 'skills.list', 'workflows.list']);
