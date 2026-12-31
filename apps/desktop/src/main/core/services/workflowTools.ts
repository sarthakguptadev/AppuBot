/**
 * A bot's workflow tools (protocol `agent.workflows.*`): it lists and reads workflows, makes and changes them, runs
 * them and reads how the runs went. Each answer is in words for the bot. What makes the computer act on its own waits
 * for the person's Allow in the bot's chat: a new workflow, new steps, connections or schedules, turning one on, and a
 * real run. A new name, pausing one and a dry run don't. A bot answering as a workflow's step can't make, change or run one.
 */
import { AgentWorkflowNodeSchema, WORKFLOW_NODE_SIZE, WORKFLOW_OUTPUT_MAX, newId, type MethodParams, type MethodResult, type Workflow, type WorkflowEdge, type WorkflowNode, type WorkflowRun } from '@appubot/protocol';
import { cronToHuman, feedsOf, workflowNodeProblem } from '@appubot/chat-core';
import type { AgentContext } from '../auth';
import type { CoreCtx } from '../context';
import { botMayReach, callerOfBot, seesRun, seesWorkflow } from '../memberAccess';
import { RpcError } from '../util';
import { t } from '../i18n';
import { shapeOf, stepName } from './workflows';

/** a step's text on the Allow card and in a run's account, at most */
const CARD_TEXT = 140;
const RUN_TEXT = 600;
const GAP = { x: WORKFLOW_NODE_SIZE.w + 64, y: WORKFLOW_NODE_SIZE.h + 40 };

const clip = (s: string, n: number): string => { const one = s.replace(/\s+/g, ' ').trim(); return one.length > n ? `${one.slice(0, n - 1)}…` : one; };
const whenOf = (n: Extract<WorkflowNode, { kind: 'trigger' }>): string => (n.trigger.type === 'schedule' ? cronToHuman(n.trigger.cron) : n.trigger.type === 'manual' ? t('main.agentBridge.byHand') : n.trigger.type === 'message' ? t('main.agentBridge.onMessage') : t('main.agentBridge.onMessageIn', { service: n.trigger.type }));
const took = (ms: number): string => (ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`);

/** steps in the order a run reaches them (those feeding nothing after the rest), for reading */
function ordered(nodes: readonly WorkflowNode[], edges: readonly Pick<WorkflowEdge, 'from' | 'to'>[]): WorkflowNode[] {
  const out: WorkflowNode[] = [];
  const left = [...nodes];
  while (left.length) {
    const i = left.findIndex((n) => edges.filter((e) => e.to === n.id).every((e) => out.some((o) => o.id === e.from)));
    out.push(...left.splice(i < 0 ? 0 : i, 1));
  }
  return out;
}

export class WorkflowTools {
  constructor(private ctx: CoreCtx) {}

  /** whose work a bot's own is: its person's, as `Bot.memberId` names them */
  private personOf(a: AgentContext): string { return this.ctx.s.bots.require(a.botId).memberId ?? ''; }

  private botName = (id: string): string | undefined => this.ctx.s.bots.get(id)?.name;

  /** the workflows a bot sees: those with only bots it may reach */
  private seen(a: AgentContext): Workflow[] {
    const who = callerOfBot(this.ctx, this.ctx.s.bots.require(a.botId));
    return this.ctx.s.workflows.list().filter((w) => seesWorkflow(this.ctx, w, who));
  }

  private workflow(a: AgentContext, id: string): Workflow {
    const w = this.seen(a).find((x) => x.id === id);
    if (!w) throw new RpcError('not_found', `No workflow ${id}. list_workflows shows them.`);
    return w;
  }

  /** A workflow's step can't make more work for the computer on its own. */
  private notInStep(a: AgentContext): void {
    if (this.ctx.s.threads.get(a.threadId)?.workflow) throw new RpcError('forbidden', "You're answering as a step of a workflow, which can't make, change or run workflows. Say what should change in your reply instead.");
  }

  /**
   * The bot's board as saved: each step with an id (its own when it gave one) and a place (after the others, by how far
   * along it comes, when it gave none), an agent step's bot by id or name (the caller's by default), and its connections
   * (each step joined to the one before when it gave none).
   */
  private board(a: AgentContext, given: MethodParams<'agent.workflows.create'>['nodes'], givenEdges?: MethodParams<'agent.workflows.create'>['edges']): { nodes: WorkflowNode[]; edges: WorkflowEdge[] } {
    const me = this.ctx.s.bots.require(a.botId);
    const bots = this.ctx.s.bots.list().filter((b) => b.id === me.id || botMayReach(this.ctx, me, b));
    const parsed = AgentWorkflowNodeSchema.array().parse(given).map((n) => ({ ...n, id: n.id ?? newId('wfn') }));
    const edges: WorkflowEdge[] = (givenEdges ?? parsed.slice(1).map((n, i): Pick<WorkflowEdge, 'from' | 'to' | 'branch'> => ({ from: parsed[i]!.id, to: n.id }))).map((e) => ({ id: newId('wfe'), from: e.from, to: e.to, ...(e.branch ? { branch: e.branch } : {}) }));
    const depth = new Map<string, number>();
    const depthOf = (id: string, seen = new Set<string>()): number => {
      if (depth.has(id)) return depth.get(id)!;
      if (seen.has(id)) return 0;
      seen.add(id);
      const d = Math.max(-1, ...feedsOf(edges, id).map((f) => depthOf(f, seen))) + 1;
      depth.set(id, d);
      return d;
    };
    const rows = new Map<number, number>();
    const nodes = parsed.map((n) => {
      let placed = n;
      if (n.x === undefined || n.y === undefined) {
        const d = depthOf(n.id);
        const row = rows.get(d) ?? 0;
        rows.set(d, row + 1);
        placed = { ...n, x: n.x ?? d * GAP.x, y: n.y ?? row * GAP.y };
      }
      if (placed.kind !== 'agent') return placed as WorkflowNode;
      const ref = placed.botId ?? a.botId;
      const bot = bots.find((b) => b.id === ref) ?? bots.find((b) => b.name.toLowerCase() === ref.trim().toLowerCase());
      if (!bot) throw new RpcError('not_found', `No bot ${ref}. list_bots shows them.`);
      return { ...placed, botId: bot.id } as WorkflowNode;
    });
    for (const e of edges) for (const id of [e.from, e.to]) if (!nodes.some((n) => n.id === id)) throw new RpcError('invalid_params', `A connection names ${id}, which is no step here.`);
    return { nodes, edges };
  }

  private stepLine(n: WorkflowNode, i: number): string {
    const k = i + 1;
    switch (n.kind) {
      case 'trigger': return t('main.agentBridge.wfTrigger', { n: k, when: whenOf(n) });
      case 'prompt': return t('main.agentBridge.wfPrompt', { n: k, text: clip(n.text, CARD_TEXT) });
      case 'agent': return t('main.agentBridge.wfAsk', { n: k, bot: (n.botId && this.botName(n.botId)) ?? '?', text: clip(n.task, CARD_TEXT) });
      case 'approval': return t('main.agentBridge.wfApproval', { n: k, text: clip(n.question, CARD_TEXT) });
      case 'output': return n.target === 'notify' ? t('main.agentBridge.wfNotify', { n: k, text: clip(n.message || n.title || '…', CARD_TEXT) }) : t('main.agentBridge.wfSend', { n: k, where: n.target === 'file' ? n.path ?? 'file' : n.action ? `${n.target} ${n.action}` : n.target, text: clip(n.message || '…', CARD_TEXT) });
      case 'wait': return t('main.agentBridge.wfWait', { n: k, minutes: n.minutes });
      case 'llm': return t('main.agentBridge.wfLlm', { n: k, text: clip(n.prompt, CARD_TEXT) });
      case 'asset': return t('main.agentBridge.wfAsset', { n: k, name: n.file?.name ?? '?' });
      case 'condition': return t('main.agentBridge.wfCondition', { n: k, text: clip(n.check.trim() || n.rule, CARD_TEXT) });
      case 'unknown': return t('main.agentBridge.wfNewer', { n: k });
    }
  }

  private lines(nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[]): string[] {
    return ordered(nodes, edges).map((n, i) => this.stepLine(n, i));
  }

  private async allow(a: AgentContext, lines: string[], what: string): Promise<void> {
    await this.ctx.s.agentBridge.allow(a, lines.join('\n'), what);
  }

  private line(w: Workflow): string {
    const triggers = w.nodes.filter((n): n is Extract<WorkflowNode, { kind: 'trigger' }> => n.kind === 'trigger').map((n) => `${whenOf(n)}${n.trigger.type === 'schedule' ? ` [${n.trigger.cron}]` : ''}`);
    const last = w.lastRun ? `, last run #${w.lastRun.number} ${w.lastRun.dryRun ? 'dry run ' : ''}${w.lastRun.status}` : '';
    const next = w.nextRunAt ? `, next ${new Date(w.nextRunAt).toLocaleString()}` : '';
    const steps = w.nodes.length;
    return `- ${w.name} (id ${w.id}): ${triggers.length ? triggers.join(' / ') : 'no trigger'}, ${w.enabled ? 'on' : 'paused'}, ${steps} step${steps === 1 ? '' : 's'}${last}${next}`;
  }

  list(a: AgentContext): MethodResult<'agent.workflows.list'> {
    const l = this.seen(a);
    return { text: l.length ? l.map((w) => this.line(w)).join('\n') : 'No workflows yet.' };
  }

  get(a: AgentContext, id: string): MethodResult<'agent.workflows.get'> {
    const w = this.workflow(a, id);
    const bots = [...new Set(w.nodes.flatMap((n) => (n.kind === 'agent' && n.botId ? [n.botId] : [])))].map((b) => `${this.botName(b) ?? '(a bot that is gone)'} = ${b}`);
    const problems = w.nodes.flatMap((n) => { const p = workflowNodeProblem(n, this.botName, feedsOf(w.edges, n.id).length > 0); return p ? [`${stepName(n)} (${n.id}) can't run: ${p}`] : []; });
    const json = JSON.stringify({ name: w.name, enabled: w.enabled, nodes: w.nodes, edges: w.edges.map((e) => ({ from: e.from, to: e.to, ...(e.branch ? { branch: e.branch } : {}) })) }, null, 2);
    return { text: [this.line(w), ...(bots.length ? [`Bots: ${bots.join(', ')}`] : []), ...problems, json].join('\n') };
  }

  async create(a: AgentContext, p: MethodParams<'agent.workflows.create'>): Promise<MethodResult<'agent.workflows.create'>> {
    this.notInStep(a);
    const name = p.name.trim();
    const { nodes, edges } = this.board(a, p.nodes, p.edges);
    const off = p.enabled === false;
    const me = this.ctx.s.bots.require(a.botId).name;
    await this.allow(a, [t('main.agentBridge.newWorkflow', { name: me, workflow: name }), '', ...this.lines(nodes, edges), ...(off ? ['', t('main.agentBridge.wfPaused')] : [])], `the workflow ${name} was not made`);
    const w = this.ctx.s.workflows.create({ name, nodes, edges, ...(off ? { enabled: false } : {}) }, { madeBy: a.botId, person: this.personOf(a) });
    return { id: w.id, text: `Made:\n${this.line(w)}` };
  }

  async update(a: AgentContext, id: string, patch: MethodParams<'agent.workflows.update'>['patch']): Promise<MethodResult<'agent.workflows.update'>> {
    this.notInStep(a);
    const w = this.workflow(a, id);
    const board = patch.nodes ? this.board(a, patch.nodes, patch.edges ?? w.edges.map((e) => ({ from: e.from, to: e.to, ...(e.branch ? { branch: e.branch } : {}) })).filter((e) => patch.nodes!.some((n) => n.id === e.from) && patch.nodes!.some((n) => n.id === e.to))) : patch.edges ? { nodes: w.nodes, edges: this.board(a, w.nodes as MethodParams<'agent.workflows.create'>['nodes'], patch.edges).edges } : undefined;
    const lines: string[] = [];
    if (board && shapeOf(board.nodes, board.edges) !== shapeOf(w.nodes, w.edges)) lines.push(`${t('main.agentBridge.label.steps')}:`, ...this.lines(board.nodes, board.edges));
    if (patch.enabled === true && !w.enabled) lines.push(`${t('main.agentBridge.label.turnedOn')}: ${t('main.agentBridge.on')} ${t('main.agentBridge.was', { was: t('main.agentBridge.off') })}`);
    if (lines.length) {
      const me = this.ctx.s.bots.require(a.botId).name;
      await this.allow(a, [t('main.agentBridge.changeWorkflow', { name: me, workflow: w.name }), '', ...lines], `the workflow ${w.name} was not changed`);
    }
    const next = this.ctx.s.workflows.update(id, {
      ...(patch.name !== undefined ? { name: patch.name } : {}), ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      ...(board ? { nodes: board.nodes, edges: board.edges } : {}),
    }, undefined, this.personOf(a));
    return { id: next.id, text: `Updated:\n${this.line(next)}` };
  }

  async run(a: AgentContext, p: MethodParams<'agent.workflows.run'>): Promise<MethodResult<'agent.workflows.run'>> {
    const w = this.workflow(a, p.id);
    const input = p.input?.trim() || undefined;
    if (p.dryRun) {
      const r = this.ctx.s.workflows.run(w.id, { dryRun: true, ...(input ? { input } : {}) });
      return { runId: r.id, text: `Dry run #${r.number} of ${w.name}: nothing was asked or sent.\n${this.account(r)}` };
    }
    this.notInStep(a);
    if (!w.nodes.length) throw new RpcError('invalid_params', t('main.workflows.noSteps'));
    const me = this.ctx.s.bots.require(a.botId).name;
    await this.allow(a, [
      t('main.agentBridge.runWorkflow', { name: me, workflow: w.name }), '',
      ...(input ? [`${t('main.agentBridge.label.input')}: ${clip(input, CARD_TEXT)}`] : []),
      ...this.lines(w.nodes, w.edges),
    ], `the workflow ${w.name} did not run`);
    const r = this.ctx.s.workflows.run(w.id, { ...(input ? { input } : {}), person: this.personOf(a) });
    const ahead = this.ctx.s.workflows.runs(w.id).filter((x) => x.id !== r.id && x.number < r.number && (x.status === 'queued' || x.status === 'running' || x.status === 'waiting')).length;
    return { runId: r.id, text: `${r.status === 'queued' ? `Run #${r.number} of ${w.name} waits its turn (${ahead} ahead).` : `Run #${r.number} of ${w.name} started.`} list_workflow_runs shows how it goes.` };
  }

  runs(a: AgentContext, id: string, limit = 3): MethodResult<'agent.workflows.runs'> {
    const w = this.workflow(a, id);
    const who = callerOfBot(this.ctx, this.ctx.s.bots.require(a.botId));
    const runs = this.ctx.s.workflows.runs(w.id).filter((r) => seesRun(this.ctx, r, who)).slice(0, limit);
    return { text: runs.length ? runs.map((r) => this.account(r)).join('\n\n') : `${w.name} hasn't run yet.` };
  }

  /** A run in words: how it stands, then each step's text sent, its result and its error. */
  private account(r: WorkflowRun): string {
    const by = r.dryRun ? 'dry run' : r.trigger === 'schedule' ? 'on its schedule' : 'by hand';
    const head = [`#${r.number} ${r.status} (${by})`, r.startedAt ? `started ${new Date(r.startedAt).toLocaleString()}` : null,
      r.startedAt && r.endedAt ? `took ${took(r.endedAt - r.startedAt)}` : null,
      r.tokens ? `${r.tokens.input} tokens in, ${r.tokens.output} out` : null].filter(Boolean).join(', ');
    const steps = ordered(r.nodes, r.edges).map((n) => {
      const sr = r.stepRuns[r.nodes.indexOf(n)];
      if (!sr || sr.status === 'skipped') return null;
      const tries = sr.attempts.length > 1 ? `, ${sr.attempts.length} tries` : '';
      const error = sr.attempts.at(-1)?.error;
      const label = n.kind === 'agent' && !n.name ? `ask ${(n.botId && this.botName(n.botId)) ?? '?'}` : stepName(n);
      const out = [`  - ${label}: ${sr.status}${sr.answer ? ` (${sr.answer}${sr.note ? `: ${clip(sr.note, 200)}` : ''})` : ''}${tries}`];
      if (sr.sent) out.push(`     sent: ${clip(sr.sent, RUN_TEXT)}`);
      if (sr.output && n.kind !== 'trigger') out.push(`     result: ${clip(sr.output.slice(0, WORKFLOW_OUTPUT_MAX), RUN_TEXT)}`);
      if (error && sr.status === 'failed') out.push(`     error: ${error}`);
      return out.join('\n');
    }).filter(Boolean);
    return [head, ...(r.error ? [`error: ${r.error}`] : []), ...steps].join('\n');
  }
}
