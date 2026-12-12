import { describe, expect, it } from 'vitest';
import type { Part } from '@appubot/protocol';
import { QUIET_TURN_MS, quietFor } from './AgentTurn';

const text: Part = { type: 'text', text: 'Looking into it' };
const running = { type: 'tool_call', toolCallId: 'c1', title: 'npm run build', kind: 'execute', status: 'in_progress', content: [], locations: [] } as unknown as Part;

describe('a reply gone quiet', () => {
  it('says so only after a long silence', () => {
    expect(quietFor([text], 0, QUIET_TURN_MS - 1, false)).toBeNull();
    expect(quietFor([text], 0, QUIET_TURN_MS + 60_000, false)).toBe(QUIET_TURN_MS + 60_000);
  });

  it('never while a step of its own still runs, or while it waits on you', () => {
    expect(quietFor([text, running], 0, QUIET_TURN_MS * 3, false)).toBeNull();
    expect(quietFor([text], 0, QUIET_TURN_MS * 3, true)).toBeNull();
    expect(quietFor([text, { ...running, status: 'completed' } as unknown as Part], 0, QUIET_TURN_MS, false)).toBe(QUIET_TURN_MS);
  });
});
