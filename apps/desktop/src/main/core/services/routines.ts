/**
 * Routines: cron-scheduled prompts (croner), each run sent to the bot's current chat (`via: 'routine'`), or a chat of
 * its own (`newThread`). A one-off (`once`) runs at its time and switches off. A schedule is read in the routine's
 * zone (`timeZone`), else the computer's. A run due while its model is at its usage limit waits for the reset or is
 * skipped (`onLimit`); one missed while the computer was off runs when it is back if asked to (`onMissed`).
 * On an AppuBot Cloud computer the schedule also drives the computer's sleep: `nextRunAt()` goes out in every heartbeat
 * so the backend starts it a few minutes before a run (`CloudPresence`), a run whose minute passed while the computer
 * was asleep or starting is caught up on start (croner only schedules forward), and while the backend says the
 * computer is paused (`SystemService.cloudState`: payment on hold) runs are skipped and listed in one notice when it is back.
 * On a person's own computer, what didn't run (or ran late) while it was off, asleep or AppuBot was closed is kept for
 * this run of the app (`missedRuns`, `SystemInfo.missedRuns`): the desktop says it once, with the cloud beside it.
 */
import { uptime } from 'node:os';
import { Cron } from 'croner';
import { RoutineSchema, newId, type Message, type MethodParams, type MissedRun, type Routine, type RoutineRun, type Thread } from '@appubot/protocol';
import { skippedRoutinesText } from '@appubot/chat-core';
import type { CoreCtx } from '../context';
import { hasTeam, resting } from '../memberAccess';
import type { AppRun, StoredRoutineRun } from '../store';
import { errMsg, notFound, RpcError } from '../util';
import { t } from '../i18n';

/** how many runs are kept, newest first out */
export const ROUTINE_RUNS_KEPT = 2000;
/** a run whose reply can't be found is still starting this long, then counts as failed */
const RUN_START_MS = 10 * 60_000;

/** How a run went, from its reply (undefined: no reply found). */
export function runStatus(reply: Pick<Message, 'status' | 'error'> | undefined, at: number, now = Date.now()): RoutineRun['status'] {
  if (!reply) return now - at < RUN_START_MS ? 'running' : 'failed';
  if (reply.status === 'streaming') return 'running';
  if (reply.status === 'cancelled') return 'cancelled';
  if (reply.status === 'error' || reply.error) return 'failed';
  return 'succeeded';
}

/** a run waiting for a usage limit whose reset isn't known tries again after this long */
const LIMIT_RETRY_MS = 15 * 60_000;

/** A run whose time passed this recently before the service started is run at once (a cold wake can miss its minute). */
export const CATCH_UP_MS = 10 * 60_000;

/** a run this long after its time ran late, and is said to have */
export const LATE_MS = 2 * 60_000;

/**
 * Why a run due at `at` was missed while AppuBot wasn't running. `off` only where the computer was: it started after
 * `at`, and the app before it (`last`) was ended with the computer, or had no end of its own (a power cut). Else
 * AppuBot was closed, which is true either way.
 */
export function whyMissed(at: number, bootedAt: number, last: AppRun | null): 'off' | 'closed' {
  return last && at < bootedAt && (last.stoppedAt === undefined || !!last.bySystem) ? 'off' : 'closed';
}

/** A zone the clock knows, or a refusal. */
export function validateZone(zone: string): void {
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); } catch { throw new RpcError('invalid_params', t('main.routines.badZone', { zone })); }
}

/** The cron for one minute on one day (month and day), as a one-off's time reads in `zone`: older apps read it as yearly. */
export function cronAt(at: number, zone?: string): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
    .formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  return `${Number(parts.minute)} ${Number(parts.hour) % 24} ${Number(parts.day)} ${Number(parts.month)} *`;
}

export function validateCron(expr: string, zone?: string): Date | null {
  try {
    const c = new Cron(expr.trim(), { paused: true, ...(zone ? { timezone: zone } : {}) });
    const next = c.nextRun();
    c.stop();
    return next;
  } catch (e) {
    throw new RpcError('invalid_params', `Invalid schedule "${expr}": ${errMsg(e)}`);
  }
}

/** When a routine's run was last due before `now`: a one-off's time once it passed, else its schedule's last minute. */
export function lastDueOf(r: Pick<Routine, 'schedule' | 'once' | 'timeZone'>, now: number): number | null {
  if (r.once != null) return r.once <= now ? r.once : null;
  return previousRunOf(r.schedule, new Date(now), r.timeZone)?.getTime() ?? null;
}

/** When `expr` last fired before `now` (null when it never did, or the pattern is bad). Pure, for the catch-up. */
export function previousRunOf(expr: string, now = new Date(), zone?: string): Date | null {
  try {
    const c = new Cron(expr.trim(), { paused: true, ...(zone ? { timezone: zone } : {}) });
    const prev = c.previousRuns(1, now)[0] ?? null;
    c.stop();
    return prev;
  } catch {
    return null;
  }
}

export class RoutinesService {
  private jobs = new Map<string, Cron>();
  private started = false;
  /** routines that didn't run while the computer was paused (cloud: payment on hold), by bot */
  private skipped = new Map<string, { id: string; name: string; at: number }[]>();
  private nextRunListeners = new Set<(at: number | undefined) => void>();
  /** runs waiting for a model's usage limit to reset, by routine */
  private waits = new Map<string, ReturnType<typeof setTimeout>>();
  private offCloud: (() => void) | null = null;
  /** each routine's last missed or late run since the app started, by routine (a person's own computer) */
  private missed = new Map<string, Omit<MissedRun, 'name'>>();

  constructor(private ctx: CoreCtx) {}

  list(): Routine[] { return this.ctx.store.routines.get(); }
  private require(id: string): Routine {
    const r = this.list().find((x) => x.id === id);
    if (!r) throw notFound('Routine', id);
    return r;
  }

  /**
   * Schedules every routine. A run missed while the computer was off runs now when its routine asks for that
   * (`onMissed: 'once'`, a one-off's default), once however many were missed. `catchUp` (the default on an AppuBot
   * Cloud computer, which starts and stops with its work): one whose time passed within CATCH_UP_MS and hasn't run since
   * runs now too, since a computer asleep or starting at its minute missed croner's tick. Otherwise a laptop opened in
   * the morning doesn't replay last night's runs.
   */
  start(o: { catchUp?: boolean; now?: number; bootedAt?: number } = {}): void {
    this.started = true;
    const last = this.ctx.store.appRun.get();
    this.ctx.store.appRun.set({ startedAt: Date.now() });
    const bootedAt = o.bootedAt ?? Date.now() - uptime() * 1000;
    const catchUp = o.catchUp ?? !!this.ctx.deps.cloud;
    const now = o.now ?? Date.now();
    for (const r of this.list()) {
      this.schedule(r);
      if (!r.enabled || this.rests(r)) continue;
      const prev = lastDueOf(r, now);
      if (prev === null || (r.lastRunAt ?? 0) >= prev) continue;
      // asked for: once, however long ago (a routine made after that time has nothing to catch up)
      const ask = (r.onMissed ?? (r.once != null ? 'once' : 'skip')) === 'once' && r.createdAt <= prev;
      // the app had planned it and wasn't there (a run it skipped itself, for a limit, moved the plan on)
      const away = !this.ctx.deps.cloud && r.nextRunAt !== undefined && r.nextRunAt <= now ? { routineId: r.id, botId: r.botId, at: prev, found: now, why: whyMissed(prev, bootedAt, last) } : null;
      if (!ask && (!catchUp || now - prev > CATCH_UP_MS)) {
        if (away) this.missed.set(r.id, away);
        continue;
      }
      this.ctx.log.info(`routine ${r.name}: its ${new Date(prev).toISOString()} run was missed while this computer was down; running it now`);
      const began = Date.now();
      void this.run(r.id, { due: true }).then(() => { if (away) this.noteLate(away, began); }).catch((e) => this.ctx.log.error(`routine ${r.id} catch-up failed`, errMsg(e)));
    }
    this.announceNextRun();
    // the computer is back (the cloud): the skipped runs are listed, and the schedule goes on
    if (this.ctx.deps.cloud && !this.offCloud) {
      this.offCloud = this.ctx.s.system.onCloudState((info, prev) => { if (info.state === 'ok' && prev && prev.state !== 'ok') this.reportSkipped(); });
    }
  }

  private save(r: Routine, emit = true): Routine {
    this.ctx.store.routines.update((l) => (l.some((x) => x.id === r.id) ? l.map((x) => (x.id === r.id ? r : x)) : [...l, r]));
    if (emit) this.ctx.bus.emit('routine.updated', r);
    return r;
  }

  private schedule(r: Routine): Routine {
    this.jobs.get(r.id)?.stop();
    this.jobs.delete(r.id);
    let nextRunAt: number | undefined;
    if (r.enabled && this.started && !this.rests(r) && (r.once == null || r.once > Date.now())) {
      try {
        const opts = { protect: true, catch: (e: unknown) => this.ctx.log.error(`routine ${r.name} failed`, errMsg(e)), ...(r.timeZone && r.once == null ? { timezone: r.timeZone } : {}) };
        const job = new Cron(r.once != null ? new Date(r.once) : r.schedule, opts, () => this.onTime(r.id));
        this.jobs.set(r.id, job);
        nextRunAt = job.nextRun()?.getTime();
      } catch (e) {
        this.ctx.log.warn(`routine ${r.name} has an invalid schedule`, errMsg(e));
      }
    }
    if (r.nextRunAt !== nextRunAt) {
      r = { ...r, nextRunAt };
      this.save(r, false);
    }
    return r;
  }

  /** its time came and it waits for its model's limit */
  waiting(id: string): boolean { return this.waits.has(id); }

  /** its bot is a removed member's, or went to the cloud: it runs again when they are back */
  private rests(r: Routine): boolean { return resting(this.ctx, this.ctx.s.bots.get(r.botId)); }

  /** Someone was removed or came back: what is scheduled follows. */
  peopleChanged(): void {
    if (!this.started) return;
    for (const r of this.list()) if (this.jobs.has(r.id) === this.rests(r)) { this.clearWait(r.id); this.schedule(r); }
    this.announceNextRun();
  }

  /** croner's call: a computer that slept through the minute makes it when it wakes */
  private onTime(id: string): void {
    const r = this.require(id);
    const began = Date.now();
    void this.run(id, { due: true })
      .then(() => { if (!this.ctx.deps.cloud && r.nextRunAt !== undefined) this.noteLate({ routineId: id, botId: r.botId, at: r.nextRunAt, found: began, why: 'asleep' }, began); })
      .catch((e) => this.ctx.log.error(`routine ${id} run failed`, errMsg(e)));
  }

  /** A run that began at `began` instead of its time: kept, where it did run (not waiting for a limit) and that was late. */
  private noteLate(m: Omit<MissedRun, 'name' | 'ranAt'>, began: number): void {
    const ranAt = this.list().find((x) => x.id === m.routineId)?.lastRunAt ?? 0;
    if (ranAt < began || m.found - m.at < LATE_MS) return;
    this.missed.set(m.routineId, { ...m, ranAt });
    this.ctx.bus.emit('system.updated', this.ctx.s.system.info());
  }

  /** What was missed or ran late since the app started, of the routines that are still here. */
  missedRuns(): MissedRun[] {
    return this.list().flatMap((r) => { const m = this.missed.get(r.id); return m && !this.rests(r) ? [{ ...m, name: r.name }] : []; });
  }

  /** A routine's time came: it runs, unless its model is at its usage limit (then it waits or is skipped). */
  due(id: string): void {
    void this.run(id, { due: true }).catch((e) => this.ctx.log.error(`routine ${id} run failed`, errMsg(e)));
  }

  /** A routine's fields made whole: a one-off's schedule is its minute as a cron, and a null `once` is gone. */
  private shape(r: Routine): Routine {
    if (r.timeZone) validateZone(r.timeZone);
    if (r.once == null) { const { once: _, ...rest } = r; return rest; }
    return { ...r, schedule: cronAt(r.once, r.timeZone) };
  }

  create(p: MethodParams<'routines.create'>): Routine {
    this.ctx.s.bots.require(p.botId);
    if (!p.prompt.trim()) throw new RpcError('invalid_params', t('main.routines.promptRequired'));
    const now = Date.now();
    if (p.once != null && p.once <= now) throw new RpcError('invalid_params', t('main.routines.oncePassed'));
    let r = this.shape(RoutineSchema.parse({ ...p, schedule: p.schedule.trim(), id: newId('rtn'), createdAt: now, updatedAt: now }));
    if (r.once == null) validateCron(r.schedule, r.timeZone);
    this.save(r, false);
    r = this.schedule(r);
    this.ctx.bus.emit('routine.updated', r);
    this.announceNextRun();
    return r;
  }

  update(id: string, patch: MethodParams<'routines.update'>['patch']): Routine {
    const prev = this.require(id);
    if (patch.botId) this.ctx.s.bots.require(patch.botId);
    if (patch.once != null && patch.once <= Date.now()) throw new RpcError('invalid_params', t('main.routines.oncePassed'));
    // an app that doesn't know one-offs picked a repeating schedule: the one-off is gone
    const repeat = prev.once != null && patch.once === undefined && patch.schedule !== undefined && patch.schedule.trim() !== prev.schedule;
    let r = this.shape(RoutineSchema.parse({ ...prev, ...patch, ...(repeat ? { once: null } : {}), id, createdAt: prev.createdAt, updatedAt: Date.now() }));
    if (r.once == null) validateCron(r.schedule, r.timeZone);
    this.clearWait(id);
    this.save(r, false);
    r = this.schedule(r);
    this.ctx.bus.emit('routine.updated', r);
    this.announceNextRun();
    return r;
  }

  delete(id: string): { ok: true } {
    this.require(id);
    this.jobs.get(id)?.stop();
    this.jobs.delete(id);
    this.clearWait(id);
    this.ctx.store.routines.update((l) => l.filter((x) => x.id !== id));
    this.ctx.bus.emit('routine.deleted', { id });
    this.announceNextRun();
    return { ok: true };
  }

  private clearWait(id: string): void {
    const w = this.waits.get(id);
    if (w) clearTimeout(w);
    this.waits.delete(id);
  }

  /** `due`: its time came (Run now never waits for a limit, nor is skipped for one). */
  async run(id: string, o: { due?: boolean } = {}): Promise<Thread> {
    const r = this.require(id);
    if (this.rests(r)) return this.ctx.s.threads.chatFor(r.botId);
    // the cloud computer is paused (payment on hold): the run is skipped and listed once it is back
    if (!this.ctx.s.system.cloudWorking()) {
      const list = this.skipped.get(r.botId) ?? [];
      if (!list.some((s) => s.id === r.id)) list.push({ id: r.id, name: r.name, at: Date.now() });
      this.skipped.set(r.botId, list);
      this.ctx.log.info(`routine ${r.name} skipped: the computer is ${this.ctx.s.system.cloudState()}`);
      this.keepRun({ routineId: r.id, botId: r.botId, at: Date.now(), skipped: true, ...(o.due ? {} : { manual: true }) });
      this.finish(r, {}, o.due);
      return this.ctx.s.threads.chatFor(r.botId);
    }
    // its model is at its usage limit and no backup can answer: it waits for the reset (a quarter of an hour when
    // the reset isn't known), or that run is skipped
    if (o.due) {
      const limited = this.ctx.s.chat.limitedUntil(this.ctx.s.threads.chatFor(r.botId).id);
      if (limited) {
        if (r.onLimit === 'skip') {
          this.ctx.log.info(`routine ${r.name} skipped: its model is at its usage limit`);
          this.keepRun({ routineId: r.id, botId: r.botId, at: Date.now(), skipped: true });
          this.finish(r, {}, o.due);
          return this.ctx.s.threads.chatFor(r.botId);
        }
        const now = Date.now();
        const at = Math.max(now + 60_000, (limited.until ?? now + LIMIT_RETRY_MS) + 60_000);
        this.clearWait(r.id);
        this.waits.set(r.id, setTimeout(() => { this.waits.delete(r.id); this.due(r.id); }, at - now));
        // its time came and the app was here: the plan goes on, so a later start doesn't take it for a missed one
        if (r.once == null) this.save({ ...r, nextRunAt: this.jobs.get(r.id)?.nextRun()?.getTime() });
        this.ctx.log.info(`routine ${r.name} waits for its model's usage limit to reset (${new Date(at).toISOString()})`);
        return this.ctx.s.threads.chatFor(r.botId);
      }
    }
    // routines report in the bot's chat (queued behind any turn already running there), or each run in a new one
    const thread = r.newThread
      ? this.ctx.s.threads.create({ botId: r.botId, title: r.name, source: 'routine', routineId: r.id })
      : this.ctx.s.threads.chatFor(r.botId);
    // "Just keep it in the chat": no notification when it's done (errors still notify)
    // (named on the message, so the chat shows it as one line under its name and folds its runs with nothing to say)
    const sent = this.ctx.s.chat.send({ threadId: thread.id, text: r.prompt, attachments: [], images: [] }, 'routine', { quiet: r.deliverTo === 'thread', routine: { id: r.id, name: r.name } });
    this.keepRun({ routineId: r.id, botId: r.botId, at: Date.now(), threadId: thread.id, messageId: sent.agentMessageId, ...(o.due ? {} : { manual: true }) });
    this.finish(r, { lastRunAt: Date.now(), lastThreadId: thread.id }, o.due);
    return this.ctx.s.threads.require(thread.id);
  }

  /** after a run (or a skipped one): its next time, and a one-off switches off once its own run is done (not after Run now) */
  private finish(r: Routine, ran: Partial<Routine>, due?: boolean): void {
    const done = r.once != null && (!!due || r.once <= Date.now());
    let next: Routine = { ...this.require(r.id), ...ran, updatedAt: Date.now() };
    if (done && next.enabled) {
      next = this.schedule({ ...next, enabled: false });
    }
    this.save({ ...next, nextRunAt: done ? undefined : this.jobs.get(r.id)?.nextRun()?.getTime() });
    // it has run since (Run now, or its next time): nothing is missing any more
    if (ran.lastRunAt && this.missed.delete(r.id)) this.ctx.bus.emit('system.updated', this.ctx.s.system.info());
    this.announceNextRun();
  }

  private keepRun(run: StoredRoutineRun): void {
    this.ctx.store.routineRuns.update((l) => [...l, run].slice(-ROUTINE_RUNS_KEPT));
  }

  /** The runs that started in [from, to), oldest first, each with how it went (read from its reply). */
  runs(from: number, to: number): RoutineRun[] {
    const kept = this.ctx.store.routineRuns.get().filter((x) => x.at >= from && x.at < to);
    const replies = new Map<string, Map<string, Message>>();
    const replyOf = (threadId: string, id: string): Message | undefined => {
      let byId = replies.get(threadId);
      if (!byId) {
        byId = new Map();
        try { for (const m of this.ctx.store.threads.getMessages(threadId)) if (m.role === 'agent') byId.set(m.id, m); } catch { /* a chat since removed */ }
        replies.set(threadId, byId);
      }
      return byId.get(id);
    };
    const now = Date.now();
    return kept.map((x) => ({
      routineId: x.routineId, botId: x.botId, at: x.at, ...(x.threadId ? { threadId: x.threadId } : {}), ...(x.manual ? { manual: true } : {}),
      status: x.skipped ? 'skipped' : runStatus(x.threadId && x.messageId ? replyOf(x.threadId, x.messageId) : undefined, x.at, now),
    }));
  }

  /* ------------------------------------------------------- AppuBot Cloud */

  /** When the earliest enabled routine runs next (the heartbeat's `nextWakeAt`); undefined with none scheduled. */
  nextRunAt(): number | undefined {
    let min: number | undefined;
    for (const job of this.jobs.values()) {
      const at = job.nextRun()?.getTime();
      if (at !== undefined && (min === undefined || at < min)) min = at;
    }
    return min;
  }

  /** Called whenever the next run time may have changed (a routine made, changed, removed, run or caught up). */
  onNextRunChange(fn: (at: number | undefined) => void): () => void {
    this.nextRunListeners.add(fn);
    return () => this.nextRunListeners.delete(fn);
  }

  private announceNextRun(): void {
    if (!this.nextRunListeners.size) return;
    const at = this.nextRunAt();
    for (const l of this.nextRunListeners) {
      try { l(at); } catch (e) { this.ctx.log.warn('next-run listener failed', errMsg(e)); }
    }
  }

  /** The routines skipped while paused, by bot (what `reportSkipped` lists). */
  skippedRuns(): { botId: string; name: string; at: number }[] {
    return [...this.skipped].flatMap(([botId, l]) => l.map((s) => ({ botId, name: s.name, at: s.at })));
  }

  /**
   * The computer is working again (the payment went through): each bot with skipped runs gets one system message in its chat listing them, and the user one
   * notification (one per bot where several people use the computer, so each hears of their own); the list is cleared. Nothing when nothing was skipped.
   */
  reportSkipped(): void {
    if (!this.skipped.size) return;
    const tell = (names: string[], botId?: string) => this.ctx.s.notifications.notify({ title: t('notify.routines.skippedTitle'), body: skippedRoutinesText(names), level: 'warning', ...(botId ? { botIds: [botId] } : {}) });
    const all: string[] = [];
    const team = hasTeam(this.ctx);
    for (const [botId, list] of this.skipped) {
      const names = list.map((s) => s.name);
      all.push(...names);
      try {
        const thread = this.ctx.s.threads.chatFor(botId);
        this.ctx.s.chat.appendPart(thread.id, { type: 'system', text: skippedRoutinesText(names), level: 'warning' });
      } catch (e) { this.ctx.log.warn(`listing ${botId}'s skipped routines failed`, errMsg(e)); }
      if (team) tell(names, botId);
    }
    this.skipped.clear();
    if (!team) tell(all);
  }

  stop(): void {
    for (const j of this.jobs.values()) j.stop();
    this.jobs.clear();
    for (const w of this.waits.values()) clearTimeout(w);
    this.waits.clear();
    if (this.started) this.ctx.store.appRun.update((a) => ({ startedAt: a?.startedAt ?? Date.now(), stoppedAt: Date.now(), ...(this.ctx.deps.systemStopping?.() ? { bySystem: true } : {}) }));
    this.started = false;
    this.offCloud?.();
    this.offCloud = null;
  }
}
