// The composer's decisions that don't need the screen: which round button it shows, and walking back through what
// you sent with ↑ and ↓.
import type { Message } from '@appubot/protocol';

/**
 * The round button at the composer's right, by what is going on:
 * - `room-stop`: a group's room is working and nothing is typed (the room's own Stop)
 * - `stop`: the bot is on a task in this chat and nothing is typed (typing brings Send back; that message reaches it mid-task)
 * - `speak`: a group's room, nothing typed: say it and it is sent
 * - `voice`: a bot's chat, nothing typed: voice mode
 * - `none`: dictating into an empty box (its own ✓ Done stands in for the round button)
 * - `send`
 */
export type RoundKind = 'room-stop' | 'stop' | 'speak' | 'voice' | 'none' | 'send';

export interface RoundState {
  hasDraft: boolean;
  /** a send is being put together (dictation being written down first, or the outbox taking it) */
  sending: boolean;
  /** the dictation mic is in use */
  dictating: boolean;
  /** something can hear (this computer's speech models, or this Mac's) */
  canHear: boolean;
  /** a bot's chat (voice mode needs a bot) */
  hasBot: boolean;
  /** the room passed its own Stop */
  roomStop: boolean;
  /** the room sends what was heard */
  roomSpeaks: boolean;
  /** the bot is running or waiting in a chat that exists on the computer */
  botBusy: boolean;
}

export function roundKind(s: RoundState): RoundKind {
  const empty = !s.hasDraft;
  if (empty && s.roomStop) return 'room-stop';
  if (empty && s.botBusy) return 'stop';
  if (empty && s.canHear && !s.sending) {
    if (s.roomSpeaks) return 'speak';
    if (s.hasBot && !s.dictating) return 'voice';
  }
  return empty && s.dictating ? 'none' : 'send';
}

type Convo = { ids: readonly string[]; byId: Record<string, Pick<Message, 'role' | 'parts'> | undefined> };

/** The words of each message you sent, newest first, a prompt repeated back to back kept once. */
export function promptHistory(convo: Convo | undefined): string[] {
  const out: string[] = [];
  if (!convo) return out;
  for (const id of [...convo.ids].reverse()) {
    const m = convo.byId[id];
    if (!m || m.role !== 'user') continue;
    const words = m.parts.filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('\n').trim();
    if (words && words !== out[out.length - 1]) out.push(words);
  }
  return out;
}

/** Which sent prompt is in the box (its place in `promptHistory`), while it is unedited. */
export interface Recalled { i: number; text: string }

/**
 * ↑ or ↓ in the box: ↑ in an empty box (or on the first line of an unedited recalled prompt) brings back the prompt
 * before, ↓ (on the last line) the one after, and past the newest an empty box. null: the key just moves the caret.
 */
export function recallStep(key: 'ArrowUp' | 'ArrowDown', box: { text: string; selStart: number; selEnd: number }, held: Recalled | null, history: () => string[]): { text: string; recalled: Recalled | null } | null {
  const current = held?.text === box.text ? held : null;
  if (box.text && !current) return null;
  const up = key === 'ArrowUp';
  const onEdgeLine = up ? !box.text.slice(0, box.selStart).includes('\n') : !box.text.slice(box.selEnd).includes('\n');
  if (!onEdgeLine) return null;
  if (!up && !current) return null;
  const prompts = history();
  const i = up ? (current ? current.i + 1 : 0) : current!.i - 1;
  if (i >= prompts.length) return null;
  if (i < 0) return { text: '', recalled: null };
  const text = prompts[i]!;
  return { text, recalled: { i, text } };
}
