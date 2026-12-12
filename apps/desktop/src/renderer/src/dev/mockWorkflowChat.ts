/**
 * Dev-only: the workflow chat in the browser preview (`?main=workflows`). A request goes to a thread of the workflow's
 * own; the "bot" reads the board, then makes two edits a moment apart (a new step after the picked one, or after the
 * last, joined to it; then a new name for the step it followed), each told to the board as it lands, and says what it
 * did. Stop ends the turn where it is.
 */
import { WORKFLOW_CHAT_RUN, WorkflowChatSchema, newId, type Message, type Part, type WorkflowChat, type WorkflowEdit, type WorkflowNode } from '@appubot/protocol';
import { applyWorkflowEdits, nodeSize } from '@appubot/chat-core';
import { GatewayError } from '../lib/gateway';
import type { MockGateway } from './MockGateway';
import type { Handlers } from './mockHandlers';
import { newThreadFor } from './mockData';

type ChatHandlers = Pick<Handlers, 'workflows.chat.get' | 'workflows.chat.send' | 'workflows.chat.stop' | 'workflows.chat.pick' | 'agent.workflows.edit'>;
type WorkflowAccess = Pick<Handlers, 'workflows.list' | 'workflows.update'>;

export function createWorkflowChatHandlers(g: MockGateway, wf: WorkflowAccess): ChatHandlers {
  const chats = new Map<string, WorkflowChat>();
  const turns = new Map<string, ReturnType<typeof setTimeout>[]>();
  const get = (id: string) => chats.get(id) ?? WorkflowChatSchema.parse({ workflowId: id, ...(g.db.bots[0] ? { pick: { providerId: g.db.bots[0].providerId, modelId: g.db.bots[0].modelId ?? 'sonnet' } } : {}) });
  const put = (c: WorkflowChat) => { chats.set(c.workflowId, c); g.emit('workflow.chat', c); return c; };
  const workflow = async (id: string) => { const w = (await wf['workflows.list']({} as never)).find((x) => x.id === id); if (!w) throw new GatewayError('not_found', 'No such workflow'); return w; };
  const end = (id: string, threadId: string, replyId: string, status: 'complete' | 'cancelled', text?: string) => {
    for (const t of turns.get(id) ?? []) clearTimeout(t);
    turns.delete(id);
    if (text) g.setMessagePart(threadId, replyId, 1, { type: 'text', text });
    g.completeMessage(threadId, replyId, status);
    g.patchThread(threadId, { status: 'idle' });
    put({ ...get(id), working: undefined });
  };
  const edit = async (id: string, edits: WorkflowEdit[]) => {
    const w = await workflow(id);
    const r = applyWorkflowEdits({ nodes: w.nodes, edges: w.edges, groups: w.groups }, edits, { defaultBot: g.db.bots[0]?.id });
    if (!r) return;
    const next = await wf['workflows.update']({ id, patch: { nodes: r.doc.nodes, edges: r.doc.edges, groups: r.doc.groups } });
    g.emit('workflow.chat.edit', { workflowId: id, before: { nodes: w.nodes, edges: w.edges }, after: { nodes: next.nodes, edges: next.edges } });
  };
  return {
    'workflows.chat.get': (p) => get(p.id),
    'workflows.chat.pick': (p) => put({ ...get(p.id), pick: p.pick }),
    'workflows.chat.stop': (p) => {
      const c = get(p.id);
      if (c.threadId && c.working) end(p.id, c.threadId, c.working, 'cancelled');
      return get(p.id);
    },
    'workflows.chat.send': async (p) => {
      const w = await workflow(p.id);
      let c = get(p.id);
      const bot = g.db.bots[0]!;
      let thread = c.threadId ? g.db.threads.find((x) => x.id === c.threadId) : undefined;
      if (!thread) {
        thread = newThreadFor(bot, newId('th'), w.name, { lastActiveAt: 0, workflow: { id: w.id, runId: WORKFLOW_CHAT_RUN } });
        g.db.threads = [...g.db.threads, thread];
        g.messages[thread.id] = [];
        g.emit('thread.updated', thread);
      }
      const threadId = thread.id;
      const now = Date.now();
      const files: Part[] = (p.attachments ?? []).flatMap((a) => { const f = g.files.find((x) => x.id === a.id); return f ? [{ type: 'file' as const, file: f }] : []; });
      const um: Message = { id: newId('msg'), threadId, role: 'user', parts: [...(p.text.trim() ? [{ type: 'text' as const, text: p.text }] : []), ...files], status: 'complete', via: 'desktop', createdAt: now, updatedAt: now };
      g.addMessage(um);
      const replyId = newId('msg');
      g.addMessage({ id: replyId, threadId, role: 'agent', parts: [], status: 'streaming', via: 'desktop', createdAt: now + 1, updatedAt: now + 1 });
      g.patchThread(threadId, { status: 'running' });
      c = put({ ...c, threadId, working: replyId, steps: p.steps?.length ? { ...c.steps, [um.id]: p.steps } : c.steps });

      // a request that names no change: the bot asks what to change, and once answered says it leaves the board be
      if (/\bsomething\b/i.test(p.text)) {
        const questionId = newId('q');
        const asked: Part = { type: 'question', questionId, question: 'What would you like me to change this time?', options: [] };
        const waitForAnswer = (): void => {
          const part = g.messages[threadId]?.find((m) => m.id === replyId)?.parts[0];
          if (part?.type === 'question' && part.answer !== undefined) { end(p.id, threadId, replyId, 'complete', 'Okay, I’ll leave the board as it is.'); return; }
          turns.set(p.id, [g.later(waitForAnswer, 300)]);
        };
        turns.set(p.id, [g.later(() => { g.setMessagePart(threadId, replyId, 0, asked); g.patchThread(threadId, { status: 'waiting' }); waitForAnswer(); }, 600)]);
        return { chat: c, userMessage: um, agentMessageId: replyId };
      }

      // the step it builds after: the one picked, else the one farthest right that passes a result on
      const passes = (n: WorkflowNode) => n.kind !== 'output';
      const after = w.nodes.find((n) => p.steps?.some((s) => s.id === n.id) && passes(n)) ?? [...w.nodes].filter(passes).sort((a, b) => b.x + nodeSize(b).w - (a.x + nodeSize(a).w))[0];
      const fresh = `wfn_chat_${Math.random().toString(36).slice(2, 8)}`;
      const adds: WorkflowEdit[] = [{ op: 'add', node: { id: fresh, kind: 'agent', name: 'Summarise replies', task: 'Summarise what came back in {{previous}} in three short lines.' } as never }];
      const timers = [
        // the tools as an agent names them (`mcp.appubot.…`), so the chat says them in its own words
        g.later(() => g.setMessagePart(threadId, replyId, 0, { type: 'tool_call', toolCallId: 'read', title: 'mcp.appubot.get_workflow', kind: 'other', status: 'completed', content: [], locations: [], rawInput: { workflow_id: p.id } } as Part), 500),
        g.later(() => g.setMessagePart(threadId, replyId, 0, { type: 'tool_call', toolCallId: 'edit', title: 'mcp.appubot.edit_workflow', kind: 'other', status: 'in_progress', content: [], locations: [], rawInput: { workflow_id: p.id, edits: adds } } as Part), 1500),
        g.later(() => void edit(p.id, [...adds, ...(after ? [{ op: 'connect' as const, from: after.id, to: fresh }] : [])]), 2300),
        g.later(() => { if (after) void edit(p.id, [{ op: 'update', id: after.id, patch: { name: after.name?.trim() || 'Find the news' } }]); }, 3500),
        g.later(() => end(p.id, threadId, replyId, 'complete', after?.name?.trim() ? `Added **Summarise replies** after **${after.name.trim()}** and connected them.` : 'Added **Summarise replies** after the news step, connected them and named that step **Find the news**.'), 4700),
      ];
      turns.set(p.id, timers);
      return { chat: c, userMessage: um, agentMessageId: replyId };
    },
    'agent.workflows.edit': () => { throw new GatewayError('forbidden', 'Not in the mock'); },
  };
}
