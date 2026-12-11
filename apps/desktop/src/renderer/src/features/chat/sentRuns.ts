import type { Message } from '@appubot/protocol';
import type { BubbleSpot } from './Bubble';

/** messages of yours this close together read as one run */
export const RUN_GAP_MS = 5 * 60_000;

type Sent = Pick<Message, 'role' | 'via' | 'createdAt'> | undefined;

const typed = (m: Sent): m is Pick<Message, 'role' | 'via' | 'createdAt'> => !!m && m.role === 'user' && m.via !== 'routine';

/**
 * Where each of your messages sits in a run of them: one after another, each within five minutes of the one before,
 * with no day or time line between. `null` for everything else (replies, a routine's prompts).
 */
export function sentRuns(list: readonly Sent[], separators: readonly (string | null)[]): (BubbleSpot | null)[] {
  const joins = list.map((m, i) => i > 0 && typed(m) && typed(list[i - 1]) && !separators[i] && m.createdAt - list[i - 1]!.createdAt <= RUN_GAP_MS);
  return list.map((m, i) => {
    if (!typed(m)) return null;
    const up = joins[i];
    const down = joins[i + 1] ?? false;
    return up ? (down ? 'middle' : 'last') : down ? 'first' : 'only';
  });
}
