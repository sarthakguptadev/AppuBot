// A workflow's chat in the app (protocol workflowChat.ts): each workflow's chat as the computer keeps it (its thread, the
// model it runs on, the steps each message was about, the reply going), kept up to date by the computer's events
// (lib/events.ts), and the board's edits the chat's bot makes, passed on to whoever follows them (the open board).
import { create } from 'zustand';
import { WorkflowChatSchema, type EventPayload, type MethodParams, type WorkflowChat, type WorkflowChatPick, type WorkflowEdge, type WorkflowNode } from '@appubot/protocol';
import type { Board } from './useBoard';
import { activeComputer, rpc } from '../../lib/gateway';
import { call } from '../../lib/actions';
import { t } from '../../lib/i18n';

interface ChatsState {
  /** the computer the chats below are from */
  computer: string;
  byWorkflow: Record<string, WorkflowChat>;
}

export const useWorkflowChats = create<ChatsState>(() => ({ computer: activeComputer(), byWorkflow: {} }));

function chatsHere(): ChatsState['byWorkflow'] {
  const s = useWorkflowChats.getState();
  if (s.computer === activeComputer()) return s.byWorkflow;
  useWorkflowChats.setState({ computer: activeComputer(), byWorkflow: {} });
  return {};
}

function putChat(raw: unknown): WorkflowChat | undefined {
  const r = WorkflowChatSchema.safeParse(raw);
  if (!r.success) return undefined;
  useWorkflowChats.setState({ byWorkflow: { ...chatsHere(), [r.data.workflowId]: r.data } });
  return r.data;
}

export type ChatEdit = EventPayload<'workflow.chat.edit'>;
const editListeners = new Set<(e: ChatEdit) => void>();
/** hear the chat's bot change a board; returns the stop */
export function onChatEdit(fn: (e: ChatEdit) => void): () => void {
  editListeners.add(fn);
  return () => { editListeners.delete(fn); };
}

export interface OwnChange { workflowId: string; before: { nodes: WorkflowNode[]; edges: WorkflowEdge[] }; after: { nodes: WorkflowNode[]; edges: WorkflowEdge[] } }
const ownListeners = new Set<(e: OwnChange) => void>();
/** hear the person change a board by hand (so a turn's card leaves the person's edits out); returns the stop */
export function onOwnChange(fn: (e: OwnChange) => void): () => void {
  ownListeners.add(fn);
  return () => { ownListeners.delete(fn); };
}

/** A board's `change` that tells the chat each change by hand that lands. */
export function trackChanges(change: Board['change'], workflowId: string): Board['change'] {
  return (next, o = {}) => change((d) => {
    const after = typeof next === 'function' ? next(d) : next;
    if (!o.live && after !== d && ownListeners.size) { const before = o.from ?? d; for (const fn of ownListeners) fn({ workflowId, before, after }); }
    return after;
  }, o);
}

/* ---------------------------------------------------------- the events */

export function workflowChatUpdated(raw: unknown): void { putChat(raw); }
export function workflowChatEdited(e: ChatEdit): void { for (const fn of editListeners) fn(e); }

/* ---------------------------------------------------------- the calls */

export async function loadWorkflowChat(id: string): Promise<WorkflowChat | undefined> {
  const raw = await rpc('workflows.chat.get', { id }).catch(() => undefined);
  return raw ? putChat(raw) : undefined;
}

export async function sendWorkflowChat(p: MethodParams<'workflows.chat.send'>): Promise<{ userMessageId: string; agentMessageId: string } | undefined> {
  const r = await call('workflows.chat.send', p, { errorTitle: t('workflows.chat.failed') });
  if (!r) return undefined;
  putChat(r.chat);
  return { userMessageId: r.userMessage.id, agentMessageId: r.agentMessageId };
}

export async function stopWorkflowChat(id: string): Promise<void> {
  const r = await call('workflows.chat.stop', { id }, { errorTitle: t('workflows.chat.failed') });
  if (r) putChat(r);
}

export async function pickWorkflowChatModel(id: string, pick: WorkflowChatPick): Promise<WorkflowChat | undefined> {
  const r = await call('workflows.chat.pick', { id, pick }, { errorTitle: t('workflows.chat.failed') });
  return r ? putChat(r) : undefined;
}
