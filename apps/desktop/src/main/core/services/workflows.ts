/**
 * Workflows (protocol `workflows.ts`): boards of steps that run by themselves, kept in `<dataDir>/workflows.json` with
 * the runs in `<dataDir>/workflow-runs.json` (`JsonFile`: atomic writes), the newest `WORKFLOW_RUNS_KEPT` a workflow.
 *
 * A run starts by hand (the whole board, a trigger, one step, or one step and what follows it), on a schedule trigger's
 * time (croner, as routines), or again from where it ended (retry). One run of a workflow goes at a time; one started
 * meanwhile waits its turn (`queued`), up to `WORKFLOW_QUEUE_MAX`, and is never dropped. A step starts once every
 * step feeding it has settled and at least one of them passed its result on; one whose feeds all failed or were skipped
 * is skipped. Each status move goes through workflowMachine.ts:
 * - `trigger`: passes the run's input on. `prompt`: its text, filled in.
 * - `agent`: a turn of the bot in a thread of the step's own (`Thread.workflow`: never the bot's current chat), its
 *   prompt named after the workflow and quiet (no notice when it ends). The reply is the step's output. A turn that
 *   errs or runs past its timeout fails the try; the step tries again after `WORKFLOW_RETRY_WAIT_MS` while it has
 *   retries left, then fails, and the run stops there unless the step carries on (`onFail`).
 * - `approval`: the run waits for the person (a notice, and the board), until it expires if it may; it passes its
 *   input on. `output`: a notice to the person. `wait`: a timer, then its input passes on.
 * A model's step (an LLM step's, a condition's) names no bot: it runs on one of the person the run is for (`hostBot`).
 * A run that ends archives its steps' threads, and a failed one tells the person once. After a restart a step that
 * was mid-turn counts as a failed try, and waits, tries again and approvals' expiries go on from the saved times.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { Cron } from 'croner';
import {
  WORKFLOWS_MAX, WORKFLOW_BYTES_MAX, WORKFLOW_NODE_KEYS_MAX, WORKFLOW_OUTPUT_MAX, WORKFLOW_QUEUE_MAX, WORKFLOW_RETRY_WAIT_MS, WORKFLOW_RUNS_KEPT, WORKFLOW_TIMEOUT_DEFAULT_MIN,
  WORKFLOW_TEXT_MAX, WORKFLOW_AUTO_VERSION_MS, WORKFLOW_VERSIONS_KEPT, WorkflowFoldersSchema, WorkflowVersionSchema, WorkflowPlaceSchema, WorkflowRunSchema, WorkflowSchema, isLiveRun, newId,
  type WorkflowOrigin, type WorkflowPlace, type WorkflowService,
  type MethodParams, type Workflow, type WorkflowFolderAction, type WorkflowFolders, type WorkflowVersion, type WorkflowVersionInfo, type WorkflowVersionKind, type WorkflowNode, type WorkflowRun, type WorkflowStepRun, type WorkflowTokens,
} from '@appubot/protocol';
import {
  FolderRefusal, NO_FOLDERS, applyFolderAction, prunedFolders,
  clipInput, connectionProblem, dryRunBoard, edgePasses, feedsOf, fieldProblems, fieldTexts, fieldsFixPrompt, fieldsOf, groupsOn, inputProblems, inputText, parseCheck,
  checkPasses, readAnswer, readYesNo, replyTextOf, runScope, stepFailure, usesModel, answersMessage, listensTo, originProblem, upstreamOf, valueProblemsText, valuesInto, workflowNodeProblem, workflowNodeText, type FieldValues,
} from '@appubot/chat-core';
import type { CoreCtx } from '../context';
import { anyoneSees, botsToRunFor, hasTeam, resting, workflowBots } from '../memberAccess';
import { publicDoor } from '../mode';
import { JsonFile } from '../store';
import { errMsg, notFound, RpcError } from '../util';
import { t } from '../i18n';
import type { TurnCompleted } from './chat';
import { CATCH_UP_MS, previousRunOf, validateCron } from './routines';
import { nextRunStatus, nextStepStatus, type RunEvent, type StepEvent } from './workflowMachine';

const FILE = 'workflows.json';
const RUNS_FILE = 'workflow-runs.json';
const PLACES_FILE = 'workflow-places.json';
/** the conversations kept for the pickers, at most */
const PLACES_MAX = 60;
const FOLDERS_FILE = 'workflow-folders.json';
const VERSIONS_FILE = 'workflow-versions.json';
const PEOPLE_FILE = 'workflow-people.json';

type Timer = ReturnType<typeof setTimeout>;
/** a step's turn going (an agent step's bot, or a condition's model): which run and step it is for */
interface Turn { runId: string; index: number; threadId: string; timer: Timer; timedOut?: boolean; /** it is the one more try at a structured answer */ fixing?: boolean }
/** a model's choice for a step: the agent, its model and its effort (absent: the host bot's own) */
export interface StepModel { providerId?: string; modelId?: string; effort?: string }

const clip = (s: string): string => (s.length > WORKFLOW_OUTPUT_MAX ? s.slice(0, WORKFLOW_OUTPUT_MAX) : s);
const addTokens = (a: WorkflowTokens | undefined, b: WorkflowTokens | undefined): WorkflowTokens | undefined =>
  (a || b ? { input: (a?.input ?? 0) + (b?.input ?? 0), output: (a?.output ?? 0) + (b?.output ?? 0) } : undefined);
const SETTLED = new Set<WorkflowStepRun['status']>(['done', 'failed', 'skipped', 'stopped']);
/** a board as one string, to tell whether two boards are the same */
const boardKey = (b: Pick<Workflow, 'nodes' | 'edges' | 'groups' | 'annotations' | 'strokes'>): string => JSON.stringify([b.nodes, b.edges, b.groups ?? [], b.annotations ?? [], b.strokes ?? []]);
/** a board's steps and connections, places aside: what changes what a run does */
export const shapeOf = (nodes: readonly WorkflowNode[], edges: readonly Pick<Workflow['edges'][number], 'from' | 'to'>[]): string =>
  JSON.stringify([nodes.map(({ x: _x, y: _y, w: _w, h: _h, ...n }) => n), edges.map((e) => [e.from, e.to, (e as { branch?: string }).branch ?? ''])]);
/** a step's name in words: the person's, else its kind's */
export const stepName = (n: WorkflowNode): string => n.name?.trim() || t(`main.workflows.kind.${n.kind}`);

/**
 * A model turn's error as its step says it: one line on what went wrong and what to do (wait and run it again, check
 * the connection or the plan, choose another model, change the input). `raw`: an error that isn't the model's keeps
 * its own words.
 */
export function stepErrorLine(error: string | undefined, raw = false): string {
  const f = stepFailure(error);
  const reason = f.reason;
  switch (f.kind) {
    case 'timedOut': return t('main.workflows.timedOut');
    case 'notPermitted': return reason ? t('main.workflows.err.notPermittedReason', { reason }) : t('main.workflows.err.notPermitted');
    case 'refused': return reason ? t('main.workflows.err.refusedReason', { reason }) : t('main.workflows.err.refused');
    case 'failed':
      if (raw && error?.trim()) return error.trim();
      return reason ? t('main.workflows.err.providerSaid', { reason }) : t('main.workflows.turnFailed');
    default: return t(`main.workflows.err.${f.kind}`);
  }
}

export class WorkflowsService {
  private file: JsonFile<Workflow[]>;
  private runsFile: JsonFile<WorkflowRun[]>;
  private placesFile: JsonFile<WorkflowPlace[]>;
  /** the folders the workflows are sorted into */
  private foldersFile: JsonFile<WorkflowFolders>;
  /** saved versions of the boards, newest last */
  private versionsFile: JsonFile<WorkflowVersion[]>;
  /**
   * On a cloud computer, whose a workflow is (whoever made it, last changed what it does, or switched it on) and whom
   * a run is for (whoever started it or tried it again, else the workflow's), by id, as `Bot.memberId` names people.
   */
  private peopleFile: JsonFile<Record<string, string>>;
  /** schedule triggers' jobs, by `<workflowId>:<nodeId>` */
  private jobs = new Map<string, Cron>();
  /** a step's timer (a wait's end, a try again, an approval's expiry), by `<runId>:<index>` */
  private timers = new Map<string, Timer>();
  /** agent steps' turns going, by the reply's message id */
  private turns = new Map<string, Turn>();
  private started = false;
  private offTurn: (() => void) | null = null;
  private nextRunListeners = new Set<(at: number | undefined) => void>();
  /** what the listeners were told last (they hear only a change) */
  private announced: number | undefined;

  constructor(private ctx: CoreCtx) {
    const workflows = (raw: unknown) => (Array.isArray(raw) ? raw : []).flatMap((w) => { const p = WorkflowSchema.safeParse(w); return p.success ? [p.data] : []; });
    const runs = (raw: unknown) => (Array.isArray(raw) ? raw : []).flatMap((r) => { const p = WorkflowRunSchema.safeParse(r); return p.success ? [p.data] : []; });
    this.file = new JsonFile<Workflow[]>(join(ctx.paths.dataDir, FILE), () => [], 150, ctx.log, workflows);
    this.runsFile = new JsonFile<WorkflowRun[]>(join(ctx.paths.dataDir, RUNS_FILE), () => [], 150, ctx.log, runs);
    const places = (raw: unknown) => (Array.isArray(raw) ? raw : []).flatMap((x) => { const p = WorkflowPlaceSchema.safeParse(x); return p.success ? [p.data] : []; });
    this.placesFile = new JsonFile<WorkflowPlace[]>(join(ctx.paths.dataDir, PLACES_FILE), () => [], 1000, ctx.log, places);
    const folders = (raw: unknown) => { const p = WorkflowFoldersSchema.safeParse(raw); return p.success ? p.data : NO_FOLDERS; };
    this.foldersFile = new JsonFile<WorkflowFolders>(join(ctx.paths.dataDir, FOLDERS_FILE), () => NO_FOLDERS, 150, ctx.log, folders);
    const versions = (raw: unknown) => (Array.isArray(raw) ? raw : []).flatMap((v) => { const p = WorkflowVersionSchema.safeParse(v); return p.success ? [p.data] : []; });
    this.versionsFile = new JsonFile<WorkflowVersion[]>(join(ctx.paths.dataDir, VERSIONS_FILE), () => [], 300, ctx.log, versions);
    this.peopleFile = new JsonFile<Record<string, string>>(join(ctx.paths.dataDir, PEOPLE_FILE), () => ({}), 150, ctx.log);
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

  /** The board holds together: ids are unique, schedules are valid, and every connection is one the board allows. */
  private check(w: Pick<Workflow, 'nodes' | 'edges' | 'groups'>): void {
    if (Buffer.byteLength(JSON.stringify({ nodes: w.nodes, edges: w.edges, groups: w.groups })) > WORKFLOW_BYTES_MAX) throw new RpcError('invalid_params', t('shared.workflow.tooLarge'));
    const ids = new Set<string>();
    for (const n of w.nodes) {
      if (ids.has(n.id)) throw new RpcError('invalid_params', `Two steps have the id ${n.id}`);
      ids.add(n.id);
      if (Object.keys(n).length + Object.keys(n.more ?? {}).length > WORKFLOW_NODE_KEYS_MAX) throw new RpcError('invalid_params', t('shared.workflow.tooManySettings'));
      if (n.kind === 'trigger' && n.trigger.type === 'schedule') validateCron(n.trigger.cron);
    }
    const edgeIds = new Set<string>();
    w.edges.forEach((e, i) => {
      if (edgeIds.has(e.id)) throw new RpcError('invalid_params', `Two connections have the id ${e.id}`);
      edgeIds.add(e.id);
      const problem = connectionProblem(w.nodes, w.edges.slice(0, i), e.from, e.to, e.branch);
      if (problem) throw new RpcError('invalid_params', problem);
    });
  }

  /** `madeBy`: the bot that made it from its chat; `person`: who made it; `whole`: one that was made elsewhere, with any newer app's steps kept as they are */
  create(p: MethodParams<'workflows.create'>, { madeBy, person, whole }: { madeBy?: string; person?: string; whole?: boolean } = {}): Workflow {
    if (this.list().length >= WORKFLOWS_MAX) throw new RpcError('invalid_params', t('main.workflows.tooMany', { max: WORKFLOWS_MAX }));
    if (!whole && p.nodes?.some((n) => n.kind === 'unknown' || n.more)) throw new RpcError('invalid_params', t('shared.workflow.newer'));
    const now = Date.now();
    const w = WorkflowSchema.parse({ name: p.name?.trim() || t('main.workflows.untitled'), ...(p.enabled !== undefined ? { enabled: p.enabled } : {}), nodes: p.nodes ?? [], edges: p.edges ?? [], groups: groupsOn(p.nodes ?? [], p.groups ?? []), annotations: p.annotations, strokes: p.strokes, ...(madeBy ? { madeBy } : {}), id: newId('wfl'), createdAt: now, updatedAt: now });
    this.check(w);
    this.setPerson(w.id, person);
    this.save(w, false);
    return this.schedule(w, true);
  }

  /** `base`: the `updatedAt` the patch was made from; a newer copy here is not saved over (`conflict`, with it); `person`: who changes it */
  update(id: string, patch: MethodParams<'workflows.update'>['patch'], base?: number, person?: string): Workflow {
    const prev = this.require(id);
    if (base !== undefined && base !== prev.updatedAt) throw new RpcError('conflict', 'The workflow changed meanwhile', prev);
    const nodes = patch.nodes ?? prev.nodes;
    // what a newer app wrote may stay as it is, but this one can't take new settings or steps it doesn't know
    const was = new Map(prev.nodes.map((n) => [n.id, JSON.stringify(n.kind === 'unknown' ? n.raw : n.more ?? null)]));
    for (const n of patch.nodes ?? []) {
      if (n.kind !== 'unknown' && !n.more) continue;
      if (was.get(n.id) !== JSON.stringify(n.kind === 'unknown' ? n.raw : n.more ?? null)) throw new RpcError('invalid_params', t('shared.workflow.newer'));
    }
    const w = WorkflowSchema.parse({ ...prev, ...patch, ...(patch.name !== undefined ? { name: patch.name.trim() || prev.name } : {}), groups: groupsOn(nodes, patch.groups ?? prev.groups), id, createdAt: prev.createdAt, updatedAt: Math.max(Date.now(), prev.updatedAt + 1) });
    this.check(w);
    if (shapeOf(w.nodes, w.edges) !== shapeOf(prev.nodes, prev.edges) || (w.enabled && !prev.enabled)) this.setPerson(id, person);
    this.save(w, false);
    if ((patch.nodes || patch.edges || patch.groups || patch.annotations || patch.strokes) && boardKey(w) !== boardKey(prev)) {
      const newest = this.versionsOf(id)[0];
      // the first change to a board: as it was goes in too, from when it was last saved
      if (!newest) this.addVersion(prev, 'auto', prev.updatedAt);
      if (!newest || w.updatedAt - newest.at >= WORKFLOW_AUTO_VERSION_MS) this.addVersion(w, 'auto');
    }
    return this.schedule(w, true);
  }

  delete(id: string): { ok: true } {
    this.require(id);
    for (const r of this.runsOf(id)) if (isLiveRun(r)) this.stopRun(r.id, false);
    this.unschedule(id);
    this.file.update((l) => l.filter((x) => x.id !== id));
    this.forgetPeople([id, ...this.runsOf(id).map((r) => r.id)]);
    this.runsFile.update((l) => l.filter((r) => r.workflowId !== id));
    this.versionsFile.update((l) => l.filter((v) => v.workflowId !== id));
    this.ctx.bus.emit('workflow.deleted', { id });
    const f = this.foldersFile.get();
    const pruned = prunedFolders(f, new Set(this.list().map((w) => w.id)));
    if (pruned !== f) { this.foldersFile.set(pruned); this.ctx.bus.emit('workflow.folders', pruned); }
    return { ok: true };
  }

  /* ------------------------------------------------------------- versions */

  private versionsOf(id: string): WorkflowVersion[] { return this.versionsFile.get().filter((v) => v.workflowId === id).sort((a, b) => b.at - a.at); }

  versions(id: string): WorkflowVersionInfo[] {
    this.require(id);
    return this.versionsOf(id).map(({ id: vid, workflowId, kind, at }) => ({ id: vid, workflowId, kind, at }));
  }

  version(id: string, versionId: string): WorkflowVersion {
    const v = this.versionsOf(id).find((x) => x.id === versionId);
    if (!v) throw notFound('Version', versionId);
    return v;
  }

  /** Saves a board as a version of `when` (the newest `WORKFLOW_VERSIONS_KEPT` kept) and tells the screen. */
  private addVersion(w: Workflow, kind: WorkflowVersionKind, when = Date.now()): void {
    const at = Math.max(when, (this.versionsOf(w.id)[0]?.at ?? 0) + 1);
    const v: WorkflowVersion = { id: newId('wfv'), workflowId: w.id, kind, at, nodes: w.nodes, edges: w.edges, groups: w.groups, annotations: w.annotations, strokes: w.strokes };
    const keep = new Set([v, ...this.versionsOf(w.id)].slice(0, WORKFLOW_VERSIONS_KEPT).map((x) => x.id));
    this.versionsFile.update((l) => [...l.filter((x) => x.workflowId !== w.id || keep.has(x.id)), v]);
    this.ctx.bus.emit('workflow.versions', { id: w.id, versions: this.versions(w.id) });
  }

  /** A real run starts: the board it runs is saved as a version unless the newest version is that board already. */
  private versionBeforeRun(w: Workflow): void {
    const newest = this.versionsOf(w.id)[0];
    if (!newest || boardKey(newest) !== boardKey(w)) this.addVersion(w, 'run');
  }

  /** The board goes back to a version; the board as it was is saved first (`restore`), so the restore can be undone. */
  restore(id: string, versionId: string, person?: string): Workflow {
    const w = this.require(id);
    const v = this.version(id, versionId);
    this.addVersion(w, 'restore');
    return this.update(id, { nodes: v.nodes, edges: v.edges, groups: v.groups, annotations: v.annotations, strokes: v.strokes }, undefined, person);
  }

  /* -------------------------------------------------------------- folders */

  folders(): WorkflowFolders { return prunedFolders(this.foldersFile.get(), new Set(this.list().map((w) => w.id))); }

  folderAction(a: WorkflowFolderAction): WorkflowFolders {
    const before = this.folders();
    let next: WorkflowFolders;
    try {
      next = applyFolderAction(before, a, new Set(this.list().map((w) => w.id)));
    } catch (e) {
      if (e instanceof FolderRefusal) throw new RpcError(e.reason === 'unknown-folder' || e.reason === 'unknown-workflow' ? 'not_found' : 'invalid_params', e.message);
      throw e;
    }
    if (next === before) return before;
    this.foldersFile.set(next);
    this.ctx.bus.emit('workflow.folders', next);
    return next;
  }

  private unschedule(id: string): void {
    for (const [key, job] of this.jobs) if (key.startsWith(`${id}:`)) { job.stop(); this.jobs.delete(key); }
    this.announceNextRun();
  }

  /**
   * When the earliest schedule trigger fires next; undefined with none scheduled. On an AppuBot Cloud computer it goes
   * out in every heartbeat beside the routines' (`nextWakeAt`), so the computer is awake for it.
   */
  nextRunAt(): number | undefined {
    let min: number | undefined;
    for (const job of this.jobs.values()) {
      const at = job.nextRun()?.getTime();
      if (at !== undefined && (min === undefined || at < min)) min = at;
    }
    return min;
  }

  /** Told when `nextRunAt()` changes (the cloud's heartbeat goes at once). */
  onNextRunChange(fn: (at: number | undefined) => void): () => void {
    this.nextRunListeners.add(fn);
    return () => this.nextRunListeners.delete(fn);
  }

  private announceNextRun(): void {
    if (!this.nextRunListeners.size) return;
    const at = this.nextRunAt();
    if (at === this.announced) return;
    this.announced = at;
    for (const l of this.nextRunListeners) {
      try { l(at); } catch (e) { this.ctx.log.warn('next-run listener failed', errMsg(e)); }
    }
  }

  /** (Re)schedules a workflow's schedule triggers and saves when it runs next. */
  private schedule(w: Workflow, emit = false): Workflow {
    this.unschedule(w.id);
    let nextRunAt: number | undefined;
    if (this.started && w.enabled && !this.rests(w)) {
      for (const n of w.nodes) {
        if (n.kind !== 'trigger' || n.trigger.type !== 'schedule' || n.locked) continue;
        try {
          const job = new Cron(n.trigger.cron.trim(), { protect: true, catch: (e) => this.ctx.log.error(`workflow ${w.name} failed to start`, errMsg(e)) }, () => this.due(w.id, n.id));
          this.jobs.set(`${w.id}:${n.id}`, job);
          const at = job.nextRun()?.getTime();
          if (at !== undefined && (nextRunAt === undefined || at < nextRunAt)) nextRunAt = at;
        } catch (e) {
          this.ctx.log.warn(`workflow ${w.name} has an invalid schedule`, errMsg(e));
        }
      }
    }
    if (w.nextRunAt !== nextRunAt) {
      w = { ...w, nextRunAt };
      this.save(w, false);
    }
    if (emit) this.ctx.bus.emit('workflow.updated', w);
    this.announceNextRun();
    return w;
  }

  /** It uses a bot of a removed member's, has no bot and is theirs, or is seen by nobody here: it runs again when they are back. */
  private rests(w: Pick<Workflow, 'id' | 'nodes'>): boolean {
    const bots = workflowBots(w.nodes);
    if (this.ctx.s.away?.silent(w.id)) return true;
    if (bots.some((id) => resting(this.ctx, this.ctx.s.bots.get(id))) || !anyoneSees(this.ctx, w)) return true;
    const whose = this.whose(w.id);
    return !bots.length && !!whose && publicDoor(this.ctx.deps) && this.ctx.s.devices.memberRemoved(whose);
  }

  /** Someone was removed or came back: what is scheduled follows, and what a removed one's bots were running stops. */
  peopleChanged(): void {
    if (!this.started) return;
    for (const w of this.list()) this.schedule(w);
    this.stopResting();
  }

  private stopResting(): void {
    const resting = new Set(this.list().filter((w) => this.rests(w)).map((w) => w.id));
    // the newest first: stopping one starts the next that waits
    for (const r of [...this.allRuns()].reverse()) {
      if (resting.has(r.workflowId) && ['queued', 'running', 'waiting'].includes(r.status)) {
        try { this.cancelRun(r.id); } catch (e) { this.ctx.log.warn(`workflow ${r.workflowId}: stopping a run failed`, errMsg(e)); }
      }
    }
  }

  /** A schedule trigger's time came (croner): a run from it, unless the computer is paused or the queue is full. */
  due(id: string, nodeId: string): void {
    const w = this.list().find((x) => x.id === id);
    if (!w) return;
    if (this.rests(w)) { this.schedule(w); return; }
    try {
      if (!this.ctx.s.system.cloudWorking()) this.ctx.log.info(`workflow ${w.name} skipped: the computer is ${this.ctx.s.system.cloudState()}`);
      else { this.versionBeforeRun(w); this.enqueue(w, { trigger: 'schedule', from: nodeId, person: this.personOf(w) }); }
    } catch (e) {
      this.ctx.log.warn(`workflow ${w.name}: its scheduled run didn't start`, errMsg(e));
    }
    const times = [...this.jobs].filter(([k]) => k.startsWith(`${id}:`)).map(([, j]) => j.nextRun()?.getTime()).filter((x): x is number => x !== undefined);
    const next = times.length ? Math.min(...times) : undefined;
    const now = this.list().find((x) => x.id === id);
    if (now && now.nextRunAt !== next) this.save({ ...now, nextRunAt: next });
    this.announceNextRun();
  }

  /* ------------------------------------------------------------------ runs */

  private allRuns(): WorkflowRun[] { return this.runsFile.get(); }
  private runsOf(workflowId: string): WorkflowRun[] { return this.allRuns().filter((r) => r.workflowId === workflowId); }

  /** a workflow's runs, newest first, `limit` of them; `before`: those numbered below it (the next page) */
  runs(id: string, limit = WORKFLOW_RUNS_KEPT, before?: number): WorkflowRun[] {
    this.require(id);
    return this.runsOf(id).filter((r) => before === undefined || r.number < before).sort((a, b) => b.number - a.number).slice(0, limit);
  }

  findRun(runId: string): WorkflowRun | undefined { return this.allRuns().find((x) => x.id === runId); }

  private getRun(runId: string): WorkflowRun {
    const r = this.findRun(runId);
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

  /** Run a workflow now: the whole board, or from one step (`only`: that step alone). `dryRun`: walk it, asking nobody. `person`: who asked. */
  run(id: string, o: { input?: string; dryRun?: boolean; from?: string; only?: boolean; replay?: boolean; person?: string } = {}): WorkflowRun {
    const w = this.require(id);
    if (o.replay && o.from) {
      const last = this.runsOf(id).filter((r) => r.trigger === 'message' && r.origin && r.from?.nodeId === o.from).sort((a, b) => b.number - a.number)[0];
      if (!last) throw new RpcError('invalid_params', t('shared.workflow.noReplay'));
      this.versionBeforeRun(w);
      return this.enqueue(w, { trigger: 'message', input: last.input, from: o.from, origin: last.origin, person: o.person });
    }
    if (!w.nodes.length) throw new RpcError('invalid_params', t('main.workflows.noSteps'));
    if (o.from) {
      const node = w.nodes.find((n) => n.id === o.from);
      if (!node) throw notFound('Step', o.from);
      if (node.locked) throw new RpcError('invalid_params', t('shared.workflow.locked'));
      if (node.kind === 'approval' && o.only) throw new RpcError('invalid_params', t('shared.workflow.approvalAlone'));
    }
    const scope = runScope(w.nodes, w.edges, o.from, o.only);
    if (w.nodes.some((n) => scope.has(n.id) && (n.kind === 'unknown' || n.more))) throw new RpcError('invalid_params', t('shared.workflow.newer'));
    if (o.dryRun) return this.dryRun(w, o);
    this.inputFits(w, scope, o.input);
    this.versionBeforeRun(w);
    return this.enqueue(w, { trigger: 'manual', input: o.input, from: o.from, only: o.only, person: o.person });
  }

  /** A run's input must fit the answer fields of the triggers it starts from: else it is refused, naming what doesn't. */
  private inputFits(w: Workflow, scope: Set<string>, input: string | undefined): void {
    for (const n of w.nodes) {
      if (n.kind !== 'trigger' || !scope.has(n.id)) continue;
      const { problems } = inputProblems(fieldsOf(n), input);
      if (problems.length) throw new RpcError('invalid_params', valueProblemsText(problems));
    }
  }

  /**
   * A message to one of the bots' chat accounts: every workflow that is on, with a message trigger it fits, runs from
   * that trigger with the message as its input. True when one took it (the bot doesn't answer it as well then).
   */
  messageIn(m: { service: WorkflowService; via: string; conv: string; convName?: string; thread?: string; replyTo?: string; who?: string; text: string; roles?: readonly string[] }): boolean {
    this.notePlace(m);
    let took = false;
    for (const w of this.list()) {
      if (!w.enabled || this.rests(w)) continue;
      for (const n of w.nodes) {
        if (n.kind !== 'trigger' || n.locked || !listensTo(n.trigger, m)) continue;
        const input = m.text.slice(0, WORKFLOW_TEXT_MAX);
        try {
          this.inputFits(w, runScope(w.nodes, w.edges, n.id), input);
          const origin: WorkflowOrigin = { service: m.service, via: m.via, conv: m.conv, ...(m.thread ? { thread: m.thread } : {}), ...(m.replyTo ? { replyTo: m.replyTo } : {}), ...(m.who ? { who: m.who } : {}) };
          this.versionBeforeRun(w);
          this.enqueue(w, { trigger: 'message', input, from: n.id, origin, person: this.personOf(w) });
          took = true;
        } catch (e) {
          this.ctx.log.warn(`workflow ${w.id}: a message didn't start it`, errMsg(e));
        }
      }
    }
    return took;
  }

  /** the step whose thread `threadId` is, in the newest run that has it (its node id) */
  stepOf(threadId: string): string | undefined {
    for (const r of [...this.allRuns()].reverse()) {
      const i = r.stepRuns.findIndex((s) => s.threadId === threadId);
      if (i >= 0) return r.nodes[i]?.id;
    }
    return undefined;
  }

  /** the conversations the bots' accounts had messages from lately, newest first */
  places(): WorkflowPlace[] { return this.placesFile.get(); }

  private notePlace(m: { service: WorkflowService; via: string; conv: string; convName?: string; who?: string }): void {
    const name = m.convName ?? m.who;
    this.placesFile.update((l) => [{ service: m.service, via: m.via, conv: m.conv, ...(name ? { name } : {}), at: Date.now() }, ...l.filter((p) => p.via !== m.via || p.conv !== m.conv)].slice(0, PLACES_MAX));
  }

  private nextNumber(workflowId: string): number {
    return this.runsOf(workflowId).reduce((n, r) => Math.max(n, r.number), 0) + 1;
  }

  private dryRun(w: Workflow, o: { input?: string; from?: string; only?: boolean }): WorkflowRun {
    const now = Date.now();
    const bots = new Map(this.ctx.s.bots.list().map((b) => [b.id, b.name]));
    const stepRuns = dryRunBoard(w.nodes, w.edges, { workflow: w.name, input: o.input, now, botName: (id) => bots.get(id), scope: runScope(w.nodes, w.edges, o.from, o.only) });
    const failed = stepRuns.some((s, i) => s.status === 'failed' && w.nodes[i]!.onFail === 'stop');
    const run = WorkflowRunSchema.parse({
      id: newId('wfr'), workflowId: w.id, number: this.nextNumber(w.id), trigger: 'manual', ...(o.input ? { input: o.input } : {}), dryRun: true,
      ...(o.from ? { from: { nodeId: o.from, ...(o.only ? { only: true } : {}) } } : {}),
      status: failed ? 'failed' : 'done', name: w.name, nodes: w.nodes, edges: w.edges, stepRuns, createdAt: now, startedAt: now, endedAt: now,
      ...(failed ? { error: stepRuns.find((s) => s.status === 'failed')?.attempts[0]?.error } : {}),
    });
    this.putRun(run);
    this.prune(w.id);
    return run;
  }

  /**
   * The newest result of each step feeding the run's first steps from outside it, for a run from one step: a step
   * before it that has never given a result refuses the run.
   */
  private reused(w: Workflow, scope: Set<string>): Map<string, WorkflowStepRun> {
    const out = new Map<string, WorkflowStepRun>();
    const need = new Set(w.nodes.filter((n) => scope.has(n.id)).flatMap((n) => feedsOf(w.edges, n.id)).filter((f) => !scope.has(f)));
    const runs = this.runsOf(w.id).filter((r) => !r.dryRun).sort((a, b) => b.number - a.number);
    for (const id of need) {
      const found = runs.map((r) => r.stepRuns[r.nodes.findIndex((n) => n.id === id)]).find((s) => s?.status === 'done');
      if (!found) throw new RpcError('invalid_params', t('shared.workflow.runEarlier'));
      out.set(id, { ...found, reused: true, threadId: undefined });
    }
    return out;
  }

  private enqueue(w: Workflow, o: { trigger: WorkflowRun['trigger']; input?: string; from?: string; only?: boolean; origin?: WorkflowOrigin; person?: string }): WorkflowRun {
    const live = this.runsOf(w.id).filter(isLiveRun);
    if (live.length > WORKFLOW_QUEUE_MAX) throw new RpcError('busy', t('main.workflows.queueFull', { max: WORKFLOW_QUEUE_MAX }));
    const scope = runScope(w.nodes, w.edges, o.from, o.only);
    const reused = o.from ? this.reused(w, scope) : new Map<string, WorkflowStepRun>();
    const now = Date.now();
    const run = WorkflowRunSchema.parse({
      id: newId('wfr'), workflowId: w.id, number: this.nextNumber(w.id), trigger: o.trigger, ...(o.input ? { input: o.input } : {}), ...(o.origin ? { origin: o.origin } : {}),
      ...(o.from ? { from: { nodeId: o.from, ...(o.only ? { only: true } : {}) } } : {}),
      status: 'queued', name: w.name, nodes: w.nodes, edges: w.edges,
      stepRuns: w.nodes.map((n) => reused.get(n.id) ?? { stepId: n.id, status: scope.has(n.id) ? 'pending' : 'skipped', attempts: [] }),
      createdAt: now,
    });
    this.setPerson(run.id, o.person);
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

  /** the connections into step `index` that carry a result on (done, or failed and carrying on; a condition's, its way) */
  private passing(r: WorkflowRun, index: number) {
    const at = (id: string) => r.nodes.findIndex((n) => n.id === id);
    return r.edges.filter((e) => e.to === r.nodes[index]!.id && edgePasses(e, r.nodes[at(e.from)], r.stepRuns[at(e.from)]));
  }

  /** The next step whose feeds have all settled starts (one whose feeds all failed or were skipped is skipped); with none left the run is done. */
  private advance(runId: string): void {
    for (;;) {
      const r = this.getRun(runId);
      if (r.status !== 'running') return;
      if (r.stepRuns.some((s) => s.status === 'running' || s.status === 'waiting')) return;
      const status = (id: string) => r.stepRuns[r.nodes.findIndex((n) => n.id === id)]?.status;
      let skipped = false;
      for (let i = 0; i < r.nodes.length; i++) {
        if (r.stepRuns[i]!.status !== 'pending') continue;
        const feeds = feedsOf(r.edges, r.nodes[i]!.id);
        if (feeds.some((f) => !SETTLED.has(status(f)!))) continue;
        if (feeds.length && !this.passing(r, i).length) { this.moveStep(runId, i, 'skip'); skipped = true; break; }
        this.startStep(runId, i);
        return;
      }
      if (!skipped) { this.end(runId, 'done'); return; }
    }
  }

  /** what the steps feeding step `index` gave, joined */
  private previousOf(r: WorkflowRun, index: number): string | undefined {
    const at = (id: string) => r.nodes.findIndex((n) => n.id === id);
    const outs = this.passing(r, index).map((e) => r.stepRuns[at(e.from)]?.status === 'done' ? inputText(r.stepRuns[at(e.from)], r.nodes[at(e.from)]) : undefined).filter((x): x is string => !!x);
    return clipInput(outs.length ? outs.join('\n\n') : undefined);
  }

  /** the newest values each step gave in this run, by step id */
  private valuesOf(r: WorkflowRun) {
    return (id: string) => r.stepRuns[r.nodes.findIndex((n) => n.id === id)]?.values as FieldValues | undefined;
  }

  private textOf(r: WorkflowRun, index: number): string | undefined {
    const node = r.nodes[index]!;
    const values = fieldTexts(r.nodes, r.edges, node.id, this.valuesOf(r), usesModel(node));
    return workflowNodeText(node, { workflow: r.name, step: stepName(node), input: r.input, previous: this.previousOf(r, index), values, now: Date.now() });
  }

  /** a step that uses fields fails before it runs when they can't be filled: a field none of the steps before it gives, two give it differently, or a check that doesn't suit */
  private fieldsBroken(r: WorkflowRun, index: number): string | null {
    const node = r.nodes[index]!;
    if (!fieldsOf(node).length && !r.nodes.some((n) => fieldsOf(n).length)) return null;
    const problems = fieldProblems(r.nodes, r.edges, node.id, false).filter((p) => p.code !== 'spec');
    return problems.length ? t('shared.workflow.fieldsBroken', { names: [...new Set(problems.map((p) => ('name' in p ? p.name : t('shared.workflow.checkName'))))].join(', ') }) : null;
  }

  private startStep(runId: string, index: number): void {
    const r = this.moveStep(runId, index, 'start', { startedAt: Date.now() });
    const node = r.nodes[index]!;
    const instant = (output: string | undefined, sent?: string) => {
      this.moveStep(runId, index, 'done', { ...(output !== undefined ? { output: clip(output) } : {}), ...(sent !== undefined ? { sent: clip(sent) } : {}), attempts: [{ startedAt: Date.now(), endedAt: Date.now() }], endedAt: Date.now() });
      this.advance(runId);
    };
    const broken = node.kind === 'agent' || node.kind === 'llm' || node.kind === 'condition' || node.kind === 'output' || node.kind === 'approval' ? this.fieldsBroken(r, index) : null;
    if (broken) { this.moveStep(runId, index, null, { attempts: [{ startedAt: Date.now() }] }); this.failed(runId, index, broken, true); return; }
    switch (node.kind) {
      case 'agent':
      case 'llm': this.attempt(runId, index); return;
      case 'trigger': {
        const { values } = inputProblems(fieldsOf(node), r.input);
        if (Object.keys(values).length) this.moveStep(runId, index, null, { values });
        instant(r.input ?? '');
        return;
      }
      case 'condition': {
        const check = node.check.trim() ? parseCheck(node.check) : null;
        if (node.check.trim() && !check) { this.moveStep(runId, index, null, { attempts: [{ startedAt: Date.now() }] }); this.failed(runId, index, t('shared.workflow.check.invalid'), true); return; }
        if (check) {
          const branch = checkPasses(check, valuesInto(r.nodes, r.edges, node.id, this.valuesOf(r))) ? 'yes' : 'no';
          this.moveStep(runId, index, 'done', { branch, sent: clip(node.check.trim()), output: this.previousOf(r, index), attempts: [{ startedAt: Date.now(), endedAt: Date.now() }], endedAt: Date.now() });
          this.advance(runId);
          return;
        }
        this.attempt(runId, index);
        return;
      }
      case 'unknown': this.moveStep(runId, index, null, { attempts: [{ startedAt: Date.now() }] }); this.failed(runId, index, t('shared.workflow.newer'), true); return;
      case 'asset': {
        const problem = workflowNodeProblem({ ...node, locked: false }, () => undefined);
        if (problem) { this.moveStep(runId, index, null, { attempts: [{ startedAt: Date.now() }] }); this.failed(runId, index, problem, true); return; }
        this.moveStep(runId, index, null, { file: node.file });
        instant(node.file!.name);
        return;
      }
      case 'prompt': {
        const text = this.textOf(r, index) ?? '';
        if (!text) { this.moveStep(runId, index, null, { attempts: [{ startedAt: Date.now() }] }); this.failed(runId, index, t('shared.workflow.noPrompt'), true); return; }
        instant(text);
        return;
      }
      case 'output': {
        const react = answersMessage(node) && node.action === 'react';
        const text = react ? node.emoji ?? '' : this.textOf(r, index) ?? '';
        this.moveStep(runId, index, null, { sent: clip(text), attempts: [{ startedAt: Date.now() }] });
        const bots = new Map(this.ctx.s.bots.list().map((b) => [b.id, b.name]));
        // joined to a step that gave no text is not the same as joined to none
        const fed = r.edges.some((e) => e.to === node.id);
        const problem = workflowNodeProblem({ ...node, locked: false }, (id) => bots.get(id), true) ?? (text ? null : t(fed ? 'shared.workflow.nothingToSend' : 'shared.workflow.needsInput'));
        if (problem) { this.failed(runId, index, problem, true); return; }
        if (node.target === 'notify') {
          this.ctx.s.notifications.notify({ title: node.title.trim() || r.name, body: text, level: 'info', about: 'routine', botIds: this.runBots(r) });
          this.endAttempt(runId, index);
          this.moveStep(runId, index, 'done', { endedAt: Date.now() });
          this.advance(runId);
          return;
        }
        void this.send(r, node, text).catch((e) => t('main.workflows.send.refused', { error: errMsg(e) })).then((error) => {
          if (this.getRun(runId).stepRuns[index]?.status !== 'running') return;
          if (error) { this.failed(runId, index, error, true); return; }
          this.endAttempt(runId, index);
          this.moveStep(runId, index, 'done', { endedAt: Date.now() });
          this.advance(runId);
        });
        return;
      }
      case 'wait': {
        const wakeAt = Date.now() + node.minutes * 60_000;
        this.moveStep(runId, index, 'wait', { wakeAt, attempts: [{ startedAt: Date.now() }] });
        this.moveRun(runId, 'wait');
        this.timer(runId, index, wakeAt);
        return;
      }
      case 'approval': {
        const text = this.textOf(r, index) ?? '';
        const wakeAt = node.expireHours ? Date.now() + node.expireHours * 3_600_000 : undefined;
        this.moveStep(runId, index, 'wait', { sent: clip(text), attempts: [{ startedAt: Date.now() }], ...(wakeAt ? { wakeAt } : {}) });
        this.moveRun(runId, 'wait');
        if (wakeAt) this.timer(runId, index, wakeAt);
        this.ctx.s.notifications.notify({ title: r.name, body: text || t('main.workflows.approvalWaiting'), level: 'info', about: 'approval', workflow: r.workflowId, botIds: this.runBots(r) });
      }
    }
  }

  /** A send step's text where it goes (a file, a bot's chat, a chat account); null once it's there, else why not (one line). */
  private async send(r: WorkflowRun, node: Extract<WorkflowNode, { kind: 'output' }>, text: string): Promise<string | null> {
    switch (node.target) {
      case 'file': {
        const raw = node.path!.trim();
        const path = raw.startsWith('~/') ? join(homedir(), raw.slice(2)) : raw;
        try {
          await mkdir(dirname(path), { recursive: true });
          await writeFile(path, text.endsWith('\n') ? text : `${text}\n`);
          return null;
        } catch (e) {
          return t('main.workflows.send.fileFailed', { error: errMsg(e) });
        }
      }
      case 'chat': {
        const threadId = this.ctx.s.threads.chatFor(node.botId!).id;
        if (node.asNote) this.ctx.s.chat.say(threadId, text);
        else this.ctx.s.chat.send({ threadId, text, attachments: [], images: [] }, 'routine', { routine: { id: r.workflowId, name: r.name } });
        return null;
      }
      default: {
        const o = r.origin;
        const back = answersMessage(node);
        if (back && (!o || (node.target !== 'message' && o.service !== node.target))) return originProblem(r.nodes, node.id, upstreamOf(r.edges, node.id)) ?? t('shared.workflow.send.notFromMessage');
        const via = back ? o!.via : node.via!;
        const place = back ? { conv: o!.conv, thread: o!.thread, replyTo: o!.replyTo } : { conv: node.conv!.trim() };
        const what = node.action === 'react' ? { emoji: text } : { text };
        const telegram = this.ctx.s.channels.stored(via);
        const res = telegram ? await this.ctx.s.channels.deliver(via, place.conv, { ...what, replyTo: back ? place.replyTo : undefined })
          : this.ctx.s.messengers.stored(via) ? await this.ctx.s.messengers.deliver(via, back ? place : { conv: place.conv }, what) : 'off';
        return res === 'ok' ? null : res === 'down' ? t('main.workflows.send.down') : res === 'cant' ? t('main.workflows.send.noReactions') : t('main.workflows.send.off');
      }
    }
  }

  /** the person a workflow (or a run) is kept for, as `Bot.memberId` names them; undefined where nobody is known */
  whose(id: string): string | undefined { return this.peopleFile.get()[id]; }

  private setPerson(id: string, person: string | undefined): void {
    if (!publicDoor(this.ctx.deps)) return;
    // with nobody else on the computer, whoever it is is its own account
    const p = person ?? (hasTeam(this.ctx) ? undefined : '');
    if (p === undefined) this.forgetPeople([id]);
    else this.peopleFile.update((m) => ({ ...m, [id]: p }));
  }

  private forgetPeople(ids: string[]): void {
    const m = this.peopleFile.get();
    const gone = new Set(ids.filter((id) => id in m));
    if (gone.size) this.peopleFile.set(Object.fromEntries(Object.entries(m).filter(([id]) => !gone.has(id))));
  }

  /**
   * Whose a workflow is. One from before that was kept, or of a member since removed: the person of the bots on it (only
   * they can change it), else of the bot that made it, while nobody changed it since.
   */
  private personOf(w: Workflow): string | undefined {
    const kept = this.peopleFile.get()[w.id];
    if (kept !== undefined && !this.ctx.s.devices.memberRemoved(kept)) return kept;
    const from = [...workflowBots(w.nodes), ...(w.madeBy && w.updatedAt === w.createdAt ? [w.madeBy] : [])];
    const bot = from.map((id) => this.ctx.s.bots.get(id)).find((b) => !!b);
    return bot && (bot.memberId ?? '');
  }

  /**
   * The bot a step's model runs on when the step names no bot: of the bots the run's person may run it on
   * (`botsToRunFor`), the one its chat is on already (`threadId`), else the chief, else the first.
   */
  private hostBot(r: WorkflowRun, threadId?: string): string | undefined {
    const w = this.list().find((x) => x.id === r.workflowId);
    const bots = botsToRunFor(this.ctx, this.peopleFile.get()[r.id] ?? (w && this.personOf(w)));
    const on = threadId ? this.ctx.s.threads.get(threadId)?.botId : undefined;
    return (bots.find((b) => b.id === on) ?? bots.find((b) => b.chief) ?? bots[0])?.id;
  }

  /** One try of a step that needs a turn: an agent step's bot, or an LLM step's or a condition's model (as the host bot, on the model it names). */
  private attempt(runId: string, index: number): void {
    const r = this.getRun(runId);
    const node = r.nodes[index]!;
    const s = r.stepRuns[index]!;
    this.moveStep(runId, index, null, { attempts: [...s.attempts, { startedAt: Date.now() }], wakeAt: undefined });
    const bots = new Map(this.ctx.s.bots.list().map((b) => [b.id, b.name]));
    const problem = workflowNodeProblem({ ...node, locked: false }, (id) => bots.get(id));
    if (problem) { this.failed(runId, index, problem, true); return; }
    const botId = node.kind === 'agent' ? node.botId! : this.hostBot(r, s.threadId);
    if (!botId) { this.failed(runId, index, t(bots.size ? 'main.workflowChat.noBot' : 'shared.workflow.noBot'), true); return; }
    const model: StepModel | undefined = (node.kind === 'condition' || node.kind === 'llm') && node.providerId ? { providerId: node.providerId, modelId: node.modelId, effort: node.effort } : undefined;
    this.turn(runId, index, botId, this.textOf(r, index)!, model, false, node.kind === 'agent' ? this.filesInto(r, index) : []);
  }

  /** the files the steps feeding step `index` gave (an asset step's), for an agent step's message */
  private filesInto(r: WorkflowRun, index: number): { id: string }[] {
    const at = (id: string) => r.nodes.findIndex((n) => n.id === id);
    return this.passing(r, index).flatMap((e) => { const s = r.stepRuns[at(e.from)]; return s?.status === 'done' && s.file ? [{ id: s.file.id }] : []; });
  }

  /** A turn for step `index`: in the step's own thread (made now, on `model` when it names one), stopped after its timeout. */
  private turn(runId: string, index: number, botId: string, text: string, model?: StepModel, fixing = false, files: { id: string }[] = []): void {
    const r = this.getRun(runId);
    const node = r.nodes[index]!;
    const s = r.stepRuns[index]!;
    try {
      const threadId = s.threadId && this.ctx.s.threads.get(s.threadId)?.botId === botId ? s.threadId : this.ctx.s.threads.create({ botId, title: r.name, workflow: { id: r.workflowId, runId }, ...(model?.providerId ? { model } : {}) }).id;
      this.moveStep(runId, index, null, { threadId, ...(fixing ? {} : { sent: clip(text) }) });
      const { agentMessageId } = this.ctx.s.chat.send({ threadId, text, attachments: files, images: [] }, 'routine', { quiet: true, routine: { id: r.workflowId, name: r.name } });
      const turn: Turn = {
        runId, index, threadId, fixing,
        timer: setTimeout(() => {
          turn.timedOut = true;
          try { void this.ctx.s.chat.cancel(threadId); } catch (e) { this.ctx.log.warn('workflow: stopping a turn that ran out of time failed', errMsg(e)); }
        }, (node.timeoutMin ?? WORKFLOW_TIMEOUT_DEFAULT_MIN) * 60_000),
      };
      turn.timer.unref?.();
      this.turns.set(agentMessageId, turn);
    } catch (e) {
      this.failed(runId, index, stepErrorLine(errMsg(e), true));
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
    if (e.status === 'complete') this.replied(turn, replyTextOf(e.message).trim());
    else if (turn.timedOut) {
      this.failed(turn.runId, turn.index, t('main.workflows.timedOut'));
    } else if (e.status === 'cancelled') {
      // the person's Stop in the step's chat stops the run
      this.endAttempt(turn.runId, turn.index, t('main.workflows.stoppedInChat'));
      this.stopRun(turn.runId, false);
    } else {
      this.failed(turn.runId, turn.index, stepErrorLine(e.message.error));
    }
  }

  /**
   * A turn's reply: a condition's yes or no picks its way (neither fails it); a step with answer fields takes the JSON
   * object in it, asking once more when it doesn't fit and failing, naming the fields, when it still doesn't.
   */
  private replied(turn: Turn, reply: string): void {
    const r = this.getRun(turn.runId);
    const node = r.nodes[turn.index]!;
    if (node.kind === 'condition') {
      const branch = readYesNo(reply);
      if (!branch) { this.failed(turn.runId, turn.index, t('shared.workflow.unclear'), true); return; }
      this.endAttempt(turn.runId, turn.index);
      this.moveStep(turn.runId, turn.index, 'done', { branch, output: this.previousOf(r, turn.index), endedAt: Date.now() });
      this.advance(turn.runId);
      return;
    }
    const fields = fieldsOf(node);
    if (fields.length) {
      const read = readAnswer(fields, reply);
      if ('problems' in read) {
        const botId = node.kind === 'agent' ? node.botId : this.hostBot(r, turn.threadId);
        if (!turn.fixing && botId) { this.turn(turn.runId, turn.index, botId, fieldsFixPrompt(fields, read.problems), undefined, true); return; }
        this.failed(turn.runId, turn.index, t('shared.workflow.answerDidntFit', { problems: valueProblemsText(read.problems) }), true);
        return;
      }
      this.endAttempt(turn.runId, turn.index);
      this.moveStep(turn.runId, turn.index, 'done', { output: clip(JSON.stringify(read.values)), values: read.values, endedAt: Date.now() });
      this.advance(turn.runId);
      return;
    }
    this.endAttempt(turn.runId, turn.index);
    this.moveStep(turn.runId, turn.index, 'done', { output: clip(reply), endedAt: Date.now() });
    this.advance(turn.runId);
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
    const node = r.nodes[index]!;
    const s = r.stepRuns[index]!;
    const tries = s.attempts.filter((a) => a.startedAt >= (s.resetAt ?? 0)).length;
    if (!final && (node.kind === 'agent' || node.kind === 'llm') && tries <= node.retries) {
      const wakeAt = Date.now() + this.retryWait(tries - 1);
      this.moveStep(runId, index, 'wait', { wakeAt });
      if (r.status === 'running') this.moveRun(runId, 'wait');
      this.timer(runId, index, wakeAt);
      return;
    }
    this.moveStep(runId, index, 'fail', { endedAt: Date.now(), wakeAt: undefined });
    if (node.onFail === 'continue') {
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
    const node = r.nodes[index]!;
    if (node.kind === 'approval') { this.answered(runId, index, 'expired'); return; }
    this.moveRun(runId, 'resume');
    if (node.kind === 'wait') {
      this.endAttempt(runId, index);
      this.moveStep(runId, index, 'done', { output: this.previousOf(r, index), endedAt: Date.now(), wakeAt: undefined });
      this.advance(runId);
      return;
    }
    this.moveStep(runId, index, 'resume', { wakeAt: undefined });
    this.attempt(runId, index);
  }

  /** The person's answer to the approval the run waits on (`nodeId`: that one). */
  answer(p: MethodParams<'workflows.answer'>): WorkflowRun {
    const r = this.getRun(p.runId);
    const index = r.stepRuns.findIndex((s, i) => s.status === 'waiting' && r.nodes[i]!.kind === 'approval' && (!p.nodeId || r.nodes[i]!.id === p.nodeId));
    if (r.status !== 'waiting' || index < 0) throw new RpcError('invalid_params', t('main.workflows.noApproval'));
    this.answered(r.id, index, p.approve ? 'approved' : 'declined', p.note?.trim() || undefined);
    return this.getRun(r.id);
  }

  private answered(runId: string, index: number, answer: 'approved' | 'declined' | 'expired', note?: string): void {
    const key = `${runId}:${index}`;
    const timer = this.timers.get(key);
    if (timer) { clearTimeout(timer); this.timers.delete(key); }
    const r = this.getRun(runId);
    const node = r.nodes[index] as Extract<WorkflowNode, { kind: 'approval' }>;
    this.endAttempt(runId, index);
    const previous = this.previousOf(r, index);
    this.moveStep(runId, index, 'done', { answer, ...(note ? { note: clip(note) } : {}), ...(previous !== undefined ? { output: previous } : {}), endedAt: Date.now(), wakeAt: undefined });
    if (answer !== 'approved' && node.onDecline === 'stop') { this.end(runId, 'declined'); return; }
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

  /** A run that ended other than done goes on from the steps it ended at, once it is its turn; what was done stays. `person`: who tries it again. */
  retry(runId: string, person?: string): WorkflowRun {
    const r = this.getRun(runId);
    if (r.dryRun || isLiveRun(r) || r.status === 'done') throw new RpcError('invalid_params', t('main.workflows.cantRetry'));
    const scope = runScope(r.nodes, r.edges, r.from?.nodeId, r.from?.only);
    const at = Date.now();
    const stepRuns = r.stepRuns.map((s, i) => {
      const node = r.nodes[i]!;
      const again = scope.has(node.id) && !s.reused && (s.status === 'stopped' || s.status === 'skipped' || s.status === 'failed'
        || (node.kind === 'approval' && !!s.answer && s.answer !== 'approved' && node.onDecline === 'stop'));
      return again ? { ...s, status: nextStepStatus(s.status, 'retry'), resetAt: at, wakeAt: undefined, endedAt: undefined, ...(s.answer ? { answer: undefined, note: undefined, output: undefined } : {}) } : s;
    });
    this.setPerson(runId, person);
    this.putRun({ ...r, stepRuns, status: nextRunStatus(r.status, 'retry'), error: undefined, endedAt: undefined });
    this.noteLast(this.getRun(runId));
    this.pump(r.workflowId);
    return this.getRun(runId);
  }

  /** the bots a run's steps use (its own copy of the board): who hears of its notices */
  private runBots(r: WorkflowRun): string[] {
    return [...new Set(workflowBots(r.nodes))].filter((id) => !!this.ctx.s.bots.get(id));
  }

  private end(runId: string, how: 'done' | 'failed' | 'declined' | 'stopped', error?: string): void {
    const event: RunEvent = how === 'failed' ? 'fail' : how === 'declined' ? 'decline' : how === 'stopped' ? 'stop' : 'done';
    const r = this.getRun(runId);
    const stepRuns = r.stepRuns.map((s) => (s.status === 'pending' ? { ...s, status: nextStepStatus(s.status, 'skip') } : s));
    this.putRun({ ...r, stepRuns, status: nextRunStatus(r.status, event), endedAt: Date.now(), ...(error ? { error } : {}) });
    const ended = this.getRun(runId);
    // the steps' chats go to Archived: the run keeps the links
    for (const s of ended.stepRuns) {
      if (!s.threadId || s.reused) continue;
      try { if (this.ctx.s.threads.get(s.threadId)) this.ctx.s.threads.archive(s.threadId, true); } catch (e) { this.ctx.log.warn('workflow: archiving a step\'s chat failed', errMsg(e)); }
    }
    this.noteLast(ended);
    if (ended.status === 'failed') {
      const at = ended.stepRuns.findIndex((s) => s.status === 'failed');
      this.ctx.s.notifications.notify({ title: ended.name, body: t('main.workflows.failedAtStep', { step: at >= 0 ? stepName(ended.nodes[at]!) : ended.name }), level: 'error', about: 'failed', workflow: ended.workflowId, botIds: this.runBots(ended) });
    }
    this.prune(ended.workflowId);
    this.pump(ended.workflowId);
  }

  /** The workflow's switcher row follows its newest real run. */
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
    this.forgetPeople([...drop]);
    this.runsFile.update((l) => l.filter((r) => !drop.has(r.id)));
  }

  /* --------------------------------------------------------------- lifetime */

  private catchUp(now: number): void {
    for (const w of this.list()) {
      if (!w.enabled) continue;
      for (const n of w.nodes) {
        if (n.kind !== 'trigger' || n.trigger.type !== 'schedule' || n.locked) continue;
        const prev = previousRunOf(n.trigger.cron, new Date(now))?.getTime();
        if (prev === undefined || now - prev > CATCH_UP_MS || w.createdAt > prev || (w.lastRun?.at ?? 0) >= prev) continue;
        this.ctx.log.info(`workflow ${w.name}: its ${new Date(prev).toISOString()} run was missed while this computer was down; running it now`);
        this.due(w.id, n.id);
        break;
      }
    }
  }

  /**
   * Schedules every workflow and picks up runs from before a restart: a step that was mid-turn counts as a failed try,
   * timers go on from the saved times, and queued runs start.
   */
  start(o: { catchUp?: boolean; now?: number } = {}): void {
    this.started = true;
    this.offTurn = this.ctx.s.chat.onTurnCompleted((e) => this.turnEnded(e));
    // the workflows from before people were kept, while nobody else is on the computer
    if (!hasTeam(this.ctx)) for (const w of this.list()) if (this.peopleFile.get()[w.id] === undefined) this.setPerson(w.id, '');
    for (const w of this.list()) this.schedule(w);
    // an AppuBot Cloud computer starts and stops with its work: a scheduled run whose minute passed while it was asleep
    // or starting (within CATCH_UP_MS, as routines) runs now, once
    if (o.catchUp ?? !!this.ctx.deps.cloud) this.catchUp(o.now ?? Date.now());
    this.stopResting();
    for (const r of this.allRuns()) {
      if (r.status !== 'running' && r.status !== 'waiting') continue;
      r.stepRuns.forEach((s, i) => {
        if (s.status === 'waiting' && s.wakeAt) this.timer(r.id, i, s.wakeAt);
        else if (s.status === 'running' && (r.nodes[i]!.kind === 'agent' || r.nodes[i]!.kind === 'llm' || r.nodes[i]!.kind === 'condition')) this.failed(r.id, i, t('main.workflows.restarted'));
        else if (s.status === 'running') {
          // a step cut off by the restart (a notice) is done again
          this.moveStep(r.id, i, 'stop');
          this.moveStep(r.id, i, 'retry', { attempts: [] });
        }
      });
      this.advance(r.id);
    }
    for (const w of this.list()) this.pump(w.id);
  }

  /** what is in memory goes to disk (a copy of the data is about to be made) */
  flush(): void {
    for (const f of [this.file, this.runsFile, this.placesFile, this.foldersFile, this.versionsFile, this.peopleFile]) (f as JsonFile<unknown>).flush();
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
    this.peopleFile.flush();
  }
}
