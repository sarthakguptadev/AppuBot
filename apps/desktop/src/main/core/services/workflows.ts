/**
 * Workflows (protocol `workflows.ts`): named lists of steps that run on their own, kept in `<dataDir>/workflows.json`
 * with their runs in `<dataDir>/workflow-runs.json` (`JsonFile`: atomic writes), the newest `WORKFLOW_RUNS_KEPT` a
 * workflow.
 *
 * A run starts by hand, on its workflow's schedule (croner, as routines), or again from where it ended (retry). One run
 * of a workflow goes at a time; one started meanwhile waits its turn (`queued`), up to `WORKFLOW_QUEUE_MAX`, and is
 * never dropped. Its steps run in order, each status move through workflowMachine.ts:
 * - `ask`: a turn of the bot in a thread of the step's own (`Thread.workflow`: never the bot's current chat), its
 *   prompt named after the workflow and quiet (no notice when it ends). The reply is the step's output. A turn that
 *   errs or runs past its timeout fails the try; the step tries again after `WORKFLOW_RETRY_WAIT_MS` while it has
 *   retries left, then fails, and the run stops there unless the step carries on (`onFail`).
 * - `approval`: the run waits for the person (a notice, and the Workflows page), until it expires if it may.
 * - `notify`: a notice to the person. `wait`: a timer.
 * A run that ends archives its steps' threads, and a failed one tells the person once. After a restart a step that
 * was mid-turn counts as a failed try, and waits, tries again and approvals' expiries go on from their saved times.
 */
import { join } from 'node:path';
import { Cron } from 'croner';
import {
  WORKFLOWS_MAX, WORKFLOW_OUTPUT_MAX, WORKFLOW_QUEUE_MAX, WORKFLOW_RETRY_WAIT_MS, WORKFLOW_RUNS_KEPT, WORKFLOW_TIMEOUT_DEFAULT_MIN,
  WorkflowRunSchema, WorkflowSchema, isLiveRun, newId,
  type MethodParams, type Workflow, type WorkflowRun, type WorkflowStep, type WorkflowStepRun, type WorkflowTokens,
} from '@appubot/protocol';
import { dryRunSteps, replyTextOf, workflowStepProblem, workflowStepText } from '@appubot/chat-core';
import type { CoreCtx } from '../context';
import { JsonFile } from '../store';
import { errMsg, notFound, RpcError } from '../util';
import { t } from '../i18n';
import type { TurnCompleted } from './chat';
import { validateCron } from './routines';
import { nextRunStatus, nextStepStatus, type RunEvent, type StepEvent } from './workflowMachine';

const FILE = 'workflows.json';
const RUNS_FILE = 'workflow-runs.json';

type Timer = ReturnType<typeof setTimeout>;
/** an ask step's turn going: which run and step it is for */
interface Turn { runId: string; index: number; threadId: string; timer: Timer; timedOut?: boolean }

const clip = (s: string): string => (s.length > WORKFLOW_OUTPUT_MAX ? s.slice(0, WORKFLOW_OUTPUT_MAX) : s);
const addTokens = (a: WorkflowTokens | undefined, b: WorkflowTokens | undefined): WorkflowTokens | undefined =>
  (a || b ? { input: (a?.input ?? 0) + (b?.input ?? 0), output: (a?.output ?? 0) + (b?.output ?? 0) } : undefined);

export class WorkflowsService {
  private file: JsonFile<Workflow[]>;
  private runsFile: JsonFile<WorkflowRun[]>;
  private jobs = new Map<string, Cron>();
  /** a step's timer (a wait's end, a try again, an approval's expiry), by `<runId>:<index>` */
  private timers = new Map<string, Timer>();
  /** ask steps' turns going, by the reply's message id */
  private turns = new Map<string, Turn>();
  private started = false;
  private offTurn: (() => void) | null = null;

  constructor(private ctx: CoreCtx) {
    const workflows = (raw: unknown) => (Array.isArray(raw) ? raw : []).flatMap((w) => { const p = WorkflowSchema.safeParse(w); return p.success ? [p.data] : []; });
    const runs = (raw: unknown) => (Array.isArray(raw) ? raw : []).flatMap((r) => { const p = WorkflowRunSchema.safeParse(r); return p.success ? [p.data] : []; });
    this.file = new JsonFile<Workflow[]>(join(ctx.paths.dataDir, FILE), () => [], 150, ctx.log, workflows);
    this.runsFile = new JsonFile<WorkflowRun[]>(join(ctx.paths.dataDir, RUNS_FILE), () => [], 150, ctx.log, runs);
  }

  /* ------------------------------------------------------------ workflows */

  list(): Workflow[] { return this.file.get(); }

  private require(id: string): Workflow {
    const w = this.list().find((x) => x.id === id);
    if (!w) throw notFound('Workflow', id);
    return w;
  }

  private save(w: Workflow, emit = true): Workflow {
    this.file.update((l) => (l.some((x) => x.id === w.id) ? l.map((x) => (x.id === w.id ? w : x)) : [...l, w]));
    if (emit) this.ctx.bus.emit('workflow.updated', w);
    return w;
  }

  private check(w: Pick<Workflow, 'trigger' | 'steps'>): void {
    if (w.trigger.kind === 'schedule') validateCron(w.trigger.cron);
    const ids = new Set<string>();
    for (const s of w.steps) {
      if (ids.has(s.id)) throw new RpcError('invalid_params', `Two steps have the id ${s.id}`);
      ids.add(s.id);
    }
  }

  create(p: MethodParams<'workflows.create'>): Workflow {
    if (this.list().length >= WORKFLOWS_MAX) throw new RpcError('invalid_params', t('main.workflows.tooMany', { max: WORKFLOWS_MAX }));
    const now = Date.now();
    const w = WorkflowSchema.parse({ name: p.name?.trim() || t('main.workflows.untitled'), ...(p.enabled !== undefined ? { enabled: p.enabled } : {}), ...(p.trigger ? { trigger: p.trigger } : {}), steps: p.steps ?? [], id: newId('wfl'), createdAt: now, updatedAt: now });
    this.check(w);
    this.save(w, false);
    return this.schedule(w, true);
  }

  update(id: string, patch: MethodParams<'workflows.update'>['patch']): Workflow {
    const prev = this.require(id);
    const w = WorkflowSchema.parse({ ...prev, ...patch, ...(patch.name !== undefined ? { name: patch.name.trim() || prev.name } : {}), id, createdAt: prev.createdAt, updatedAt: Date.now() });
    this.check(w);
    this.save(w, false);
    return this.schedule(w, true);
  }

  delete(id: string): { ok: true } {
    this.require(id);
    for (const r of this.runsOf(id)) if (isLiveRun(r)) this.stopRun(r.id, false);
    this.jobs.get(id)?.stop();
    this.jobs.delete(id);
    this.file.update((l) => l.filter((x) => x.id !== id));
    this.runsFile.update((l) => l.filter((r) => r.workflowId !== id));
    this.ctx.bus.emit('workflow.deleted', { id });
    return { ok: true };
  }

  /** (Re)schedules a workflow's trigger and saves when it runs next. */
  private schedule(w: Workflow, emit = false): Workflow {
    this.jobs.get(w.id)?.stop();
    this.jobs.delete(w.id);
    let nextRunAt: number | undefined;
    if (this.started && w.enabled && w.trigger.kind === 'schedule') {
      try {
        const job = new Cron(w.trigger.cron.trim(), { protect: true, catch: (e) => this.ctx.log.error(`workflow ${w.name} failed to start`, errMsg(e)) }, () => this.due(w.id));
        this.jobs.set(w.id, job);
        nextRunAt = job.nextRun()?.getTime();
      } catch (e) {
        this.ctx.log.warn(`workflow ${w.name} has an invalid schedule`, errMsg(e));
      }
    }
    if (w.nextRunAt !== nextRunAt) {
      w = { ...w, nextRunAt };
      this.save(w, false);
    }
    if (emit) this.ctx.bus.emit('workflow.updated', w);
    return w;
  }

  /** A workflow's time came (croner): a run, unless the computer is paused or its queue is full. */
  due(id: string): void {
    const w = this.list().find((x) => x.id === id);
    if (!w) return;
    try {
      if (!this.ctx.s.system.cloudWorking()) this.ctx.log.info(`workflow ${w.name} skipped: the computer is ${this.ctx.s.system.cloudState()}`);
      else this.enqueue(w, { trigger: 'schedule' });
    } catch (e) {
      this.ctx.log.warn(`workflow ${w.name}: its scheduled run didn't start`, errMsg(e));
    }
    const next = this.jobs.get(id)?.nextRun()?.getTime();
    const now = this.list().find((x) => x.id === id);
    if (now && now.nextRunAt !== next) this.save({ ...now, nextRunAt: next });
  }

  /* ------------------------------------------------------------------ runs */

  private allRuns(): WorkflowRun[] { return this.runsFile.get(); }
  private runsOf(workflowId: string): WorkflowRun[] { return this.allRuns().filter((r) => r.workflowId === workflowId); }

  runs(id: string, limit = WORKFLOW_RUNS_KEPT): WorkflowRun[] {
    this.require(id);
    return this.runsOf(id).sort((a, b) => b.number - a.number).slice(0, limit);
  }

  private getRun(runId: string): WorkflowRun {
    const r = this.allRuns().find((x) => x.id === runId);
    if (!r) throw notFound('Run', runId);
    return r;
  }

  private putRun(r: WorkflowRun): WorkflowRun {
    this.runsFile.update((l) => (l.some((x) => x.id === r.id) ? l.map((x) => (x.id === r.id ? r : x)) : [...l, r]));
    this.ctx.bus.emit('workflow.run', r);
    return r;
  }

  private moveRun(runId: string, event: RunEvent, patch: Partial<WorkflowRun> = {}): WorkflowRun {
    const r = this.getRun(runId);
    return this.putRun({ ...r, ...patch, status: nextRunStatus(r.status, event) });
  }

  private moveStep(runId: string, index: number, event: StepEvent | null, patch: Partial<WorkflowStepRun> = {}): WorkflowRun {
    const r = this.getRun(runId);
    const s = r.stepRuns[index]!;
    const stepRuns = r.stepRuns.map((x, i) => (i === index ? { ...s, ...patch, status: event ? nextStepStatus(s.status, event) : s.status } : x));
    return this.putRun({ ...r, stepRuns, tokens: stepRuns.reduce<WorkflowTokens | undefined>((n, x) => addTokens(n, x.tokens), undefined) });
  }

  /** Run a workflow now (`dryRun`: walk it, asking nobody). */
  run(id: string, o: { input?: string; dryRun?: boolean } = {}): WorkflowRun {
    const w = this.require(id);
    if (!w.steps.length) throw new RpcError('invalid_params', t('main.workflows.noSteps'));
    return o.dryRun ? this.dryRun(w, o.input) : this.enqueue(w, { trigger: 'manual', input: o.input });
  }

  private nextNumber(workflowId: string): number {
    return this.runsOf(workflowId).reduce((n, r) => Math.max(n, r.number), 0) + 1;
  }

  private dryRun(w: Workflow, input?: string): WorkflowRun {
    const now = Date.now();
    const bots = new Map(this.ctx.s.bots.list().map((b) => [b.id, b.name]));
    const stepRuns = dryRunSteps(w.steps, { workflow: w.name, input, now, botName: (id) => bots.get(id) });
    const failed = stepRuns.some((s, i) => s.status === 'failed' && w.steps[i]!.onFail === 'stop');
    const run = WorkflowRunSchema.parse({
      id: newId('wfr'), workflowId: w.id, number: this.nextNumber(w.id), trigger: 'manual', ...(input ? { input } : {}), dryRun: true,
      status: failed ? 'failed' : 'done', name: w.name, steps: w.steps, stepRuns, createdAt: now, startedAt: now, endedAt: now,
      ...(failed ? { error: stepRuns.find((s) => s.status === 'failed')?.attempts[0]?.error } : {}),
    });
    this.putRun(run);
    this.prune(w.id);
    return run;
  }

  private enqueue(w: Workflow, o: { trigger: WorkflowRun['trigger']; input?: string }): WorkflowRun {
    const live = this.runsOf(w.id).filter(isLiveRun);
    if (live.length > WORKFLOW_QUEUE_MAX) throw new RpcError('busy', t('main.workflows.queueFull', { max: WORKFLOW_QUEUE_MAX }));
    const now = Date.now();
    const run = WorkflowRunSchema.parse({
      id: newId('wfr'), workflowId: w.id, number: this.nextNumber(w.id), trigger: o.trigger, ...(o.input ? { input: o.input } : {}),
      status: 'queued', name: w.name, steps: w.steps, stepRuns: w.steps.map((s) => ({ stepId: s.id, status: 'pending', attempts: [] })), createdAt: now,
    });
    this.putRun(run);
    this.noteLast(run);
    this.pump(w.id);
    return this.getRun(run.id);
  }

  /** The workflow's next run waiting its turn starts, when none of its runs is going. */
  private pump(workflowId: string): void {
    const runs = this.runsOf(workflowId);
    if (runs.some((r) => r.status === 'running' || r.status === 'waiting')) return;
    const next = runs.filter((r) => r.status === 'queued').sort((a, b) => a.number - b.number)[0];
    if (!next) return;
    this.moveRun(next.id, 'start', { startedAt: next.startedAt ?? Date.now() });
    this.noteLast(this.getRun(next.id));
    this.advance(next.id);
  }

  /** The run's next pending step starts; with none left the run is done. */
  private advance(runId: string): void {
    const r = this.getRun(runId);
    if (r.status !== 'running') return;
    if (r.stepRuns.some((s) => s.status === 'running' || s.status === 'waiting')) return;
    const index = r.stepRuns.findIndex((s) => s.status === 'pending');
    if (index < 0) { this.end(runId, 'done'); return; }
    this.startStep(runId, index);
  }

  private textOf(r: WorkflowRun, index: number): string | undefined {
    return workflowStepText(r.steps[index]!, { workflow: r.name, steps: r.steps.length, input: r.input, outputs: r.stepRuns.map((s) => s.output), index, now: Date.now() });
  }

  private startStep(runId: string, index: number): void {
    const r = this.moveStep(runId, index, 'start', { startedAt: Date.now() });
    const step = r.steps[index]!;
    switch (step.kind) {
      case 'ask': this.attempt(runId, index); return;
      case 'notify': {
        const text = this.textOf(r, index) ?? '';
        this.moveStep(runId, index, null, { sent: clip(text), attempts: [{ startedAt: Date.now(), endedAt: Date.now() }] });
        if (!text) { this.failed(runId, index, t('shared.workflow.empty'), true); return; }
        this.ctx.s.notifications.notify({ title: r.name, body: text, level: 'info' });
        this.moveStep(runId, index, 'done', { endedAt: Date.now() });
        this.advance(runId);
        return;
      }
      case 'wait': {
        const wakeAt = Date.now() + step.minutes * 60_000;
        this.moveStep(runId, index, 'wait', { wakeAt, attempts: [{ startedAt: Date.now() }] });
        this.moveRun(runId, 'wait');
        this.timer(runId, index, wakeAt);
        return;
      }
      case 'approval': {
        const text = this.textOf(r, index) ?? '';
        const wakeAt = step.expireHours ? Date.now() + step.expireHours * 3_600_000 : undefined;
        this.moveStep(runId, index, 'wait', { sent: clip(text), attempts: [{ startedAt: Date.now() }], ...(wakeAt ? { wakeAt } : {}) });
        this.moveRun(runId, 'wait');
        if (wakeAt) this.timer(runId, index, wakeAt);
        this.ctx.s.notifications.notify({ title: r.name, body: text || t('main.workflows.approvalWaiting'), level: 'info' });
      }
    }
  }

  /** One try of an ask step: its bot's turn in the step's thread. */
  private attempt(runId: string, index: number): void {
    const r = this.getRun(runId);
    const step = r.steps[index] as Extract<WorkflowStep, { kind: 'ask' }>;
    const s = r.stepRuns[index]!;
    this.moveStep(runId, index, null, { attempts: [...s.attempts, { startedAt: Date.now() }], wakeAt: undefined });
    const bots = new Map(this.ctx.s.bots.list().map((b) => [b.id, b.name]));
    const problem = workflowStepProblem(step, index, (id) => bots.get(id));
    if (problem) { this.failed(runId, index, problem, true); return; }
    const text = this.textOf(r, index)!;
    try {
      const threadId = s.threadId && this.ctx.s.threads.get(s.threadId) ? s.threadId : this.ctx.s.threads.create({ botId: step.botId, title: r.name, workflow: { id: r.workflowId, runId } }).id;
      this.moveStep(runId, index, null, { threadId, sent: clip(text) });
      const { agentMessageId } = this.ctx.s.chat.send({ threadId, text, attachments: [], images: [] }, 'routine', { quiet: true, routine: { id: r.workflowId, name: r.name } });
      const turn: Turn = {
        runId, index, threadId,
        timer: setTimeout(() => {
          turn.timedOut = true;
          try { void this.ctx.s.chat.cancel(threadId); } catch (e) { this.ctx.log.warn('workflow: stopping a turn that ran out of time failed', errMsg(e)); }
        }, (step.timeoutMin ?? WORKFLOW_TIMEOUT_DEFAULT_MIN) * 60_000),
      };
      turn.timer.unref?.();
      this.turns.set(agentMessageId, turn);
    } catch (e) {
      this.failed(runId, index, errMsg(e));
    }
  }

  private turnEnded(e: TurnCompleted): void {
    const turn = this.turns.get(e.message.id);
    if (!turn) return;
    this.turns.delete(e.message.id);
    clearTimeout(turn.timer);
    const r = this.allRuns().find((x) => x.id === turn.runId);
    if (!r || r.stepRuns[turn.index]?.status !== 'running') return;
    const s = r.stepRuns[turn.index]!;
    const tokens = e.usage ? addTokens(s.tokens, { input: e.usage.inputTokens, output: e.usage.outputTokens }) : s.tokens;
    if (tokens) this.moveStep(turn.runId, turn.index, null, { tokens });
    if (e.status === 'complete') {
      this.endAttempt(turn.runId, turn.index);
      this.moveStep(turn.runId, turn.index, 'done', { output: clip(replyTextOf(e.message).trim()), endedAt: Date.now() });
      this.advance(turn.runId);
    } else if (turn.timedOut) {
      this.failed(turn.runId, turn.index, t('main.workflows.timedOut'));
    } else if (e.status === 'cancelled') {
      // the person's Stop in the step's chat stops the run
      this.endAttempt(turn.runId, turn.index, t('main.workflows.stoppedInChat'));
      this.stopRun(turn.runId, false);
    } else {
      this.failed(turn.runId, turn.index, e.message.error || t('main.workflows.turnFailed'));
    }
  }

  private endAttempt(runId: string, index: number, error?: string): void {
    const s = this.getRun(runId).stepRuns[index]!;
    const last = s.attempts[s.attempts.length - 1];
    if (!last || last.endedAt) return;
    this.moveStep(runId, index, null, { attempts: [...s.attempts.slice(0, -1), { ...last, endedAt: Date.now(), ...(error ? { error } : {}) }] });
  }

  /** A try failed: again later while the step has tries left (`final`: none, it can't work as it is), else the step fails. */
  private failed(runId: string, index: number, error: string, final = false): void {
    this.endAttempt(runId, index, error);
    const r = this.getRun(runId);
    const step = r.steps[index]!;
    const s = r.stepRuns[index]!;
    const tries = s.attempts.filter((a) => a.startedAt >= (s.resetAt ?? 0)).length;
    if (!final && step.kind === 'ask' && tries <= step.retries) {
      const wakeAt = Date.now() + this.retryWait(tries - 1);
      this.moveStep(runId, index, 'wait', { wakeAt });
      if (r.status === 'running') this.moveRun(runId, 'wait');
      this.timer(runId, index, wakeAt);
      return;
    }
    this.moveStep(runId, index, 'fail', { endedAt: Date.now(), wakeAt: undefined });
    if (step.onFail === 'continue') {
      if (this.getRun(runId).status === 'waiting') this.moveRun(runId, 'resume');
      this.advance(runId);
      return;
    }
    this.end(runId, 'failed', error);
  }

  private retryWait(n: number): number {
    const waits = this.ctx.deps.workflowRetryMs ?? WORKFLOW_RETRY_WAIT_MS;
    return waits[Math.min(n, waits.length - 1)]!;
  }

  /** A step's timer: a wait's end, a try again, or an approval's expiry. */
  private timer(runId: string, index: number, at: number): void {
    const key = `${runId}:${index}`;
    const prev = this.timers.get(key);
    if (prev) clearTimeout(prev);
    // setTimeout holds at most about 24.8 days; a wait is a week at most
    const timer = setTimeout(() => { this.timers.delete(key); this.woke(runId, index); }, Math.max(0, at - Date.now()));
    timer.unref?.();
    this.timers.set(key, timer);
  }

  private clearTimers(runId: string): void {
    for (const [key, timer] of this.timers) if (key.startsWith(`${runId}:`)) { clearTimeout(timer); this.timers.delete(key); }
  }

  private woke(runId: string, index: number): void {
    const r = this.allRuns().find((x) => x.id === runId);
    if (!r || r.status !== 'waiting' || r.stepRuns[index]?.status !== 'waiting') return;
    const step = r.steps[index]!;
    if (step.kind === 'approval') { this.answered(runId, index, 'expired'); return; }
    this.moveRun(runId, 'resume');
    if (step.kind === 'wait') {
      this.endAttempt(runId, index);
      this.moveStep(runId, index, 'done', { endedAt: Date.now(), wakeAt: undefined });
      this.advance(runId);
      return;
    }
    this.moveStep(runId, index, 'resume', { wakeAt: undefined });
    this.attempt(runId, index);
  }

  /** The person's answer to the approval the run waits on. */
  answer(p: MethodParams<'workflows.answer'>): WorkflowRun {
    const r = this.getRun(p.runId);
    const index = r.stepRuns.findIndex((s, i) => s.status === 'waiting' && r.steps[i]!.kind === 'approval');
    if (r.status !== 'waiting' || index < 0) throw new RpcError('invalid_params', t('main.workflows.noApproval'));
    this.answered(r.id, index, p.approve ? 'approved' : 'declined', p.note?.trim() || undefined);
    return this.getRun(r.id);
  }

  private answered(runId: string, index: number, answer: 'approved' | 'declined' | 'expired', note?: string): void {
    const key = `${runId}:${index}`;
    const timer = this.timers.get(key);
    if (timer) { clearTimeout(timer); this.timers.delete(key); }
    const r = this.getRun(runId);
    const step = r.steps[index] as Extract<WorkflowStep, { kind: 'approval' }>;
    this.endAttempt(runId, index);
    this.moveStep(runId, index, 'done', { answer, ...(note ? { output: clip(note) } : {}), endedAt: Date.now(), wakeAt: undefined });
    if (answer !== 'approved' && step.onDecline === 'stop') { this.end(runId, 'declined'); return; }
    this.moveRun(runId, 'resume');
    this.advance(runId);
  }

  /** Stop a run going or waiting its turn. */
  cancelRun(runId: string): WorkflowRun {
    const r = this.getRun(runId);
    if (!isLiveRun(r)) throw new RpcError('invalid_params', t('main.workflows.notGoing'));
    this.stopRun(runId, true);
    return this.getRun(runId);
  }

  private stopRun(runId: string, cancelTurn: boolean): void {
    this.clearTimers(runId);
    for (const [id, turn] of this.turns) {
      if (turn.runId !== runId) continue;
      this.turns.delete(id);
      clearTimeout(turn.timer);
      if (cancelTurn) { try { void this.ctx.s.chat.cancel(turn.threadId); } catch (e) { this.ctx.log.warn('workflow: stopping a step\'s turn failed', errMsg(e)); } }
      this.endAttempt(runId, turn.index, t('main.workflows.stopped'));
    }
    const r = this.getRun(runId);
    r.stepRuns.forEach((s, i) => { if (s.status === 'running' || s.status === 'waiting') this.moveStep(runId, i, 'stop', { endedAt: Date.now(), wakeAt: undefined }); });
    this.end(runId, 'stopped');
  }

  /** A run that ended other than done goes on from where it ended, once it is its turn. */
  retry(runId: string): WorkflowRun {
    const r = this.getRun(runId);
    if (r.dryRun || isLiveRun(r) || r.status === 'done') throw new RpcError('invalid_params', t('main.workflows.cantRetry'));
    // the step it ended at: stopped, or failed or declined in a way that stops it, or the first it never got to
    const from = r.stepRuns.findIndex((s, i) => {
      const step = r.steps[i]!;
      return s.status === 'stopped' || s.status === 'skipped' || (s.status === 'failed' && step.onFail === 'stop')
        || (step.kind === 'approval' && !!s.answer && s.answer !== 'approved' && step.onDecline === 'stop');
    });
    const at = Date.now();
    const stepRuns = r.stepRuns.map((s, i) => (from >= 0 && i >= from && s.status !== 'pending' ? { ...s, status: nextStepStatus(s.status, 'retry'), resetAt: at, wakeAt: undefined, endedAt: undefined, ...(s.answer ? { answer: undefined, output: undefined } : {}) } : s));
    this.putRun({ ...r, stepRuns, status: nextRunStatus(r.status, 'retry'), error: undefined, endedAt: undefined });
    this.noteLast(this.getRun(runId));
    this.pump(r.workflowId);
    return this.getRun(runId);
  }

  private end(runId: string, how: 'done' | 'failed' | 'declined' | 'stopped', error?: string): void {
    const event: RunEvent = how === 'failed' ? 'fail' : how === 'declined' ? 'decline' : how === 'stopped' ? 'stop' : 'done';
    const r = this.getRun(runId);
    const stepRuns = r.stepRuns.map((s) => (s.status === 'pending' && event !== 'done' ? { ...s, status: nextStepStatus(s.status, 'skip') } : s));
    this.putRun({ ...r, stepRuns, status: nextRunStatus(r.status, event), endedAt: Date.now(), ...(error ? { error } : {}) });
    const ended = this.getRun(runId);
    // the steps' chats go to Archived: the run keeps their links
    for (const s of ended.stepRuns) {
      if (!s.threadId) continue;
      try { if (this.ctx.s.threads.get(s.threadId)) this.ctx.s.threads.archive(s.threadId, true); } catch (e) { this.ctx.log.warn('workflow: archiving a step\'s chat failed', errMsg(e)); }
    }
    this.noteLast(ended);
    if (ended.status === 'failed') {
      const at = ended.stepRuns.findIndex((s) => s.status === 'failed');
      this.ctx.s.notifications.notify({ title: ended.name, body: t('main.workflows.failedAt', { n: at + 1 }), level: 'error' });
    }
    this.prune(ended.workflowId);
    this.pump(ended.workflowId);
  }

  /** The workflow's list row follows its newest real run. */
  private noteLast(r: WorkflowRun): void {
    const w = this.list().find((x) => x.id === r.workflowId);
    if (!w || r.dryRun) return;
    if (w.lastRun && w.lastRun.number > r.number) return;
    this.save({ ...w, lastRun: { id: r.id, number: r.number, status: r.status, at: r.startedAt ?? r.createdAt } });
  }

  /** Only the newest `WORKFLOW_RUNS_KEPT` runs of a workflow are kept (one going always is). */
  private prune(workflowId: string): void {
    const ended = this.runsOf(workflowId).filter((r) => !isLiveRun(r)).sort((a, b) => b.number - a.number);
    if (ended.length <= WORKFLOW_RUNS_KEPT) return;
    const drop = new Set(ended.slice(WORKFLOW_RUNS_KEPT).map((r) => r.id));
    this.runsFile.update((l) => l.filter((r) => !drop.has(r.id)));
  }

  /* --------------------------------------------------------------- lifetime */

  /**
   * Schedules every workflow and picks up runs from before a restart: a step that was mid-turn counts as a failed try,
   * timers go on from their saved times, and runs waiting their turn start.
   */
  start(): void {
    this.started = true;
    this.offTurn = this.ctx.s.chat.onTurnCompleted((e) => this.turnEnded(e));
    for (const w of this.list()) this.schedule(w);
    for (const r of this.allRuns()) {
      if (r.status !== 'running' && r.status !== 'waiting') continue;
      r.stepRuns.forEach((s, i) => {
        if (s.status === 'waiting' && s.wakeAt) this.timer(r.id, i, s.wakeAt);
        else if (s.status === 'running' && r.steps[i]!.kind === 'ask') this.failed(r.id, i, t('main.workflows.restarted'));
        else if (s.status === 'running') {
          // a notice cut off by the restart is sent again
          this.moveStep(r.id, i, 'stop');
          this.moveStep(r.id, i, 'retry', { attempts: [] });
        }
      });
      this.advance(r.id);
    }
    for (const w of this.list()) this.pump(w.id);
  }

  stop(): void {
    this.started = false;
    for (const j of this.jobs.values()) j.stop();
    this.jobs.clear();
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    for (const turn of this.turns.values()) clearTimeout(turn.timer);
    this.turns.clear();
    this.offTurn?.();
    this.offTurn = null;
    this.file.flush();
    this.runsFile.flush();
  }
}
