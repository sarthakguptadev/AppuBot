import { describe, expect, it } from 'vitest';
import { RUN_GAP_MS, sentRuns } from './sentRuns';

const you = (at: number, via: 'desktop' | 'routine' = 'desktop') => ({ role: 'user' as const, via, createdAt: at });
const bot = (at: number) => ({ role: 'agent' as const, via: 'desktop' as const, createdAt: at });
const none = (n: number) => Array.from({ length: n }, () => null);

describe('runs of your messages', () => {
  it('joins messages sent one after another within five minutes', () => {
    const list = [you(0), you(60_000), you(120_000), bot(130_000), you(140_000)];
    expect(sentRuns(list, none(5))).toEqual(['first', 'middle', 'last', null, 'only']);
  });

  it('starts a new run after a longer pause, a reply, or a day or time line', () => {
    expect(sentRuns([you(0), you(RUN_GAP_MS)], none(2))).toEqual(['first', 'last']);
    expect(sentRuns([you(0), you(RUN_GAP_MS + 1)], none(2))).toEqual(['only', 'only']);
    expect(sentRuns([you(0), bot(1), you(2)], none(3))).toEqual(['only', null, 'only']);
    expect(sentRuns([you(0), you(1)], [null, 'Today'])).toEqual(['only', 'only']);
  });

  it("leaves a routine's prompts and messages not in the store out of runs", () => {
    expect(sentRuns([you(0), you(1, 'routine'), you(2)], none(3))).toEqual(['only', null, 'only']);
    expect(sentRuns([you(0), undefined, you(2)], none(3))).toEqual(['only', null, 'only']);
  });
});
