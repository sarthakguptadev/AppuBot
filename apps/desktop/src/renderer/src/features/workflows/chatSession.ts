// A workflow chat's own bookkeeping, apart from the screen: its cards, model lines, unread count and draft, kept while
// the app runs. How they sit among the messages and what can be undone is chat-core's (`workflowChatLog.ts`).
import type { FileAttachment, Message, WorkflowNode } from '@appubot/protocol';
import { t as tr, workflowWorkingOn, type WorkflowChangeItem, type WorkflowChatCard, type WorkflowChatNote } from '@appubot/chat-core';

export { withWorkflowChatNote as withNote, workflowChatEntries as chatEntries, workflowMessageShown as shownMessage, workflowMessageText as messageText, workflowUndoBlocked as undoBlocked } from '@appubot/chat-core';
export type ChatCard = WorkflowChatCard;
export type ChatNote = WorkflowChatNote;

/** what the cursors play: the bot at work (on the steps the message was about, and its edits so far), its change landed, or nothing */
export interface CursorRun {
  id: number;
  state: 'working' | 'applied' | 'stopped';
  focus: string[];
  edits: WorkflowChangeItem[];
  items: WorkflowChangeItem[];
}

/** a file put in the box, uploading until it has its attachment */
export interface DraftFile { key: string; name: string; file?: FileAttachment }
/** what's typed in the box and the files put with it, not yet sent */
export interface ChatDraft { text: string; files: DraftFile[] }
/** a chat's bookkeeping for one workflow, kept while the app runs */
export interface ChatKept { cards: ChatCard[]; notes: ChatNote[]; unread: number; open: boolean; draft: ChatDraft }
const kept = new Map<string, ChatKept>();
export function keptFor(workflowId: string): ChatKept {
  let k = kept.get(workflowId);
  if (!k) { k = { cards: [], notes: [], unread: 0, open: false, draft: { text: '', files: [] } }; kept.set(workflowId, k); }
  return k;
}
/** a blank workflow was saved under a new id: its chat's bookkeeping (open, the draft) goes with it */
export function moveKept(from: string, to: string): void {
  const k = kept.get(from);
  if (!k || kept.has(to)) return;
  kept.set(to, k);
  kept.delete(from);
}

/** What the bot is doing, for the header and the cursor while it works, else "Working on the workflow" */
export const workingOn = (m: Message | undefined): string | undefined => workflowWorkingOn(m, tr('workflows.chat.working'));

/** a step's name as the chat shows it */
export const stepLabel = (n: Pick<WorkflowNode, 'name' | 'kind'>, kindName: (k: WorkflowNode['kind']) => string): string => n.name?.trim() || kindName(n.kind);
