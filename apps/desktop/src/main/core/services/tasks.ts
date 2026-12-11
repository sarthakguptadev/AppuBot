/**
 * Side threads (protocol `ThreadTask`, chat-core `sideThreads.ts`): a chat of a bot starts chats of the same bot for
 * parts of a task (`start_thread`, or the person's own "New side thread"), each on the agent and model it picks. A side
 * thread works on its own like a goal: after each turn that ended without a report, `GOAL_GAP_MS` later, AppuBot sends
 * it on (`taskContinuePrompt`, never stored) until it reports with `report_to_parent` (done, failed or blocked), asks
 * its parent (`ask_parent`), or runs out of turns, time or replies (AppuBot then reports failed for it).
 *
 * A report is written to an outbox (`<dataDir>/tasks.json`, on disk before anything that depends on it), then posted
 * once in the parent's chat as a line of AppuBot's own whose `system` part carries the card (`TaskReportRef`), then
 * wakes the parent: once it has no turn running or waiting and its `wait_threads` condition holds (a failed, blocked or
 * question report always wakes), a turn of AppuBot's own hands it every report in at once (`renderReports`, 1.5 s to
 * gather them). That turn ending complete consumes them; one that fails is tried again (30 s, 2 min, 10 min), then the
 * person hears of it. So every report shows once in the parent's chat, and its agent reads it at least once (again
 * after a restart during its wake, which the prompt says).
 *
 * Every move of a side thread's state goes through `nextTaskState` (taskMachine.ts) and is saved on the thread before
 * what follows it. Caps (`Settings.threads`, lowered per bot by `Bot.threads`) hold each task's tree: its depth, how
 * many run at once (more wait, queued), how many in all, starts a minute, its time and its usage. Stopping or deleting
 * a thread stops or deletes everything under it; the person's Stop in a chat stops its whole tree. After a restart
 * (10 s in, as goals) reports not posted yet are posted, parents with reports unread are woken again, side threads that
 * were working carry on, and queued ones start as slots allow.
 *
 * Side threads are how every bot works. Off only where the computer says so (`CoreDeps.sideThreads` false, else
 * `APPUBOT_SIDE_THREADS=0`, a kill switch with no setting of its own): then every method answers `unavailable`, and
 * nothing here runs.
 */
import type { z } from 'zod';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  APPUBOT_AI_PROVIDER_ID, SIDE_THREAD_DEFAULTS, SIDE_THREAD_MAX, approvalLevel, isFreeAgent, levelAtLeast, newId,
  type AgentThreadAgent, type AgentThreadSummary, type Bot, type Message, type MethodName, type MethodResult, type Methods, type Part, type TaskReportRef,
  type TaskState, type Thread, type ThreadTask,
} from '@appubot/protocol';
import { childrenOf, isLiveTask, isReportLine, liveUnder, renderReports, taskBriefPreface, taskContinuePrompt, taskState, threadStatusOf, treeOf } from '@appubot/chat-core';
import { permissionChoice, toOfferedMode } from '@appubot/agent-runtime';
import type { AgentContext } from '../auth';
import type { CoreCtx } from '../context';
import { JsonFile } from '../store';
import { RpcError, errMsg, notFound } from '../util';
import { t } from '../i18n';
import type { TurnCompleted } from './chat';
import { GOAL_GAP_MS } from './goals';
import { RESUME_PROMPT } from './updateRestart';
import { IllegalTaskMove, nextTaskState, type TaskEvent } from './taskMachine';

/** side threads running at once on a person's own computer, every task's together */
export const SIDE_THREADS_PER_COMPUTER = 6;
/** after a restart, how long before side threads carry on (as goals) */
const TASK_RESUME_MS = 10_000;
/** a wake turn that failed is tried again this much later, each in turn; then the person hears of it */
export const WAKE_RETRY_MS = [30_000, 120_000, 600_000] as const;
/** starts a minute in one task's tree */
export const STARTS_PER_MINUTE = 10;
/** a start this soon after the thread's "started" line (with nothing said since) joins it */
export const STARTED_JOIN_MS = 5 * 60_000;
/** how long a starter's `key` returns the thread it started */
const START_KEY_MS = 24 * 3_600_000;
/** how long the same title and brief from the same thread returns the thread they started (no `key`) */
const SAME_BRIEF_MS = 10 * 60_000;
/** turns in a row ended without a report before AppuBot reports failed for the side thread */
export const QUIET_TURNS_MAX = 3;
/** a turn that failed is tried again this many times on the same model (its backups apply within it), then failed */
const CRASH_RETRIES = 1;
/** turns a retried or reopened side thread gets when it had used all of its own */
const MORE_TURNS = 10;
/** reports kept once read (the parent's chat keeps the card for good) */
const READ_KEPT_MS = 24 * 3_600_000;

const ENDED: readonly TaskState[] = ['done', 'failed', 'stopped'];
const isEnded = (s: TaskState | undefined): boolean => !!s && ENDED.includes(s);
/** reports that wake their parent whatever it waits for */
const URGENT = new Set(['failed', 'blocked', 'question']);

/** A report in the outbox, from written to read. */
export interface OutboxReport {
  id: string;
  childId: string;
  parentId: string;
  /** a `TaskReportStatus` */
  status: string;
  summary: string;
  files?: string[];
  at: number;
  /** its card is in the parent's chat */
  posted?: number;
  /** a wake turn with it started (one after a restart says it may have been read already) */
  woke?: number;
  /** a wake turn with it ended complete (or the person stopped the parent) */
  consumed?: number;
  /** wake turns with it that failed */
  tries: number;
  /** not before this, after a wake turn that failed */
  retryAt?: number;
}
/** A start, by its starter's key (or its title and brief), so the same start again returns the same thread. */
export interface OutboxStart { key: string; parentId: string; threadId: string; at: number }
/** What a thread waits for (`wait_threads`): any report, or all of these side threads (default: its live ones). */
export interface OutboxWait { ids?: string[]; until: 'any' | 'all'; at: number }
/** A task's tree: when its run began (the time cap), usage allowed past the cap, and whether the person heard it hit one. */
export interface OutboxTree { since: number; extraTokens?: number; budgetHit?: number; timeHit?: number }
export interface Outbox { reports: OutboxReport[]; starts: OutboxStart[]; waits: Record<string, OutboxWait>; trees: Record<string, OutboxTree> }

/** A start as asked: by a thread's bot (`agent.threads.start`) or the person (`threads.startSide`). */
interface StartAsk {
  title: string;
  brief: string;
  agent?: string;
  model?: string;
  effort?: string;
  mode?: string;
  tools?: ThreadTask['tools'];
  folder?: 'shared' | 'own';
  maxTurns?: number;
  hours?: number;
  key?: string;
  /** stored files that go with the brief (the person's start) */
  files?: string[];
  by: 'bot' | 'person';
  source: 'desktop' | 'mobile';
}

/** The caps that hold a bot's side threads: the computer's (`Settings.threads`), lowered by the bot's own. */
export interface TaskCaps { atOnce: number; depth: number; perTask: number; turns: number; hours: number; tokens: number }

/** a method's params as its handler gets them (defaults filled in) */
type MethodParams<M extends MethodName> = z.output<(typeof Methods)[M]['params']>;

const tokensOf = (t: Pick<Thread, 'task'>): number => (t.task?.usage ? t.task.usage.inputTokens + t.task.usage.outputTokens : 0);
const isRunning = (t: Thread): boolean => { const s = taskState(t); return s === 'working' || s === 'waiting'; };

export class TasksService {
  /** whether this computer runs side threads */
  readonly on: boolean;
  private outbox: JsonFile<Outbox>;
  private off: (() => void)[] = [];
  private boot?: ReturnType<typeof setTimeout>;
  /** each side thread's next turn of AppuBot's own */
  private turnTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** each parent's wake, gathering reports */
  private wakeTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** the wake turn running in each parent, and the reports it carries */
  private wakes = new Map<string, { messageId: string; ids: string[] }>();
  /** turns in a row each side thread ended without a report */
  private quiet = new Map<string, number>();
  /** failed turns in a row of each side thread */
  private crashes = new Map<string, number>();
  /** each tree's starts in the last minute */
  private rate = new Map<string, number[]>();
  /** side threads deleted in this run, and side threads' approvals: their events still say whose they are (the gateway's gate) */
  private gone = new Set<string>();
  /** ended side threads whose agent closes once their turn ends */
  private closing = new Set<string>();

  constructor(private ctx: CoreCtx) {
    this.on = ctx.deps.sideThreads ?? process.env.APPUBOT_SIDE_THREADS !== '0';
    this.outbox = new JsonFile<Outbox>(join(ctx.paths.dataDir, 'tasks.json'), () => ({ reports: [], starts: [], waits: {}, trees: {} }), 0, ctx.log, (raw) => {
      const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Outbox>;
      return { reports: Array.isArray(r.reports) ? r.reports : [], starts: Array.isArray(r.starts) ? r.starts : [], waits: r.waits && typeof r.waits === 'object' ? r.waits : {}, trees: r.trees && typeof r.trees === 'object' ? r.trees : {} };
    });
    // a side thread's approval: its answer (`permission.resolved`, by the approval's id) is the side thread's too
    this.off.push(ctx.bus.on((e) => {
      const p = e.event === 'permission.requested' ? e.payload as { id: string; threadId: string } : undefined;
      if (p && ctx.s.threads.get(p.threadId)?.task) this.gone.add(p.id);
    }));
    if (!this.on) return;
    this.off.push(ctx.s.chat.onTurnCompleted((e) => { try { this.turnEnded(e); } catch (err) { ctx.log.warn('side thread step failed', errMsg(err)); } }));
    this.off.push(ctx.bus.on((e) => {
      try {
        if (e.event === 'thread.updated') this.statusChanged(e.payload as Thread);
        else if (e.event === 'message.created') this.written(e.payload as Message);
      } catch (err) { ctx.log.warn('side thread step failed', errMsg(err)); }
    }));
    this.boot = setTimeout(() => { try { this.resume(); } catch (e) { ctx.log.warn('resuming side threads failed', errMsg(e)); } }, ctx.deps.taskResumeMs ?? TASK_RESUME_MS);
    this.boot.unref?.();
  }

  shutdown(): void {
    for (const f of this.off.splice(0)) f();
    if (this.boot) clearTimeout(this.boot);
    for (const m of [this.turnTimers, this.wakeTimers]) { for (const x of m.values()) clearTimeout(x); m.clear(); }
    this.outbox.flush();
  }

  /** The outbox as it stands (tests). */
  outboxNow(): Outbox { return structuredClone(this.outbox.get()); }

  /**
   * Whether side threads have work under way: one queued or working, a report not read yet whose parent can be woken
   * (it is there, hasn't ended, and isn't waiting on the person), or a turn or wake about to start. An AppuBot Cloud
   * computer stays up meanwhile; a tree only waiting on the person doesn't keep it up.
   */
  busy(): boolean {
    if (!this.on) return false;
    if (this.wakeTimers.size || this.wakes.size || this.turnTimers.size) return true;
    if (this.outbox.get().reports.some((r) => !r.consumed && this.wakeable(r.parentId))) return true;
    return this.all().some((t) => { const s = taskState(t); return s === 'queued' || s === 'working'; });
  }

  /** whether a thread with reports to read can be woken by itself: it is there, hasn't ended, and doesn't wait on the person */
  private wakeable(parentId: string): boolean {
    const parent = this.ctx.s.threads.get(parentId);
    if (!parent || (parent.task && isEnded(taskState(parent)))) return false;
    return parent.status !== 'waiting' && !this.ctx.s.chat.listPermissions().some((p) => p.threadId === parentId);
  }

  /**
   * Whether a thread is (or was, in this run) a side thread, or an approval is a side thread's: what the gateway leaves
   * out for apps from before them.
   */
  isSideThread(id: string): boolean {
    return this.gone.has(id) || !!this.ctx.s.threads.get(id)?.task;
  }

  private require(): void {
    if (!this.on) throw new RpcError('unavailable', 'Side threads are not available on this computer yet');
  }

  private all(): Thread[] { return this.ctx.s.threads.list({ limit: 100_000 }); }

  /** the outbox on disk now, read reports and old starts let go */
  private save(): void {
    const now = Date.now();
    this.outbox.update((o) => {
      o.reports = o.reports.filter((r) => !r.consumed || now - r.consumed < READ_KEPT_MS);
      o.starts = o.starts.filter((s) => now - s.at < START_KEY_MS);
    });
    this.outbox.flush();
  }

  /** whether a chat still has side threads going under it: its turn's end is no result yet (no notice; its last wake's is) */
  waitsOnSideThreads(threadId: string): boolean {
    return this.on && liveUnder(this.all(), threadId) > 0;
  }

  /* ------------------------------------------------------------------ caps */

  /** A bot's caps: the computer's (`Settings.threads`), and on an AppuBot Cloud computer at most its agents but one at once. */
  caps(_bot?: Pick<Bot, 'id'>): TaskCaps {
    const s = this.ctx.s.settings.get().threads;
    const c: TaskCaps = { atOnce: s?.atOnce ?? SIDE_THREAD_DEFAULTS.atOnce, depth: s?.depth ?? SIDE_THREAD_DEFAULTS.depth, perTask: s?.perTask ?? SIDE_THREAD_DEFAULTS.perTask, turns: s?.turns ?? SIDE_THREAD_DEFAULTS.turns, hours: s?.hours ?? SIDE_THREAD_DEFAULTS.hours, tokens: s?.tokens ?? SIDE_THREAD_DEFAULTS.tokens };
    c.atOnce = Math.min(c.atOnce, this.computerCap());
    return c;
  }

  /** Side threads run only on their bot's own agent (Settings › Global › Side threads › Agents). */
  private onlyOwn(): boolean { return this.ctx.s.settings.get().threads?.agents === 'own'; }

  /** side threads running at once on this computer: 6, or on an AppuBot Cloud computer its agents but one (kept for the chats) */
  private computerCap(): number {
    const live = this.ctx.deps.cloud?.maxLiveSessions;
    return live && live > 0 ? Math.max(1, live - 1) : SIDE_THREADS_PER_COMPUTER;
  }

  /** whether a side thread of `rootId`'s tree may run now: its task's cap, the computer's, and a cloud computer's agents */
  private room(rootId: string, bot: Bot): boolean {
    const running = this.all().filter(isRunning);
    if (running.length >= this.computerCap()) return false;
    if (running.filter((t) => t.task?.rootId === rootId).length >= this.caps(bot).atOnce) return false;
    const live = this.ctx.deps.cloud?.maxLiveSessions;
    // idle agents don't count: the side thread's own start closes one to make room
    return !(live && live > 0 && this.ctx.s.chat.busySessionCount() >= live);
  }

  private tree(rootId: string): OutboxTree | undefined { return this.outbox.get().trees[rootId]; }

  /** the usage a tree may reach before it stops (0: no cap) */
  private tokenCap(rootId: string, bot: Bot): number {
    const cap = this.caps(bot).tokens;
    return cap > 0 ? cap + (this.tree(rootId)?.extraTokens ?? 0) : 0;
  }

  /**
   * A tree's side threads in its current run: from its first live one on (`OutboxTree.since`), which starts again
   * once none is live. What the per-task and usage caps count: a bot's main thread heads one tree for good.
   */
  private runOf(rootId: string, all = this.all()): Thread[] {
    const since = this.tree(rootId)?.since ?? 0;
    return treeOf(all, rootId).filter((t) => isLiveTask(t) || (t.task?.startedAt ?? 0) >= since);
  }

  private overBudget(rootId: string, bot: Bot): boolean {
    const cap = this.tokenCap(rootId, bot);
    return cap > 0 && this.runOf(rootId).reduce((n, t) => n + tokensOf(t), 0) >= cap;
  }

  /* ------------------------------------------------------------- the state */

  /**
   * Moves a side thread on (`nextTaskState`), with what else changes on its task and thread, saved before anything
   * that follows. Its status follows its state (`threadStatusOf`), a wait on the person aside.
   */
  private move(id: string, event: TaskEvent, patch: Partial<ThreadTask> = {}, threadPatch: Partial<Thread> = {}): Thread {
    const threads = this.ctx.s.threads;
    const th = threads.require(id);
    if (!th.task) throw new RpcError('not_side_thread', 'Not a side thread');
    const state = nextTaskState(taskState(th) ?? 'working', event);
    const task: ThreadTask = { ...th.task, ...patch, state, ...(isEnded(state) ? { endedAt: Date.now() } : {}) };
    if (!isEnded(state)) delete task.endedAt;
    const next = threads.update(id, { ...threadPatch, task, status: event === 'wait' ? 'waiting' : threadStatusOf(state) });
    threads.persist(id);
    this.recount(task.rootId);
    return next;
  }

  /** `move`, or nothing when the table hasn't that move (logged: a step that came too late) */
  private tryMove(id: string, event: TaskEvent, patch: Partial<ThreadTask> = {}): Thread | undefined {
    try { return this.move(id, event, patch); } catch (e) {
      if (e instanceof IllegalTaskMove) { this.ctx.log.warn(`side thread ${id}: ${e.message}`); return undefined; }
      throw e;
    }
  }

  /** a change on a side thread's task that isn't a move (its turns, its usage), saved */
  private patch(id: string, patch: Partial<ThreadTask>): Thread | undefined {
    const threads = this.ctx.s.threads;
    const th = threads.get(id);
    if (!th?.task) return undefined;
    const next = threads.update(id, { task: { ...th.task, ...patch } }, false);
    threads.persist(id);
    return next;
  }

  /** Each side thread's count of the side threads under it, live and all (`ThreadTask.live`/`total`), for the lists. */
  private recount(rootId: string): void {
    const all = this.all();
    const threads = this.ctx.s.threads;
    for (const t of treeOf(all, rootId)) {
      const under = treeOf(all, t.id);
      const live = under.filter(isLiveTask).length;
      if (t.task && (t.task.live !== live || t.task.total !== under.length)) threads.update(t.id, { task: { ...t.task, live, total: under.length } }, false);
    }
  }

  /* ---------------------------------------------------------------- start */

  /** The person starts a side thread of a chat (`threads.startSide`). */
  startSide(p: MethodParams<'threads.startSide'>, source: 'desktop' | 'mobile'): Thread {
    this.require();
    const parent = this.ctx.s.threads.require(p.parentId);
    const files = (p.attachments ?? []).map((a) => a.id);
    for (const id of files) if (!this.ctx.s.files.getRecord(id)) throw notFound('File', id);
    const r = this.start(parent, { title: p.title, brief: p.brief, agent: p.providerId, model: p.modelId, effort: p.effort, ...(files.length ? { files } : {}), by: 'person', source });
    return this.ctx.s.threads.require(r.threadId);
  }

  /** A thread's bot starts a side thread (`start_thread`). */
  agentStart(a: AgentContext, p: MethodParams<'agent.threads.start'>): MethodResult<'agent.threads.start'> {
    this.require();
    const parent = this.ctx.s.threads.require(a.threadId);
    return this.start(parent, { ...p, by: 'bot', source: 'desktop' });
  }

  private start(parent: Thread, o: StartAsk): MethodResult<'agent.threads.start'> {
    const threads = this.ctx.s.threads;
    const bot = this.ctx.s.bots.require(parent.botId);
    if (parent.source === 'group' || parent.source === 'channel') throw new RpcError('not_allowed', t('main.threads.off'));
    const caps = this.caps(bot);
    const rootId = parent.task?.rootId ?? parent.id;
    const depth = (parent.task?.depth ?? 0) + 1;
    const now = Date.now();
    // the same start again (a tool call retried): the thread it started
    const key = o.key ? `key:${parent.id}:${o.key}` : `same:${createHash('sha256').update(`${parent.id}\n${o.title}\n${o.brief}\n${(o.files ?? []).join(',')}`).digest('hex').slice(0, 32)}`;
    const again = this.outbox.get().starts.find((s) => s.key === key && now - s.at < (o.key ? START_KEY_MS : SAME_BRIEF_MS) && !!threads.get(s.threadId));
    if (again) return this.started(threads.require(again.threadId), caps);
    if (depth > caps.depth) throw new RpcError('depth_limit', `No side threads from here: a task goes ${caps.depth} level${caps.depth === 1 ? '' : 's'} deep at most. Do this part yourself.`, { depth: caps.depth });
    const tree = treeOf(this.all(), rootId);
    // nothing live under it: this start begins a new run, whose caps count from zero; a run stopped at its usage cap
    // holds until the person lets it go on, or its hours have passed (a main thread heads one tree for good)
    const hit = this.tree(rootId)?.budgetHit;
    const fresh = !tree.some(isLiveTask) && !(hit && now - hit < caps.hours * 3_600_000);
    if (!fresh && this.runOf(rootId).length >= caps.perTask) throw new RpcError('task_full', `This task has had ${caps.perTask} side threads, its most. Reuse one with message_thread, or do the rest yourself.`, { perTask: caps.perTask });
    const recent = (this.rate.get(rootId) ?? []).filter((at) => now - at < 60_000);
    if (recent.length >= STARTS_PER_MINUTE) throw new RpcError('too_fast', `Over ${STARTS_PER_MINUTE} side threads started in a minute in this task. Wait for reports before starting more.`);
    if (!fresh && this.overBudget(rootId, bot)) throw new RpcError('budget', 'This task reached its usage cap: nothing new starts until the person lets it go on.');
    const pick = this.pick(bot, parent, o);
    const mode = this.modeFor(parent, pick.agent, o.mode);
    // never more than what started it: its tools narrowed further, never widened
    const from = parent.task?.tools;
    const computer = from?.computer === false || o.tools?.computer === false ? false : undefined;
    const browser = from?.browser === false || o.tools?.browser === false ? false : undefined;
    const apps = from?.apps && o.tools?.apps ? o.tools.apps.filter((s) => from.apps!.includes(s)) : (o.tools?.apps ?? from?.apps);
    const tools = computer === undefined && browser === undefined && !apps ? undefined : { ...(computer === false ? { computer } : {}), ...(browser === false ? { browser } : {}), ...(apps ? { apps } : {}) };
    const room = this.room(rootId, bot);
    const task: ThreadTask = {
      parentId: parent.id, rootId, depth, state: nextTaskState('new', room ? 'start' : 'queue'), brief: o.brief.trim(), by: o.by,
      ...(o.files?.length ? { files: o.files } : {}), ...(o.key ? { key: o.key } : {}), ...(tools ? { tools } : {}),
      maxTurns: Math.min(o.maxTurns ?? caps.turns, SIDE_THREAD_MAX.turns), ...(o.hours ? { until: now + o.hours * 3_600_000 } : {}),
      turns: 0, live: 0, total: 0, startedAt: now,
    };
    const created = threads.create({ botId: bot.id, title: o.title, source: o.source, task });
    const other = pick.agent !== created.providerId;
    const known = other ? threads.list({ limit: 10_000 }).find((x) => x.providerId === pick.agent && (x.models.length || x.modes.length)) : undefined;
    threads.update(created.id, {
      status: threadStatusOf(task.state as TaskState),
      ...(other ? { providerId: pick.agent, modes: known?.modes ?? [], models: known?.models ?? [], commands: known?.commands ?? [], fast: false, modelOptions: [] } : {}),
      modelId: pick.model, effortId: pick.effort, efforts: threads.knownEfforts(pick.agent, pick.model), ...(mode ? { modeId: mode } : {}),
      ...(o.folder === 'own' ? { cwd: this.ownFolder(bot, created.id) } : {}),
    }, false);
    threads.persist(created.id);
    this.outbox.update((x) => {
      x.starts.push({ key, parentId: parent.id, threadId: created.id, at: now });
      // a tree's run starts with its first live side thread: its time cap counts from then
      if (fresh || !x.trees[rootId]) x.trees[rootId] = { since: now };
    });
    this.save();
    this.postStarted(parent.id, created.id);
    this.rate.set(rootId, [...recent, now]);
    this.recount(rootId);
    this.ctx.log.info(`side thread ${created.id} of ${parent.id} (depth ${depth}, ${task.state}) on ${pick.agent}${pick.model ? ` ${pick.model}` : ''}`);
    if (room) this.launch(created.id);
    return this.started(threads.require(created.id), caps);
  }

  /**
   * The line in the thread that started it saying so (a system part's `started`): the threads one turn starts share
   * one line, so a start while the newest message is such a line from the last few minutes (reports after it aside,
   * which the apps don't draw) joins it. Its text names them for apps that don't read `started`.
   */
  private postStarted(parentId: string, childId: string): void {
    const threads = this.ctx.s.threads;
    const recent = threads.messages(parentId, { limit: 20 });
    let i = recent.length - 1;
    while (i >= 0 && recent[i]!.via === 'system' && isReportLine(recent[i]!)) i--;
    const last = recent[i];
    const part = last?.via === 'system' && last.parts.length === 1 && last.parts[0]!.type === 'system' ? last.parts[0] : undefined;
    const ids = part?.started && Date.now() - last!.createdAt < STARTED_JOIN_MS ? [...part.started.threadIds, childId] : [childId];
    const text = t('main.threads.started', { titles: ids.map((id) => threads.get(id)?.title ?? '').filter(Boolean).join(', ') });
    const next: Part = { type: 'system', level: 'info', text, started: { threadIds: ids } };
    if (ids.length > 1) {
      last!.parts[0] = next;
      last!.updatedAt = Date.now();
      threads.touchMessage(parentId);
      this.ctx.bus.emit('message.part', { threadId: parentId, messageId: last!.id, partIndex: 0, part: structuredClone(next) });
    } else {
      const at = Math.max(Date.now(), (recent.at(-1)?.createdAt ?? 0) + 1);
      threads.addMessage({ id: newId('msg'), threadId: parentId, role: 'agent', parts: [next], status: 'complete', via: 'system', createdAt: at, updatedAt: at });
    }
    threads.flush(parentId);
  }

  private started(th: Thread, caps: TaskCaps): MethodResult<'agent.threads.start'> {
    const task = th.task!;
    const all = this.all();
    const running = all.filter((t) => t.task?.rootId === task.rootId && isRunning(t)).length;
    return {
      threadId: th.id, state: taskState(th) ?? 'working', agent: th.providerId, ...(th.modelId ? { model: th.modelId } : {}), ...(th.effortId ? { effort: th.effortId } : {}),
      depth: task.depth, slotsLeft: Math.max(0, caps.atOnce - running), threadsLeft: Math.max(0, caps.perTask - this.runOf(task.rootId, all).length),
    };
  }

  /** a side thread's folder of its own (`folder: 'own'`), inside its bot's */
  private ownFolder(bot: Bot, id: string): string {
    const dir = join(bot.workspace, 'threads', id);
    try { mkdirSync(dir, { recursive: true }); } catch (e) { this.ctx.log.warn(`making ${dir} failed`, errMsg(e)); }
    return dir;
  }

  /**
   * The agent, model and effort a side thread runs on, checked as the composer checks them: an agent installed, on and
   * signed in (only the bot's own when its Threads setting says so), a model its catalog has, an effort that model
   * offers. Unsaid: the bot's Threads default, else its own agent and model.
   */
  private pick(bot: Bot, parent: Thread, o: { agent?: string; model?: string; effort?: string }): { agent: string; model?: string; effort?: string } {
    const onlyOwn = this.onlyOwn();
    const usable = this.ctx.s.providers.list().filter((p) => p.installed && p.enabled && p.auth?.state !== 'logged_out' && p.authStatus !== 'needs_auth' && (!onlyOwn || p.id === bot.providerId));
    const def = this.ctx.s.settings.get().threads?.model;
    const agent = o.agent ?? def?.providerId ?? bot.providerId;
    if (!usable.some((p) => p.id === agent)) {
      throw new RpcError('agent_unavailable', `No agent "${agent}" can run a side thread now (not installed, signed out${onlyOwn ? ', or not this bot\'s own' : ''}). Usable: ${usable.map((p) => p.id).join(', ') || 'none'}`, { agents: usable.map((p) => p.id) });
    }
    const fromDefault = !o.agent && !o.model && !!def && def.providerId === agent;
    const own = !o.model && !fromDefault && agent === bot.providerId;
    const model = o.model ?? (fromDefault ? def?.modelId : own ? (agent === parent.providerId ? parent.modelId ?? bot.modelId : bot.modelId) : undefined);
    const catalog = this.ctx.s.providers.catalog;
    const listed = catalog.get([agent])[0]?.models ?? [];
    const found = model ? catalog.model(agent, model) : undefined;
    if (o.model && listed.length && !found) {
      throw new RpcError('model_unknown', `${agent} has no model "${o.model}". Its models: ${listed.map((m) => m.id).join(', ')}`, { models: listed.map((m) => m.id) });
    }
    const effort = o.effort ?? (fromDefault ? def?.effort : own ? bot.effort : undefined);
    const efforts = found?.efforts?.map((e) => e.id) ?? [];
    if (o.effort && efforts.length && !efforts.includes(o.effort)) throw new RpcError('invalid_params', `${found?.name ?? model} has no effort "${o.effort}". Its efforts: ${efforts.join(', ')}`);
    return { agent, ...(model ? { model: found?.id ?? model } : {}), ...(effort ? { effort } : {}) };
  }

  /** a side thread's approval mode: its parent's level on its own agent, or one asked for that is no higher */
  private modeFor(parent: Thread, agent: string, asked: string | undefined): string | undefined {
    const parentChoice = permissionChoice(parent.providerId, parent.modeId);
    if (asked) {
      const want = approvalLevel(permissionChoice(agent, asked));
      const has = approvalLevel(parentChoice);
      if (want && has && want !== has && levelAtLeast(want, has)) throw new RpcError('invalid_params', `A side thread can't have more permissions than you: "${asked}" is above your own mode.`);
      return toOfferedMode(agent, asked);
    }
    return parentChoice ? toOfferedMode(agent, parentChoice) : undefined;
  }

  /**
   * A side thread gets its slot: its brief (with the files the person sent along) as its first message (from its bot),
   * or a turn to carry on when it had one.
   */
  private launch(id: string): void {
    const threads = this.ctx.s.threads;
    const th = threads.get(id);
    if (!th?.task) return;
    const bot = this.ctx.s.bots.get(th.botId);
    if (!bot) return;
    try {
      if (threads.isEmpty(id)) {
        const parent = threads.get(th.task.parentId);
        // the chat shows the brief as the person would write it; its agent also reads how it came and its limits
        const preface = taskBriefPreface({ title: th.title, from: parent?.title ?? bot.name, depthLeft: this.caps(bot).depth - th.task.depth, maxTurns: th.task.maxTurns });
        this.ctx.s.chat.send({ threadId: id, text: th.task.brief, attachments: (th.task.files ?? []).map((f) => ({ id: f })), images: [] }, 'bot', { quiet: true, from: { botId: bot.id, name: bot.name }, preface });
      } else this.ctx.s.chat.ownTurn(id, taskContinuePrompt({ turns: th.task.turns, maxTurns: th.task.maxTurns, quiet: this.quiet.get(id) ?? 0 }));
    } catch (e) {
      this.ctx.log.warn(`side thread ${id} couldn't start`, errMsg(e));
      this.report(id, 'failed', t('main.threads.couldntStart'));
    }
  }

  /** Queued side threads take the slots that are free, oldest first. */
  private pump(): void {
    const queued = this.all().filter((t) => taskState(t) === 'queued').sort((a, b) => (a.task!.startedAt - b.task!.startedAt) || (a.createdAt - b.createdAt));
    for (const q of queued) {
      const bot = this.ctx.s.bots.get(q.botId);
      if (!bot || !this.room(q.task!.rootId, bot)) continue;
      if (this.tryMove(q.id, 'slot')) this.launch(q.id);
    }
  }

  /* ------------------------------------------------------------ the turns */

  private turnEnded(e: TurnCompleted): void {
    this.wakeEnded(e);
    const th = this.ctx.s.threads.get(e.threadId);
    if (!th) return;
    if (!th.task) {
      this.scheduleWake(th.id);
      // its agent may be what a queued side thread waits for: free once this turn has let go of it
      setImmediate(() => { try { this.pump(); } catch (err) { this.ctx.log.warn('side threads after a turn', errMsg(err)); } });
      return;
    }
    const id = th.id;
    // what it used and how many turns it took, whatever comes next
    const usage = e.usage ? { inputTokens: (th.task.usage?.inputTokens ?? 0) + e.usage.inputTokens, outputTokens: (th.task.usage?.outputTokens ?? 0) + e.usage.outputTokens } : th.task.usage;
    const task = this.patch(id, { ...(usage ? { usage } : {}), turns: th.task.turns + (e.status === 'cancelled' ? 0 : 1) })!.task!;
    // its own side threads report to it too: they may wake it now its turn is over
    this.scheduleWake(id);
    const state = taskState({ task });
    if (isEnded(state) || this.closing.has(id)) { this.closeSoon(id); this.pump(); return; }
    // something else waits on it (a message): that turn runs, and this goes on after it
    if (this.ctx.s.chat.hasQueued(id)) return;
    if (state === 'blocked' || state === 'queued') return;
    if (state === 'waiting') this.tryMove(id, 'answered');
    const bot = this.ctx.s.bots.get(th.botId);
    if (!bot || this.timeUp(task.rootId, bot)) return;
    if (e.status === 'error') {
      if (this.ctx.deps.cloud && e.message.error === t('main.chat.cloudBusy', { count: this.ctx.deps.cloud.maxLiveSessions })) {
        // the cloud computer had no agent left: it waits for a slot, and never fails for that
        if (this.tryMove(id, 'busy')) this.pump();
        return;
      }
      const n = (this.crashes.get(id) ?? 0) + 1;
      this.crashes.set(id, n);
      if (n <= CRASH_RETRIES) { this.scheduleTurn(id); return; }
      this.crashes.delete(id);
      this.report(id, 'failed', t('main.threads.agentStopped', { error: e.message.error ?? '' }));
      return;
    }
    this.crashes.delete(id);
    if (this.overBudget(task.rootId, bot)) { this.budgetHit(task.rootId); return; }
    const quiet = (this.quiet.get(id) ?? 0) + (e.status === 'complete' ? 1 : 0);
    this.quiet.set(id, quiet);
    if (task.turns >= task.maxTurns) { this.report(id, 'failed', t('main.threads.outOfTurns', { count: task.maxTurns }), this.lastWords(e.message)); return; }
    if (task.until && Date.now() >= task.until) { this.report(id, 'failed', t('main.threads.outOfTime'), this.lastWords(e.message)); return; }
    if (quiet >= QUIET_TURNS_MAX) { this.report(id, 'failed', t('main.threads.noReport'), this.lastWords(e.message)); return; }
    this.tryMove(id, 'turn');
    this.scheduleTurn(id);
  }

  /** a side thread's last reply, to go with a report AppuBot makes for it */
  private lastWords(m: Message): string | undefined {
    const text = m.parts.flatMap((p) => (p.type === 'text' && !p.said ? [p.text] : [])).join('\n').trim();
    return text ? text.slice(0, 1500) : undefined;
  }

  /** A side thread's next turn of AppuBot's own, `ms` from now, if it is still working and free then. */
  private scheduleTurn(id: string, ms = this.ctx.deps.goalGapMs ?? GOAL_GAP_MS): void {
    this.unschedule(id);
    const timer = setTimeout(() => {
      this.turnTimers.delete(id);
      const th = this.ctx.s.threads.get(id);
      if (!th?.task || taskState(th) !== 'working' || this.ctx.s.chat.hasWork(id)) return;
      try { this.ctx.s.chat.ownTurn(id, taskContinuePrompt({ turns: th.task.turns, maxTurns: th.task.maxTurns, quiet: this.quiet.get(id) ?? 0 })); } catch (e) {
        this.ctx.log.warn(`side thread ${id}: its next turn failed to start`, errMsg(e));
        this.report(id, 'failed', t('main.threads.couldntStart'));
      }
    }, ms);
    timer.unref?.();
    this.turnTimers.set(id, timer);
  }

  private unschedule(id: string): void {
    const timer = this.turnTimers.get(id);
    if (timer) clearTimeout(timer);
    this.turnTimers.delete(id);
  }

  /** An ended side thread's agent is let go, once the turn it may be in has ended. */
  private closeSoon(id: string): void {
    this.unschedule(id);
    this.quiet.delete(id);
    this.crashes.delete(id);
    if (this.ctx.s.chat.hasWork(id)) { this.closing.add(id); return; }
    this.closing.delete(id);
    void this.ctx.s.chat.closeThread(id).catch((e) => this.ctx.log.warn(`closing side thread ${id} failed`, errMsg(e)));
  }

  /** A side thread's status moved (an approval or question waits for the person, or was answered): its state follows. */
  private statusChanged(th: Thread): void {
    if (!th.task) return;
    const state = taskState(th);
    if (th.status === 'waiting' && state === 'working') this.tryMove(th.id, 'wait');
    else if (th.status === 'running' && state === 'waiting') this.tryMove(th.id, 'answered');
  }

  /** The person wrote in a side thread: an ended one runs again, a blocked one goes on, a queued one starts. */
  private written(m: Message): void {
    if (m.role !== 'user' || (m.via !== 'desktop' && m.via !== 'mobile' && m.via !== 'channel')) return;
    const th = this.ctx.s.threads.get(m.threadId);
    if (!th?.task) return;
    const state = taskState(th);
    this.quiet.delete(th.id);
    this.unschedule(th.id);
    if (isEnded(state)) this.reopen(th.id, false);
    else if (state === 'blocked') this.tryMove(th.id, 'unblock');
    else if (state === 'queued') this.tryMove(th.id, 'slot');
  }

  /* ------------------------------------------------------------- reports */

  /**
   * A side thread's report: its state moves and is saved, the report goes into the outbox (on disk), an ended thread's
   * agent is let go with everything still running under it, then the card is posted and the parent woken.
   */
  private report(id: string, status: 'done' | 'failed' | 'blocked' | 'question' | 'stopped', summary: string, lastWords?: string, files?: string[]): void {
    const th = this.ctx.s.threads.require(id);
    if (!th.task) throw new RpcError('not_side_thread', 'This chat isn\'t a side thread');
    if (taskState(th) === 'waiting') this.tryMove(id, 'answered');
    const event: TaskEvent = status === 'done' ? 'done' : status === 'failed' ? 'fail' : status === 'blocked' ? 'block' : status === 'question' ? 'ask' : 'stop';
    const text = lastWords ? `${summary}\n\n${lastWords}` : summary;
    const now = Date.now();
    const moved = this.move(id, event, { report: { status, summary: text, ...(files?.length ? { files } : {}), at: now } });
    const rep: OutboxReport = { id: `rep_${id}_${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`, childId: id, parentId: th.task.parentId, status, summary: text, ...(files?.length ? { files } : {}), at: now, tries: 0 };
    this.outbox.update((o) => { o.reports.push(rep); });
    this.save();
    this.ctx.deps.taskStep?.('reported', rep.id);
    this.unschedule(id);
    if (isEnded(taskState(moved))) {
      this.stopUnder(id);
      this.closeSoon(id);
    }
    this.pump();
    this.post(rep.id);
    this.scheduleWake(rep.parentId);
  }

  /** A side thread's own word (`report_to_parent`). */
  agentReport(a: AgentContext, p: MethodParams<'agent.threads.report'>): MethodResult<'agent.threads.report'> {
    this.require();
    const th = this.side(a.threadId);
    this.reportable(th);
    this.report(th.id, p.status, p.summary.trim(), undefined, p.files);
    return { ok: true };
  }

  /** A side thread asks the thread that started it (`ask_parent`): blocked until it answers. */
  agentAsk(a: AgentContext, p: MethodParams<'agent.threads.ask'>): MethodResult<'agent.threads.ask'> {
    this.require();
    const th = this.side(a.threadId);
    this.reportable(th);
    this.report(th.id, 'question', p.question.trim());
    return { ok: true };
  }

  private side(id: string): Thread {
    const th = this.ctx.s.threads.require(id);
    if (!th.task) throw new RpcError('not_side_thread', 'This chat isn\'t a side thread: only a side thread reports to (or asks) the thread that started it.');
    return th;
  }

  private reportable(th: Thread): void {
    const state = taskState(th);
    if (isEnded(state) || state === 'queued') throw new RpcError('ended', 'This side thread has ended: nothing more goes to the thread that started it.');
    if (state === 'blocked') this.tryMove(th.id, 'unblock');
  }

  private cardText(r: Pick<OutboxReport, 'summary' | 'files'>): string {
    return r.files?.length ? `${r.summary}\n${r.files.join('\n')}` : r.summary;
  }

  /**
   * The report's card in the parent's chat: a line of AppuBot's own (`via: 'system'`) whose `system` part carries it
   * (`TaskReportRef`); its text is the summary, which apps without the card show. Never twice: a part with its id
   * already there counts as posted.
   */
  private post(reportId: string): void {
    const threads = this.ctx.s.threads;
    const rep = this.outbox.get().reports.find((r) => r.id === reportId);
    if (!rep || rep.posted) return;
    const parent = threads.get(rep.parentId);
    if (!parent) { rep.consumed = Date.now(); this.save(); return; }
    const there = threads.messages(parent.id, { limit: 500 }).some((m) => m.parts.some((p) => p.type === 'system' && p.task?.reportId === rep.id));
    if (!there) {
      const child = threads.get(rep.childId);
      const ref: TaskReportRef = {
        threadId: rep.childId, reportId: rep.id, status: rep.status, title: child?.title ?? '',
        ...(child ? { providerId: child.providerId, ...(child.modelId ? { modelId: child.modelId } : {}) } : {}),
        ...(child?.task ? { tookMs: Math.max(0, rep.at - child.task.startedAt) } : {}),
      };
      const newest = threads.messages(parent.id, { limit: 1 }).at(-1)?.createdAt ?? 0;
      const at = Math.max(Date.now(), newest + 1);
      const part: Part = { type: 'system', text: this.cardText(rep), level: rep.status === 'failed' ? 'error' : 'info', task: ref };
      threads.addMessage({ id: newId('msg'), threadId: parent.id, role: 'agent', parts: [part], status: 'complete', via: 'system', createdAt: at, updatedAt: at });
      threads.flush(parent.id);
    }
    rep.posted = Date.now();
    this.save();
    this.ctx.deps.taskStep?.('posted', rep.id);
  }

  /* ----------------------------------------------------------------- wake */

  /** The parent's wake, `ms` from now (reports that come meanwhile go with it). */
  private scheduleWake(parentId: string, ms = this.ctx.deps.goalGapMs ?? GOAL_GAP_MS): void {
    if (this.wakeTimers.has(parentId)) return;
    if (!this.outbox.get().reports.some((r) => r.parentId === parentId && r.posted && !r.consumed)) return;
    const timer = setTimeout(() => {
      this.wakeTimers.delete(parentId);
      try { this.wake(parentId); } catch (e) { this.ctx.log.warn(`waking ${parentId} failed`, errMsg(e)); }
    }, ms);
    timer.unref?.();
    this.wakeTimers.set(parentId, timer);
  }

  /**
   * Wakes a thread with its side threads' reports, once nothing holds it: a turn running or waiting there (it is tried
   * again when that ends), an approval or question waiting for the person, its own ended state, or its `wait_threads`
   * condition (waiting for all, and some still go) unless a report needs it now. The last wake of a chat's tree
   * notifies like any reply to the person; the ones before it are quiet.
   */
  private wake(parentId: string): void {
    const parent = this.ctx.s.threads.get(parentId);
    const reps = this.outbox.get().reports.filter((r) => r.parentId === parentId && r.posted && !r.consumed);
    if (!reps.length || this.wakes.has(parentId)) return;
    if (!parent) { this.consume(reps.map((r) => r.id)); return; }
    const chat = this.ctx.s.chat;
    if (chat.hasWork(parentId) || parent.status === 'waiting' || chat.listPermissions().some((p) => p.threadId === parentId)) return;
    if (parent.task && isEnded(taskState(parent))) return;
    const now = Date.now();
    const later = Math.max(0, ...reps.map((r) => (r.retryAt ?? 0) - now));
    if (later > 0) { this.scheduleWake(parentId, later); return; }
    const all = this.all();
    const wait = this.outbox.get().waits[parentId];
    if (!reps.some((r) => URGENT.has(r.status)) && wait?.until === 'all') {
      const ids = wait.ids ?? childrenOf(all, parentId).map((c) => c.id);
      if (ids.some((id) => isLiveTask(all.find((t) => t.id === id)))) return;
    }
    const live = liveUnder(all, parentId);
    const providers = this.ctx.s.providers.list();
    const text = renderReports(reps.map((r) => {
      const child = all.find((t) => t.id === r.childId);
      const agent = child ? providers.find((p) => p.id === child.providerId)?.name ?? child.providerId : undefined;
      return {
        threadId: r.childId, title: child?.title ?? r.childId, status: r.status, summary: r.summary, ...(r.files ? { files: r.files } : {}),
        ...(agent ? { agent } : {}), ...(child?.modelId ? { model: child.modelId } : {}), ...(child?.task ? { tookMs: Math.max(0, r.at - child.task.startedAt) } : {}),
      };
    }), { live, again: reps.some((r) => !!r.woke) });
    this.outbox.update((o) => { for (const r of o.reports) if (reps.some((x) => x.id === r.id)) r.woke = now; delete o.waits[parentId]; });
    this.save();
    let messageId: string;
    try {
      messageId = chat.ownTurn(parentId, text, { notify: !parent.task && live === 0 });
    } catch (e) {
      this.ctx.log.warn(`waking ${parentId} with side-thread reports failed`, errMsg(e));
      this.wakeFailed(parentId, reps.map((r) => r.id));
      return;
    }
    this.wakes.set(parentId, { messageId, ids: reps.map((r) => r.id) });
    this.ctx.deps.taskStep?.('woke', parentId);
  }

  /** A wake turn ended: complete consumes its reports; otherwise they are tried again, then the person hears of it. */
  private wakeEnded(e: TurnCompleted): void {
    const w = this.wakes.get(e.threadId);
    if (!w || w.messageId !== e.message.id) return;
    this.wakes.delete(e.threadId);
    if (e.status === 'complete') this.consume(w.ids);
    else this.wakeFailed(e.threadId, w.ids);
  }

  private wakeFailed(parentId: string, ids: string[]): void {
    const now = Date.now();
    let gaveUp = false;
    this.outbox.update((o) => {
      for (const r of o.reports) {
        if (!ids.includes(r.id) || r.consumed) continue;
        r.tries++;
        if (r.tries > WAKE_RETRY_MS.length) { r.consumed = now; gaveUp = true; } else r.retryAt = now + WAKE_RETRY_MS[r.tries - 1]!;
      }
    });
    this.save();
    if (gaveUp) this.tellPerson(parentId, t('main.threads.reportsStuck'));
    this.scheduleWake(parentId);
  }

  private consume(ids: string[]): void {
    const now = Date.now();
    this.outbox.update((o) => { for (const r of o.reports) if (ids.includes(r.id) && !r.consumed) r.consumed = now; });
    this.save();
  }

  /** A notice in a chat that needs the person: a line there, and a needs-you notice on their devices. */
  private tellPerson(threadId: string, text: string): void {
    const th = this.ctx.s.threads.get(threadId);
    if (!th) return;
    this.ctx.s.chat.appendPart(threadId, { type: 'system', text, level: 'warning' });
    const bot = this.ctx.s.bots.get(th.botId);
    if (bot) this.ctx.s.notifications.notify({ title: bot.name, body: text, threadId, level: 'warning', push: { kind: 'needs-you', botId: bot.id, botName: bot.name, text } });
  }

  /** `wait_threads`: what the caller waits for before it is woken (it ends its turn now). */
  agentWait(a: AgentContext, p: MethodParams<'agent.threads.wait'>): MethodResult<'agent.threads.wait'> {
    this.require();
    const caller = this.ctx.s.threads.require(a.threadId);
    const all = this.all();
    for (const id of p.threadIds ?? []) this.inTree(caller, id, all);
    const ids = p.threadIds ?? childrenOf(all, caller.id).filter(isLiveTask).map((c) => c.id);
    this.outbox.update((o) => { o.waits[caller.id] = { ...(p.threadIds ? { ids: p.threadIds } : {}), until: p.until, at: Date.now() }; });
    this.save();
    this.scheduleWake(caller.id);
    return { waiting: ids.filter((id) => isLiveTask(all.find((t) => t.id === id))).length };
  }

  /* ------------------------------------------------------- stop & delete */

  /**
   * Stops a thread's side threads that are still going, at every depth (and the thread itself when it is one). `by:
   * 'person'` on a side thread reports "stopped by you" to its parent; everything else stops without a report.
   */
  private stopTree(id: string, o: { by: 'person' | 'bot' | 'cap'; summary?: string }): string[] {
    const th = this.ctx.s.threads.get(id);
    if (!th) return [];
    const stopped: string[] = [];
    if (th.task && isLiveTask(th)) {
      stopped.push(id, ...treeOf(this.all(), id).filter(isLiveTask).map((t) => t.id));
      if (o.by === 'person') this.report(id, 'stopped', t('main.threads.stoppedByYou'));
      else {
        this.tryMove(id, 'stop', o.summary ? { report: { status: 'stopped', summary: o.summary, at: Date.now() } } : {});
        this.stopUnder(id);
        this.closeSoon(id);
      }
    } else stopped.push(...this.stopUnder(id));
    this.pump();
    return stopped;
  }

  /** everything still going under a thread stops (no reports: what they would report to stops too) */
  private stopUnder(id: string, summary?: string): string[] {
    const out: string[] = [];
    for (const t of treeOf(this.all(), id).reverse()) {
      if (!isLiveTask(t)) continue;
      if (this.tryMove(t.id, 'stop', summary ? { report: { status: 'stopped', summary, at: Date.now() } } : {})) {
        out.push(t.id);
        this.closeSoon(t.id);
      }
    }
    return out;
  }

  /**
   * The person pressed Stop in a chat (`chat.cancel`, just before its turn is cancelled): a side thread stops with
   * everything under it and reports "stopped by you"; a chat stops its whole tree. Reports it had still to read (a
   * wake turn this cuts short included) count as read.
   */
  personStopped(threadId: string): void {
    if (!this.on) return;
    const th = this.ctx.s.threads.get(threadId);
    if (!th) return;
    const w = this.wakes.get(threadId);
    this.wakes.delete(threadId);
    const timer = this.wakeTimers.get(threadId);
    if (timer) { clearTimeout(timer); this.wakeTimers.delete(threadId); }
    const unread = this.outbox.get().reports.filter((r) => r.parentId === threadId && !r.consumed).map((r) => r.id);
    if (w || unread.length) this.consume([...(w?.ids ?? []), ...unread]);
    this.stopTree(threadId, { by: th.task ? 'person' : 'bot' });
  }

  /** A thread is about to be deleted: the side threads under it go first (and stop running). */
  async beforeDelete(id: string): Promise<void> {
    const threads = this.ctx.s.threads;
    const th = threads.get(id);
    if (!th) return;
    if (th.task) this.gone.add(id);
    this.unschedule(id);
    const under = treeOf(this.all(), id);
    for (const t of under) { this.gone.add(t.id); this.unschedule(t.id); }
    for (const t of [...under].reverse()) {
      if (threads.get(t.id)) await threads.delete(t.id).catch((e) => this.ctx.log.warn(`deleting side thread ${t.id} failed`, errMsg(e)));
    }
    const ids = new Set([id, ...under.map((t) => t.id)]);
    this.outbox.update((o) => {
      o.reports = o.reports.filter((r) => !ids.has(r.childId) && !ids.has(r.parentId));
      for (const k of Object.keys(o.waits)) if (ids.has(k)) delete o.waits[k];
      delete o.trees[id];
    });
    this.save();
    if (th.task && this.on) {
      const rootId = th.task.rootId;
      setImmediate(() => { try { this.recount(rootId); this.pump(); } catch (e) { this.ctx.log.warn('side threads after a delete', errMsg(e)); } });
    }
  }

  /* ------------------------------------------------------------- the caps */

  /** A tree past its time: everything in it stops, and the person hears of it once. */
  private timeUp(rootId: string, bot: Bot): boolean {
    const tree = this.tree(rootId);
    const hours = this.caps(bot).hours;
    if (!tree || Date.now() < tree.since + hours * 3_600_000) return false;
    const text = t('main.threads.treeTime', { count: hours });
    this.stopUnder(rootId, text);
    if (!tree.timeHit) {
      this.outbox.update((o) => { o.trees[rootId] = { ...tree, timeHit: Date.now() }; });
      this.save();
      this.tellPerson(rootId, text);
    }
    this.pump();
    return true;
  }

  /** A tree at its usage cap: what runs stops as its turn ends, nothing queued starts, and the person hears once. */
  private budgetHit(rootId: string): void {
    const text = t('main.threads.budget');
    this.stopUnder(rootId, text);
    const tree = this.tree(rootId) ?? { since: Date.now() };
    if (!tree.budgetHit) {
      this.outbox.update((o) => { o.trees[rootId] = { ...tree, budgetHit: Date.now() }; });
      this.save();
      this.tellPerson(rootId, text);
    }
  }

  /* ------------------------------------------------------- the person */

  /** The person's buttons on a side thread (`threads.task`): stop it and what's under it, try a failed one again, reopen an ended one. */
  act(id: string, action: 'stop' | 'retry' | 'reopen'): Thread {
    this.require();
    const th = this.side(id);
    const state = taskState(th);
    if (action === 'stop') {
      if (!isLiveTask(th)) throw new RpcError('invalid_params', t('main.threads.cantNow'));
      this.stopTree(id, { by: 'person' });
      void this.ctx.s.chat.cancel(id).catch(() => undefined);
    } else {
      if (action === 'retry' ? state !== 'failed' : !isEnded(state)) throw new RpcError('invalid_params', t('main.threads.cantNow'));
      this.reopen(id, true);
    }
    return this.ctx.s.threads.require(id);
  }

  /**
   * An ended side thread runs again: a few more turns when it had used its own, more usage for its tree when that had
   * hit its cap (the person keeps it going), a new run of time when that was out. `go`: AppuBot sends it on now (else
   * a message just written does).
   */
  private reopen(id: string, go: boolean): void {
    const th = this.ctx.s.threads.require(id);
    const task = th.task!;
    const bot = this.ctx.s.bots.require(th.botId);
    const now = Date.now();
    this.outbox.update((o) => {
      const tree = o.trees[task.rootId] ?? { since: now };
      if (this.overBudget(task.rootId, bot)) Object.assign(tree, { extraTokens: (tree.extraTokens ?? 0) + this.caps(bot).tokens, budgetHit: undefined });
      if (tree.timeHit || now >= tree.since + this.caps(bot).hours * 3_600_000) Object.assign(tree, { since: now, timeHit: undefined });
      o.trees[task.rootId] = tree;
    });
    this.save();
    this.quiet.delete(id);
    this.crashes.delete(id);
    this.closing.delete(id);
    this.move(id, 'reopen', {
      ...(task.turns >= task.maxTurns ? { maxTurns: task.turns + MORE_TURNS } : {}),
      ...(task.until && task.until <= now ? { until: now + 3_600_000 } : {}),
    });
    if (go) this.scheduleTurn(id, 0);
  }

  /* -------------------------------------------------- what a bot can see */

  /** a thread `caller` may act on: one under it (the chat at the top sees its whole tree) */
  private inTree(caller: Thread, id: string, all = this.all()): Thread {
    const found = treeOf(all, caller.id).find((x) => x.id === id);
    if (!found) throw new RpcError('not_in_tree', `Thread ${id} isn't one of your side threads (or theirs).`);
    return found;
  }

  private summary(th: Thread): AgentThreadSummary {
    const task = th.task!;
    return {
      threadId: th.id, parentId: task.parentId, depth: task.depth, title: th.title, state: taskState(th) ?? 'working',
      agent: th.providerId, ...(th.modelId ? { model: th.modelId } : {}), ...(th.effortId ? { effort: th.effortId } : {}),
      turns: task.turns, tookSeconds: Math.max(0, Math.round(((task.endedAt ?? Date.now()) - task.startedAt) / 1000)), lastLine: th.lastMessagePreview ?? '',
      ...(task.report ? { report: task.report } : {}), live: task.live, total: task.total,
    };
  }

  /** `list_threads`: its own side threads, or everything under it. */
  agentList(a: AgentContext, p: MethodParams<'agent.threads.list'>): MethodResult<'agent.threads.list'> {
    this.require();
    const caller = this.ctx.s.threads.require(a.threadId);
    const all = this.all();
    const list = p.scope === 'tree' ? treeOf(all, caller.id) : childrenOf(all, caller.id);
    return list.filter((x) => !p.state || taskState(x) === p.state).map((x) => this.summary(x));
  }

  /** `read_thread`: a side thread's latest messages, as text. */
  agentRead(a: AgentContext, p: MethodParams<'agent.threads.read'>): MethodResult<'agent.threads.read'> {
    this.require();
    const threads = this.ctx.s.threads;
    const target = this.inTree(threads.require(a.threadId), p.threadId);
    const page = threads.messages(target.id, { ...(p.before ? { before: p.before } : {}), limit: p.last });
    const first = page[0];
    return {
      thread: this.summary(target),
      messages: page.map((m) => ({
        role: m.role === 'user' ? 'user' as const : 'agent' as const,
        text: m.parts.flatMap((x) => (x.type === 'text' ? [x.text] : x.type === 'system' ? [`(${x.text})`] : [])).join('\n').slice(0, 4000),
        tools: m.parts.flatMap((x) => (x.type === 'tool_call' ? [`${x.title} (${x.status})`] : [])).slice(0, 30),
        at: m.createdAt,
      })),
      hasMore: !!first && threads.messages(target.id, { before: first.createdAt, limit: 1 }).length > 0,
    };
  }

  /** `message_thread`: a message from the bot to one of its side threads (to an ended one only with `reopen`). */
  agentMessage(a: AgentContext, p: MethodParams<'agent.threads.message'>): MethodResult<'agent.threads.message'> {
    this.require();
    const caller = this.ctx.s.threads.require(a.threadId);
    const target = this.inTree(caller, p.threadId);
    const state = taskState(target);
    if (isEnded(state) && !p.reopen) throw new RpcError('ended', 'That side thread has ended. Pass reopen: true to send it on again.');
    if (state === 'queued') {
      // not started yet: the message goes with its brief
      this.patch(target.id, { brief: `${target.task!.brief}\n\n${p.text.trim()}` });
      return { delivered: 'queued' };
    }
    if (isEnded(state)) this.reopen(target.id, false);
    else if (state === 'blocked') this.tryMove(target.id, 'unblock');
    this.quiet.delete(target.id);
    this.unschedule(target.id);
    const bot = this.ctx.s.bots.require(caller.botId);
    const busy = this.ctx.s.chat.hasWork(target.id);
    this.ctx.s.chat.send({ threadId: target.id, text: p.text, attachments: [], images: [] }, 'bot', { quiet: true, from: { botId: bot.id, name: bot.name } });
    return { delivered: busy ? 'queued' : 'now' };
  }

  /** `update_thread`: another agent, model or effort for one of its side threads, from its next turn. */
  async agentUpdate(a: AgentContext, p: MethodParams<'agent.threads.update'>): Promise<MethodResult<'agent.threads.update'>> {
    this.require();
    const threads = this.ctx.s.threads;
    const target = this.inTree(threads.require(a.threadId), p.threadId);
    const bot = this.ctx.s.bots.require(target.botId);
    const agent = p.agent ?? target.providerId;
    const pick = this.pick(bot, target, { agent, model: p.model ?? (agent === target.providerId ? target.modelId : undefined), effort: p.effort });
    const chat = this.ctx.s.chat;
    if (pick.agent !== target.providerId) {
      const known = threads.list({ limit: 10_000 }).find((x) => x.providerId === pick.agent && (x.models.length || x.modes.length));
      threads.update(target.id, {
        providerId: pick.agent, acpSessionId: undefined, fallback: undefined, modelId: pick.model, effortId: pick.effort, fast: false, modelOptions: [],
        modes: known?.modes ?? [], models: known?.models ?? [], efforts: threads.knownEfforts(pick.agent, pick.model), commands: known?.commands ?? [],
        ...(target.modeId ? { modeId: toOfferedMode(pick.agent, permissionChoice(target.providerId, target.modeId)) } : {}),
      }, false);
      threads.persist(target.id);
      // the agent up now is the old one: let go while idle (a busy one is replaced before its next turn)
      if (!chat.hasWork(target.id)) await chat.closeThread(target.id).catch(() => undefined);
    } else {
      if (p.model && pick.model && pick.model !== target.modelId) await chat.inOrder(target.id, () => chat.setModel(target.id, pick.model!));
      if (p.effort && pick.effort) await chat.inOrder(target.id, () => chat.setEffort(target.id, pick.effort!));
    }
    const now = threads.require(target.id);
    return { agent: now.providerId, ...(now.modelId ? { model: now.modelId } : {}), ...(now.effortId ? { effort: now.effortId } : {}) };
  }

  /** `stop_thread`: one of its side threads stops, with everything under it. */
  agentStop(a: AgentContext, p: MethodParams<'agent.threads.stop'>): MethodResult<'agent.threads.stop'> {
    this.require();
    const target = this.inTree(this.ctx.s.threads.require(a.threadId), p.threadId);
    return { stopped: this.stopTree(target.id, { by: 'bot', ...(p.reason ? { summary: p.reason } : {}) }) };
  }

  /** `list_agents`: what a side thread can run on, its models, and how much of its plan is left. */
  agentAgents(a: AgentContext): MethodResult<'agent.threads.agents'> {
    this.require();
    const bot = this.ctx.s.bots.require(a.botId);
    const limits = this.ctx.s.limits.list(this.ctx.s.logins.scopeOfBot(bot));
    const catalog = this.ctx.s.providers.catalog;
    return this.ctx.s.providers.list()
      .filter((p) => p.installed && p.enabled && (!this.onlyOwn() || p.id === bot.providerId))
      .map((p): AgentThreadAgent => {
        const windows = limits.find((l) => l.providerId === p.id)?.windows ?? [];
        const left = windows.length ? Math.max(0, Math.min(100, ...windows.map((w) => 100 - w.usedPercent))) : undefined;
        return {
          agent: p.id, name: p.name, signedIn: p.auth?.state !== 'logged_out' && p.authStatus !== 'needs_auth', own: p.id === bot.providerId,
          models: (catalog.get([p.id])[0]?.models ?? []).map((m) => ({ id: m.id, name: m.name, efforts: m.efforts?.map((e) => e.id) ?? [], isDefault: !!m.isDefault })),
          ...(left !== undefined ? { limitLeft: Math.round(left) } : {}),
          pays: p.id === APPUBOT_AI_PROVIDER_ID ? 'credit' : isFreeAgent(p.id) ? 'free' : 'plan',
        };
      });
  }

  /* -------------------------------------------------------------- restart */

  /**
   * After a restart: side threads whose parent is gone stop, statuses follow the saved states again (the launch set
   * every thread idle), reports not posted yet are posted, side threads that were working carry on (an approval they
   * waited for is asked again by the agent), queued ones start as slots allow, and parents with reports unread are
   * woken (the prompt says they may have read some already).
   */
  private resume(): void {
    const threads = this.ctx.s.threads;
    const chat = this.ctx.s.chat;
    const ids = new Set(this.all().map((x) => x.id));
    for (const x of this.all()) {
      if (!x.task || !isLiveTask(x) || ids.has(x.task.parentId)) continue;
      this.ctx.log.info(`side thread ${x.id}: its parent is gone; stopping it`);
      this.stopTree(x.id, { by: 'cap' });
    }
    for (const r of [...this.outbox.get().reports]) if (!r.posted && !r.consumed) this.post(r.id);
    for (const x of this.all()) {
      if (!x.task) continue;
      if (taskState(x) === 'waiting' && !chat.hasWork(x.id)) this.tryMove(x.id, 'answered');
      const now = threads.get(x.id)!;
      const s = taskState(now)!;
      if (chat.hasWork(x.id)) continue;
      if (now.status !== threadStatusOf(s)) threads.update(x.id, { status: threadStatusOf(s) }, false);
      if (s !== 'working') continue;
      try {
        if (threads.isEmpty(x.id)) this.launch(x.id);
        else chat.ownTurn(x.id, RESUME_PROMPT);
      } catch (e) { this.ctx.log.warn(`side thread ${x.id} couldn't carry on`, errMsg(e)); }
    }
    this.pump();
    for (const p of new Set(this.outbox.get().reports.filter((r) => r.posted && !r.consumed).map((r) => r.parentId))) this.scheduleWake(p, 0);
  }
}
