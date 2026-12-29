/**
 * A workflow chat as the apps show it: what each turn changed as a card (the steps it touched, the board before and
 * after, undone or not), the lines saying the model changed, how both sit among the messages, whether a card can still
 * be undone, and a turn followed from its first edit to its card.
 */
import type { Message, WorkflowNode } from '@appubot/protocol';
import { stepLabel } from './liveStep';
import { changeItems, pickChanges, touchedIds, type WorkflowBoard, type WorkflowChangeItem } from './workflowChat';

/** what one turn changed */
export interface WorkflowChatCard {
  id: string;
  /** the reply it follows (null: before any) */
  anchorId: string | null;
  items: WorkflowChangeItem[];
  undone: boolean;
  before: WorkflowBoard;
  after: WorkflowBoard;
}
/** the chat went on to another model */
export interface WorkflowChatNote { id: string; anchorId: string | null; model: string }

/** A card can't be undone (or redone) while a later card still in place touched one of its steps or connections. */
export function workflowUndoBlocked(cards: readonly WorkflowChatCard[], id: string): boolean {
  const i = cards.findIndex((c) => c.id === id);
  if (i < 0) return true;
  const mine = touchedIds(cards[i]!.before, cards[i]!.after);
  return cards.slice(i + 1).some((c) => !c.undone && [...touchedIds(c.before, c.after)].some((x) => mine.has(x)));
}

/** A model-changed line: after the last reply, taking the place of one already there. Nothing before the first message. */
export function withWorkflowChatNote(notes: readonly WorkflowChatNote[], note: WorkflowChatNote, hasMessages: boolean): WorkflowChatNote[] {
  if (!hasMessages) return [...notes];
  const last = notes.at(-1);
  return last && last.anchorId === note.anchorId ? [...notes.slice(0, -1), note] : [...notes, note];
}

export type WorkflowChatEntry =
  | { key: string; message: Message }
  | { key: string; card: WorkflowChatCard }
  | { key: string; note: WorkflowChatNote };

/** The log in order: each message, then the cards and lines that follow it; those whose message is gone (or none) last. */
export function workflowChatEntries(messages: readonly Message[], cards: readonly WorkflowChatCard[], notes: readonly WorkflowChatNote[]): WorkflowChatEntry[] {
  const known = new Set(messages.map((m) => m.id));
  const after = (anchor: string | null): WorkflowChatEntry[] => {
    const here = (a: string | null) => a === anchor || (anchor === null && a !== null && !known.has(a));
    return [...cards.filter((c) => here(c.anchorId)).map((card) => ({ key: card.id, card })), ...notes.filter((n) => here(n.anchorId)).map((note) => ({ key: note.id, note }))];
  };
  return [...messages.flatMap((m) => [{ key: m.id, message: m }, ...after(m.id)]), ...after(null)];
}

/** a message's words as the chat shows them */
export const workflowMessageText = (m: Pick<Message, 'parts'>): string => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n\n').trim();

/** A message has something to show: words or files (a reply still at work with nothing said yet shows in the header). */
export const workflowMessageShown = (m: Message): boolean => !!workflowMessageText(m) || m.parts.some((p) => p.type === 'file' || p.type === 'image' || (p.type === 'question' && m.role === 'agent')) || (m.role === 'agent' && m.status === 'error');

/**
 * What the bot is doing while it works: its latest tool in the words the chat's working row uses ("Reading a
 * workflow", "Adding a step"), else `fallback`; never a tool's own name. Undefined before its first tool.
 */
export function workflowWorkingOn(m: Message | undefined, fallback: string): string | undefined {
  const last = m?.parts.at(-1);
  return last?.type === 'tool_call' ? stepLabel(last) ?? fallback : undefined;
}

/** a turn being followed: the board as it was, and what someone else changed on it meanwhile */
export interface WorkflowTurn { before: WorkflowBoard; others: ReadonlySet<string> }

/** the bot's part of what changed on the board since the turn began */
export function workflowTurnBoard(turn: WorkflowTurn, now: WorkflowBoard): WorkflowBoard {
  return pickChanges(turn.before, now, new Set([...touchedIds(turn.before, now)].filter((x) => !turn.others.has(x))));
}

/** The turn's card once it ended, with the board as it is now; undefined when the bot changed nothing. */
export function workflowTurnCard(turn: WorkflowTurn, now: WorkflowBoard, o: { id: string; anchorId: string | null; name: (n: WorkflowNode) => string }): WorkflowChatCard | undefined {
  const after = workflowTurnBoard(turn, now);
  const items = changeItems(turn.before, after, o.name);
  return items.length ? { id: o.id, anchorId: o.anchorId, items, undone: false, before: turn.before, after } : undefined;
}
