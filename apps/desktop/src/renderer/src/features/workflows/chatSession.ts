// A workflow chat's own bookkeeping, apart from the screen: what each turn changed (a card of the steps it touched, its
// board before and after, undone or not, kept while the app runs), the lines saying the model changed, how they sit
// among the messages, and whether a card can still be undone.
import type { FileAttachment, Message, WorkflowNode } from '@appubot/protocol';
import { stepLabel as toolStepLabel, t as tr, touchedIds, type WorkflowBoard, type WorkflowChangeItem } from '@appubot/chat-core';

export interface ChatCard {
  id: string;
  /** the reply it follows (null: before any) */
  anchorId: string | null;
  items: WorkflowChangeItem[];
  undone: boolean;
  before: WorkflowBoard;
  after: WorkflowBoard;
}
export interface ChatNote { id: string; anchorId: string | null; model: string }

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

/** A card can't be undone (or redone) while a later card still in place touched one of its steps or connections. */
export function undoBlocked(cards: readonly ChatCard[], id: string): boolean {
  const i = cards.findIndex((c) => c.id === id);
  if (i < 0) return true;
  const mine = touchedIds(cards[i]!.before, cards[i]!.after);
  return cards.slice(i + 1).some((c) => !c.undone && [...touchedIds(c.before, c.after)].some((x) => mine.has(x)));
}

/** A model-changed line: after the last reply, taking the place of one already there. Nothing before the first message. */
export function withNote(notes: readonly ChatNote[], note: ChatNote, hasMessages: boolean): ChatNote[] {
  if (!hasMessages) return [...notes];
  const last = notes.at(-1);
  return last && last.anchorId === note.anchorId ? [...notes.slice(0, -1), note] : [...notes, note];
}

export type ChatEntry =
  | { key: string; message: Message }
  | { key: string; card: ChatCard }
  | { key: string; note: ChatNote };

/** The log in order: each message, then the cards and lines that follow it; those whose message is gone (or none) last. */
export function chatEntries(messages: readonly Message[], cards: readonly ChatCard[], notes: readonly ChatNote[]): ChatEntry[] {
  const known = new Set(messages.map((m) => m.id));
  const after = (anchor: string | null): ChatEntry[] => {
    const here = (a: string | null) => a === anchor || (anchor === null && a !== null && !known.has(a));
    return [...cards.filter((c) => here(c.anchorId)).map((card) => ({ key: card.id, card })), ...notes.filter((n) => here(n.anchorId)).map((note) => ({ key: note.id, note }))];
  };
  return [...messages.flatMap((m) => [{ key: m.id, message: m }, ...after(m.id)]), ...after(null)];
}

/** a message's words as the chat shows them */
export const messageText = (m: Pick<Message, 'parts'>): string => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n\n').trim();

/** A message has something to show: words or files (a reply still at work with nothing said yet shows in the header). */
export const shownMessage = (m: Message): boolean => !!messageText(m) || m.parts.some((p) => p.type === 'file' || p.type === 'image' || (p.type === 'question' && m.role === 'agent')) || (m.role === 'agent' && m.status === 'error');

/**
 * What the bot is doing, for the header and the cursor while it works: its latest tool in the words the chat's working
 * row uses ("Reading a workflow", "Adding a step"), else "Working on the workflow"; never a tool's own name.
 */
export function workingOn(m: Message | undefined): string | undefined {
  const last = m?.parts.at(-1);
  return last?.type === 'tool_call' ? toolStepLabel(last) ?? tr('workflows.chat.working') : undefined;
}

/** a step's name as the chat shows it */
export const stepLabel = (n: Pick<WorkflowNode, 'name' | 'kind'>, kindName: (k: WorkflowNode['kind']) => string): string => n.name?.trim() || kindName(n.kind);
