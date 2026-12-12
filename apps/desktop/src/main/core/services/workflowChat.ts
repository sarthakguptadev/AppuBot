/**
 * A workflow's chat (protocol `workflowChat.ts`), kept in `<dataDir>/workflow-chats.json`: the person asks for a change
 * to the board and a bot makes it while they watch. Each workflow's chat is a thread of its own (`Thread.workflow`,
 * marked as the `WORKFLOW_CHAT_RUN` run, so it never becomes the bot's current chat), on the agent, model and effort
 * picked for the chat (the first bot's by default). Each request goes with a line saying which workflow it is and the
 * steps it is about (chat-core `workflowChatPreface`); the bot reads the board with `get_workflow` and changes it with
 * `edit_workflow` (`edit`), which needs no Allow from that chat alone, and each change is told to the board as it lands.
 */
import { join } from 'node:path';
import { WORKFLOW_CHAT_KEPT, WORKFLOW_CHAT_RUN, WorkflowChatSchema, WorkflowEditSchema, type Bot, type MethodParams, type MethodResult, type Thread, type WorkflowChat, type WorkflowChatPick } from '@appubot/protocol';
import { applyWorkflowEdits, changeItems, workflowChatPreface } from '@appubot/chat-core';
import type { AgentContext } from '../auth';
import type { CoreCtx } from '../context';
import { JsonFile } from '../store';
import { errMsg, notFound, RpcError } from '../util';
import { t } from '../i18n';
import type { TurnCompleted } from './chat';
import { stepName } from './workflows';

const FILE = 'workflow-chats.json';

export class WorkflowChatService {
  private file: JsonFile<WorkflowChat[]>;
  /** replies going: the reply's message id → its workflow */
  private going = new Map<string, string>();
  private offs: (() => void)[] = [];

  constructor(private ctx: CoreCtx) {
    const chats = (raw: unknown) => (Array.isArray(raw) ? raw : []).flatMap((c) => { const p = WorkflowChatSchema.safeParse(c); return p.success ? [p.data] : []; });
    this.file = new JsonFile<WorkflowChat[]>(join(ctx.paths.dataDir, FILE), () => [], 150, ctx.log, chats);
  }

  /** Hears replies end and workflows go; a reply cut off by a restart isn't going any more. */
  start(): void {
    this.offs.push(this.ctx.s.chat.onTurnCompleted((e) => this.turnEnded(e)));
    this.offs.push(this.ctx.bus.on((e) => { if (e.event === 'workflow.deleted') this.forget((e.payload as { id: string }).id); }));
    for (const c of this.file.get()) if (c.working) this.put({ ...c, working: undefined }, false);
  }

  stop(): void {
    for (const off of this.offs) off();
    this.offs = [];
    this.going.clear();
    this.file.flush();
  }

  get(id: string): WorkflowChat {
    return this.file.get().find((c) => c.workflowId === id) ?? WorkflowChatSchema.parse({ workflowId: id, ...(this.defaultPick() ? { pick: this.defaultPick() } : {}) });
  }

  private put(c: WorkflowChat, emit = true): WorkflowChat {
    const next = { ...c, steps: Object.fromEntries(Object.entries(c.steps).slice(-WORKFLOW_CHAT_KEPT)) };
    this.file.update((l) => (l.some((x) => x.workflowId === c.workflowId) ? l.map((x) => (x.workflowId === c.workflowId ? next : x)) : [...l, next]));
    if (emit) this.ctx.bus.emit('workflow.chat', next);
    return next;
  }

  private forget(id: string): void {
    const c = this.file.get().find((x) => x.workflowId === id);
    if (!c) return;
    this.file.update((l) => l.filter((x) => x.workflowId !== id));
    if (c.threadId && this.ctx.s.threads.get(c.threadId)) void this.ctx.s.threads.delete(c.threadId).catch((e) => this.ctx.log.warn('workflow chat: deleting its thread failed', errMsg(e)));
  }

  /** what the chat runs on when nothing was picked: the first bot's agent, model and effort */
  private defaultPick(): WorkflowChatPick | undefined {
    const b = this.ctx.s.bots.list()[0];
    return b ? { providerId: b.providerId, ...(b.modelId ? { modelId: b.modelId } : {}), ...(b.effort ? { effort: b.effort } : {}) } : undefined;
  }

  /** the bot the chat's thread is of: one on the picked agent, else the first */
  private host(pick: WorkflowChatPick): Bot {
    const bots = this.ctx.s.bots.list();
    const b = bots.find((x) => x.providerId === pick.providerId) ?? bots[0];
    if (!b) throw new RpcError('invalid_params', t('main.workflowChat.noBot'));
    return b;
  }

  /** The chat's thread, made when it has none, on the picked agent, model and effort. */
  private async threadFor(c: WorkflowChat, name: string, pick: WorkflowChatPick): Promise<Thread> {
    const threads = this.ctx.s.threads;
    const chat = this.ctx.s.chat;
    let th = c.threadId ? threads.get(c.threadId) : undefined;
    th ??= threads.create({ botId: this.host(pick).id, title: name, workflow: { id: c.workflowId, runId: WORKFLOW_CHAT_RUN } });
    if (th.providerId !== pick.providerId) {
      // another agent: the next turn starts a fresh session there (the chat service compares the session's agent)
      return threads.update(th.id, {
        providerId: pick.providerId, acpSessionId: undefined, fallback: undefined, startError: undefined, modelId: pick.modelId || undefined, effortId: pick.effort ?? '',
        models: [], modes: [], commands: [], efforts: threads.knownEfforts(pick.providerId, pick.modelId),
      }, false);
    }
    const id = th.id;
    if (pick.modelId && pick.modelId !== th.modelId) th = await chat.inOrder(id, () => chat.setModel(id, pick.modelId!)).catch((e) => { this.ctx.log.warn('workflow chat: model', errMsg(e)); return th!; });
    if (pick.effort && pick.effort !== th.effortId) th = await chat.inOrder(id, () => chat.setEffort(id, pick.effort!)).catch((e) => { this.ctx.log.warn('workflow chat: effort', errMsg(e)); return th!; });
    return th;
  }

  async send(p: MethodParams<'workflows.chat.send'>): Promise<MethodResult<'workflows.chat.send'>> {
    const w = this.ctx.s.workflows.list().find((x) => x.id === p.id);
    if (!w) throw notFound('Workflow', p.id);
    const steps = p.steps ?? [];
    const attachments = p.attachments ?? [];
    if (!p.text.trim() && !attachments.length) throw new RpcError('invalid_params', 'Message is empty');
    const c = this.get(p.id);
    if (c.working && this.going.has(c.working)) throw new RpcError('invalid_params', t('main.workflowChat.busy'));
    const pick = c.pick ?? this.defaultPick();
    if (!pick) throw new RpcError('invalid_params', t('main.workflowChat.noBot'));
    const thread = await this.threadFor(c, w.name, pick);
    const preface = workflowChatPreface({ id: w.id, workflow: w.name, steps });
    // words go first with the files: a message of files alone still carries the line about the workflow
    const { userMessage, agentMessageId } = this.ctx.s.chat.send({ threadId: thread.id, text: p.text.trim() ? p.text : ' ', attachments, images: [] }, 'desktop', { quiet: true, preface });
    this.going.set(agentMessageId, w.id);
    const chat = this.put({ ...this.get(p.id), threadId: thread.id, pick, working: agentMessageId, steps: steps.length ? { ...c.steps, [userMessage.id]: steps } : c.steps });
    return { chat, userMessage, agentMessageId };
  }

  async stopReply(id: string): Promise<WorkflowChat> {
    const c = this.get(id);
    if (c.threadId && this.ctx.s.threads.get(c.threadId)) await this.ctx.s.chat.cancel(c.threadId);
    return this.get(id);
  }

  /** The model from here on, applied to the thread with the next request. */
  pick(id: string, pick: WorkflowChatPick): WorkflowChat {
    if (!this.ctx.s.workflows.list().some((x) => x.id === id)) throw notFound('Workflow', id);
    return this.put({ ...this.get(id), pick });
  }

  /** The chat's bot changes its workflow: the edits land at once (no Allow), and the board is told how it was and is. */
  edit(a: AgentContext, p: MethodParams<'agent.workflows.edit'>): MethodResult<'agent.workflows.edit'> {
    const th = this.ctx.s.threads.get(a.threadId);
    if (th?.workflow?.runId !== WORKFLOW_CHAT_RUN || th.workflow.id !== p.id) throw new RpcError('forbidden', 'edit_workflow works only in a workflow\'s own chat, on that workflow. Use update_workflow elsewhere.');
    const w = this.ctx.s.workflows.list().find((x) => x.id === p.id);
    if (!w) throw notFound('Workflow', p.id);
    const before = { nodes: w.nodes, edges: w.edges, groups: w.groups };
    const r = applyWorkflowEdits(before, WorkflowEditSchema.array().parse(p.edits), { defaultBot: th.botId });
    if (!r) return { text: 'Nothing changed: each edit named a step that isn\'t there, a locked step, or a connection the board refuses. Read get_workflow again.' };
    const next = this.ctx.s.workflows.update(w.id, { nodes: r.doc.nodes, edges: r.doc.edges, groups: r.doc.groups });
    this.ctx.bus.emit('workflow.chat.edit', { workflowId: w.id, before: { nodes: before.nodes, edges: before.edges }, after: { nodes: next.nodes, edges: next.edges } });
    const items = changeItems(before, next, stepName);
    const said = items.map((i) => `${i.op} ${i.name} (${i.id})`).join(', ');
    return { text: `Done: ${said || 'connections changed'}.${r.skipped ? ` ${r.skipped} edit(s) changed nothing.` : ''}` };
  }

  private turnEnded(e: TurnCompleted): void {
    const id = this.going.get(e.message.id);
    if (!id) return;
    this.going.delete(e.message.id);
    const c = this.get(id);
    if (c.working === e.message.id) this.put({ ...c, working: undefined });
    // off the lists of chats until it is asked again
    try { if (c.threadId) this.ctx.s.threads.archive(c.threadId, true); } catch (err) { this.ctx.log.warn('workflow chat: archiving its thread failed', errMsg(err)); }
  }
}
